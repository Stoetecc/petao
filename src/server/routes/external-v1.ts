import crypto from 'node:crypto';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { isValidIsoCalendarDate } from '../../shared/body-metrics.js';
import {
  coachPeriodSchema,
  coachTrendWindowSchema,
  finishLiveWorkoutSchema,
  putLiveWorkoutSchema,
  startLiveWorkoutSchema,
} from '../../shared/schemas.js';
import type { ExternalSummaryDTO } from '../../shared/types.js';
import { SESSION_COOKIE_NAME, type AuthService } from '../auth/service.js';
import type { SettingsService } from '../services/settings.js';
import { NotFoundError, type FitnessService } from '../services/fitness.js';
import {
  LiveWorkoutValidationError,
  type LiveWorkoutService,
} from '../services/fitness/live-workout.js';
import type { GoogleHealthService } from '../services/google-health.js';
import type { HealthCoachService } from '../services/health-coach/service.js';
import type { TrazaMusicService } from '../services/traza-music.js';
import type { HevyService } from '../services/hevy.js';
import { getTodayIsoMadrid, nowUnix, shiftDateIso } from '../utils/time.js';
import { createInMemoryRateLimiter, getClientIpKey } from '../utils/rate-limit.js';
import { zJsonValidator } from '../utils/validation.js';
import { buildWorkoutGpxXml, buildWorkoutTcxXml } from '../utils/workout-telemetry.js';

