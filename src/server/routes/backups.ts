import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import type { BackupService } from '../services/backup.js';
import {
  exportCsv,
  exportFullJson,
  isValidExportCsvScope,
} from '../services/export.js';
import type { SettingsService } from '../services/settings.js';
import { getTodayIsoMadrid } from '../utils/time.js';

export function createBackupRoutes(
  backups: BackupService,
  sqlite?: Database.Database,
  settings?: SettingsService,
  timeZone?: string
): Hono {
  const app = new Hono();

  app.get('/', async (c) => {
    return c.json({ items: await backups.listBackups() });
  });

  app.post('/', async (c) => {
    const created = await backups.createBackup(10);
    return c.json(created, 201);
  });

  app.get('/export', (c) => {
    if (!sqlite || !settings) {
      return c.json({ error: 'Exportación no disponible' }, 503);
    }
    const format = (c.req.query('format') ?? 'json').trim().toLowerCase();
    if (format === 'json') {
      const payload = exportFullJson(sqlite, settings, timeZone);
      const dateStr = payload.dateIso || getTodayIsoMadrid(new Date(), timeZone);
      const body = JSON.stringify(payload, null, 2);
      c.header('Content-Type', 'application/json; charset=utf-8');
      c.header('Content-Disposition', `attachment; filename="petao-export-${dateStr}.json"`);
      c.header('Cache-Control', 'no-store');
      return c.body(body);
    }
    if (format === 'csv') {
      const scope = (c.req.query('scope') ?? 'workouts').trim().toLowerCase();
      if (!isValidExportCsvScope(scope)) {
        return c.json(
          { error: 'Ámbito CSV inválido (usa workouts, body, health o checkins)' },
          400
        );
      }
      const { filenameDate, csv } = exportCsv(sqlite, settings, scope, timeZone);
      c.header('Content-Type', 'text/csv; charset=utf-8');
      c.header('Content-Disposition', `attachment; filename="petao-${scope}-${filenameDate}.csv"`);
      c.header('Cache-Control', 'no-store');
      return c.body(csv);
    }
    return c.json({ error: 'Formato inválido (usa json o csv)' }, 400);
  });

  app.get('/:filename', async (c) => {
    const filename = c.req.param('filename');
    const resolved = await backups.resolveBackupPath(filename);
    if (!resolved) {
      return c.json({ error: 'Backup no encontrado' }, 404);
    }
    const stat = await fs.promises.stat(resolved);
    const safeName = path.basename(resolved);
    c.header('Content-Type', 'application/octet-stream');
    c.header('Content-Disposition', `attachment; filename="${safeName}"`);
    c.header('Content-Length', String(stat.size));
    const webStream = Readable.toWeb(fs.createReadStream(resolved)) as unknown as ReadableStream;
    return c.body(webStream);
  });

  return app;
}
