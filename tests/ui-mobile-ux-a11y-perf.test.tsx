// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { renderHook } from '@testing-library/react';
import {
  getActiveSharedClockListenerCount,
  stampDraftChanges,
  useSharedClockSec,
} from '../src/client/lib/active-workout-store.js';
import type { ActiveWorkoutDraft } from '../src/client/lib/active-workout.js';
import { ensureLocaleLoaded, setUiPrefs } from '../src/client/i18n/index.js';
import { AddStrengthExerciseModal } from '../src/client/components/fitness/sessions/AddStrengthExerciseModal.js';
import { StrengthWorkoutConfirmModals } from '../src/client/components/fitness/sessions/StrengthWorkoutConfirmModals.js';
import { LiveRestTimerBar } from '../src/client/components/fitness/sessions/LiveRestTimerBar.js';
import { StrengthExerciseBlockCard } from '../src/client/components/fitness/sessions/StrengthExerciseBlockCard.js';
import { FitnessSectionHeader } from '../src/client/components/fitness/FitnessSectionHeader.js';
import { PreWorkoutBriefingCard } from '../src/client/components/health-coach/PreWorkoutBriefingCard.js';
import { ExerciseCatalogSection } from '../src/client/components/fitness/routines/ExerciseCatalogSection.js';
import { RoutinesSection } from '../src/client/components/fitness/routines/RoutinesSection.js';
import { ToastProvider } from '../src/client/components/Toast.js';
import { DateInput } from '../src/client/components/DateInput.js';
import { ModalDialog } from '../src/client/components/ModalDialog.js';
import type { CoachPreWorkoutBriefingDTO, FitnessExerciseDTO } from '../src/shared/types.js';

