import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import NodeCache from 'node-cache';
import { log } from '../../config/logging.js';
import { filterAndSortByTerms } from '@workspace/shared';

// The same checkout is used in native development and copied into Docker.
export function getFreeExerciseDBPath() {
  return path.resolve(
    process.env.FREE_EXERCISE_DB_PATH ||
      fileURLToPath(
        new URL('../../../vendor/free-exercise-db', import.meta.url)
      )
  );
}

export function getFreeExerciseImagePath(imagePath: string): string | null {
  // Dataset images have exactly two plain path segments. Never expose JSON,
  // dotfiles, sibling directories, or arbitrary files through the public route.
  if (
    !/^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp|gif)$/i.test(
      imagePath
    )
  ) {
    return null;
  }
  return path.join(getFreeExerciseDBPath(), 'exercises', imagePath);
}

async function readLocalJson(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath, 'utf8')) as unknown;
}

const exerciseCache = new NodeCache({ stdTTL: 3600 });
// Missing ids are cached briefly; filesystem/parse failures are retried.
const MISSING_EXERCISE_TTL_SECONDS = 15 * 60;
// Callers choose the ids that end up here (the public image route passes the
// raw path segment), so the cache is bounded in entries, and only ids shaped
// like a real exercise id are remembered at all.
const MISSING_EXERCISE_MAX_KEYS = 1000;
const REMEMBERABLE_EXERCISE_ID = /^[A-Za-z0-9_-]{1,100}$/;
const missingExerciseCache = new NodeCache({
  stdTTL: MISSING_EXERCISE_TTL_SECONDS,
  maxKeys: MISSING_EXERCISE_MAX_KEYS,
});
const DATASET_TTL_MS = 60 * 60 * 1000;
// Avoid retrying an unavailable local dataset on every request.
const STALE_RETRY_INTERVAL_MS = 5 * 60 * 1000;

export interface FreeExercise {
  name: string;
  id?: string;
  category?: string | null;
  level?: string | null;
  mechanic?: string | null;
  force?: string | null;
  equipment?: string | null;
  primaryMuscles?: string[];
  secondaryMuscles?: string[];
  images?: string[];
  instructions?: string[] | string | null;
}

interface DatasetHolder {
  data: FreeExercise[];
  fetchedAt: number;
}

function isExerciseDataset(value: unknown): value is FreeExercise[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every(
    (exercise: unknown) =>
      typeof exercise === 'object' &&
      exercise !== null &&
      'name' in exercise &&
      typeof exercise.name === 'string'
  );
}

let dataset: DatasetHolder | null = null;
let exercisesDatasetPromise: Promise<FreeExercise[]> | null = null;
let lastDatasetFetchFailureAt: number | null = null;