function tokensMatch(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf-8');
  const b = Buffer.from(provided, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createExternalV1Routes(
  auth: AuthService,
  settings: SettingsService,
  fitness: FitnessService,
  googleHealth: GoogleHealthService,
  healthCoach: HealthCoachService,
  timeZone: string,
  liveWorkout?: LiveWorkoutService,
  trazaMusic?: TrazaMusicService,
  hevy?: HevyService
): Hono {
  const app = new Hono();
  const trafficLimiter = createInMemoryRateLimiter({ windowMs: 60_000, maxRequests: 240 });
  const authFailLimiter = createInMemoryRateLimiter({ windowMs: 15 * 60_000, maxRequests: 15 });

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
    if (auth.validateSession(cookieToken)) {
      await next();
      return;
    }

    const ipKey = getClientIpKey(c);
    const failCheck = authFailLimiter.check(ipKey);
    if (!failCheck.allowed) {
      c.header('Retry-After', String(failCheck.retryAfterSec));
      return c.json({ error: 'Demasiados intentos inválidos. Inténtalo más tarde.' }, 429);
    }

    const traffic = trafficLimiter.consume(ipKey);
    if (!traffic.allowed) {
      c.header('Retry-After', String(traffic.retryAfterSec));
      return c.json({ error: 'Demasiadas peticiones a la API externa.' }, 429);
    }

    const expected = settings.getExternalApiToken();
    const authHeader = c.req.header('authorization') ?? '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const xToken = (
      c.req.header('x-petao-token') ??
      c.req.header('x-api-key') ??
      ''
    ).trim();
    const provided = bearer || xToken;

    if (!expected || !tokensMatch(expected, provided)) {
      authFailLimiter.consume(ipKey);
      return c.json({ error: 'No autorizado' }, 401);
    }

    authFailLimiter.reset(ipKey);
    await next();
  });

  app.get('/summary', (c) => {
    const todayIso = getTodayIsoMadrid(new Date(), timeZone);
    const cfg = settings.getInternal();
    const { recentWorkouts, fitnessSummary } = fitness.getDashboardData();
    const emaSummary = fitness.getBodyEmaSummary(todayIso);
    const latestBodyMetric = fitness.listBodyMetrics(1)[0] ?? null;
    const healthToday = cfg.healthModuleEnabled ? googleHealth.getTodaySummary(todayIso) : null;

    const dto: ExternalSummaryDTO = {
      app: 'petao',
      todayIso,
      healthModuleEnabled: cfg.healthModuleEnabled,
      profile: {
        birthDate: cfg.profileBirthDate,
        sex: cfg.profileSex,
        heightCm: cfg.profileHeightCm,
      },
      latestBodyMetric,
      healthToday,
      fitnessSummary: {
        ...fitnessSummary,
        emaWeightKg: emaSummary.emaWeightKg,
        emaWeightDelta30dKg: emaSummary.emaWeightDelta30dKg,
      },
      recentWorkouts,
    };
    return c.json(dto);
  });

  app.get('/workouts', (c) => {
    const limitRaw = Number(c.req.query('limit') ?? 30);
    const offsetRaw = Number(c.req.query('offset') ?? 0);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 200) : 30;
    const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0;
    const from = c.req.query('from')?.trim() || undefined;
    const to = c.req.query('to')?.trim() || undefined;

    if ((from && !isValidIsoCalendarDate(from)) || (to && !isValidIsoCalendarDate(to))) {
      return c.json({ error: 'Formato de fecha YYYY-MM-DD inválido' }, 400);
    }

    if (from || to) {
      const items = fitness.listWorkouts({ limit, offset, from, to });
      const total = fitness.countWorkouts({ from, to });
      return c.json({
        items,
        total,
        limit,
        offset,
      });
    }

    const items = fitness.listWorkouts({ limit, offset });
    return c.json({ items, limit, offset });
  });

  app.get('/workouts/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      return c.json(fitness.getWorkoutById(id));
    } catch {
      return c.json({ error: 'Entrenamiento no encontrado' }, 404);
    }
  });

  app.get('/workouts/:id/telemetry', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      const telemetry = await googleHealth.getOrSyncWorkoutTelemetry(id, { refresh: false });
      return c.json(telemetry);
    } catch (err) {
      if (err instanceof NotFoundError) {
        return c.json({ error: 'Entrenamiento no encontrado' }, 404);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Error consultando telemetría' },
        500
      );
    }
  });

  app.get('/workouts/:id/gpx', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      const workout = fitness.getWorkoutById(id);
      const telemetry = await googleHealth.getOrSyncWorkoutTelemetry(id, { refresh: false });
      if (!telemetry.hasGpsTrack) {
        return c.json({ error: 'Esta sesión no dispone de ruta GPS exportable' }, 404);
      }
      const gpx = buildWorkoutGpxXml(workout, telemetry);
      c.header('Content-Type', 'application/gpx+xml; charset=utf-8');
      c.header(
        'Content-Disposition',
        `attachment; filename="petao-ruta-${workout.dateIso}-${workout.id}.gpx"`
      );
      return c.body(gpx);
    } catch (err) {
      if (err instanceof NotFoundError) {
        return c.json({ error: 'Entrenamiento no encontrado' }, 404);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Error exportando GPX' },
        500
      );
    }
  });

  app.get('/workouts/:id/tcx', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      const workout = fitness.getWorkoutById(id);
      const telemetry = await googleHealth.getOrSyncWorkoutTelemetry(id, { refresh: false });
      if (!telemetry.hasGpsTrack) {
        return c.json({ error: 'Esta sesión no dispone de ruta GPS exportable' }, 404);
      }
      const tcx = buildWorkoutTcxXml(workout, telemetry);
      c.header('Content-Type', 'application/vnd.garmin.tcx+xml; charset=utf-8');
      c.header(
        'Content-Disposition',
        `attachment; filename="petao-ruta-${workout.dateIso}-${workout.id}.tcx"`
      );
      return c.body(tcx);
    } catch (err) {
      if (err instanceof NotFoundError) {
        return c.json({ error: 'Entrenamiento no encontrado' }, 404);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'Error exportando TCX' },
        500
      );
    }
  });

  app.get('/health/daily', (c) => {
    const todayIso = getTodayIsoMadrid(new Date(), timeZone);
    const daysRaw = Number(c.req.query('days') ?? 30);
    const days = Number.isFinite(daysRaw) ? Math.min(Math.max(Math.trunc(daysRaw), 1), 3650) : 30;
    const from = c.req.query('from')?.trim() || shiftDateIso(todayIso, -(days - 1));
    const to = c.req.query('to')?.trim() || todayIso;

    if (!isValidIsoCalendarDate(from) || !isValidIsoCalendarDate(to)) {
      return c.json({ error: 'Formato de fecha YYYY-MM-DD inválido' }, 400);
    }

    const logs = settings.getInternal().healthModuleEnabled
      ? googleHealth.listDailyLogsByRange(from, to)
      : [];
    return c.json({ from, to, items: logs });
  });

  app.get('/body-metrics', (c) => {
    const limitRaw = Number(c.req.query('limit') ?? 90);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 1000) : 90;
    const cfg = settings.getInternal();
    return c.json({
      profile: {
        birthDate: cfg.profileBirthDate,
        sex: cfg.profileSex,
        heightCm: cfg.profileHeightCm,
      },
      items: fitness.listBodyMetrics(limit),
    });
  });

  app.get('/exercises', (c) => {
    const rawArchived = c.req.query('archived');
    const includeArchived = rawArchived === '1' || rawArchived === 'true';
    return c.json({ items: fitness.listExercises(includeArchived) });
  });

  app.get('/routines', (c) => {
    const rawArchived = c.req.query('archived');
    const includeArchived = rawArchived === '1' || rawArchived === 'true';
    return c.json({ items: fitness.listRoutines(includeArchived) });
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
      await healthCoach.getAnalyticsAsync(parsedPeriod.data, rawStart || undefined, parsedWindow.data)
    );
  });

  if (liveWorkout) {
    app.get('/live-workout', (c) => {
      const rawSince = c.req.query('sinceRevision');
      let sinceRevision: number | undefined;
      if (rawSince !== undefined && rawSince !== '') {
        const parsed = Number(rawSince);
        if (!Number.isInteger(parsed) || parsed < 0) {
          return c.json({ error: 'sinceRevision inválido' }, 400);
        }
        sinceRevision = parsed;
      }
      return c.json(liveWorkout.getState(sinceRevision));
    });

    app.put('/live-workout', zJsonValidator(putLiveWorkoutSchema), (c) => {
      const body = c.req.valid('json');
      try {
        return c.json(
          liveWorkout.putState({
            draft: body.draft,
            baseRevision: body.baseRevision,
            source: body.source,
            forceReplace: body.forceReplace,
            expectedClientRequestId: body.expectedClientRequestId ?? null,
          })
        );
      } catch (err) {
        const status = err instanceof LiveWorkoutValidationError ? 400 : 500;
        return c.json(
          { error: err instanceof Error ? err.message : 'Error sincronizando sesión activa' },
          status
        );
      }
    });

    app.post('/live-workout/start', zJsonValidator(startLiveWorkoutSchema), (c) => {
      const body = c.req.valid('json');
      try {
        return c.json(
          liveWorkout.startLiveWorkout({
            sessionKind: body.sessionKind,
            routineId: body.routineId ?? null,
            isDeload: body.isDeload,
            source: body.source,
          }),
          201
        );
      } catch (err) {
        const status = err instanceof LiveWorkoutValidationError ? 400 : 500;
        return c.json(
          { error: err instanceof Error ? err.message : 'Error iniciando sesión en vivo' },
          status
        );
      }
    });

    app.post('/live-workout/finish', zJsonValidator(finishLiveWorkoutSchema), (c) => {
      const body = c.req.valid('json');
      try {
        const input = liveWorkout.buildCreateWorkoutInput(
          body.draft,
          body.perceivedDifficulty
        );
        const item = fitness.createWorkout(input);
        liveWorkout.clearIfMatchesClientRequestId(input.clientRequestId, body.source);
        if (trazaMusic?.isConfigured()) {
          const effectiveEnd =
            item.finishedAt !== null && item.finishedAt >= item.startedAt
              ? item.finishedAt
              : item.startedAt + Math.max(1, item.durationMinutes) * 60;
          if (nowUnix() - effectiveEnd <= 21_600) {
            void trazaMusic.triggerSyncIfStale(90);
          }
        }
        if (hevy?.isAutoSyncEnabled()) {
          hevy.evaluateOrEnqueueWorkoutSync(item.id);
          return c.json(fitness.getWorkoutById(item.id), 201);
        }
        return c.json(item, 201);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Error al finalizar la sesión' },
          400
        );
      }
    });
  }

  return app;
}
