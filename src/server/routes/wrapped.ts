import { Hono } from 'hono';
import { z } from 'zod';
import { zJsonValidator } from '../utils/validation.js';
import {
  WrappedRerollUnavailableError,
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

export function createWrappedRoutes(wrapped: WrappedService): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    return c.json(wrapped.getStatus());
  });

  app.get('/:year', async (c) => {
    const year = parseYearParam(c.req.param('year'));
    if (year === null) {
      return c.json({ error: 'Año inválido (usa YYYY)' }, 400);
    }
    const useLlm = c.req.query('useLlm') === '1' || c.req.query('useLlm') === 'true';
    return c.json(await wrapped.getOrGenerateWrapped(year, { useLlm }));
  });

  app.post('/:year/generate', zJsonValidator(generateWrappedBodySchema), async (c) => {
    const year = parseYearParam(c.req.param('year'));
    if (year === null) {
      return c.json({ error: 'Año inválido (usa YYYY)' }, 400);
    }
    const body = c.req.valid('json');
    const useLlm = body?.useLlm ?? true;
    return c.json(await wrapped.generateWrapped(year, { force: true, useLlm }));
  });

  app.post('/:year/reroll-character', async (c) => {
    const year = parseYearParam(c.req.param('year'));
    if (year === null) {
      return c.json({ error: 'Año inválido (usa YYYY)' }, 400);
    }
    try {
      return c.json(await wrapped.rerollCharacterCard(year));
    } catch (err) {
      if (err instanceof WrappedRerollUnavailableError) {
        return c.json({ error: err.message }, 503);
      }
      throw err;
    }
  });

  return app;
}