class FreeExerciseDBService {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseList: any;
  constructor() {
    this.exerciseList = []; // To store a list of available exercise IDs/names
  }
  /**
   * Fetches a single exercise by its ID (filename without .json).
   * @param {string} exerciseId - The ID of the exercise (e.g., "Air_Bike").
   * @returns {Promise<object|null>} The exercise data or null if not found.
   */
  async getExerciseById(exerciseId: string) {
    // Reject paths before using an id as a local filename.
    if (!REMEMBERABLE_EXERCISE_ID.test(exerciseId)) {
      return null;
    }
    const cacheKey = `exercise_${exerciseId}`;
    if (missingExerciseCache.has(cacheKey)) {
      return null;
    }
    let exercise = exerciseCache.get(cacheKey);
    if (exercise) {
      return exercise;
    }
    try {
      exercise = await readLocalJson(
        path.join(getFreeExerciseDBPath(), 'exercises', `${exerciseId}.json`)
      );
      log(
        'debug',
        `[FreeExerciseDBService] Fetched exercise ${exerciseId}:`,
        exercise
      );
      exerciseCache.set(cacheKey, exercise);
      return exercise;
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        // Not in the dataset: say so once, then skip it until the entry
        // expires.
        if (REMEMBERABLE_EXERCISE_ID.test(exerciseId)) {
          try {
            missingExerciseCache.set(cacheKey, true);
          } catch {
            // Full: the id is simply looked up again next time. Entries
            // expire after 15 minutes, so room comes back.
          }
        }
      }
      log(
        'error',
        `[FreeExerciseDBService] Error fetching exercise ${exerciseId}:`,
        error instanceof Error ? error.message : error
      );
      return null;
    }
  }
  async getAllExercises(): Promise<FreeExercise[]> {
    const now = Date.now();
    if (dataset && now - dataset.fetchedAt < DATASET_TTL_MS) {
      return dataset.data;
    }
    if (
      lastDatasetFetchFailureAt !== null &&
      now - lastDatasetFetchFailureAt < STALE_RETRY_INTERVAL_MS
    ) {
      if (dataset) {
        return dataset.data;
      }
      log(
        'warn',
        '[FreeExerciseDBService] Skipping exercise dataset fetch during retry interval after a cold-start failure'
      );
      throw new Error('Exercise dataset fetch retry interval is active');
    }
    if (!exercisesDatasetPromise) {
      const currentPromise = readLocalJson(
        path.join(getFreeExerciseDBPath(), 'dist', 'exercises.json')
      )
        .then((data) => {
          if (!isExerciseDataset(data)) {
            log(
              'warn',
              '[FreeExerciseDBService] Rejected invalid exercise dataset response'
            );
            throw new Error('Invalid exercise dataset response');
          }
          if (exercisesDatasetPromise === currentPromise) {
            dataset = { data: data, fetchedAt: Date.now() };
            lastDatasetFetchFailureAt = null;
          }
          return data;
        })
        .catch((error: unknown) => {
          if (exercisesDatasetPromise === currentPromise) {
            lastDatasetFetchFailureAt = Date.now();
          }
          if (dataset) {
            const age = Date.now() - dataset.fetchedAt;
            log(
              'warn',
              `[FreeExerciseDBService] Serving stale exercise dataset after a refresh failure; age: ${age}ms`,
              error instanceof Error ? error.message : error
            );
            return dataset.data;
          }
          throw error;
        })
        .finally(() => {
          if (exercisesDatasetPromise === currentPromise) {
            exercisesDatasetPromise = null;
          }
        });
      exercisesDatasetPromise = currentPromise;
    }
    return exercisesDatasetPromise;
  }
  async searchExercises(
    query: string | null | undefined,
    equipmentFilter: string[] = [],
    muscleGroupFilter: string[] = [],
    limit = 50,
    offset = 0
  ) {
    try {
      const allExercises = await this.getAllExercises();

      // 1. Filter by equipment and muscle group first
      const preFiltered = allExercises.filter((exercise) => {
        const matchesEquipment =
          equipmentFilter.length === 0 ||
          (exercise.equipment &&
            equipmentFilter.some((filter) =>
              exercise.equipment?.includes(filter)
            ));
        const matchesMuscleGroup =
          muscleGroupFilter.length === 0 ||
          (exercise.primaryMuscles &&
            muscleGroupFilter.some((filter) =>
              exercise.primaryMuscles?.includes(filter)
            )) ||
          (exercise.secondaryMuscles &&
            muscleGroupFilter.some((filter) =>
              exercise.secondaryMuscles?.includes(filter)
            ));
        return matchesEquipment && matchesMuscleGroup;
      });

      // 2. Filter and sort by search query using the shared utility
      const filteredExercises = filterAndSortByTerms(
        preFiltered,
        (exercise) => exercise.name,
        query || ''
      );

      const totalCount = filteredExercises.length;
      const paginatedExercises = filteredExercises.slice(
        offset,
        offset + limit
      );
      return { exercises: paginatedExercises, totalCount };
    } catch (error) {
      log(
        'error',
        `[FreeExerciseDBService] Error searching exercises for query "${query}" with limit ${limit}:`,
        error instanceof Error ? error.message : error
      );
      return { exercises: [], totalCount: 0 };
    }
  }
  getExerciseImageUrl(imagePath: string) {
    if (!getFreeExerciseImagePath(imagePath)) {
      throw new Error('Invalid exercise image path');
    }
    return `/api/freeexercisedb/images/${imagePath}`;
  }
}

export function resetFreeExerciseDBCache() {
  exerciseCache.flushAll();
  missingExerciseCache.flushAll();
  dataset = null;
  exercisesDatasetPromise = null;
  lastDatasetFetchFailureAt = null;
}

const freeExerciseDBService = new FreeExerciseDBService();
export default freeExerciseDBService;
