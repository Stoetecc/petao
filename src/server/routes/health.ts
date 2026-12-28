import crypto from 'node:crypto';
import { Hono } from 'hono';
import { zJsonValidator } from '../utils/validation.js';
import { createInMemoryRateLimiter, getClientIpKey } from '../utils/rate-limit.js';
import { healthWebhookPayloadSchema } from '../../shared/schemas.js';
import type { SettingsService } from '../services/settings.js';
import type { GoogleHealthService } from '../services/google-health.js';

function tokensMatch(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf-8');
  const b = Buffer.from(provided, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createHealthWebhookRoutes(
  settings: SettingsService,
  googleHealth: GoogleHealthService
): Hono {
  const app = new Hono();
  const trafficLimiter = createInMemoryRateLimiter({ windowMs: 60_000, maxRequests: 60 });
  const authFailLimiter = createInMemoryRateLimiter({ windowMs: 15 * 60_000, maxRequests: 15 });

  app.post('/', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const ipKey = getClientIpKey(c);

    const failCheck = authFailLimiter.check(ipKey);
    if (!failCheck.allowed) {
      c.header('Retry-After', String(failCheck.retryAfterSec));
      return c.json({ error: 'Demasiados intentos inválidos. Inténtalo más tarde.' }, 429);
    }

    const traffic = trafficLimiter.consume(ipKey);
    if (!traffic.allowed) {
      c.header('Retry-After', String(traffic.retryAfterSec));
      return c.json({ error: 'Demasiadas peticiones al webhook.' }, 429);
    }

    const expected = settings.getHealthWebhookToken();
    if (!expected) {
      return c.json({ error: 'Webhook de salud no configurado en Ajustes' }, 401);
    }

    const authHeader = c.req.header('authorization') ?? '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const xToken = (
      c.req.header('x-petao-token') ??
      c.req.header('x-traza-token') ??
      ''
    ).trim();
    const provided = bearer || xToken;

    if (!tokensMatch(expected, provided)) {
      authFailLimiter.consume(ipKey);
      return c.json({ error: 'Token de webhook inválido' }, 401);
    }

    authFailLimiter.reset(ipKey);

    if (!settings.getInternal().healthModuleEnabled) {
      return c.json({ error: 'El módulo de Salud está desactivado en Ajustes.' }, 409);
    }

    await next();
  }, zJsonValidator(healthWebhookPayloadSchema), (c) => {
    const payload = c.req.valid('json');
    if ('days' in payload || 'bodyMetrics' in payload) {
      const batch = payload as {
        days?: Parameters<GoogleHealthService['ingestWebhookBatch']>[0]['days'];
        bodyMetrics?: Parameters<GoogleHealthService['ingestWebhookBatch']>[0]['bodyMetrics'];
      };
      const res = googleHealth.ingestWebhookBatch({
        days: batch.days,
        bodyMetrics: batch.bodyMetrics,
      });
      return c.json({ ok: true, ...res });
    }
    const single = payload as Parameters<GoogleHealthService['upsertDailyLog']>[0];
    const saved = googleHealth.upsertDailyLog(single, 'webhook');
    return c.json({
      ok: true,
      daysProcessed: 1,
      bodyMetricsProcessed: single.weightKg != null || single.bodyFatPct != null ? 1 : 0,
      latest: saved,
    });
  });

  return app;
}

export function createHealthOAuthCallbackRoutes(googleHealth: GoogleHealthService): Hono {
  const app = new Hono();

  app.get('/oauth/callback', async (c) => {
    const error = c.req.query('error');
    if (error) {
      return c.redirect(`/settings?google_health_error=${encodeURIComponent(error)}`, 302);
    }

    const code = c.req.query('code');
    const state = c.req.query('state') ?? undefined;
    if (!code) {
      return c.redirect(
        `/settings?google_health_error=${encodeURIComponent('Falta el código de autorización')}`,
        302
      );
    }

    try {
      await googleHealth.exchangeCodeOrUrl(code, state);
      return c.redirect('/settings?google_health=connected', 302);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error vinculando Google Health';
      return c.redirect(`/settings?google_health_error=${encodeURIComponent(msg)}`, 302);
    }
  });

  return app;
}
