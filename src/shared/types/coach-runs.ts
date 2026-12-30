import type { AppLocale } from '../i18n.js';
import type {
  CoachEvidenceCatalogDTO,
  CoachEvidenceItemDTO,
  CoachHypothesisStatus,
  CoachPeriod,
  CoachReadinessDTO,
  CoachRunStatus,
  CoachScope,
} from './coach-analytics.js';

export interface CoachOutputItemDTO {
  texto: string;
  metricas: string[];
  evidenceRefs?: string[];
}

export interface CoachHypothesisNewDTO {
  texto: string;
  metricas: string[];
}

export interface CoachHypothesisReviewDTO {
  id: number;
  estado: 'confirmada' | 'refutada' | 'sin_datos';
  texto: string;
}

export interface CoachCrossDiagnosticItemDTO {
  texto: string;
  evidenceRefs: string[];
}

export interface CoachExecutableHypothesisInputDTO {
  titulo: string;
  dominio: string;
  texto: string;
  metricas: string[];
  regla: CoachHypothesisRuleDTO;
}

export interface CoachOutputDTO {
  titular: string;
  resumen: string;
  logros: CoachOutputItemDTO[];
  alertas: CoachOutputItemDTO[];
  comparativa: CoachOutputItemDTO[];
  sugerencias: Array<{ texto: string }>;
  hipotesis_nuevas: CoachHypothesisNewDTO[];
  hipotesis_revisadas: CoachHypothesisReviewDTO[];
  diagnostico_cruzado?: CoachCrossDiagnosticItemDTO[];
  hipotesis_ejecutables?: CoachExecutableHypothesisInputDTO[];
}

export interface CoachTraceEventDTO {
  round: number;
  type: 'tool_call' | 'tool_result' | 'synthesis' | 'verification' | 'repair';
  toolName?: string;
  args?: Record<string, unknown>;
  summary?: string;
  evidenceIds?: string[];
  evidenceItems?: CoachEvidenceItemDTO[];
  ms?: number;
  tokens?: number;
}

export interface CoachVerificationDTO {
  passed: boolean;
  repaired: boolean;
  verifiedRefsCount: number;
  invalidEvidenceRefs: string[];
  unmatchedNumbers: string[];
  issues: string[];
}

export interface CoachStepLogDTO {
  role: string;
  model: string;
  ms: number;
  promptTokens?: number;
  completionTokens?: number;
  raw: string;
  parsed?: unknown;
}

export interface CoachNumberCheckDTO {
  total: number;
  matched: number;
  unmatched: string[];
}

export interface CoachRunMetricsDTO {
  numberCheck: CoachNumberCheckDTO;
  criticIssues: number;
  totalMs: number;
  totalTokens: number;
  locale?: AppLocale;
}

export type CoachRunKind = 'report' | 'pre_workout' | 'post_workout';
export type CoachRunEdition = 'morning' | 'final' | 'evening';

export interface CoachRunSummaryDTO {
  id: number;
  kind?: CoachRunKind;
  edition?: CoachRunEdition;
  period: CoachPeriod;
  rangeStart: string;
  rangeEnd: string;
  scope: string;
  strategy: string;
  model?: string;
  models: { specialist: string; synth: string; critic: string };
  status: CoachRunStatus;
  output: CoachOutputDTO | null;
  verification?: CoachVerificationDTO | null;
  readiness: CoachReadinessDTO | null;
  metrics: CoachRunMetricsDTO | null;
  locale?: AppLocale;
  isPrimary: boolean;
  rating: number | null;
  ratingNote: string | null;
  externalText: string | null;
  error: string | null;
  attempts: number;
  createdAt: number;
  updatedAt: number;
}

export interface CoachRunDetailDTO extends CoachRunSummaryDTO {
  inputHash: string | null;
  input: unknown | null;
  steps: CoachStepLogDTO[];
  trace?: CoachTraceEventDTO[];
  evidenceCatalog?: CoachEvidenceCatalogDTO | null;
}

