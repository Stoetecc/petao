import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { parseQueryInt, zJsonValidator } from '../utils/validation.js';
import {
  applyRoutinePatchSchema,
  createExerciseSchema,
  createExercisesFromLibrarySchema,
  createRoutineSchema,
  createWorkoutSchema,
  healthDayEntrySchema,
  routineAuditPresetSchema,
  updateExerciseSchema,
  updateRoutineSchema,
  updateWorkoutSchema,
  upsertBodyMetricSchema,
} from '../../shared/schemas.js';
import { NotFoundError, type FitnessService } from '../services/fitness.js';
import {
  MAX_TRACK_IMPORT_BYTES,
  TrackImportError,
} from '../services/fitness/track-import.js';
import type { LiveWorkoutService } from '../services/fitness/live-workout.js';
import type { FitnessBannerService } from '../services/fitness-banner.js';
import type { GoogleHealthService } from '../services/google-health.js';
import type { PerimeterReminderService } from '../services/perimeter-reminder.js';
import type { SettingsService } from '../services/settings.js';
import type { TrazaMusicService } from '../services/traza-music.js';
import type { HevyService } from '../services/hevy.js';
import { nowUnix } from '../utils/time.js';
import { resolveRequestLocale } from '../utils/locale.js';
import { buildWorkoutGpxXml, buildWorkoutTcxXml } from '../utils/workout-telemetry.js';

