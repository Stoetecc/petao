import { z } from 'zod';
import { DEFAULT_DAILY_TAGS } from '../../../shared/checkins.js';
import { COACH_RULE_STATIC_METRICS, coachHypothesisRuleSchema } from '../../../shared/schemas.js';
import type { CoachOutputDTO } from '../../../shared/types.js';

export const coachOutputSchema: z.ZodType<CoachOutputDTO> = z.object({
  titular: z.string().min(1).max(240),
  resumen: z.string().min(1).max(1600),
  logros: z.array(
    z.object({
      texto: z.string().min(1).max(900),
      metricas: z.array(z.string().max(140)),
      evidenceRefs: z.array(z.string()).optional(),
    })
  ),
  alertas: z.array(
    z.object({
      texto: z.string().min(1).max(900),
      metricas: z.array(z.string().max(140)),
      evidenceRefs: z.array(z.string()).optional(),
    })
  ),
  comparativa: z.array(
    z.object({
      texto: z.string().min(1).max(900),
      metricas: z.array(z.string().max(140)),
      evidenceRefs: z.array(z.string()).optional(),
    })
  ),
  diagnostico_cruzado: z
    .array(
      z.object({
        texto: z.string().min(1).max(900),
        evidenceRefs: z.array(z.string()),
      })
    )
    .optional(),
  sugerencias: z.array(z.object({ texto: z.string().min(1).max(900) })).max(5),
  hipotesis_nuevas: z.array(
    z.object({ texto: z.string().min(1).max(600), metricas: z.array(z.string().max(140)) })
  ),
  hipotesis_revisadas: z.array(
    z.object({
      id: z.number().int(),
      estado: z.enum(['confirmada', 'refutada', 'sin_datos']),
      texto: z.string().min(1).max(600),
    })
  ),
  hipotesis_ejecutables: z
    .array(
      z.object({
        titulo: z.string().min(1).max(140),
        dominio: z.string().min(1).max(60),
        texto: z.string().min(1).max(400),
        metricas: z.array(z.string()),
        regla: coachHypothesisRuleSchema,
      })
    )
    .optional(),
});

const RULE_METRIC_JSON_ENUM = [
  ...COACH_RULE_STATIC_METRICS,
  ...DEFAULT_DAILY_TAGS.map((t) => `tag:${t.slug}`),
];

export const COACH_OUTPUT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'titular',
    'resumen',
    'logros',
    'alertas',
    'comparativa',
    'diagnostico_cruzado',
    'sugerencias',
    'hipotesis_nuevas',
    'hipotesis_revisadas',
    'hipotesis_ejecutables',
  ],
  properties: {
    titular: { type: 'string' },
    resumen: { type: 'string' },
    logros: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['texto', 'metricas', 'evidenceRefs'],
        properties: {
          texto: { type: 'string' },
          metricas: { type: 'array', items: { type: 'string' } },
          evidenceRefs: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    alertas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['texto', 'metricas', 'evidenceRefs'],
        properties: {
          texto: { type: 'string' },
          metricas: { type: 'array', items: { type: 'string' } },
          evidenceRefs: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    comparativa: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['texto', 'metricas', 'evidenceRefs'],
        properties: {
          texto: { type: 'string' },
          metricas: { type: 'array', items: { type: 'string' } },
          evidenceRefs: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    diagnostico_cruzado: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['texto', 'evidenceRefs'],
        properties: {
          texto: { type: 'string' },
          evidenceRefs: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    sugerencias: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['texto'],
        properties: {
          texto: { type: 'string' },
        },
      },
    },
    hipotesis_nuevas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['texto', 'metricas'],
        properties: {
          texto: { type: 'string' },
          metricas: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    hipotesis_revisadas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'estado', 'texto'],
        properties: {
          id: { type: 'integer' },
          estado: { type: 'string', enum: ['confirmada', 'refutada', 'sin_datos'] },
          texto: { type: 'string' },
        },
      },
    },
    hipotesis_ejecutables: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['titulo', 'dominio', 'texto', 'metricas', 'regla'],
        properties: {
          titulo: { type: 'string' },
          dominio: { type: 'string' },
          texto: { type: 'string' },
          metricas: { type: 'array', items: { type: 'string' } },
          regla: {
            type: 'object',
            additionalProperties: false,
            required: ['condition', 'outcome'],
            properties: {
              condition: {
                type: 'object',
                additionalProperties: false,
                required: ['metric', 'op', 'ref', 'value'],
                properties: {
                  metric: { type: 'string', enum: RULE_METRIC_JSON_ENUM },
                  op: { type: 'string', enum: ['>', '>=', '<', '<=', 'eq'] },
                  ref: {
                    type: 'string',
                    enum: ['value', 'median', 'goal', 'median_plus', 'median_minus', 'goal_minus'],
                  },
                  value: { type: 'number' },
                },
              },
              conditionWindowDays: { type: 'integer', enum: [1, 2] },
              outcome: {
                type: 'object',
                additionalProperties: false,
                required: ['metric', 'lagDays', 'expectedDirection'],
                properties: {
                  metric: { type: 'string', enum: RULE_METRIC_JSON_ENUM },
                  lagDays: { type: 'integer', enum: [0, 1, 2, 3] },
                  expectedDirection: { type: 'string', enum: ['up', 'down'] },
                },
              },
              minSamplesPerGroup: { type: 'integer' },
            },
          },
        },
      },
    },
  },
};