export interface CoachHypothesisDTO {
  id: number;
  text: string;
  metrics: string[];
  status: CoachHypothesisStatus;
  createdRunId: number;
  lastRunId: number | null;
  evidence: string | null;
  title?: string | null;
  domain?: string | null;
  rule?: CoachHypothesisRuleDTO | null;
  evalResult?: CoachHypothesisEvalDTO | null;
  source?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CoachStatusDTO {
  reachable: boolean;
  baseUrl: string;
  activeServer: 'primary' | 'alt';
  primaryBaseUrl: string;
  altBaseUrl: string;
  models: string[];
  pending: number;
  enabled: boolean;
  strategy: string;
  error?: string;
}

export type CoachStreamChannel = 'thinking' | 'output';

export interface CoachLivePhaseStateDTO {
  role: string;
  label: string;
  index: number;
  total: number;
  model: string;
  channel: CoachStreamChannel | null;
  startedAt: number;
}

export interface CoachLiveCompletedPhaseDTO {
  role: string;
  label: string;
  ms: number;
  tokens?: number;
}

export interface CoachLiveStateDTO {
  active: boolean;
  runId: number | null;
  period: CoachPeriod | null;
  rangeStart: string | null;
  scope?: CoachScope | null;
  strategy: string | null;
  phase: CoachLivePhaseStateDTO | null;
  completedPhases: CoachLiveCompletedPhaseDTO[];
  tailText: string;
  tailChannel: CoachStreamChannel | null;
}

export type CoachStreamEventDTO =
  | { type: 'snapshot'; state: CoachLiveStateDTO }
  | {
      type: 'run_start';
      runId: number;
      period: CoachPeriod;
      rangeStart: string;
      scope?: CoachScope;
      strategy: string;
    }
  | { type: 'phase_start'; runId: number; phase: CoachLivePhaseStateDTO }
  | { type: 'tool_call'; runId: number; round: number; toolName: string; args: Record<string, unknown> }
  | {
      type: 'tool_result';
      runId: number;
      round: number;
      toolName: string;
      summary: string;
      evidenceIds: string[];
    }
  | { type: 'delta'; runId: number; role: string; channel: CoachStreamChannel; text: string }
  | { type: 'phase_done'; runId: number; role: string; label: string; ms: number; tokens?: number }
  | {
      type: 'run_done';
      runId: number;
      period: CoachPeriod;
      rangeStart: string;
      scope?: CoachScope;
      status: CoachRunStatus;
      error?: string | null;
    };

export type CoachRuleMetric =
  | 'steps'
  | 'activeMinutes'
  | 'activeCaloriesKcal'
  | 'sleepMinutes'
  | 'sleepDeepMinutes'
  | 'sleepDeepPct'
  | 'sleepDebt7dMinutes'
  | 'bedtimeShifted'
  | 'restingHrBpm'
  | 'hrvMs'
  | 'readinessScore'
  | 'acwr'
  | 'trainingLoad'
  | 'effectiveSets'
  | 'climbingMinutes'
  | 'workoutStartHour'
  | 'workoutAvgRir'
  | 'workoutPrCount'
  | 'cardiacEfficiency'
  | 'intraSetRepDropPct'
  | 'intraSetRirDrop'
  | 'hasLoadWorkout'
  | 'hasPreWorkout'
  | 'hasAfternoonPreWorkout'
  | 'hasClimbing'
  | 'hasPullWorkout'
  | 'perceivedEnergy'
  | 'perceivedStress'
  | 'maxDiscomfortSeverity'
  | 'preSleepListeningMin'
  | 'preSleepMusicBpm'
  | 'preSleepMusicEnergy'
  | 'preSleepMusicArousal'
  | 'preSleepMusicLufs'
  | 'preSleepCalmShare'
  | 'preSleepSilenceBeforeMin'
  | 'workoutMusicBpm'
  | 'workoutMusicEnergy'
  | `tag:${string}`;

export interface CoachRulePredicateDTO {
  metric: CoachRuleMetric;
  op: '>' | '>=' | '<' | '<=' | 'eq';
  ref: 'value' | 'median' | 'goal' | 'median_plus' | 'median_minus' | 'goal_minus';
  value: number;
}

export interface CoachHypothesisRuleDTO {
  condition: CoachRulePredicateDTO;
  conditionWindowDays?: 1 | 2;
  filter?: CoachRulePredicateDTO;
  outcome: {
    metric: CoachRuleMetric;
    lagDays: 0 | 1 | 2 | 3;
    expectedDirection: 'up' | 'down';
  };
  minSamplesPerGroup?: number;
}

export interface CoachHypothesisEvalDTO {
  evaluatedAtIso: string;
  windowDays: number;
  nA: number;
  nB: number;
  medianA: number | null;
  medianB: number | null;
  meanA: number | null;
  meanB: number | null;
  delta: number | null;
  deltaPct: number | null;
  cliffsDelta: number | null;
  effectSizeLabel: 'despreciable' | 'pequeño' | 'medio' | 'grande' | 'insuficiente';
  temporalConsistency: number | null;
  verdict: 'open' | 'confirmed' | 'refuted' | 'inconclusive';
  summary: string;
}

export type CoachPlaybookStatus = 'active' | 'observing' | 'drifted' | 'archived';

export interface CoachPlaybookEntryDTO {
  id: number;
  slug: string;
  domain: string;
  title: string;
  summary: string;
  rule: CoachHypothesisRuleDTO | null;
  stats: CoachHypothesisEvalDTO | null;
  recentEval: CoachHypothesisEvalDTO | null;
  confidence: 'alta' | 'media' | 'baja';
  status: CoachPlaybookStatus;
  hypothesisId: number | null;
  driftNote: string | null;
  createdAt: number;
  updatedAt: number;
}

export type CoachEmbeddingDocType = 'week_episode' | 'workout_note' | 'body_note' | 'liked_run';

export interface CoachChatThreadDTO {
  id: number;
  title: string;
  contextPeriod: CoachPeriod | null;
  contextRangeStart: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CoachChatMessageDTO {
  id: number;
  threadId: number;
  role: 'user' | 'assistant';
  content: string;
  toolCalls: Array<{
    name: string;
    args: Record<string, unknown>;
    summary?: string;
  }>;
  evidenceRefs: string[];
  model: string | null;
  ms: number | null;
  createdAt: number;
}

export interface CoachChatThreadDetailDTO {
  thread: CoachChatThreadDTO;
  messages: CoachChatMessageDTO[];
  evidenceCatalog: CoachEvidenceCatalogDTO | null;
}

export type CoachChatStreamEventDTO =
  | { type: 'tool_call'; round: number; toolName: string; args: Record<string, unknown> }
  | { type: 'tool_result'; round: number; toolName: string; summary: string; evidenceIds: string[] }
  | { type: 'delta'; channel: 'thinking' | 'output'; text: string }
  | {
      type: 'done';
      message: CoachChatMessageDTO;
      thread: CoachChatThreadDTO;
      evidenceCatalog: CoachEvidenceCatalogDTO | null;
    }
  | { type: 'error'; error: string };
