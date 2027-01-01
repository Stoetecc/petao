import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  BackupValidationError,
  MAX_RESTORE_UPLOAD_BYTES,
  type BackupService,
} from '../services/backup.js';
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
  timeZone?: string,
  onRestored?: () => void
): Hono {
  const app = new Hono();

  app.get('/', async (c) => {
    return c.json({ items: await backups.listBackups() });
  });

  app.post('/', async (c) => {
    const created = await backups.createBackup(10);
    return c.json(created, 201);
  });

  app.post(
    '/restore',
    bodyLimit({
      maxSize: MAX_RESTORE_UPLOAD_BYTES,
      onError: (c) =>
        c.json({ error: 'El archivo de backup excede el tamaño máximo permitido (64 MB)' }, 413),
    }),
    async (c) => {
      try {
        const contentType = (c.req.header('content-type') ?? '').toLowerCase();
        let buffer: Buffer;
        let label = 'upload.db';
        if (contentType.includes('multipart/form-data')) {
          const form = await c.req.formData();
          const file = form.get('file');
          if (!file || typeof file === 'string') {
            return c.json({ error: 'Adjunta un archivo SQLite (.db) en el campo "file"' }, 400);
          }
          label = file.name || label;
          buffer = Buffer.from(await file.arrayBuffer());
        } else {
          buffer = Buffer.from(await c.req.arrayBuffer());
        }
        const result = await backups.restoreFromBuffer(buffer, label);
        onRestored?.();
        return c.json(result);
      } catch (err) {
        const status = err instanceof BackupValidationError ? 400 : 500;
        return c.json(
          { error: err instanceof Error ? err.message : 'No se pudo restaurar el backup' },
          status
        );
      }
    }
  );

  app.post('/:filename/restore', async (c) => {
    const filename = c.req.param('filename');
    try {
      const result = await backups.restoreFromBackupFile(filename);
      onRestored?.();
      return c.json(result);
    } catch (err) {
      const status =
        err instanceof BackupValidationError
          ? err.message === 'Backup no encontrado'
            ? 404
            : 400
          : 500;
      return c.json(
        { error: err instanceof Error ? err.message : 'No se pudo restaurar el backup' },
        status
      );
    }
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
