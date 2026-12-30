export type {
  CreateExerciseInput,
  UpdateExerciseInput,
} from './exercises/helpers.js';

export {
  buildExercisePrecomputedMaps,
  computeBest1RmByExercise,
  computeBest1RmByExerciseAndEquipment,
  deriveBest1RmByExercise,
  getExerciseMetaMap,
  getPreviousMarksByEquipmentMap,
  getPreviousMarksMap,
  recomputePrsForExercises,
  type FitnessExercisePrecomputedMaps,
} from './exercises/marks-and-prs.js';

export {
  createExercise,
  createExercisesFromLibrary,
  deleteExercise,
  getExerciseHistory,
  getExerciseOrThrow,
  listExercises,
  updateExercise,
} from './exercises/crud-and-history.js';
