import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { isValidIsoCalendarDate } from '../../shared/body-metrics.js';
import { normalizeAppLocale, type AppLocale } from '../../shared/i18n.js';
import { getTodayIsoMadrid, nowUnix } from '../utils/time.js';
import { parseQueryInt, zJsonValidator } from '../utils/validation.js';
import {
  coachPeriodSchema,
  coachPlaybookStatusSchema,
  coachRunKindSchema,
  coachScopeSchema,
  coachTrendWindowSchema,
  createCoachChatThreadSchema,
  externalCoachTextSchema,
  generateCoachSchema,
  generatePostWorkoutSchema,
  generatePreWorkoutSchema,
  isSafeHttpBaseUrl,
  rateCoachRunSchema,
  routineAdvisorRequestSchema,
  sendCoachChatMessageSchema,
  updateCoachHypothesisSchema,
  updatePlaybookStatusSchema,
} from '../../shared/schemas.js';
import type {
  CoachHypothesisStatus,
  CoachPeriod,
  CoachPlaybookStatus,
  CoachRunKind,
} from '../../shared/types.js';
import type { HealthCoachService } from '../services/health-coach/service.js';
import { LlmUnreachableError } from '../services/llm-client.js';

export function createHealthCoachRoutes(
  healthCoach: HealthCoachService,
  shutdownSignal?: AbortSignal
): Hono {
  const app = new Hono();
  const resolveLocaleHeader = (raw: string | undefined): AppLocale | undefined =>
    raw ? normalizeAppLocale(raw) ?? undefined : undefined;

  app.use('*', async (c, next) => {
    await next();
    const contentType = c.res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      c.header('Vary', 'X-Petao-Locale', { append: true });
    }
  });

  app.get('/status', async (c) => {
    const rawServer = c.req.query('server');
    const server = rawServer === 'primary' || rawServer === 'alt' ? rawServer : undefined;
    const baseUrl = c.req.query('baseUrl') || undefined;
    if (baseUrl && !isSafeHttpBaseUrl(baseUrl)) {
      return c.json({ error: 'URL base LLM inválida' }, 400);
    }
    const status = await healthCoach.getStatus({ server, baseUrl });
    return c.json(status);
  });

  app.get('/stream', (c) => {
    c.header('Cache-Control', 'no-cache, no-transform');
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(c, async (stream) => {
      if (shutdownSignal?.aborted) {
        return;
      }

      await stream.writeSSE({
        event: 'snapshot',
        data: JSON.stringify({ type: 'snapshot', state: healthCoach.getLiveState() }),
      });

      await new Promise<void>((resolve) => {
        let closed = false;
        let unsubscribe = () => {};
        let heartbeat: ReturnType<typeof setInterval> | null = null;

        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          unsubscribe();
          shutdownSignal?.removeEventListener('abort', cleanup);
          resolve();
        };

        unsubscribe = healthCoach.subscribeLive((ev) => {
          if (closed) return;
          void stream
            .writeSSE({
              event: ev.type,
              data: JSON.stringify(ev),
            })
            .catch(() => cleanup());
        });

        heartbeat = setInterval(() => {
          if (closed) return;
          void stream.writeSSE({ event: 'ping', data: '' }).catch(() => cleanup());
        }, 15_000);

        stream.onAbort(cleanup);
        if (shutdownSignal?.aborted) {
          cleanup();
        } else {
          shutdownSignal?.addEventListener('abort', cleanup, { once: true });
        }
      });
    });
  });

  app.get('/runs', (c) => {
    const rawPeriod = c.req.query('period');
    let period: CoachPeriod | undefined;
    if (rawPeriod) {
      const parsed = coachPeriodSchema.safeParse(rawPeriod);
      if (!parsed.success) {
        return c.json({ error: 'Periodo inválido' }, 400);
      }
      period = parsed.data;
    }

    const rangeStart = c.req.query('rangeStart') || undefined;
    if (rangeStart && !isValidIsoCalendarDate(rangeStart)) {
      return c.json({ error: 'Formato rangeStart YYYY-MM-DD inválido' }, 400);
    }
    const scope = c.req.query('scope') || undefined;
    const rawKind = c.req.query('kind');
    let kind: CoachRunKind | 'all' | undefined;
    if (rawKind) {
      if (rawKind === 'all') {
        kind = 'all';
      } else {
        const parsedKind = coachRunKindSchema.safeParse(rawKind);
        if (!parsedKind.success) {
          return c.json({ error: 'Tipo de ejecución inválido' }, 400);
        }
        kind = parsedKind.data;
      }
    }
    const primaryParam = c.req.query('primary');
    const primaryOnly =
      primaryParam === '1' || primaryParam === 'true'
        ? true
        : primaryParam === '0' || primaryParam === 'false'
          ? false
          : undefined;
    const limit = parseQueryInt(c.req.query('limit'), 30, 1, 200);

    return c.json({
      items: healthCoach.listRuns({ period, rangeStart, scope, kind, primaryOnly, limit }),
    });
  });

  app.get('/runs/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const run = healthCoach.getRun(
      id,
      undefined,
      resolveLocaleHeader(c.req.header('x-petao-locale'))
    );
    if (!run) {
      return c.json({ error: 'Resumen no encontrado' }, 404);
    }
    return c.json(run);
  });

  app.post('/generate', zJsonValidator(generateCoachSchema), async (c) => {
    const body = c.req.valid('json');
    try {
      const run = await healthCoach.generate(body.period, body.rangeStart, {
        scope: body.scope,
        inputMode: body.inputMode,
        strategy: body.strategy,
        models: body.models,
        server: body.server,
        llmBaseUrl: body.llmBaseUrl,
        force: body.force,
        locale: resolveLocaleHeader(c.req.header('x-petao-locale')),
      });
      return c.json(run);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Error generando resumen' },
        400
      );
    }
  });

  app.post('/runs/:id/rating', zJsonValidator(rateCoachRunSchema), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const body = c.req.valid('json');
    const updated = healthCoach.rateRun(id, body.rating, body.note);
    if (!updated) {
      return c.json({ error: 'Resumen no encontrado' }, 404);
    }
    return c.json(updated);
  });

  app.put('/runs/:id/external', zJsonValidator(externalCoachTextSchema), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const body = c.req.valid('json');
    const updated = healthCoach.setExternalText(id, body.text);
    if (!updated) {
      return c.json({ error: 'Resumen no encontrado' }, 404);
    }
    return c.json(updated);
  });

  app.get('/analytics', async (c) => {
    const parsedPeriod = coachPeriodSchema.safeParse(c.req.query('period') ?? 'day');
    if (!parsedPeriod.success) {
      return c.json({ error: 'Periodo inválido' }, 400);
    }
    const rawStart = c.req.query('rangeStart');
    if (rawStart && !isValidIsoCalendarDate(rawStart)) {
      return c.json({ error: 'Formato rangeStart YYYY-MM-DD inválido' }, 400);
    }
    const parsedWindow = coachTrendWindowSchema.safeParse(c.req.query('window') ?? '30d');
    if (!parsedWindow.success) {
      return c.json({ error: 'Ventana inválida (usa 30d o 90d)' }, 400);
    }
    return c.json(
      await healthCoach.getAnalyticsAsync(
        parsedPeriod.data,
        rawStart || undefined,
        parsedWindow.data,
        resolveLocaleHeader(c.req.header('x-petao-locale'))
      )
    );
  });

  app.get('/input', (c) => {
    const parsedPeriod = coachPeriodSchema.safeParse(c.req.query('period') ?? 'day');
    if (!parsedPeriod.success) {
      return c.json({ error: 'Periodo inválido' }, 400);
    }
    const rawStart = c.req.query('rangeStart');
    if (rawStart && !isValidIsoCalendarDate(rawStart)) {
      return c.json({ error: 'Formato rangeStart YYYY-MM-DD inválido' }, 400);
    }
    const parsedScope = coachScopeSchema.safeParse(c.req.query('scope') ?? 'overview');
    if (!parsedScope.success) {
      return c.json({ error: 'Alcance (scope) inválido' }, 400);
    }
    const rawMode = c.req.query('mode') ?? 'digest';
    if (rawMode !== 'digest' && rawMode !== 'full') {
      return c.json({ error: 'Modo inválido (usa digest o full)' }, 400);
    }
    const built = healthCoach.buildLlmPayload(parsedPeriod.data, rawStart || undefined, {
      scope: parsedScope.data,
      inputMode: rawMode,
    });
    return c.json({ input: built.payload, inputHash: built.inputHash, scope: parsedScope.data, mode: rawMode });
  });

  app.get('/hypotheses', (c) => {
    const rawStatus = c.req.query('status');
    const validStatuses = new Set(['open', 'confirmed', 'refuted', 'expired']);
    if (rawStatus && !validStatuses.has(rawStatus)) {
      return c.json({ error: 'Estado inválido' }, 400);
    }
    const items = healthCoach.listHypotheses(
      rawStatus as CoachHypothesisStatus | undefined,
      resolveLocaleHeader(c.req.header('x-petao-locale')) ?? healthCoach.getConfiguredLocale()
    );
    return c.json({ items });
  });

  app.patch('/hypotheses/:id', zJsonValidator(updateCoachHypothesisSchema), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const body = c.req.valid('json');
    const updated = healthCoach.updateHypothesis(id, body.status, body.evidence);
    if (!updated) {
      return c.json({ error: 'Hipótesis no encontrada' }, 404);
    }
    return c.json(updated);
  });

  app.get('/playbook', (c) => {
    const rawStatus = c.req.query('status');
    const locale =
      resolveLocaleHeader(c.req.header('x-petao-locale')) ?? healthCoach.getConfiguredLocale();
    if (rawStatus) {
      const parsed = coachPlaybookStatusSchema.safeParse(rawStatus);
      if (!parsed.success) {
        return c.json({ error: 'Estado de playbook inválido' }, 400);
      }
      return c.json({ items: healthCoach.listPlaybook(parsed.data as CoachPlaybookStatus, locale) });
    }
    return c.json({ items: healthCoach.listPlaybook(undefined, locale) });
  });

  app.patch('/playbook/:id', zJsonValidator(updatePlaybookStatusSchema), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const body = c.req.valid('json');
    const updated = healthCoach.updatePlaybookEntry(id, body.status, body.driftNote);
    if (!updated) {
      return c.json({ error: 'Entrada de playbook no encontrada' }, 404);
    }
    return c.json(updated);
  });

  app.post('/scientist/run', async (c) => {
    const rawEnd = c.req.query('rangeEnd');
    if (rawEnd && !isValidIsoCalendarDate(rawEnd)) {
      return c.json({ error: 'Formato rangeEnd YYYY-MM-DD inválido' }, 400);
    }
    return c.json(await healthCoach.runScientistNowAsync(rawEnd || undefined));
  });

  app.post('/scientist/discover', async (c) => {
    const rawEnd = c.req.query('rangeEnd');
    if (rawEnd && !isValidIsoCalendarDate(rawEnd)) {
      return c.json({ error: 'Formato rangeEnd YYYY-MM-DD inválido' }, 400);
    }
    return c.json(await healthCoach.discoverAndEvaluateNowAsync(rawEnd || undefined));
  });

  app.get('/pre-workout', (c) => {
    const rawRoutine = c.req.query('routineId');
    let routineId: number | null = null;
    if (rawRoutine !== undefined && rawRoutine !== '') {
      const parsed = Number(rawRoutine);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return c.json({ error: 'routineId inválido' }, 400);
      }
      routineId = parsed;
    }

    const rawSessionKind = c.req.query('sessionKind');
    let sessionKind: 'strength' | 'indoor_climbing' | undefined;
    if (rawSessionKind !== undefined && rawSessionKind !== '') {
      if (rawSessionKind !== 'strength' && rawSessionKind !== 'indoor_climbing') {
        return c.json({ error: 'sessionKind inválido' }, 400);
      }
      sessionKind = rawSessionKind;
    }

    return c.json(
      healthCoach.getPreWorkoutBriefing(
        routineId,
        sessionKind,
        resolveLocaleHeader(c.req.header('x-petao-locale'))
      )
    );
  });

  app.post('/pre-workout/generate', zJsonValidator(generatePreWorkoutSchema), async (c) => {
    const body = c.req.valid('json');
    try {
      const briefing = await healthCoach.generatePreWorkoutBriefing({
        routineId: body.routineId ?? null,
        sessionKind: body.sessionKind,
        forceRefresh: body.forceRefresh,
        locale: resolveLocaleHeader(c.req.header('x-petao-locale')),
      });
      return c.json(briefing);
    } catch (err) {
      console.error('[HealthCoach] Error en POST /pre-workout/generate:', err);
      if (err instanceof LlmUnreachableError) {
        return c.json({ error: err.message }, 503);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Error generando briefing pre-entreno' },
        400
      );
    }
  });

  app.post('/pre-workout/dismiss-carryover', (c) => {
    const internal = healthCoach as unknown as {
      sqlite: Database.Database;
      timeZone?: string;
    };
    const todayIso = getTodayIsoMadrid(new Date(), internal.timeZone);
    const now = nowUnix();
    internal.sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run('coach.dismissed_carryover_date_iso', todayIso, now);
    return c.json({ ok: true, dismissedDateIso: todayIso });
  });

  app.post('/routine-advisor', zJsonValidator(routineAdvisorRequestSchema), async (c) => {
    const body = c.req.valid('json');
    try {
      const result = await healthCoach.adviseRoutineAdjustments({
        userGoal: body.userGoal,
        server: body.server,
        model: body.model,
        locale: resolveLocaleHeader(c.req.header('x-petao-locale')),
      });
      return c.json(result);
    } catch (err) {
      console.error('[HealthCoach] Error en POST /routine-advisor:', err);
      if (err instanceof LlmUnreachableError) {
        return c.json({ error: err.message }, 503);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Error generando sugerencias de rutina con IA' },
        400
      );
    }
  });

  app.get('/post-workout/:workoutId', (c) => {
    const workoutId = Number(c.req.param('workoutId'));
    if (!Number.isInteger(workoutId) || workoutId <= 0) {
      return c.json({ error: 'workoutId inválido' }, 400);
    }
    const debrief = healthCoach.getPostWorkoutDebrief(
      workoutId,
      resolveLocaleHeader(c.req.header('x-petao-locale'))
    );
    if (!debrief) {
      return c.json({ error: 'Entrenamiento no encontrado' }, 404);
    }
    return c.json(debrief);
  });

  app.post(
    '/post-workout/:workoutId/generate',
    zJsonValidator(generatePostWorkoutSchema),
    async (c) => {
      const workoutId = Number(c.req.param('workoutId'));
      if (!Number.isInteger(workoutId) || workoutId <= 0) {
        return c.json({ error: 'workoutId inválido' }, 400);
      }
      const body = c.req.valid('json');
      try {
        const debrief = await healthCoach.generatePostWorkoutDebrief(workoutId, {
          forceRefresh: body.forceRefresh,
          locale: resolveLocaleHeader(c.req.header('x-petao-locale')),
        });
        if (!debrief) {
          return c.json({ error: 'Entrenamiento no encontrado' }, 404);
        }
        return c.json(debrief);
      } catch (err) {
        console.error('[HealthCoach] Error en POST /post-workout/:workoutId/generate:', err);
        if (err instanceof LlmUnreachableError) {
          return c.json({ error: err.message }, 503);
        }
        return c.json(
          { error: err instanceof Error ? err.message : 'Error generando debrief post-entreno' },
          400
        );
      }
    }
  );

  app.get('/chat/threads', (c) => {
    return c.json({ items: healthCoach.listChatThreads() });
  });

  app.post('/chat/threads', zJsonValidator(createCoachChatThreadSchema), (c) => {
    const body = c.req.valid('json');
    const thread = healthCoach.createChatThread({
      title: body.title,
      contextPeriod: body.contextPeriod ?? null,
      contextRangeStart: body.contextRangeStart ?? null,
      locale: resolveLocaleHeader(c.req.header('x-petao-locale')),
    });
    return c.json(thread, 201);
  });

  app.get('/chat/threads/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const detail = healthCoach.getChatThread(
      id,
      resolveLocaleHeader(c.req.header('x-petao-locale'))
    );
    if (!detail) {
      return c.json({ error: 'Hilo de chat no encontrado' }, 404);
    }
    return c.json(detail);
  });

  app.delete('/chat/threads/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const deleted = healthCoach.deleteChatThread(id);
    if (!deleted) {
      return c.json({ error: 'Hilo de chat no encontrado' }, 404);
    }
    return c.json({ deleted: true });
  });

  app.post(
    '/chat/threads/:id/messages',
    zJsonValidator(sendCoachChatMessageSchema),
    async (c) => {
      const id = Number(c.req.param('id'));
      if (!Number.isInteger(id) || id <= 0) {
        return c.json({ error: 'ID inválido' }, 400);
      }
      if (!healthCoach.threadExists(id)) {
        return c.json({ error: 'Hilo de chat no encontrado' }, 404);
      }
      const body = c.req.valid('json');
      c.header('Cache-Control', 'no-cache, no-transform');
      c.header('X-Accel-Buffering', 'no');

      return streamSSE(c, async (stream) => {
        const abortController = new AbortController();
        const abortStream = () => {
          if (!abortController.signal.aborted) {
            abortController.abort();
          }
        };

        const reqSignal = c.req.raw.signal;
        stream.onAbort(abortStream);
        if (reqSignal?.aborted || shutdownSignal?.aborted) {
          abortStream();
        } else {
          reqSignal?.addEventListener('abort', abortStream, { once: true });
          shutdownSignal?.addEventListener('abort', abortStream, { once: true });
        }

        try {
          await healthCoach.sendChatMessageStream(
            id,
            body.content,
            async (ev) => {
              if (abortController.signal.aborted) return;
              await stream.writeSSE({
                event: ev.type,
                data: JSON.stringify(ev),
              });
            },
            abortController.signal,
            resolveLocaleHeader(c.req.header('x-petao-locale'))
          );
        } catch (err) {
          if (
            abortController.signal.aborted ||
            (err instanceof Error && err.name === 'AbortError')
          ) {
            return;
          }
          await stream.writeSSE({
            event: 'error',
            data: JSON.stringify({
              type: 'error',
              error: err instanceof Error ? err.message : 'Error en chat analítico',
            }),
          });
        } finally {
          reqSignal?.removeEventListener('abort', abortStream);
          shutdownSignal?.removeEventListener('abort', abortStream);
        }
      });
    }
  );

  return app;
}
