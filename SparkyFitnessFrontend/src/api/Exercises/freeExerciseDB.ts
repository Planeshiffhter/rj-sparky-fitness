import { apiCall } from '@/api/api';
import { debug, error } from '@/utils/logging';
import { getUserLoggingLevel } from '@/utils/userPreferences';

let cachedSchema: unknown = null;

async function getFreeExerciseDBSchema() {
  if (cachedSchema) {
    return cachedSchema;
  }

  const loggingLevel = getUserLoggingLevel();
  try {
    const schema = await apiCall('/freeexercisedb/schema.json', {
      suppressErrorToast: true,
    });
    cachedSchema = schema;
    debug(
      loggingLevel,
      'freeExerciseDBSchemaService: Fetched FreeExerciseDB schema:',
      schema
    );
    return schema;
  } catch (err) {
    error(
      loggingLevel,
      'freeExerciseDBSchemaService: Error fetching FreeExerciseDB schema:',
      err
    );
    return null;
  }
}

export async function getFreeExerciseDBMuscleGroups(): Promise<string[]> {
  const schema = await getFreeExerciseDBSchema();
  if (
    schema &&
    schema.properties &&
    schema.properties.primaryMuscles &&
    schema.properties.primaryMuscles.items &&
    schema.properties.primaryMuscles.items[0].enum
  ) {
    return schema.properties.primaryMuscles.items[0].enum;
  }
  return [];
}

export async function getFreeExerciseDBEquipment(): Promise<string[]> {
  const schema = await getFreeExerciseDBSchema();
  if (
    schema &&
    schema.properties &&
    schema.properties.equipment &&
    schema.properties.equipment.enum
  ) {
    // Filter out null from the enum list
    return schema.properties.equipment.enum.filter(
      (item: string | null) => item !== null
    );
  }
  return [];
}

export interface WgetFilterReturn {
  uniqueEquipment: string[];
  uniqueMuscles: string[];
}
