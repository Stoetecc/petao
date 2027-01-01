export {
  MAX_TELEMETRY_SERIES_POINTS,
  haversineMeters,
  type RawTcxTrackpoint,
  type IntradayHrSample,
  type IntradayStepsBucket,
  type IntradayDistanceBucket,
  type IntradayAltitudeBucket,
  type MergeWorkoutTelemetryParams,
  type AnalyzedWorkoutTelemetry,
} from './workout-telemetry/types.js';
export {
  CARDIO_BEST_EFFORT_TARGETS,
  computeBestEffortsFromSeries,
} from './workout-telemetry/splits-efforts.js';
export {
  parseTcxPayload,
  parseGpxPayload,
  buildWorkoutGpxXml,
  buildWorkoutTcxXml,
  type ParsedGpxPayload,
} from './workout-telemetry/tcx-gpx.js';
export { downsampleTelemetrySeries } from './workout-telemetry/downsample.js';
export { mergeAndAnalyzeWorkoutTelemetry } from './workout-telemetry/merge.js';
