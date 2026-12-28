import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  DEFAULT_COACH_VIEW_AUTONOMIC_METRIC,
  DEFAULT_COACH_VIEW_ENERGY_BAR,
  DEFAULT_COACH_VIEW_LOAD_METRIC,
  DEFAULT_COACH_VIEW_MONTH_CALENDAR_OPEN,
  DEFAULT_COACH_VIEW_PERIOD,
  DEFAULT_COACH_VIEW_PRESET,
  DEFAULT_COACH_VIEW_TREND_WINDOW,
} from '../src/server/services/settings.js';
import {
  DEFAULT_COACH_VIEW_PREFS,
  parseCoachViewPrefs,
} from '../src/client/lib/coach-view-prefs.js';
import type { SettingsDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createCoachPrefsTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-coach-view-prefs-'));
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

describe('coach-view-prefs helpers', () => {
  it('parseCoachViewPrefs devuelve DEFAULT_COACH_VIEW_PREFS cuando la entrada es nula, vacía o malformada', () => {
    expect(parseCoachViewPrefs(null)).toEqual(DEFAULT_COACH_VIEW_PREFS);
    expect(parseCoachViewPrefs('')).toEqual(DEFAULT_COACH_VIEW_PREFS);
    expect(parseCoachViewPrefs('{invalid')).toEqual(DEFAULT_COACH_VIEW_PREFS);
    expect(parseCoachViewPrefs('null')).toEqual(DEFAULT_COACH_VIEW_PREFS);
  });

  it('parseCoachViewPrefs aplica fallback campo a campo ante valores parciales o inválidos', () => {
    const partial = parseCoachViewPrefs(
      JSON.stringify({
        period: 'week',
        activePreset: 'no_existe',
        trendWindow: '90d',
        autonomicMetric: 'rhr',
        loadMetric: 'bad',
        energyBar: 'activeCaloriesKcal',
        monthCalendarOpen: 'yes',
      })
    );
    expect(partial).toEqual({
      period: 'week',
      activePreset: DEFAULT_COACH_VIEW_PREFS.activePreset,
      trendWindow: '90d',
      autonomicMetric: 'rhr',
      loadMetric: DEFAULT_COACH_VIEW_PREFS.loadMetric,
      energyBar: 'activeCaloriesKcal',
      monthCalendarOpen: DEFAULT_COACH_VIEW_PREFS.monthCalendarOpen,
    });
  });

  it('parseCoachViewPrefs acepta todos los campos válidos', () => {
    const custom = {
      period: 'month',
      activePreset: 'synergies',
      trendWindow: '90d',
      autonomicMetric: 'rhr',
      loadMetric: 'activeMinutes',
      energyBar: 'activeCaloriesKcal',
      monthCalendarOpen: false,
    } as const;
    expect(parseCoachViewPrefs(JSON.stringify(custom))).toEqual(custom);
  });
});

describe('Persistencia de preferencias de vista de Coach IA en /api/settings', () => {
  it('GET /api/settings devuelve los 7 valores por defecto de Coach', async () => {
    const ctx = createCoachPrefsTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const res = await ctx.app.request('/api/settings', {
        headers: { Cookie: cookie },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as SettingsDTO;

      expect(body.coachViewPeriod).toBe(DEFAULT_COACH_VIEW_PERIOD);
      expect(body.coachViewPreset).toBe(DEFAULT_COACH_VIEW_PRESET);
      expect(body.coachViewTrendWindow).toBe(DEFAULT_COACH_VIEW_TREND_WINDOW);
      expect(body.coachViewAutonomicMetric).toBe(DEFAULT_COACH_VIEW_AUTONOMIC_METRIC);
      expect(body.coachViewLoadMetric).toBe(DEFAULT_COACH_VIEW_LOAD_METRIC);
      expect(body.coachViewEnergyBar).toBe(DEFAULT_COACH_VIEW_ENERGY_BAR);
      expect(body.coachViewMonthCalendarOpen).toBe(DEFAULT_COACH_VIEW_MONTH_CALENDAR_OPEN);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('PUT /api/settings persiste los 7 campos, soporta actualizaciones parciales y alterna el calendario', async () => {
    const ctx = createCoachPrefsTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const putAllRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          coachViewPeriod: 'month',
          coachViewPreset: 'body_energy',
          coachViewTrendWindow: '90d',
          coachViewAutonomicMetric: 'rhr',
          coachViewLoadMetric: 'activeMinutes',
          coachViewEnergyBar: 'activeCaloriesKcal',
          coachViewMonthCalendarOpen: false,
        }),
      });
      expect(putAllRes.status).toBe(200);
      const updated = (await putAllRes.json()) as SettingsDTO;
      expect(updated.coachViewPeriod).toBe('month');
      expect(updated.coachViewPreset).toBe('body_energy');
      expect(updated.coachViewTrendWindow).toBe('90d');
      expect(updated.coachViewAutonomicMetric).toBe('rhr');
      expect(updated.coachViewLoadMetric).toBe('activeMinutes');
      expect(updated.coachViewEnergyBar).toBe('activeCaloriesKcal');
      expect(updated.coachViewMonthCalendarOpen).toBe(false);

      // Actualización parcial: cambiar solo el preset no debe pisar los demás
      const partialRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          coachViewPreset: 'sleep_autonomic',
        }),
      });
      expect(partialRes.status).toBe(200);
      const partial = (await partialRes.json()) as SettingsDTO;
      expect(partial.coachViewPeriod).toBe('month');
      expect(partial.coachViewPreset).toBe('sleep_autonomic');
      expect(partial.coachViewTrendWindow).toBe('90d');
      expect(partial.coachViewAutonomicMetric).toBe('rhr');
      expect(partial.coachViewLoadMetric).toBe('activeMinutes');
      expect(partial.coachViewEnergyBar).toBe('activeCaloriesKcal');
      expect(partial.coachViewMonthCalendarOpen).toBe(false);

      // Alternar calendario mensual de vuelta a true
      const toggleCalRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          coachViewMonthCalendarOpen: true,
        }),
      });
      expect(toggleCalRes.status).toBe(200);
      const toggled = (await toggleCalRes.json()) as SettingsDTO;
      expect(toggled.coachViewMonthCalendarOpen).toBe(true);

      // Verificar lectura persistida con GET
      const getRes = await ctx.app.request('/api/settings', {
        headers: { Cookie: cookie },
      });
      expect(getRes.status).toBe(200);
      const finalSettings = (await getRes.json()) as SettingsDTO;
      expect(finalSettings.coachViewPeriod).toBe('month');
      expect(finalSettings.coachViewPreset).toBe('sleep_autonomic');
      expect(finalSettings.coachViewTrendWindow).toBe('90d');
      expect(finalSettings.coachViewAutonomicMetric).toBe('rhr');
      expect(finalSettings.coachViewLoadMetric).toBe('activeMinutes');
      expect(finalSettings.coachViewEnergyBar).toBe('activeCaloriesKcal');
      expect(finalSettings.coachViewMonthCalendarOpen).toBe(true);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('PUT /api/settings rechaza valores inválidos con HTTP 400', async () => {
    const ctx = createCoachPrefsTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const invalidPayloads = [
        { coachViewPeriod: 'year' },
        { coachViewPreset: 'overview' },
        { coachViewTrendWindow: '14d' },
        { coachViewAutonomicMetric: 'spo2' },
        { coachViewLoadMetric: 'volume' },
        { coachViewEnergyBar: 'bmr' },
        { coachViewMonthCalendarOpen: 'yes' },
      ];

      for (const payload of invalidPayloads) {
        const res = await ctx.app.request('/api/settings', {
          method: 'PUT',
          headers,
          body: JSON.stringify(payload),
        });
        expect(res.status).toBe(400);
      }
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });
});
