import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  DEFAULT_FITNESS_HEATMAP_YEAR,
  DEFAULT_FITNESS_ROUTINE_SORT_BY,
  DEFAULT_FITNESS_ROUTINE_SORT_DIRECTION,
} from '../src/server/services/settings.js';
import {
  parseHeatmapYear,
  serializeHeatmapYear,
} from '../src/client/lib/fitness-view-prefs.js';
import type { SettingsDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createPrefsTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-view-prefs-'));
  tempDirs.push(dir);
  return createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie');
  expect(cookie).toBeTruthy();
  return cookie!.split(';')[0]!;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('fitness-view-prefs helpers', () => {
  it('parseHeatmapYear acepta años válidos 2000..2100 y convierte 365d/vacíos/inválidos a null', () => {
    expect(parseHeatmapYear(null)).toBeNull();
    expect(parseHeatmapYear('')).toBeNull();
    expect(parseHeatmapYear('   ')).toBeNull();
    expect(parseHeatmapYear('365d')).toBeNull();
    expect(parseHeatmapYear('null')).toBeNull();
    expect(parseHeatmapYear('abc')).toBeNull();
    expect(parseHeatmapYear('1999')).toBeNull();
    expect(parseHeatmapYear('2101')).toBeNull();
    expect(parseHeatmapYear('2026')).toBe(2026);
    expect(parseHeatmapYear(' 2025 ')).toBe(2025);
  });

  it('serializeHeatmapYear serializa null como 365d y años como string', () => {
    expect(serializeHeatmapYear(null)).toBe('365d');
    expect(serializeHeatmapYear(2026)).toBe('2026');
  });
});

describe('Persistencia de preferencias de vista en /api/settings', () => {
  it('GET /api/settings devuelve los valores por defecto esperados', async () => {
    const ctx = createPrefsTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const res = await ctx.app.request('/api/settings', {
        headers: { Cookie: cookie },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as SettingsDTO;

      expect(body.fitnessRoutineSortBy).toBe(DEFAULT_FITNESS_ROUTINE_SORT_BY);
      expect(body.fitnessRoutineSortDirection).toBe(DEFAULT_FITNESS_ROUTINE_SORT_DIRECTION);
      expect(body.fitnessHeatmapYear).toBe(DEFAULT_FITNESS_HEATMAP_YEAR);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('PUT /api/settings persiste los campos de vista, soporta actualizaciones parciales y volver a null', async () => {
    const ctx = createPrefsTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const putAllRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          fitnessRoutineSortBy: 'lastPerformed',
          fitnessRoutineSortDirection: 'desc',
          fitnessHeatmapYear: 2026,
        }),
      });
      expect(putAllRes.status).toBe(200);
      const updated = (await putAllRes.json()) as SettingsDTO;
      expect(updated.fitnessRoutineSortBy).toBe('lastPerformed');
      expect(updated.fitnessRoutineSortDirection).toBe('desc');
      expect(updated.fitnessHeatmapYear).toBe(2026);

      // Actualización parcial: cambiar solo la dirección no debe pisar los otros campos
      const partialRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          fitnessRoutineSortDirection: 'asc',
        }),
      });
      expect(partialRes.status).toBe(200);
      const partial = (await partialRes.json()) as SettingsDTO;
      expect(partial.fitnessRoutineSortBy).toBe('lastPerformed');
      expect(partial.fitnessRoutineSortDirection).toBe('asc');
      expect(partial.fitnessHeatmapYear).toBe(2026);

      // Volver año a null (365d)
      const resetYearRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          fitnessHeatmapYear: null,
        }),
      });
      expect(resetYearRes.status).toBe(200);
      const resetYear = (await resetYearRes.json()) as SettingsDTO;
      expect(resetYear.fitnessHeatmapYear).toBeNull();

      // Verificar lectura persistida con GET
      const getRes = await ctx.app.request('/api/settings', {
        headers: { Cookie: cookie },
      });
      expect(getRes.status).toBe(200);
      const finalSettings = (await getRes.json()) as SettingsDTO;
      expect(finalSettings.fitnessRoutineSortBy).toBe('lastPerformed');
      expect(finalSettings.fitnessRoutineSortDirection).toBe('asc');
      expect(finalSettings.fitnessHeatmapYear).toBeNull();
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('PUT /api/settings rechaza valores inválidos con HTTP 400', async () => {
    const ctx = createPrefsTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const badSort = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ fitnessRoutineSortBy: 'invalid' }),
      });
      expect(badSort.status).toBe(400);

      const badDir = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ fitnessRoutineSortDirection: 'sideways' }),
      });
      expect(badDir.status).toBe(400);

      const badYear = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ fitnessHeatmapYear: 1990 }),
      });
      expect(badYear.status).toBe(400);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });
});