function makeDraft(): ActiveWorkoutDraft {
  return {
    clientRequestId: 'req-mobile-ux-1234',
    sessionKind: 'strength',
    routineId: null,
    editingWorkoutId: null,
    name: 'Torso',
    dateIso: '2026-12-29',
    startedAt: 1700000000,
    manualDurationInput: '',
    notes: '',
    perceivedDifficulty: null,
    preWorkout: false,
    blocks: [
      {
        exerciseId: 1,
        equipment: 'barbell',
        targetHint: null,
        defaultReps: 8,
        sets: [
          {
            uid: 's1',
            setType: 'normal',
            weightInput: '80',
            loadLabel: null,
            repsInput: '8',
            rirInput: '2',
            isCompleted: false,
          },
        ],
      },
      {
        exerciseId: 2,
        equipment: 'dumbbell',
        targetHint: null,
        defaultReps: 10,
        sets: [
          {
            uid: 's2',
            setType: 'normal',
            weightInput: '20',
            loadLabel: null,
            repsInput: '10',
            rirInput: '2',
            isCompleted: false,
          },
        ],
      },
    ],
    climbingRoutes: [],
  };
}

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('PR 6 — Mobile UX, A11y y Rendimiento React', () => {
  afterEach(() => {
    cleanup();
    setUiPrefs({ locale: 'es' });
  });

  it('stampDraftChanges preserva referencias exactas en bloques y series sin cambios', () => {
    const prev = makeDraft();
    const next: ActiveWorkoutDraft = {
      ...prev,
      blocks: [
        {
          ...prev.blocks[0]!,
          sets: [{ ...prev.blocks[0]!.sets[0]!, weightInput: '82.5' }],
        },
        prev.blocks[1]!,
      ],
    };
    const res = stampDraftChanges(prev, next, 1700000100000);
    expect(res.draft.blocks[0]).not.toBe(prev.blocks[0]);
    expect(res.draft.blocks[1]).toBe(prev.blocks[1]);
    expect(res.draft.blocks[1]!.sets[0]).toBe(prev.blocks[1]!.sets[0]);
  });

  it('useSharedClockSec comparte un único intervalo 1Hz por referencia', () => {
    const h1 = renderHook(() => useSharedClockSec(true));
    const h2 = renderHook(() => useSharedClockSec(true));
    expect(getActiveSharedClockListenerCount()).toBe(2);
    h1.unmount();
    expect(getActiveSharedClockListenerCount()).toBe(1);
    h2.unmount();
    expect(getActiveSharedClockListenerCount()).toBe(0);
  });

  it('los modales de fuerza renderizan superficie opaca oscura bg-zinc-950', () => {
    const { container } = render(
      wrap(
        <>
          <AddStrengthExerciseModal
            open
            exercises={[]}
            onClose={() => {}}
            onAddExercise={() => {}}
          />
          <StrengthWorkoutConfirmModals
            pendingDeleteBlockIdx={0}
            pendingUncheckedSave={0}
            onCancelDeleteBlock={() => {}}
            onConfirmDeleteBlock={() => {}}
            onCancelUncheckedSave={() => {}}
            onConfirmSaveWithDirty={() => {}}
          />
        </>
      )
    );
    const panels = Array.from(container.querySelectorAll('dialog > div'));
    expect(panels.length).toBeGreaterThanOrEqual(2);
    for (const p of panels) {
      expect(p.className).toContain('bg-zinc-950');
      expect(p.className).toContain('border-zinc-800');
    }
  });

  it('StrengthExerciseBlockCard expone aria-pressed y etiquetas localizadas en EN', async () => {
    await ensureLocaleLoaded('en');
    setUiPrefs({ locale: 'en' });
    const draft = makeDraft();
    render(
      wrap(
        <StrengthExerciseBlockCard
          block={draft.blocks[0]!}
          bIdx={0}
          totalBlocks={1}
          exercise={{
            id: 1,
            name: 'Bench Press',
            muscleGroup: 'chest',
            secondaryMuscles: [],
            primarySubgroups: ['chest_mid'],
            secondarySubgroups: [],
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadOptions: [],
            notes: null,
            archived: false,
            workoutCount: 1,
            bestWeightKg: 80,
            best1RmKg: 100,
            previousSession: null,
            byEquipment: [],
            createdAt: 0,
            updatedAt: 0,
          }}
          cadenceEnabled={false}
          cycleSecondsByUid={{}}
          onMoveBlock={() => {}}
          onRequestSubstituteBlock={() => {}}
          canSuggestWarmup={false}
          onInsertWarmupSets={() => {}}
          onRequestDeleteBlock={() => {}}
          onDeleteBlockDirect={() => {}}
          onSelectBlockEquipment={() => {}}
          onUpdateBlock={() => {}}
        />
      )
    );
    const addBtn = screen.getByRole('button', { name: 'Add 2.5 kg set 1' });
    expect(addBtn).toBeTruthy();
    const completeBtn = screen.getByRole('button', { name: /Complete set 1/i });
    expect(completeBtn.getAttribute('aria-pressed')).toBe('false');
  });

  it('LiveRestTimerBar muestra estado en pausa tras >15m y aria-label en preset', () => {
    setUiPrefs({ locale: 'en' });
    const oldAnchor = Math.floor(Date.now() / 1000) - 1000;
    render(
      <LiveRestTimerBar
        active
        anchorCompletedAt={oldAnchor}
        restAlertSec={90}
        onChangeRestAlertSec={() => {}}
      />
    );
    expect(screen.getByText('Paused (>15m)')).toBeTruthy();
    const presetBtn = screen.getByRole('button', { name: /90s/i });
    expect(presetBtn.getAttribute('aria-label')).toBeTruthy();
  });

  it('DateInput dentro de ModalDialog intercepta Escape sin cerrar el diálogo padre', () => {
    const onCloseDialog = vi.fn();
    render(
      <ModalDialog open onClose={onCloseDialog} ariaLabel="Test dialog">
        <DateInput value="2026-12-29" onChange={() => {}} ariaLabel="Fecha" />
      </ModalDialog>
    );
    const calBtn = screen.getByRole('button', { name: /abrir calendario|open calendar/i });
    fireEvent.click(calBtn);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseDialog).not.toHaveBeenCalled();
  });

  it('FitnessSectionHeader solo muestra Entreno libre y Escalar en section="sessions"', () => {
    const { rerender } = render(
      wrap(
        <FitnessSectionHeader
          section="routines"
          onStartEmptyWorkout={() => {}}
          onStartClimbingWorkout={() => {}}
        />
      )
    );
    expect(screen.queryByRole('button', { name: /Entreno libre/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Sesión de escalada/i })).toBeNull();

    rerender(
      wrap(
        <FitnessSectionHeader
          section="sessions"
          onStartEmptyWorkout={() => {}}
          onStartClimbingWorkout={() => {}}
        />
      )
    );
    expect(screen.getByRole('button', { name: /Entreno libre/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sesión de escalada/i })).toBeTruthy();
  });

  it('PreWorkoutBriefingCard pliega grupos >= 85% detrás de +N frescos cuando hay grupos < 85%', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const mockBriefing: CoachPreWorkoutBriefingDTO = {
      dateIso: '2026-12-30',
      trafficLight: 'green',
      trafficReason: 'OK',
      hrvMs: null,
      hrvZ: null,
      restingHrBpm: null,
      restingHrZ: null,
      sleepMinutes: null,
      acwr: 1.0,
      monotony: null,
      respiratoryRateBrpm: null,
      respiratoryRateZ: null,
      skinTempDeviationC: null,
      spo2AvgPct: null,
      sessionKind: 'strength',
      recommendedRoutine: null,
      selectedRoutine: null,
      muscleFreshness: [
        {
          muscleGroup: 'chest',
          label: 'Pecho',
          freshnessPct: 60,
          status: 'recovering',
          effectiveSets7d: 8,
          lastTrainedDateIso: '2026-12-28',
          hoursSinceLast: 48,
          recentSecondaryFromClimbing: false,
        },
        {
          muscleGroup: 'quads',
          label: 'Cuádriceps',
          freshnessPct: 95,
          status: 'fresh',
          effectiveSets7d: 2,
          lastTrainedDateIso: '2026-12-22',
          hoursSinceLast: 192,
          recentSecondaryFromClimbing: false,
        },
        {
          muscleGroup: 'calves',
          label: 'Gemelos',
          freshnessPct: 100,
          status: 'fresh',
          effectiveSets7d: 0,
          lastTrainedDateIso: null,
          hoursSinceLast: null,
          recentSecondaryFromClimbing: false,
        },
      ],
      exerciseTargets: [],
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

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ToastProvider>
            <PreWorkoutBriefingCard
              routines={[]}
              onStartRoutine={() => {}}
              onStartClimbing={() => {}}
            />
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.getByText(/60%/)).toBeTruthy();
    expect(screen.queryByText(/95%/)).toBeNull();
    const toggleBtn = screen.getByRole('button', { name: '+2 frescos' });
    fireEvent.click(toggleBtn);
    expect(screen.getByText(/95%/)).toBeTruthy();
    expect(screen.getByText(/100%/)).toBeTruthy();
  });

  it('ExerciseCatalogSection limita a 12 ejercicios sin filtro y despliega con Mostrar todos (N)', () => {
    const manyExercises: FitnessExerciseDTO[] = Array.from({ length: 15 }, (_, i) => ({
      id: i + 1,
      name: `Ejercicio ${i + 1}`,
      muscleGroup: 'chest',
      secondaryMuscles: [],
      primarySubgroups: [],
      secondarySubgroups: [],
      equipment: 'barbell',
      loadMode: 'weight',
      loadUnit: null,
      loadOptions: [],
      notes: null,
      archived: false,
      workoutCount: 0,
      bestWeightKg: null,
      best1RmKg: null,
      previousSession: null,
      byEquipment: [],
      createdAt: 0,
      updatedAt: 0,
    }));

    render(
      wrap(
        <ToastProvider>
          <ExerciseCatalogSection exercises={manyExercises} />
        </ToastProvider>
      )
    );

    expect(screen.getByText('Ejercicio 12')).toBeTruthy();
    expect(screen.queryByText('Ejercicio 13')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar todos (15)' }));
    expect(screen.getByText('Ejercicio 15')).toBeTruthy();
  });

  it('RoutinesSection abre RoutineEditorCard dentro de ModalDialog', () => {
    if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
      HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      };
    }

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['fitness-routines-archived'], []);
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ToastProvider>
            <RoutinesSection
              routines={[]}
              exercises={[]}
              exerciseMap={new Map()}
              onStartRoutine={() => {}}
            />
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Nueva rutina/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