export function createFitnessRoutes(
  fitness: FitnessService,
  googleHealth?: GoogleHealthService,
  banner?: FitnessBannerService,
  settings?: SettingsService,
  perimeterReminder?: PerimeterReminderService,
  trazaMusic?: TrazaMusicService,
  hevy?: HevyService,
  liveWorkout?: LiveWorkoutService
): Hono {
  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    const contentType = c.res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      c.header('Vary', 'X-Petao-Locale', { append: true });
    }
  });

  app.get('/overview', (c) => {
    const yearParam = c.req.query('year');
    const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : null;
    return c.json(fitness.getOverview(year));
  });

  app.get('/health-telemetry', (c) => {
    const yearParam = c.req.query('year');
    const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : null;
    const daysParam = Number(c.req.query('days') ?? 90);
    const windowDays =
      daysParam === 14 || daysParam === 30 || daysParam === 90 || daysParam === 365
        ? daysParam
        : 90;
    const s = settings?.getPublicSettings();
    return c.json(
      fitness.getHealthTelemetry({
        year,
        windowDays,
        sleepGoalMinutes: s?.coachGoalSleepMinutes ?? 450,
        stepsWeeklyGoal: s?.coachGoalStepsWeekly ?? 70_000,
        birthDateIso: s?.profileBirthDate ?? null,
        locale: resolveRequestLocale(c.req.header('x-petao-locale'), settings),
      })
    );
  });

  app.get('/body-telemetry', (c) => {
    const s = settings?.getPublicSettings();
    return c.json(
      fitness.getBodyTelemetry(
        {
          birthDate: s?.profileBirthDate ?? null,
          sex: s?.profileSex ?? null,
          heightCm: s?.profileHeightCm ?? null,
          goalWeightKg: s?.coachGoalWeightKg ?? null,
          perimeterReminder: perimeterReminder?.getStatus(),
        },
        { locale: resolveRequestLocale(c.req.header('x-petao-locale'), settings) }
      )
    );
  });

  app.get('/cardio-overview', (c) => {
    const rawWindow = c.req.query('window');
    const window =
      rawWindow === '30d' || rawWindow === '90d' || rawWindow === '365d' || rawWindow === 'all'
        ? rawWindow
        : '90d';
    return c.json(
      fitness.getCardioOverview(
        window,
        resolveRequestLocale(c.req.header('x-petao-locale'), settings)
      )
    );
  });

  if (banner) {
    app.get('/banner', (c) => {
      return c.json(
        banner.getBanner(
          undefined,
          resolveRequestLocale(c.req.header('x-petao-locale'), settings)
        )
      );
    });
  }

  // Exercises
  app.get('/exercises', (c) => {
    const includeArchived = c.req.query('archived') === '1';
    return c.json({ items: fitness.listExercises(includeArchived) });
  });

  app.post('/exercises', zJsonValidator(createExerciseSchema), (c) => {
    try {
      const item = fitness.createExercise(c.req.valid('json'));
      return c.json(item, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Error al crear ejercicio' }, 400);
    }
  });

  app.post('/exercises/from-library', zJsonValidator(createExercisesFromLibrarySchema), (c) => {
    try {
      return c.json(
        fitness.createExercisesFromLibrary(
          c.req.valid('json').slugs,
          resolveRequestLocale(c.req.header('x-petao-locale'), settings)
        ),
        201
      );
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Error al importar ejercicios de la biblioteca' },
        400
      );
    }
  });

  app.patch('/exercises/:id', zJsonValidator(updateExerciseSchema), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      return c.json(fitness.updateExercise(id, c.req.valid('json')));
    } catch (err) {
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json({ error: err instanceof Error ? err.message : 'Error al actualizar ejercicio' }, status);
    }
  });

  app.delete('/exercises/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    if (!fitness.deleteExercise(id)) {
      return c.json({ error: 'Ejercicio no encontrado' }, 404);
    }
    return c.json({ ok: true });
  });

  app.get('/exercises/:id/history', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const eqParam = c.req.query('equipment');
    const equipment = eqParam && eqParam.trim() ? eqParam.trim() : undefined;
    return c.json({ items: fitness.getExerciseHistory(id, equipment) });
  });

  // Routines
  app.get('/routines', (c) => {
    const includeArchived = c.req.query('archived') === '1';
    return c.json({ items: fitness.listRoutines(includeArchived) });
  });

  app.post('/routines', zJsonValidator(createRoutineSchema), (c) => {
    try {
      const item = fitness.createRoutine(c.req.valid('json'));
      return c.json(item, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Error al crear rutina' }, 400);
    }
  });

  app.patch('/routines/:id', zJsonValidator(updateRoutineSchema), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      return c.json(fitness.updateRoutine(id, c.req.valid('json')));
    } catch (err) {
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json({ error: err instanceof Error ? err.message : 'Error al actualizar rutina' }, status);
    }
  });

  app.delete('/routines/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    if (!fitness.deleteRoutine(id)) {
      return c.json({ error: 'Rutina no encontrada' }, 404);
    }
    settings?.invalidateCache();
    return c.json({ ok: true });
  });

  app.get('/routine-audit', (c) => {
    const s = settings?.getPublicSettings();
    const queryPreset = routineAuditPresetSchema.safeParse(c.req.query('preset'));
    const preset = queryPreset.success
      ? queryPreset.data
      : (s?.fitnessRoutineAuditPreset ?? 'essential');
    return c.json(
      fitness.getRoutineAudit(
        s?.fitnessWeeklyWorkoutGoal ?? 4,
        preset,
        s?.fitnessAuditIgnoredSubgroups ?? [],
        resolveRequestLocale(c.req.header('x-petao-locale'), settings)
      )
    );
  });

  app.post('/routines/:id/apply-patch', zJsonValidator(applyRoutinePatchSchema), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      return c.json(fitness.applyRoutinePatch(id, c.req.valid('json')));
    } catch (err) {
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json(
        { error: err instanceof Error ? err.message : 'Error al aplicar cambio en rutina' },
        status
      );
    }
  });

  // Workouts
  app.get('/workouts', (c) => {
    const limit = parseQueryInt(c.req.query('limit'), 30, 1, 200);
    const offset = parseQueryInt(c.req.query('offset'), 0, 0, 100_000);
    const yearParam = c.req.query('year');
    const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : null;
    return c.json({ items: fitness.listWorkouts({ limit, offset, year }) });
  });

  app.get('/workouts/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      return c.json(fitness.getWorkoutById(id));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'No encontrado' }, 404);
    }
  });

  app.get('/workouts/:id/soundtrack', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      const workout = fitness.getWorkoutById(id);
      if (!trazaMusic) {
        const end =
          workout.finishedAt !== null && workout.finishedAt >= workout.startedAt
            ? workout.finishedAt
            : workout.startedAt + Math.max(1, workout.durationMinutes) * 60;
        return c.json({
          workoutId: workout.id,
          configured: false,
          available: false,
          fromCache: false,
          sourceError: null,
          window: {
            from: workout.startedAt,
            to: end,
            durationSec: Math.max(0, end - workout.startedAt),
            isPointQuery: false,
          },
          summary: null,
          items: [],
          moments: [],
        });
      }
      const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
      const soundtrack = await trazaMusic.getWorkoutSoundtrack(workout, { refresh });
      return c.json(soundtrack);
    } catch (err) {
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json({ error: err instanceof Error ? err.message : 'No encontrado' }, status);
    }
  });

  app.get('/workouts/:id/telemetry', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    if (!googleHealth) {
      return c.json({ error: 'Integración con Google Health no disponible' }, 400);
    }
    try {
      const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
      const telemetry = await googleHealth.getOrSyncWorkoutTelemetry(id, { refresh });
      return c.json(telemetry);
    } catch (err) {
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json(
        { error: err instanceof Error ? err.message : 'No se pudo obtener la telemetría' },
        status
      );
    }
  });

  app.get('/workouts/:id/gpx', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    if (!googleHealth) {
      return c.json({ error: 'Integración con Google Health no disponible' }, 400);
    }
    try {
      const workout = fitness.getWorkoutById(id);
      const telemetry = await googleHealth.getOrSyncWorkoutTelemetry(id);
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
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json(
        { error: err instanceof Error ? err.message : 'No se pudo exportar GPX' },
        status
      );
    }
  });

  app.get('/workouts/:id/tcx', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    if (!googleHealth) {
      return c.json({ error: 'Integración con Google Health no disponible' }, 400);
    }
    try {
      const workout = fitness.getWorkoutById(id);
      const telemetry = await googleHealth.getOrSyncWorkoutTelemetry(id);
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
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json(
        { error: err instanceof Error ? err.message : 'No se pudo exportar TCX' },
        status
      );
    }
  });

  app.post(
    '/workouts/import-track',
    bodyLimit({
      maxSize: MAX_TRACK_IMPORT_BYTES,
      onError: (c) =>
        c.json({ error: 'El archivo GPX/TCX excede el tamaño máximo permitido (16 MB)' }, 413),
    }),
    async (c) => {
      try {
        const contentType = (c.req.header('content-type') ?? '').toLowerCase();
        let filename: string | undefined;
        let content = '';
        if (contentType.includes('multipart/form-data')) {
          const form = await c.req.formData();
          const file = form.get('file');
          if (!file || typeof file === 'string') {
            return c.json({ error: 'Adjunta un archivo .gpx o .tcx en el campo "file"' }, 400);
          }
          filename = file.name || undefined;
          content = await file.text();
        } else {
          const body = (await c.req.json()) as { filename?: unknown; content?: unknown };
          filename = typeof body.filename === 'string' ? body.filename : undefined;
          content = typeof body.content === 'string' ? body.content : '';
        }
        const s = settings?.getPublicSettings();
        const result = fitness.importTrack(
          { filename, content },
          s?.profileBirthDate ?? null
        );
        return c.json(result, result.duplicate ? 200 : 201);
      } catch (err) {
        const status = err instanceof TrackImportError ? 400 : 500;
        return c.json(
          { error: err instanceof Error ? err.message : 'No se pudo importar la ruta' },
          status
        );
      }
    }
  );

  app.post('/workouts', zJsonValidator(createWorkoutSchema), (c) => {
    try {
      const payload = c.req.valid('json');
      const item = fitness.createWorkout(payload);
      liveWorkout?.clearIfMatchesClientRequestId(payload.clientRequestId, 'web');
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
      return c.json({ error: err instanceof Error ? err.message : 'Error al guardar entreno' }, 400);
    }
  });

  app.patch('/workouts/:id', zJsonValidator(updateWorkoutSchema), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    try {
      const updated = fitness.updateWorkout(id, c.req.valid('json'));
      if (
        hevy &&
        !hevy.isWorkoutAlreadySynced(id) &&
        (hevy.isAutoSyncEnabled() || hevy.hasWorkoutSyncRecord(id))
      ) {
        hevy.evaluateOrEnqueueWorkoutSync(id);
        return c.json(fitness.getWorkoutById(id));
      }
      return c.json(updated);
    } catch (err) {
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json({ error: err instanceof Error ? err.message : 'Error al actualizar entreno' }, status);
    }
  });

  app.post('/workouts/:id/hevy-sync', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    if (!hevy) {
      return c.json({ error: 'Integración con Hevy no disponible' }, 400);
    }
    try {
      const forceNewPost = !hevy.isWorkoutSyncInFlight(id);
      const sync = await hevy.syncWorkout(id, { forceNewPost });
      if (sync === null) {
        return c.json(
          { error: 'Esta sesión no tiene series ni rutas completadas para subir a Hevy' },
          400
        );
      }
      const workout = fitness.getWorkoutById(id);
      return c.json({ ok: true, sync, workout });
    } catch (err) {
      const status = err instanceof NotFoundError ? 404 : 400;
      return c.json({ error: err instanceof Error ? err.message : 'Error al subir a Hevy' }, status);
    }
  });

  app.delete('/workouts/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    const hadHevySync = Boolean(hevy?.getSyncedHevyWorkoutId(id));
    if (!fitness.deleteWorkout(id)) {
      return c.json({ error: 'Entrenamiento no encontrado' }, 404);
    }
    return c.json({ ok: true, hadHevySync });
  });

  // Body Metrics
  app.get('/body-metrics', (c) => {
    const limit = parseQueryInt(c.req.query('limit'), 180, 1, 1000);
    return c.json({ items: fitness.listBodyMetrics(limit) });
  });

  app.post('/body-metrics', zJsonValidator(upsertBodyMetricSchema), (c) => {
    try {
      const item = fitness.upsertBodyMetric(c.req.valid('json'));
      return c.json(item, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Error al guardar métrica' }, 400);
    }
  });

  app.delete('/body-metrics/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID inválido' }, 400);
    }
    if (!fitness.deleteBodyMetric(id)) {
      return c.json({ error: 'Registro corporal no encontrado' }, 404);
    }
    return c.json({ ok: true });
  });

  // Health Daily Logs (manual overrides / deletion)
  if (googleHealth) {
    app.get('/health-logs', (c) => {
      const limit = parseQueryInt(c.req.query('limit'), 90, 1, 1000);
      return c.json({ items: googleHealth.listDailyLogs(limit) });
    });

    app.post('/health-logs', zJsonValidator(healthDayEntrySchema), (c) => {
      try {
        const item = googleHealth.upsertDailyLog(c.req.valid('json'), 'manual');
        return c.json(item, 201);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Error al guardar registro de salud' },
          400
        );
      }
    });

    app.delete('/health-logs/:id', (c) => {
      const id = Number(c.req.param('id'));
      if (!Number.isInteger(id) || id <= 0) {
        return c.json({ error: 'ID inválido' }, 400);
      }
      if (!googleHealth.deleteDailyLog(id)) {
        return c.json({ error: 'Registro diario no encontrado' }, 404);
      }
      return c.json({ ok: true });
    });
  }

  return app;
}
