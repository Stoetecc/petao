// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { ActiveClimbingWorkoutPanel } from '../src/client/components/fitness/sessions/ActiveClimbingWorkoutPanel.js';
import { ActiveStrengthWorkoutPanel } from '../src/client/components/fitness/sessions/ActiveStrengthWorkoutPanel.js';
import { DailyCheckinCard } from '../src/client/components/checkins/DailyCheckinCard.js';
import { Layout } from '../src/client/components/Layout.js';
import { SubgroupRoutineStudioSection } from '../src/client/components/fitness/routines/SubgroupRoutineStudioSection.js';
import { PreWorkoutBriefingCard } from '../src/client/components/health-coach/PreWorkoutBriefingCard.js';
import { SessionsPage } from '../src/client/pages/SessionsPage.js';
import { SettingsPage } from '../src/client/pages/SettingsPage.js';
import { ToastProvider } from '../src/client/components/Toast.js';
import {
  resetActiveWorkoutDraftStoreForTests,
  setActiveWorkoutDraft,
} from '../src/client/lib/active-workout-store.js';
import type { ActiveWorkoutDraft } from '../src/client/lib/active-workout.js';
import type {
  CoachPreWorkoutBriefingDTO,
  DailyCheckinListResponseDTO,
  FitnessExerciseDTO,
  FitnessRoutineAuditDTO,
  FitnessRoutineDTO,
  SettingsDTO,
} from '../src/shared/types.js';

beforeAll(() => {
  if (typeof HTMLDialogElement !== 'undefined') {
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
    } else {
      const origShowModal = HTMLDialogElement.prototype.showModal;
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        try {
          origShowModal.call(this);
        } catch {
          this.setAttribute('open', '');
        }
        if (!this.hasAttribute('open')) {
          this.setAttribute('open', '');
        }
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      };
    }
  }
  if (!window.matchMedia) {
    window.matchMedia = (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList;
  }
});

