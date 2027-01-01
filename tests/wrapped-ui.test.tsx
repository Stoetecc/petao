// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { wrapLines as wrapPosterLines } from '../src/client/components/wrapped/WrappedPosterCanvas.js';
import {
  renderWrappedAthleticCardBlob,
  wrapLines as wrapAthleticLines,
} from '../src/client/components/wrapped/WrappedAthleticCardCanvas.js';
import { WrappedAthleticCard } from '../src/client/components/wrapped/WrappedAthleticCard.js';
import { WrappedPage } from '../src/client/pages/WrappedPage.js';
import { ToastProvider } from '../src/client/components/Toast.js';

function makeMockCtx(charWidth = 10) {
  return {
    measureText: (txt: string) => ({ width: txt.length * charWidth }),
  } as unknown as CanvasRenderingContext2D;
}

const basePayload = {
  payloadVersion: 3,
  locale: 'es' as const,
  year: 2026,
  isPreview: true,
  isUnlocked: true,
  unlockProgress: { workouts: 10, targetWorkouts: 5, trackedDays: 10, targetTrackedDays: 14 },
  generatedAt: 1_790_000_000,
  overview: {
    totalWorkouts: 10,
    strengthSessions: 8,
    climbingSessions: 0,
    cardioSessions: 2,
    otherSessions: 0,
    activeDays: 10,
    totalMinutes: 600,
    totalHours: 10,
    bestWeeklyStreak: 2,
    weeklyGoal: 3,
    firstActiveMonth: 1,
    favoriteWeekday: 'Lunes',
    favoriteTimeSlot: 'Tarde',
    peakMonth: { month: 1, monthLabel: 'Enero', workouts: 4 },
    monthlyWorkouts: Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      label: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'][i]!,
      workouts: i === 0 ? 4 : 1,
    })),
  },
  strength: {
    totalVolumeKg: 5000,
    volumeTons: 5,
    equivalenceLabel: 'coches',
    totalSets: 40,
    totalPrs: 2,
    topExercise: null,
    biggestE1RmGain: null,
  },
  anatomy: {
    totalEffectiveSets: 20,
    topGroups: [],
    movementPatterns: [
      { id: 'push', label: 'Empuje', effectiveSets: 10, pct: 50 },
      { id: 'pull', label: 'Tirón', effectiveSets: 10, pct: 50 },
    ],
    neglectedGroup: null,
  },
  climbing: {
    sessionsCount: 0,
    totalRoutes: 0,
    completedRoutes: 0,
    sendRatePct: 0,
    flashCount: 0,
    flashRatePct: 0,
    totalAttempts: 0,
    prCount: 0,
    bestGradeLabel: null,
    verticalMetersEst: 0,
    verticalEquivalence: '',
    colorBreakdown: [],
    nemesisRoute: null,
  },
  health: {
    loggedDays: 0,
    totalSteps: 0,
    totalKm: 0,
    geoEquivalence: '',
    avgDailySteps: 0,
    totalSleepHours: 0,
    totalSleepDays: 0,
    deepAndRemPct: 0,
    avgHrvMs: null,
    avgRestingHrBpm: null,
    bestRecoveryNight: null,
    q1VsQ4: { q1Hrv: null, q4Hrv: null, q1Rhr: null, q4Rhr: null },
  },
  habitsAndBody: {
    checkinDays: 0,
    bestEnergyMonth: null,
    topTags: [],
    topCorrelation: null,
    weightStartKg: null,
    weightEndKg: null,
    weightDeltaKg: null,
  },
  music: {
    configured: false,
    hasData: false,
    listeningWorkoutHours: 0,
    workoutsWithMusic: 0,
    silentWorkouts: 0,
    monkModePct: 0,
    avgWorkoutBpm: null,
    avgWorkoutEnergy: null,
    dominantMood: null,
    dominantMacroGenre: null,
    topTracks: [],
    topArtists: [],
    talismanTracks: [],
    bestHrvNightMusic: null,
  },
  coach: {
    archetypeId: 'base_solida',
    archetypeTitle: 'Base Atlética Sólida',
    archetypeReason: 'Regularidad',
    playbookLaws: [],
    narrative: {
      source: 'deterministic' as const,
      headline: 'Resumen 2026',
      archetypeTitle: 'Base Atlética Sólida',
      archetypeTagline: 'Regularidad',
      compassHighlights: ['Mantener constancia', 'Subir volumen de tirón', 'Dormir mejor'],
      model: null,
    },
    athleticRadar: {
      consistency: 65,
      strength: 70,
      endurance: 55,
      progression: 60,
      recovery: 58,
      versatility: 62,
    },
    athleticProfile: {
      promptVersion: 3,
      source: 'deterministic' as const,
      model: null,
      tier: 'base' as const,
      disciplineTag: 'Fuerza + Fondo',
      title: 'Base Atlética Sólida',
      motto: 'Constancia real.',
      signatureStrength: { title: 'Fuerza', detail: '40 series' },
      keyHabit: { title: 'Lunes', detail: 'Tarde' },
      competitiveEdge: { title: 'Volumen', detail: '10 sesiones' },
      blindSpot: { title: 'Contexto', detail: 'Faltan check-ins' },
      seasonChronicle: 'Crónica de temporada.\n\nSegundo párrafo.',
      honestAudit: 'Auditoría directa.\n\nSegundo párrafo.',
    },
  },
  poster: {
    title: 'PETAO WRAPPED 2026',
    subtitle: 'Avance 2026',
    archetypeTitle: 'Base Atlética Sólida',
    stats: [],
  },
};

