export {
  type DailyCheckinRow,
  type DayFeatureVector,
  type WorkoutLoadInput,
  type TrainingAcwrEntry,
  type TrainingAcwrResult,
  computeIntraSetFatigue,
  hasAfternoonPreWorkoutForDay,
  computeWorkoutLoadScore,
  computeTrainingAcwr,
  buildDayFeatureMap,
} from './correlations/day-features.js';
export { computeMultiLagCorrelations } from './correlations/lag-engine.js';
export { computeConditionedComparisons } from './correlations/comparisons.js';
