import { Hono } from 'hono';
import { zJsonValidator } from '../utils/validation.js';
import {
  createHevyCustomExerciseSchema,
  deleteHevyMappingSchema,
  exchangeGoogleHealthCodeSchema,
  testHevySchema,
  testNtfySchema,
  testTrazaMusicSchema,
  updateSettingsSchema,
  upsertHevyMappingsSchema,
} from '../../shared/schemas.js';
import type { SettingsService } from '../services/settings.js';
import type { GoogleHealthService } from '../services/google-health.js';
import type { NtfyService } from '../services/ntfy.js';
import type { TrazaMusicService } from '../services/traza-music.js';
import { HevyApiError, type HevyService } from '../services/hevy.js';
import type { LiveWorkoutService } from '../services/fitness/live-workout.js';

export function createSettingsRoutes(
  settings: SettingsService,
  googleHealth?: GoogleHealthService,
  ntfy?: NtfyService,
  trazaMusic?: TrazaMusicService,
  hevy?: HevyService,
  liveWorkout?: LiveWorkoutService
): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    return c.json(settings.getPublicSettings());
  });

  app.put('/', zJsonValidator(updateSettingsSchema), (c) => {
    const body = c.req.valid('json');
    return c.json(settings.update(body));
  });

  if (googleHealth) {
    app.post('/google-health/auth-url', (c) => {
      try {
        return c.json(googleHealth.createAuthorizationUrl());
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'No se pudo generar la URL OAuth' },
          400
        );
      }
    });

    app.post(
      '/google-health/exchange-code',
      zJsonValidator(exchangeGoogleHealthCodeSchema),
      async (c) => {
        try {
          const { codeOrUrl } = c.req.valid('json');
          await googleHealth.exchangeCodeOrUrl(codeOrUrl);
          return c.json({ ok: true, settings: settings.getPublicSettings() });
        } catch (err) {
          return c.json(
            {
              error:
                err instanceof Error ? err.message : 'Error intercambiando el código de Google',
            },
            400
          );
        }
      }
    );

    app.post('/google-health/disconnect', (c) => {
      return c.json({ ok: true, settings: settings.clearGoogleHealthTokens() });
    });
  }

  app.post('/health-webhook/rotate', (c) => {
    const res = settings.rotateHealthWebhookToken();
    return c.json({ ok: true, token: res.token, settings: res.settings });
  });

  app.post('/external-token/rotate', (c) => {
    const res = settings.rotateExternalApiToken();
    return c.json({ ok: true, token: res.token, settings: res.settings });
  });

  app.delete('/external-token', (c) => {
    return c.json({ ok: true, settings: settings.revokeExternalApiToken() });
  });

  if (liveWorkout) {
    app.post('/wear-pair', (c) => {
      const pairing = liveWorkout.issueWearPairingCode();
      return c.json({ ok: true, ...pairing, settings: settings.getPublicSettings() });
    });
  }

  if (ntfy) {
    app.post('/ntfy/test', zJsonValidator(testNtfySchema), async (c) => {
      const body = c.req.valid('json') ?? {};
      const savedBaseUrl = settings.getInternal().ntfyBaseUrl.trim().replace(/\/+$/, '');
      const requestedBaseUrl = body.ntfyBaseUrl?.trim().replace(/\/+$/, '');
      const baseUrlChanged = Boolean(requestedBaseUrl && requestedBaseUrl !== savedBaseUrl);
      const safeOverrides =
        baseUrlChanged && body.ntfyToken === undefined
          ? { ...body, ntfyToken: null }
          : body;
      try {
        const result = await ntfy.sendTestNotification(safeOverrides);
        return c.json(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Error enviando notificación ntfy';
        const status = message.startsWith('Error ntfy (HTTP') ? 502 : 400;
        return c.json({ error: message }, status);
      }
    });
  }

  if (trazaMusic) {
    app.post('/traza-music/test', zJsonValidator(testTrazaMusicSchema), async (c) => {
      const body = c.req.valid('json') ?? {};
      const savedBaseUrl = settings.getInternal().trazaMusicBaseUrl.trim().replace(/\/+$/, '');
      const requestedBaseUrl = body.trazaMusicBaseUrl?.trim().replace(/\/+$/, '');
      const baseUrlChanged = Boolean(requestedBaseUrl && requestedBaseUrl !== savedBaseUrl);
      const safeOverrides =
        baseUrlChanged && body.trazaMusicToken === undefined
          ? { ...body, trazaMusicToken: null }
          : body;
      try {
        const status = await trazaMusic.getStatus(safeOverrides);
        return c.json({ ok: true, status });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Error conectando con Traza Music';
        const statusCode = message.includes('HTTP ') ? 502 : 400;
        return c.json({ error: message }, statusCode);
      }
    });
  }

  if (hevy) {
    const handleHevyError = (err: unknown, fallback: string) => {
      if (err instanceof HevyApiError) {
        const status = err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 400;
        return { message: err.message, status: status as 400 | 401 | 403 | 404 | 429 | 502 | 504 };
      }
      return {
        message: err instanceof Error ? err.message : fallback,
        status: 400 as const,
      };
    };

    app.get('/hevy/status', (c) => {
      return c.json(hevy.getStatus());
    });

    app.post('/hevy/test', zJsonValidator(testHevySchema), async (c) => {
      const body = c.req.valid('json') ?? {};
      try {
        const status = await hevy.testAndSyncCatalog({ hevyApiKey: body.hevyApiKey });
        return c.json({ ok: true, status });
      } catch (err) {
        const mapped = handleHevyError(err, 'Error conectando con Hevy');
        return c.json({ error: mapped.message }, mapped.status);
      }
    });

    app.get('/hevy/mappings', (c) => {
      return c.json({ items: hevy.listMappingTargets() });
    });

    app.get('/hevy/templates', (c) => {
      const q = c.req.query('q') ?? undefined;
      const muscleGroup = c.req.query('muscleGroup') ?? undefined;
      return c.json({ items: hevy.listTemplates(q, muscleGroup) });
    });

    app.put('/hevy/mappings', zJsonValidator(upsertHevyMappingsSchema), async (c) => {
      try {
        const result = await hevy.upsertMappings(c.req.valid('json').items);
        return c.json({ ok: true, items: result.targets, retriedWorkouts: result.retriedWorkouts });
      } catch (err) {
        const mapped = handleHevyError(err, 'Error guardando correspondencias de Hevy');
        return c.json({ error: mapped.message }, mapped.status);
      }
    });

    app.delete('/hevy/mappings', zJsonValidator(deleteHevyMappingSchema), (c) => {
      const { exerciseId, equipmentKey } = c.req.valid('json');
      const items = hevy.deleteMapping(exerciseId, equipmentKey);
      return c.json({ ok: true, items });
    });

    app.post('/hevy/custom-exercise', zJsonValidator(createHevyCustomExerciseSchema), async (c) => {
      try {
        const result = await hevy.createCustomExerciseAndMap(c.req.valid('json'));
        return c.json({ ok: true, ...result }, 201);
      } catch (err) {
        const mapped = handleHevyError(err, 'Error creando ejercicio personalizado en Hevy');
        return c.json({ error: mapped.message }, mapped.status);
      }
    });

    app.post('/hevy/sync-routines', async (c) => {
      try {
        const summary = await hevy.syncRoutines();
        return c.json({ ok: true, summary });
      } catch (err) {
        const mapped = handleHevyError(err, 'Error sincronizando rutinas con Hevy');
        return c.json({ error: mapped.message }, mapped.status);
      }
    });
  }

  return app;
}
