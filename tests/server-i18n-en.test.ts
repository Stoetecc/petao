import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXERCISE_LIBRARY } from '../src/shared/exercise-library.js';
import { EXERCISE_LIBRARY_EN, getLocalizedLibraryExercise } from '../src/shared/exercise-library-en.js';
import {
  buildPerimeterDayMessage,
  buildPerimeterEveMessage,
  NtfyService,
} from '../src/server/services/ntfy.js';
import { createPetaoApp } from '../src/server/app.js';
import { localizePlaybookEntry } from '../src/server/services/health-coach/playbook-i18n.js';
import { tokenizeGlossaryText } from '../src/client/lib/glossary.js';

const SPANISH_DIACRITIC_RE = /[áéíóúÁÉÍÓÚñÑ¿¡]/;

describe('Server & shared full EN i18n parity', () => {
  const tempDirs: string[] = [];

  function makeTempApp() {
    const dir = mkdtempSync(join(tmpdir(), 'petao-i18n-en-'));
    tempDirs.push(dir);
    return createPetaoApp({
      configOverrides: {
        dbPath: join(dir, 'test.db'),
        initialPassword: 'test-password',
      },
    });
  }

  async function loginCookie(ctx: ReturnType<typeof makeTempApp>): Promise<string> {
    const res = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-password' }),
    });
    expect(res.status).toBe(200);
    return res.headers.get('set-cookie')!.split(';')[0]!;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('mantiene paridad 1:1 entre EXERCISE_LIBRARY y EXERCISE_LIBRARY_EN sin diacríticos españoles', () => {
    const slugsEs = EXERCISE_LIBRARY.map((e) => e.slug).sort();
    const slugsEn = Object.keys(EXERCISE_LIBRARY_EN).sort();
    expect(slugsEn).toEqual(slugsEs);

    for (const entry of EXERCISE_LIBRARY) {
      const en = EXERCISE_LIBRARY_EN[entry.slug];
      expect(en, `Falta traducción EN para ${entry.slug}`).toBeDefined();
      expect(en.name.trim().length).toBeGreaterThan(0);
      expect(en.cues.trim().length).toBeGreaterThan(0);
      expect(SPANISH_DIACRITIC_RE.test(en.name), `Diacrítico ES en name de ${entry.slug}: ${en.name}`).toBe(false);
      expect(SPANISH_DIACRITIC_RE.test(en.cues), `Diacrítico ES en cues de ${entry.slug}: ${en.cues}`).toBe(false);

      const localized = getLocalizedLibraryExercise(entry, 'en');
      expect(localized.name).toBe(en.name);
      expect(localized.cues).toBe(en.cues);
    }
  });

  it('emite Vary: X-Petao-Locale y responde en inglés en endpoints de Fitness y Coach IA', async () => {
    const ctx = makeTempApp();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { 'X-Petao-Locale': 'en', Cookie: cookie };
      const endpoints = [
        '/api/fitness/banner',
        '/api/fitness/body-telemetry',
        '/api/fitness/health-telemetry',
        '/api/fitness/cardio-overview',
        '/api/fitness/routine-audit',
        '/api/health-coach/analytics?period=week',
        '/api/health-coach/pre-workout',
        '/api/health-coach/playbook',
        '/api/health-coach/hypotheses',
      ];

      for (const path of endpoints) {
        const res = await ctx.app.request(path, { headers });
        expect(res.status, `${path} devolvió ${res.status}`).toBe(200);
        const vary = res.headers.get('Vary') ?? '';
        expect(vary, `${path} sin Vary: X-Petao-Locale`).toContain('X-Petao-Locale');
      }

      const sampleSlug = EXERCISE_LIBRARY[0].slug;
      const libRes = await ctx.app.request('/api/fitness/exercises/from-library', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ slugs: [sampleSlug] }),
      });
      expect(libRes.status).toBe(201);
      const libBody = (await libRes.json()) as {
        inserted: number;
        createdIds: number[];
        exercises: Array<{ id: number; name: string; notes: string | null }>;
      };
      expect(libBody.inserted).toBe(1);
      const createdEx = libBody.exercises.find((e) => e.id === libBody.createdIds[0]);
      expect(createdEx?.name).toBe(EXERCISE_LIBRARY_EN[sampleSlug].name);
      expect(createdEx?.notes).toBe(EXERCISE_LIBRARY_EN[sampleSlug].cues);

      const healthRes = await ctx.app.request('/api/fitness/health-telemetry', { headers });
      const healthBody = (await healthRes.json()) as {
        respiratoryRateUnit?: string;
        autonomicTitle?: string;
      };
      if (healthBody.respiratoryRateUnit) {
        expect(healthBody.respiratoryRateUnit).toBe('brpm');
      }
      if (healthBody.autonomicTitle) {
        expect(SPANISH_DIACRITIC_RE.test(healthBody.autonomicTitle)).toBe(false);
      }

      const preRes = await ctx.app.request('/api/health-coach/pre-workout', { headers });
      const preText = await preRes.text();
      expect(preText).not.toContain('Sin datos suficientes');
      expect(preText).not.toContain('Recomendación de hoy');
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('localiza mensajes de NtfyService en inglés (coach, perímetros y test)', async () => {
    const eveEn = buildPerimeterEveMessage({
      targetDateIso: '2026-04-13',
      intervalDays: 14,
      lastMeasuredDateIso: '2026-03-30',
      daysSinceLast: 14,
      locale: 'en',
      dateFormat: 'mm/dd/yyyy',
    });
    expect(eveEn).toContain('Tomorrow');
    expect(eveEn).toContain('perimeter');

    const dayEn = buildPerimeterDayMessage({
      targetDateIso: '2026-04-13',
      intervalDays: 14,
      lastMeasuredDateIso: '2026-03-30',
      daysSinceLast: 14,
      locale: 'en',
      dateFormat: 'mm/dd/yyyy',
    });
    expect(dayEn).toContain('Today');
    expect(dayEn).toContain('perimeter');

    const sent: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        sent.push({
          url: String(url),
          body: String(init?.body ?? ''),
          headers: (init?.headers ?? {}) as Record<string, string>,
        });
        return new Response('ok', { status: 200 });
      })
    );

    const settingsStub = {
      getInternal: () => ({
        locale: 'en' as const,
        dateFormat: 'mm/dd/yyyy' as const,
        ntfyEnabled: true,
        ntfyBaseUrl: 'https://ntfy.example.com',
        ntfyTopic: 'petao-test',
        ntfyToken: null,
        ntfyClickUrl: 'https://petao.example.com',
      }),
    };
    const svc = new NtfyService(settingsStub as never);

    const testRes = await svc.sendTestNotification({ kind: 'coach', locale: 'en' });
    expect(testRes.ok).toBe(true);
    expect(sent[0].body).toContain('Test notification from Petao AI Coach');

    const runSent = await svc.notifyCoachRunCompleted(
      {
        id: 42,
        period: 'day',
        edition: 'morning',
        rangeStart: '2026-04-12',
        rangeEnd: '2026-04-12',
        status: 'done',
        output: { titular: 'Solid sleep recovery', resumen: 'Great sleep night.', sugerencias: [] },
      } as never,
      { locale: 'en' }
    );
    expect(runSent).toBe(true);
    const runPayload = JSON.parse(sent[1].body) as {
      title: string;
      actions?: Array<{ label: string }>;
    };
    expect(runPayload.title).toContain('Morning AI Report');
    expect(runPayload.actions?.[0]?.label).toContain('Open');
  });

  it('traduce entradas del Playbook persistidas en español al leer en inglés', () => {
    const localized = localizePlaybookEntry(
      {
        id: 1,
        slug: 'acute-sleep-deficit-hrv',
        domain: 'sleep',
        status: 'confirmed',
        title: 'Déficit agudo de sueño reduce HRV',
        summary: 'Dormir menos de 60 min por debajo del objetivo reduce la HRV al despertar.',
        confidence: 'high',
        driftNote: null,
        ruleJson: null,
        statsJson: {
          r: -0.42,
          n: 30,
          direction: 'negative',
          pValue: 0.01,
        },
        createdAt: 1000,
        updatedAt: 1000,
      } as never,
      'en'
    );
    expect(localized.title).toBe('Acute sleep deficit lowers HRV');
    expect(SPANISH_DIACRITIC_RE.test(localized.title)).toBe(false);
  });

  it('detecta términos técnicos en inglés en tokenizeGlossaryText', () => {
    const sample =
      'Watch out for autonomic fatigue, sleep debt, cardiac drift, partial correlation, and a deload week.';
    const segments = tokenizeGlossaryText(sample);
    const terms = segments
      .filter((s): s is Extract<typeof s, { type: 'term' }> => s.type === 'term')
      .map((s) => s.termId);

    expect(terms).toContain('autonomic');
    expect(terms).toContain('sleep_debt');
    expect(terms).toContain('cardiac_drift');
    expect(terms).toContain('partial_correlation');
    expect(terms).toContain('deload');
  });
});
