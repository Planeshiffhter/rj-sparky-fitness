import express from 'express';
import path from 'node:path';
import {
  getFreeExerciseDBPath,
  getFreeExerciseImagePath,
} from '../integrations/freeexercisedb/FreeExerciseDBService.js';

const router = express.Router();

/**
 * @swagger
 * /freeexercisedb/schema.json:
 *   get:
 *     summary: Read the locally vendored exercise schema
 *     tags: [Fitness & Workouts]
 *     responses:
 *       200:
 *         description: Free Exercise DB JSON schema.
 *       404:
 *         description: Local dataset is unavailable.
 */
router.get('/schema.json', (_req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(path.join(getFreeExerciseDBPath(), 'schema.json'));
});

/**
 * @swagger
 * /freeexercisedb/images/{exerciseId}/{imageFileName}:
 *   get:
 *     summary: Read an image from the locally vendored exercise dataset
 *     tags: [Fitness & Workouts]
 *     parameters:
 *       - in: path
 *         name: exerciseId
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: imageFileName
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Local exercise image.
 *       400:
 *         description: Invalid image path.
 *       404:
 *         description: Image is not in the local dataset.
 */
router.get('/images/:exerciseId/:imageFileName', (req, res) => {
  const imagePath = getFreeExerciseImagePath(
    `${req.params.exerciseId}/${req.params.imageFileName}`
  );
  if (!imagePath) {
    return res.status(400).send('Invalid exercise image path.');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.sendFile(imagePath);
});

export default router;
