import type Database from 'better-sqlite3';
import { isValidIsoCalendarDate } from '../../../../shared/body-metrics.js';
import {
  DEFAULT_TAG_BY_SLUG,
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
  isValidDiscomfortZoneId,
  normalizeTagSlug,
} from '../../../../shared/checkins.js';
import { STRENGTH_MUSCLE_GROUPS } from '../../../../shared/muscle-taxonomy.js';
import { COACH_RULE_STATIC_METRICS, coachHypothesisRuleSchema } from '../../../../shared/schemas.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachEvidenceItemDTO,
  CoachHypothesisRuleDTO,
  CoachRuleMetric,
  DailyMusicFeatures,
  DiscomfortZoneId,
  MuscleGroup,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import { classifyWorkoutActivity, computeEstimated1Rm } from '../../fitness.js';
import {
  computeIntraSetFatigue,
  type DayFeatureVector,
} from '../../analytics/correlations.js';
import {
  daysBetweenInclusive,
  mean,
  median,
  round1,
  round2,
  spearmanRho,
  type BodyMetricRow,
  type CoachGoals,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../../analytics/health-features.js';
import { partialSpearmanRho } from '../../analytics/synergies-v2.js';
import type { LlmToolDefinition } from '../../llm-client.js';
import type { EpisodeMemoryService } from '../memory.js';
import { sanitizeUntrustedPromptText } from '../prompts.js';
import { evaluateHypothesisRule, extractRuleMetricValue } from '../scientist.js';


export const RULE_METRIC_HINT = `Métrica estática (${COACH_RULE_STATIC_METRICS.join(', ')}) o etiqueta diaria en formato tag:<slug>`;

export function toBoundedInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export const INVESTIGATOR_TOOL_DEFINITIONS: LlmToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'query_conditioned_split',
      description:
        'Compara una métrica resultado entre días que cumplen una condición A y días que no la cumplen, con desfase opcional en días y filtro de contexto.',
      parameters: {
        type: 'object',
        properties: {
          conditionMetric: { type: 'string', description: RULE_METRIC_HINT },
          op: { type: 'string', enum: ['>', '>=', '<', '<=', 'eq'] },
          ref: {
            type: 'string',
            enum: ['value', 'median', 'goal', 'median_plus', 'median_minus', 'goal_minus'],
          },
          value: { type: 'number' },
          outcomeMetric: { type: 'string', enum: [...COACH_RULE_STATIC_METRICS] },
          lagDays: { type: 'integer', enum: [0, 1, 2, 3] },
          expectedDirection: { type: 'string', enum: ['up', 'down'] },
          conditionWindowDays: { type: 'integer', enum: [1, 2] },
          filterMetric: { type: 'string', description: RULE_METRIC_HINT },
          filterOp: { type: 'string', enum: ['>', '>=', '<', '<=', 'eq'] },
          filterValue: { type: 'number' },
        },
        required: ['conditionMetric', 'op', 'ref', 'value', 'outcomeMetric', 'lagDays'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_partial_correlation',
      description:
        'Calcula la correlación de Spearman bruta y parcial entre metricA y metricB (con lagDays) controlando por controlMetric para descartar confusores.',
      parameters: {
        type: 'object',
        properties: {
          metricA: { type: 'string', description: RULE_METRIC_HINT },
          metricB: { type: 'string', enum: [...COACH_RULE_STATIC_METRICS] },
          controlMetric: { type: 'string', description: RULE_METRIC_HINT },
          lagDays: { type: 'integer', enum: [0, 1, 2, 3] },
          windowDays: { type: 'integer' },
        },
        required: ['metricA', 'metricB', 'controlMetric'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_interaction_matrix',
      description:
        'Devuelve las matrices 2x2 de interacción (Carga × Sueño sobre HRV/RIR o Escalada 48h × Sueño sobre tirón).',
      parameters: {
        type: 'object',
        properties: {
          matrixId: {
            type: 'string',
            description:
              'ID opcional (load_x_sleep_to_hrv, load_x_sleep_to_rir, climbing_48h_x_sleep_pull_rir)',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_exercise_deep',
      description:
        'Inspecciona las últimas sesiones de un ejercicio concreto serie a serie (peso, reps, RIR, PRs, e1RM, fatiga intra-sesión y notas).',
      parameters: {
        type: 'object',
        properties: {
          exerciseName: { type: 'string', description: 'Nombre o subcadena del ejercicio' },
          limitSessions: { type: 'integer', description: 'Número máximo de sesiones (por defecto 6)' },
        },
        required: ['exerciseName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_muscle_volume_recovery',
      description:
        'Consulta volumen semanal directo + 0.5x secundario, curva MEV/MRV estimada y días desde el último estímulo por grupo muscular. Omite muscleGroup para obtener todos los grupos musculares de fuerza en una sola llamada.',
      parameters: {
        type: 'object',
        properties: {
          muscleGroup: {
            type: 'string',
            enum: [...STRENGTH_MUSCLE_GROUPS],
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_day_timeline',
      description:
        'Hace zoom día a día en una ventana alrededor de dateIso (±radiusDays) incluyendo sueño, horario, HRV, FC reposo, entrenamientos, notas y composición corporal.',
      parameters: {
        type: 'object',
        properties: {
          dateIso: { type: 'string', description: 'Fecha YYYY-MM-DD' },
          radiusDays: { type: 'integer', description: 'Días antes y después (1 a 3, defecto 2)' },
        },
        required: ['dateIso'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_similar_episodes',
      description:
        'Busca por similitud semántica (Nomic Embed) semanas históricas parecidas o notas de entreno/cuerpo relevantes para una consulta.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Descripción del patrón o situación a buscar' },
          limit: { type: 'integer', description: 'Máximo de resultados (1 a 5, defecto 3)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'test_hypothesis_rule',
      description:
        'Evalúa estadísticamente una regla de hipótesis candidata (veredicto, nA/nB, medianas, Cliff delta y consistencia temporal) antes de proponerla.',
      parameters: {
        type: 'object',
        properties: {
          rule: {
            type: 'object',
            description: 'Objeto CoachHypothesisRuleDTO completo',
          },
        },
        required: ['rule'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_climbing_sessions',
      description:
        'Devuelve el detalle de las sesiones recientes de escalada indoor: rutas hechas, niveles por color (Natural Climb) o grado manual, intentos, flash y grado máximo.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: 'Máximo de sesiones recientes (por defecto 8, máx 20)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_daily_checkins',
      description:
        'Consulta los micro check-ins diarios recientes: energía y estrés percibidos (1-5), frecuencia de etiquetas rápidas (ej. alcohol, cena_tardia, enfermo o personalizadas) y evolución de molestias articulares/musculares.',
      parameters: {
        type: 'object',
        properties: {
          days: { type: 'integer', description: 'Ventana en días (7 a 120, defecto 30)' },
          tag: { type: 'string', description: 'Slug opcional de etiqueta para filtrar días con esa etiqueta' },
          zone: { type: 'string', enum: [...DISCOMFORT_ZONE_IDS], description: 'Zona de molestia opcional' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_music_physiology',
      description:
        'Cruza la música escuchada (Traza / Last.fm + features acústicas) en las 2 h previas a dormir con HRV/FC reposo/sueño profundo, o durante los entrenamientos con RIR/PRs/eficiencia cardiaca.',
      parameters: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['pre_sleep', 'workouts'],
            description: 'pre_sleep analiza las 2h antes de dormir vs descanso; workouts analiza música entrenando vs rendimiento',
          },
          days: {
            type: 'integer',
            description: 'Ventana en días (14 a 180, defecto 60)',
          },
        },
        required: ['mode'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_cardio_and_gps_sessions',
      description:
        'Devuelve el detalle de caminatas, rutas senderistas, carreras y otras sesiones aeróbicas/GPS recientes: distancia, ritmo medio, desnivel +/-, pasos, cadencia, zonas de FC, FC máx., deriva cardíaca y zona geográfica.',
      parameters: {
        type: 'object',
        properties: {
          days: {
            type: 'integer',
            description: 'Ventana en días hacia atrás (7 a 180, defecto 60)',
          },
          limit: {
            type: 'integer',
            description: 'Máximo de sesiones a devolver (1 a 20, defecto 10)',
          },
          onlyWithGps: {
            type: 'boolean',
            description: 'Si es true, filtra solo sesiones con ruta GPS registrada',
          },
        },
      },
    },
  },
];

export interface InvestigatorToolboxContext {
  sqlite?: Database.Database;
  rangeEnd: string;
  goals: CoachGoals;
  analytics: CoachAnalyticsResponseDTO;
  dayMap: Map<string, DayFeatureVector>;
  dailyLogs: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  workouts: WorkoutLogRow[];
  tagLabels?: Record<string, string>;
  musicByDate?: Map<string, DailyMusicFeatures>;
  memory: EpisodeMemoryService;
  sessionEvidence: Map<string, CoachEvidenceItemDTO>;
}

export interface ToolExecutionResult {
  summary: string;
  data: unknown;
  evidenceIds: string[];
}

export interface ToolRuntimeContext {
  toolSeq: number;
  dailyByDate: Map<string, InvestigatorToolboxContext['dailyLogs'][number]>;
  bodyByDate: Map<string, InvestigatorToolboxContext['bodyMetrics'][number]>;
  registerEvidence: (item: CoachEvidenceItemDTO) => string;
}