afterEach(() => {
  cleanup();
  resetActiveWorkoutDraftStoreForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
}

function renderWithProviders(ui: ReactNode, route = '/', qc = createQueryClient()) {
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[route]}>
          <ToastProvider>{ui}</ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

const mockSettings = {
  healthModuleEnabled: true,
  workoutCadenceTimerEnabled: true,
  timeZone: 'Europe/Madrid',
  googleHealthClientId: '',
  googleHealthRedirectUri: '',
  googleHealthConnected: false,
  trazaMusicEnabled: false,
  trazaMusicBaseUrl: '',
  cartoApiKey: '',
  coachEnabled: false,
  coachDiagnosticsMode: false,
  reverseGeocodeEnabled: false,
  llmBaseUrl: '',
  llmModel: '',
  llmBackupBaseUrl: '',
  llmBackupModel: '',
  ntfyEnabled: false,
  ntfyBaseUrl: '',
  ntfyTopic: '',
  hevyEnabled: false,
} as unknown as SettingsDTO;

const mockExercise: FitnessExerciseDTO = {
  id: 1,
  name: 'Press banca',
  muscleGroup: 'chest',
  secondaryMuscleGroups: [],
  primarySubgroups: [],
  secondarySubgroups: [],
  muscleSubgroup: null,
  equipment: 'barbell',
  loadMode: 'weight',
  loadUnit: null,
  loadOptions: [],
  defaultLoadLabel: null,
  isCustom: false,
  isArchived: false,
  notes: null,
  previousSession: null,
  bestEstimated1rmKg: null,
  bestWeightKg: null,
  byEquipment: [],
} as unknown as FitnessExerciseDTO;

function makeDraft(): ActiveWorkoutDraft {
  return {
    uid: 'draft-1',
    sessionKind: 'strength',
    routineId: null,
    name: 'Torso A',
    dateIso: '2026-12-21',
    startedAtMs: Date.now() - 60_000,
    durationMinutesInput: '45',
    notes: '',
    recordItemTimestamps: true,
    blocks: [
      {
        uid: 'block-1',
        exerciseId: 1,
        equipment: 'barbell',
        defaultReps: 8,
        notes: '',
        suggestedTarget: null,
        sets: [
          {
            uid: 'set-1',
            setType: 'normal',
            weightInput: '80',
            repsInput: '8',
            rirInput: '2',
            isCompleted: true,
            completedAt: Date.now() - 30_000,
            dirtyByUser: true,
          },
          {
            uid: 'set-2',
            setType: 'normal',
            weightInput: '82.5',
            repsInput: '6',
            rirInput: '1',
            isCompleted: false,
            completedAt: null,
            dirtyByUser: true,
          },
        ],
      },
    ],
  } as unknown as ActiveWorkoutDraft;
}

describe('UI critical flows (happy-dom)', () => {
  it('ActiveStrengthWorkoutPanel: pide confirmación al guardar con serie editada sin marcar, al borrar bloque con datos y actualiza toggle de cadencia', () => {
    const qc = createQueryClient();
    qc.setQueryData(['settings'], mockSettings);

    const onSave = vi.fn();
    const onChangeDraft = vi.fn();
    const draft = makeDraft();
    const exerciseMap = new Map<number, FitnessExerciseDTO>([[mockExercise.id, mockExercise]]);

    renderWithProviders(
      <ActiveStrengthWorkoutPanel
        draft={draft}
        exercises={[mockExercise]}
        exerciseMap={exerciseMap}
        isSaving={false}
        onChangeDraft={onChangeDraft}
        onAddExercise={vi.fn()}
        onOpenExerciseLibrary={vi.fn()}
        onRequestCreateExercise={vi.fn()}
        onSave={onSave}
      />,
      '/',
      qc
    );

    // 0. Lupa para buscar ejercicio en Google presente en el bloque de la sesión activa
    const searchLink = screen.getByRole('link', { name: /Buscar Press banca en Google/i }) as HTMLAnchorElement;
    expect(searchLink.href).toBe('https://www.google.com/search?q=Press%20banca%20ejercicio');
    expect(searchLink.target).toBe('_blank');

    // 1. Guardar con 1 serie completada y 1 serie editada sin marcar -> modal
    fireEvent.click(screen.getByRole('button', { name: /Finalizar y guardar entreno/i }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(/Tienes 1 serie editada sin marcar/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Guardar solo marcadas/i }));
    expect(onSave).toHaveBeenCalledTimes(1);

    // 2. Eliminar bloque con datos -> modal de confirmación
    fireEvent.click(screen.getByRole('button', { name: /Quitar Press banca de la sesión/i }));
    expect(screen.getByText(/¿Quitar ejercicio de la sesión\?/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Quitar ejercicio$/i }));
    expect(onChangeDraft).toHaveBeenCalledWith(expect.objectContaining({ blocks: [] }));

    // 3. Toggle atómico de cadencia -> recordItemTimestamps: false
    const cadenceCheckbox = screen.getByLabelText(/Guardar tiempos por serie/i) as HTMLInputElement;
    expect(cadenceCheckbox.checked).toBe(true);
    fireEvent.click(cadenceCheckbox);
    expect(onChangeDraft).toHaveBeenCalledWith(
      expect.objectContaining({ recordItemTimestamps: false })
    );
  });

  it('DailyCheckinCard: agrupa clics rápidos en tags con debounce sin perder selecciones', async () => {
    vi.useFakeTimers();

    const putPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PUT' && url.includes('/api/checkins/')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        putPayloads.push({ url, body });
        return new Response(
          JSON.stringify({
            dateIso: '2026-12-21',
            energyScore: body.energyScore ?? null,
            stressScore: body.stressScore ?? null,
            tags: body.tags ?? [],
            discomforts: body.discomforts ?? {},
            notes: body.notes ?? null,
            updatedAt: Date.now(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const qc = createQueryClient();
    const listData: DailyCheckinListResponseDTO = {
      todayIso: '2026-12-21',
      items: [],
      tags: [
        {
          slug: 'cafeina',
          label: 'Cafeína',
          category: 'nutrition_recovery',
          color: 'amber',
          isBuiltin: true,
          archived: false,
          sortOrder: 1,
        },
        {
          slug: 'creatina',
          label: 'Creatina',
          category: 'nutrition_recovery',
          color: 'emerald',
          isBuiltin: true,
          archived: false,
          sortOrder: 2,
        },
      ],
    };
    qc.setQueryData(['daily-checkins', 'active'], listData);
    qc.setQueryData(['daily-checkin-tags', 'active'], listData.tags);
    qc.setQueryData(['daily-checkin-day', '2026-12-21'], {
      dateIso: '2026-12-21',
      checkin: null,
    });

    renderWithProviders(
      <DailyCheckinCard selectedDateIso="2026-12-21" onChangeDateIso={vi.fn()} />,
      '/',
      qc
    );

    // Clic rápido consecutivo en dos etiquetas
    fireEvent.click(screen.getByRole('button', { name: /Cafeína/i }));
    fireEvent.click(screen.getByRole('button', { name: /Creatina/i }));

    // Antes de cumplir el debounce (450ms) no se ha disparado ningún PUT
    expect(putPayloads).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(500);

    expect(putPayloads).toHaveLength(1);
    expect(putPayloads[0]?.body.tags).toEqual(['cafeina', 'creatina']);
  });

  it('Layout: renderiza 5 pestañas fijas en barra móvil sin overflow-x-auto y muestra píldora flotante fuera de /', () => {
    const qc = createQueryClient();
    qc.setQueryData(['settings'], mockSettings);

    setActiveWorkoutDraft(makeDraft());

    renderWithProviders(<Layout username="demo" onLoggedOut={vi.fn()} />, '/health', qc);

    const mobileNav = screen.getByRole('navigation', { name: /Navegación principal/i });
    expect(mobileNav.className).not.toContain('overflow-x-auto');
    const mobileTabs = within(mobileNav).getAllByRole('link');
    expect(mobileTabs).toHaveLength(5);

    const pill = screen.getByRole('link', { name: /Torso A · Volver/i });
    expect(pill.getAttribute('href')).toBe('/');
  });

  it('SettingsPage: renderiza el botón Cerrar sesión accesible en móvil', async () => {
    const qc = createQueryClient();
    qc.setQueryData(['settings'], mockSettings);
    qc.setQueryData(['backups'], { items: [] });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    renderWithProviders(<SettingsPage />, '/settings', qc);

    await waitFor(() => {
      const logoutBtn = screen.getByRole('button', { name: /Cerrar sesión/i });
      expect(logoutBtn).toBeTruthy();
      expect(logoutBtn.className).not.toContain('hidden');
    });
  });

  it('SubgroupRoutineStudioSection: arranca colapsado por defecto y despliega Señales al abrir', async () => {
    const qc = createQueryClient();
    qc.setQueryData(['settings'], {
      ...mockSettings,
      fitnessRoutineAuditPreset: 'essential',
      fitnessAuditIgnoredSubgroups: [],
    });

    const mockAudit: FitnessRoutineAuditDTO = {
      windowDays: 28,
      anchorDateIso: '2026-12-21',
      preset: 'essential',
      ignoredSubgroups: [],
      weeklyWorkoutGoal: 4,
      maxRecommendedPatches: 4,
      climbingSessions28d: 0,
      strengthSessions28d: 8,
      totalSubgroups: 19,
      totalCatalogSubgroups: 31,
      catalogCoveredSubgroups: 19,
      catalogGapCount: 12,
      plannedCoveredSubgroups: 16,
      executedCoveredSubgroups: 12,
      synergyCoveredSubgroups: 1,
      untrainedSubgroupsCount: 3,
      catalogGaps: [],
      subgroups: [],
      routineProfiles: [],
      patches: [],
      evolutionSignals: [
        {
          id: 'sig-plateau-1',
          kind: 'exercise_plateau',
          severity: 'warn',
          routineId: 1,
          routineName: 'Torso A',
          exerciseId: 1,
          exerciseName: 'Press banca',
          subgroup: 'chest_mid',
          title: 'Posible estancamiento en Press banca',
          detail: '4 sesiones sin mejora de e1RM.',
          suggestedAction: 'Prueba variar el rango de repeticiones.',
        },
      ],
    };
    qc.setQueryData(['fitness-routine-audit', 'essential'], mockAudit);
    qc.setQueryData(['fitness-routine-audit', 'balanced'], mockAudit);

    renderWithProviders(<SubgroupRoutineStudioSection exercises={[]} />, '/routines', qc);

    const toggleBtn = await screen.findByRole('button', {
      name: /Revisión de rutinas y evolución/i,
    });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText(/1 señal de mejora/i)).toBeTruthy();
    expect(screen.queryByText(/Posible estancamiento en Press banca/i)).toBeNull();

    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(screen.getByText(/Posible estancamiento en Press banca/i)).toBeTruthy();
      expect(screen.getByRole('button', { name: /Señales \(1\)/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Cobertura y ajustes/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Huecos de catálogo/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Ocultar/i })).toBeTruthy();
    });
  });

  it('PreWorkoutBriefingCard: abre modal de vista previa de rutina con ejercicios, objetivos y link a Planificación', async () => {
    const qc = createQueryClient();
    qc.setQueryData(['settings'], mockSettings);

    const mockRoutine: FitnessRoutineDTO = {
      id: 4,
      name: '4.Pierna B + Antagonistas',
      description: 'Énfasis en cadena posterior y hombros.',
      color: '#f59e0b',
      sortOrder: 3,
      archived: false,
      lastPerformedDateIso: '2026-12-16',
      workoutCount: 8,
      createdAt: 1,
      updatedAt: 1,
      items: [
        {
          id: 41,
          exerciseId: 101,
          exerciseName: 'Peso muerto rumano',
          muscleGroup: 'hamstrings',
          secondaryMuscles: ['glutes'],
          primarySubgroups: [],
          secondarySubgroups: [],
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: 'kg',
          loadOptions: [],
          sortOrder: 0,
          targetSets: 3,
          targetRepsMin: 8,
          targetRepsMax: 10,
          notes: 'Bajada controlada 3s',
          best1RmKg: 120,
          previousSession: null,
        },
        {
          id: 42,
          exerciseId: 102,
          exerciseName: 'Prensa inclinada',
          muscleGroup: 'quads',
          secondaryMuscles: [],
          primarySubgroups: [],
          secondarySubgroups: [],
          equipment: 'machine',
          loadMode: 'weight',
          loadUnit: 'kg',
          loadOptions: [],
          sortOrder: 1,
          targetSets: 4,
          targetRepsMin: 12,
          targetRepsMax: null,
          notes: null,
          best1RmKg: 200,
          previousSession: null,
        },
      ],
    };

    const mockBriefing: CoachPreWorkoutBriefingDTO = {
      dateIso: '2026-12-23',
      trafficLight: 'green',
      trafficReason: 'Carga aguda y recuperación subjetiva en rango verde.',
      hrvMs: 65,
      hrvZ: 0.4,
      restingHrBpm: 52,
      restingHrZ: null,
      sleepMinutes: 460,
      acwr: 1.03,
      monotony: null,
      respiratoryRateBrpm: null,
      respiratoryRateZ: null,
      skinTempDeviationC: null,
      spo2AvgPct: null,
      sessionKind: 'strength',
      recommendedRoutine: {
        id: 4,
        name: '4.Pierna B + Antagonistas',
        color: '#f59e0b',
        daysSinceLast: 7,
        mode: 'fixed_sequence',
        sequencePosition: 4,
        sequenceLength: 4,
        reason: 'Día 4/4 tras 3.Torso B',
      },
      selectedRoutine: {
        id: 4,
        name: '4.Pierna B + Antagonistas',
        color: '#f59e0b',
        daysSinceLast: 7,
      },
      muscleFreshness: [],
      exerciseTargets: [
        {
          exerciseId: 101,
          exerciseName: 'Peso muerto rumano',
          muscleGroup: 'hamstrings',
          progressionAction: 'push',
          lastDateIso: '2026-12-16',
          lastWeightKg: 90,
          lastReps: 10,
          lastEstimated1RmKg: 120,
          recommendedWeightKg: 92.5,
          recommendedReps: 8,
          recommendedRir: 2,
          rationale: 'Buena recuperación',
        },
      ],
      activePlaybookRules: [],
      discomfortAlerts: [],
      climbingContext: null,
      llmAdvice: null,
      llmCached: false,
      llmModel: null,
      llmMs: null,
      llmRunId: null,
    };

    qc.setQueryData(['coach-pre-workout', 'auto', 'es'], mockBriefing);

    const onStartRoutine = vi.fn();
    renderWithProviders(
      <PreWorkoutBriefingCard
        routines={[mockRoutine]}
        onStartRoutine={onStartRoutine}
        onStartClimbing={vi.fn()}
      />,
      '/',
      qc
    );

    const previewBtn = await screen.findByRole('button', {
      name: /Ver ejercicios de 4\.Pierna B \+ Antagonistas/i,
    });
    fireEvent.click(previewBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Peso muerto rumano')).toBeTruthy();
    expect(within(dialog).getByText('Prensa inclinada')).toBeTruthy();
    expect(within(dialog).getByText('3 × 8-10')).toBeTruthy();
    expect(within(dialog).getByText('4 × 12')).toBeTruthy();
    expect(within(dialog).getByText(/92\.5kg × 8/)).toBeTruthy();
    expect(within(dialog).getByText('Bajada controlada 3s')).toBeTruthy();

    const editLink = within(dialog).getByRole('link', { name: /Editar en Planificación/i });
    expect(editLink.getAttribute('href')).toBe('/routines');

    fireEvent.click(within(dialog).getByRole('button', { name: /Empezar rutina/i }));
    expect(onStartRoutine).toHaveBeenCalledTimes(1);
    expect(onStartRoutine.mock.calls[0]?.[0].id).toBe(4);
  });

  it('ActiveClimbingWorkoutPanel: añade vía en 1 toque como encadenada con completedAt y despliega edición en fila compacta', () => {
    const qc = createQueryClient();
    qc.setQueryData(['settings'], mockSettings);

    const onChangeDraft = vi.fn();
    const initialDraft: ActiveWorkoutDraft = {
      clientRequestId: 'req-climb-1',
      sessionKind: 'indoor_climbing',
      editingWorkoutId: null,
      routineId: null,
      name: 'Natural Climb',
      dateIso: '2026-12-30',
      startedAt: Math.floor(Date.now() / 1000) - 120,
      manualDurationInput: '',
      notes: '',
      preWorkout: false,
      blocks: [],
      climbingRoutes: [],
    };

    const { rerender } = renderWithProviders(
      <ActiveClimbingWorkoutPanel
        draft={initialDraft}
        isSaving={false}
        onChangeDraft={onChangeDraft}
        onSave={vi.fn()}
      />,
      '/',
      qc
    );

    // 1. Añadir por grado común en 1 toque -> isCompleted: true y completedAt numérico
    fireEvent.click(screen.getByRole('button', { name: '6B+' }));
    expect(onChangeDraft).toHaveBeenCalledTimes(1);
    const updatedDraft = onChangeDraft.mock.calls[0]![0] as ActiveWorkoutDraft;
    expect(updatedDraft.climbingRoutes).toHaveLength(1);
    expect(updatedDraft.climbingRoutes![0]!.isCompleted).toBe(true);
    expect(typeof updatedDraft.climbingRoutes![0]!.completedAt).toBe('number');

    // 2. Renderizar con la vía registrada en modo compacto y desplegar Editar
    rerender(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <ToastProvider>
            <ActiveClimbingWorkoutPanel
              draft={updatedDraft}
              isSaving={false}
              onChangeDraft={onChangeDraft}
              onSave={vi.fn()}
            />
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.getByText('R1')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Encadenada/i })).toBeTruthy();
    expect(screen.queryByPlaceholderText(/Nota \(desplome/i)).toBeNull();

    const editBtn = screen.getByRole('button', { name: /Editar ruta 1/i });
    expect(editBtn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(editBtn);
    expect(screen.getByPlaceholderText(/Nota \(desplome/i)).toBeTruthy();
  });

  it('SessionsPage: en error offline en frío sigue mostrando botón Reintentar y borrador activo', async () => {
    const qc = createQueryClient();
    qc.setQueryData(['settings'], mockSettings);
    setActiveWorkoutDraft({
      clientRequestId: 'req-offline-1',
      sessionKind: 'indoor_climbing',
      editingWorkoutId: null,
      routineId: null,
      name: 'Escalada sin cobertura',
      dateIso: '2026-12-30',
      startedAt: Math.floor(Date.now() / 1000) - 60,
      manualDurationInput: '',
      notes: '',
      preWorkout: false,
      blocks: [],
      climbingRoutes: [],
    });

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    renderWithProviders(<SessionsPage />, '/', qc);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.getByRole('button', { name: /Reintentar/i })).toBeTruthy();
      expect(screen.getByDisplayValue('Escalada sin cobertura')).toBeTruthy();
    });
  });
});
