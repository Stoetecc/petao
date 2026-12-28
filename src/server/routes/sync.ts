import { Hono } from 'hono';
import { triggerGoogleHealthSyncSchema } from '../../shared/schemas.js';
import type { SyncStateManager } from '../services/sync-state.js';
import type { SettingsService } from '../services/settings.js';
import type { GoogleHealthService } from '../services/google-health.js';

export function createSyncRoutes(
  syncState: SyncStateManager,
  settings: SettingsService,
  googleHealth?: GoogleHealthService
): Hono {
  const app = new Hono();

  app.get('/status', (c) => {
    return c.json(syncState.getStatus());
  });

  if (googleHealth) {
    app.post('/google-health', async (c) => {
      const cfg = settings.getInternal();
      if (!cfg.healthModuleEnabled) {
        return c.json({ error: 'El módulo de Salud está desactivado en Ajustes.' }, 409);
      }
      if (!cfg.googleHealthRefreshToken && !cfg.googleHealthAccessToken) {
        return c.json({ error: 'Vincula primero tu cuenta de Google Health en Ajustes' }, 400);
      }
      if (syncState.isRunning('google_health')) {
        return c.json(
          { started: false, message: 'Ya hay una sincronización de Google Health en curso' },
          409
        );
      }
      let days = 14;
      let mode: 'incremental' | 'since_last' | 'full' = 'incremental';
      let startDateIso: string | undefined;
      const rawText = await c.req.text();
      if (rawText.trim().length > 0) {
        let rawJson: unknown;
        try {
          rawJson = JSON.parse(rawText);
        } catch {
          return c.json({ error: 'JSON malformado en el cuerpo de la petición' }, 400);
        }
        const parsed = triggerGoogleHealthSyncSchema.safeParse(rawJson);
        if (!parsed.success) {
          return c.json(
            { error: parsed.error.issues[0]?.message ?? 'Parámetros de sincronización inválidos' },
            400
          );
        }
        days = parsed.data.days;
        mode = parsed.data.mode;
        startDateIso = parsed.data.startDateIso;
      }
      void googleHealth.syncGoogleHealth({ days, mode, startDateIso }).catch((err) => {
        console.error('[Sync] Google Health error:', err);
      });
      return c.json({ started: true });
    });
  }

  return app;
}
