import { Hono } from 'hono';
import { z } from 'zod';
import { zJsonValidator } from '../utils/validation.js';
import {
  WrappedProfileRegenUnavailableError,
  type WrappedService,
} from '../services/wrapped/service.js';

const generateWrappedBodySchema = z
  .object({
    useLlm: z.boolean().optional(),
  })
  .optional();

function parseYearParam(raw: string): number | null {
  if (!/^\d{4}$/.test(raw)) return null;
  const year = Number(raw);
  return year >= 2000 && year <= 2100 ? year : null;
}

function resolveLocaleHeader(raw: string | undefined): 'es' | 'en' {
  return raw?.trim().toLowerCase().startsWith('en') ? 'en' : 'es';
}

export function createWrappedRoutes(wrapped: WrappedService): Hono {
  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    const contentType = c.res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      c.header('Vary', 'X-Petao-Locale', { append: true });
    }
  });

  app.get('/', (c) => {
    return c.json(wrapped.getStatus());
  });

  app.get('/:year', async (c) => {
    const year = parseYearParam(c.req.param('year'));
    if (year === null) {
      return c.json({ error: 'Año inválido (usa YYYY)' }, 400);
    }
    const useLlm = c.req.query('useLlm') === '1' || c.req.query('useLlm') === 'true';
    const locale = resolveLocaleHeader(c.req.header('x-petao-locale'));
    return c.json(
      await wrapped.getOrGenerateWrapped(year, { useLlm, locale, priority: 'background' })
    );
  });

  app.post('/:year/generate', zJsonValidator(generateWrappedBodySchema), async (c) => {
    const year = parseYearParam(c.req.param('year'));
    if (year === null) {
      return c.json({ error: 'Año inválido (usa YYYY)' }, 400);
    }
    const body = c.req.valid('json');
    const useLlm = body?.useLlm ?? true;
    const locale = resolveLocaleHeader(c.req.header('x-petao-locale'));
    return c.json(
      await wrapped.generateWrapped(year, {
        force: true,
        useLlm,
        locale,
        priority: 'interactive',
      })
    );
  });

  const handleRegenProfile = async (c: {
    req: { param: (k: string) => string; header: (k: string) => string | undefined };
    json: (data: unknown, status?: number) => Response;
  }) => {
    const year = parseYearParam(c.req.param('year'));
    if (year === null) {
      return c.json({ error: 'Año inválido (usa YYYY)' }, 400);
    }
    const locale = resolveLocaleHeader(c.req.header('x-petao-locale'));
    try {
      return c.json(await wrapped.regenerateAthleticProfile(year, { locale }));
    } catch (err) {
      if (err instanceof WrappedProfileRegenUnavailableError) {
        return c.json({ error: err.message }, 503);
      }
      throw err;
    }
  };

  app.post('/:year/regenerate-profile', handleRegenProfile);
  app.post('/:year/reroll-character', handleRegenProfile);

  return app;
}