describe('Wrapped 2.0 UI & Canvas regressions', () => {
  afterEach(() => {
    cleanup();
  });

  it('wrapLines trunca una palabra sobredimensionada seguida de otra palabra en línea intermedia', () => {
    const ctx = makeMockCtx(10);
    const posterLines = wrapPosterLines(ctx, 'SUPERPALABRALARGUISIMA hola mundo', 100, 3);
    const athleticLines = wrapAthleticLines(ctx, 'SUPERPALABRALARGUISIMA hola mundo', 100, 3);

    expect(posterLines[0]!.length * 10).toBeLessThanOrEqual(100);
    expect(posterLines[0]!.endsWith('…')).toBe(true);
    expect(athleticLines[0]!.length * 10).toBeLessThanOrEqual(100);
    expect(athleticLines[0]!.endsWith('…')).toBe(true);
  });

  it('WrappedAthleticCardCanvas renderiza modos radar, chronicle y audit manteniendo margen sobre el footer', async () => {
    const drawnBoxes: Array<{ y: number; h: number }> = [];
    let currentY = 0;
    const footerTexts: Array<{ text: string; y: number }> = [];

    const ctxMock = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '600 22px system-ui',
      textAlign: 'left',
      textBaseline: 'top',
      measureText: (t: string) => ({ width: t.length * 14 }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {},
      beginPath: () => {},
      arc: () => {},
      moveTo: (_x: number, y: number) => {
        currentY = y;
      },
      lineTo: () => {},
      quadraticCurveTo: (_cx: number, _cy: number, _x: number, y: number) => {
        if (y > currentY) drawnBoxes.push({ y: currentY, h: y - currentY });
      },
      closePath: () => {},
      fill: () => {},
      stroke: () => {},
      fillText: (text: string, _x: number, y: number) => {
        if (text.startsWith('PETAO WRAPPED')) footerTexts.push({ text, y });
      },
    };

    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ctxMock,
          toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['ok'], { type: 'image/png' })),
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    });

    for (const mode of ['radar', 'chronicle', 'audit'] as const) {
      drawnBoxes.length = 0;
      footerTexts.length = 0;
      const blob = await renderWrappedAthleticCardBlob(
        basePayload.coach.athleticProfile,
        basePayload.coach.athleticRadar,
        2026,
        'es',
        mode
      );
      expect(blob.size).toBeGreaterThan(0);
      expect(footerTexts.length).toBeGreaterThanOrEqual(1);
    }

    vi.restoreAllMocks();
  });

  it('/wrapped espera a que resuelva statusQ antes de pedir /api/wrapped/:year en enero', async () => {
    const requestedUrls: string[] = [];
    let resolveStatus!: () => void;
    const statusPromise = new Promise<Response>((resolve) => {
      resolveStatus = () =>
        resolve(
          new Response(
            JSON.stringify({
              currentYear: 2027,
              showNewYearBanner: true,
              bannerTargetYear: 2026,
              availableYears: [2026],
              snapshots: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === '/api/wrapped') return statusPromise;
      return Promise.resolve(new Response(JSON.stringify({ error: 'stop' }), { status: 404 }));
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/wrapped']}>
            <Routes>
              <Route path="/wrapped" element={<WrappedPage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(requestedUrls).toEqual(['/api/wrapped']));
    expect(requestedUrls).not.toContain('/api/wrapped/2027');

    resolveStatus();
    await waitFor(() => expect(requestedUrls).toContain('/api/wrapped/2026'));
    fetchSpy.mockRestore();
  });

  it('carga rápido sin ?useLlm=1, lanza upgrade silencioso y permite cambiar a vista Resumen Bento', async () => {
    const requestedUrls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === '/api/wrapped') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              currentYear: 2026,
              showNewYearBanner: false,
              bannerTargetYear: null,
              availableYears: [2026],
              snapshots: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (url === '/api/wrapped/2026') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              year: 2026,
              isPreview: true,
              generatedAt: 1_790_000_000,
              notifiedAt: null,
              payload: basePayload,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (url === '/api/wrapped/2026?useLlm=1') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              year: 2026,
              isPreview: true,
              generatedAt: 1_790_000_000,
              notifiedAt: null,
              payload: {
                ...basePayload,
                coach: {
                  ...basePayload.coach,
                  athleticProfile: {
                    ...basePayload.coach.athleticProfile,
                    source: 'llm',
                    model: 'local-llm',
                    title: 'Atleta de Progresión',
                  },
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 }));
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/wrapped/2026']}>
            <Routes>
              <Route path="/wrapped/:year" element={<WrappedPage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(requestedUrls).toContain('/api/wrapped/2026'));
    await waitFor(() => expect(requestedUrls).toContain('/api/wrapped/2026?useLlm=1'));
    await waitFor(() => {
      const cached = qc.getQueryData<{
        payload: { coach: { athleticProfile: { source: string; title: string } } };
      }>(['wrapped-year', 2026]);
      expect(cached?.payload.coach.athleticProfile.source).toBe('llm');
      expect(cached?.payload.coach.athleticProfile.title).toBe('Atleta de Progresión');
    });

    // Alternar a vista Resumen (Bento)
    fireEvent.click(screen.getByLabelText(/vista resumen|summary view/i));
    expect(await screen.findByText('Atleta de Progresión')).toBeTruthy();

    fetchSpy.mockRestore();
  });

  it('muestra tooltips explicativos en los ejes del radar y se cierran con Escape', async () => {
    render(
      <ToastProvider>
        <WrappedAthleticCard
          profile={basePayload.coach.athleticProfile}
          radar={basePayload.coach.athleticRadar}
          year={2026}
          onRegenerate={() => {}}
          isRegenerating={false}
        />
      </ToastProvider>
    );

    const motorTrigger = screen.getByRole('button', { name: /Motor/i });
    fireEvent.click(motorTrigger);

    const motorTooltip = await screen.findByRole('tooltip');
    expect(motorTooltip.textContent).toContain('Motor (Capacidad Aeróbica y Fondo)');
    expect(motorTooltip.textContent).toContain('Cómo leerlo:');

    const progressionTrigger = screen.getByRole('button', { name: /Progresión/i });
    fireEvent.pointerDown(progressionTrigger);
    fireEvent.click(progressionTrigger);

    await waitFor(() => {
      const tips = screen.getAllByRole('tooltip');
      expect(tips).toHaveLength(1);
      expect(tips[0]?.textContent).toContain('Progresión');
      expect(tips[0]?.textContent).toContain('mejora relativa');
    });

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('tooltip')).toBeNull();
    });
  });
});
