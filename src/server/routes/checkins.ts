import { Hono } from 'hono';
import { isValidIsoCalendarDate } from '../../shared/body-metrics.js';
import {
  createDailyTagSchema,
  updateDailyTagSchema,
  upsertDailyCheckinSchema,
} from '../../shared/schemas.js';
import { DailyCheckinNotFoundError, type DailyCheckinService } from '../services/checkins.js';
import { parseQueryInt, zJsonValidator } from '../utils/validation.js';

export function createCheckinsRoutes(checkins: DailyCheckinService): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const days = parseQueryInt(c.req.query('days'), 60, 1, 366);
    const fromIso = c.req.query('from');
    const toIso = c.req.query('to');
    if (fromIso && !isValidIsoCalendarDate(fromIso)) {
      return c.json({ error: 'Parámetro from inválido (usa YYYY-MM-DD)' }, 400);
    }
    if (toIso && !isValidIsoCalendarDate(toIso)) {
      return c.json({ error: 'Parámetro to inválido (usa YYYY-MM-DD)' }, 400);
    }
    return c.json({
      todayIso: checkins.getTodayIso(),
      items: checkins.listCheckins({ fromIso, toIso, days }),
      tags: checkins.listTags(c.req.query('archived') === '1'),
    });
  });

  app.get('/tags', (c) => {
    const includeArchived = c.req.query('archived') === '1';
    return c.json({ items: checkins.listTags(includeArchived) });
  });

  app.post('/tags', zJsonValidator(createDailyTagSchema), (c) => {
    try {
      const created = checkins.createTag(c.req.valid('json'));
      return c.json(created, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'No se pudo crear la etiqueta' },
        400
      );
    }
  });

  app.patch('/tags/:slug', zJsonValidator(updateDailyTagSchema), (c) => {
    try {
      const updated = checkins.updateTag(c.req.param('slug'), c.req.valid('json'));
      return c.json(updated);
    } catch (err) {
      if (err instanceof DailyCheckinNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      return c.json(
        { error: err instanceof Error ? err.message : 'No se pudo actualizar la etiqueta' },
        400
      );
    }
  });

  app.get('/:dateIso', (c) => {
    const dateIso = c.req.param('dateIso');
    if (!isValidIsoCalendarDate(dateIso)) {
      return c.json({ error: 'Formato de fecha YYYY-MM-DD inválido' }, 400);
    }
    return c.json({ dateIso, checkin: checkins.getCheckin(dateIso) });
  });

  app.put('/:dateIso', zJsonValidator(upsertDailyCheckinSchema), (c) => {
    const dateIso = c.req.param('dateIso');
    if (!isValidIsoCalendarDate(dateIso)) {
      return c.json({ error: 'Formato de fecha YYYY-MM-DD inválido' }, 400);
    }
    try {
      const saved = checkins.upsertCheckin(dateIso, c.req.valid('json'));
      return c.json(saved);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'No se pudo guardar el check-in' },
        400
      );
    }
  });

  app.delete('/:dateIso', (c) => {
    const dateIso = c.req.param('dateIso');
    if (!isValidIsoCalendarDate(dateIso)) {
      return c.json({ error: 'Formato de fecha YYYY-MM-DD inválido' }, 400);
    }
    checkins.deleteCheckin(dateIso);
    return c.json({ ok: true });
  });

  return app;
}
