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
import { DateInput } from '../src/client/components/DateInput.js';
import { ModalDialog } from '../src/client/components/ModalDialog.js';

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
});
