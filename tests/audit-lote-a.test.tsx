// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { StrengthWorkoutConfirmModals } from '../src/client/components/fitness/sessions/StrengthWorkoutConfirmModals.js';
import { useScreenWakeLock } from '../src/client/lib/useWakeLock.js';
import type { ActiveWorkoutDraft } from '../src/client/lib/active-workout.js';

describe('Auditoría Lote A — Entreno, PWA y UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('StrengthWorkoutConfirmModals: Escape y Cancelar cierran el modal sin guardar ni descartar series', () => {
    const onCancelUncheckedSave = vi.fn();
    const onConfirmSaveWithDirty = vi.fn();

    const { getByRole, getByText } = render(
      <StrengthWorkoutConfirmModals
        pendingDeleteBlockIdx={null}
        pendingUncheckedSave={2}
        onCancelDeleteBlock={vi.fn()}
        onConfirmDeleteBlock={vi.fn()}
        onCancelUncheckedSave={onCancelUncheckedSave}
        onConfirmSaveWithDirty={onConfirmSaveWithDirty}
      />
    );

    const dialog = getByRole('dialog') as HTMLDialogElement;
    // El cierre nativo de <dialog> (Escape / backdrop) dispara el evento `close`
    fireEvent(dialog, new Event('close'));
    expect(onCancelUncheckedSave).toHaveBeenCalledTimes(1);
    expect(onConfirmSaveWithDirty).not.toHaveBeenCalled();

    fireEvent.click(getByText('Cancelar'));
    expect(onCancelUncheckedSave).toHaveBeenCalledTimes(2);
    expect(onConfirmSaveWithDirty).not.toHaveBeenCalled();
  });

  it('useScreenWakeLock: libera inmediatamente el sentinel si la petición resuelve tras desactivar', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    let resolveRequest!: (sentinel: { released: boolean; release: () => Promise<void> }) => void;
    const request = vi.fn(
      () =>
        new Promise<{ released: boolean; release: () => Promise<void> }>((resolve) => {
          resolveRequest = resolve;
        })
    );

    window.localStorage.setItem('petao:live-wake-lock:v1', '1');
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    function Harness({ active }: { active: boolean }) {
      const { locked } = useScreenWakeLock(active);
      return <div data-testid="state">{locked ? 'locked' : 'unlocked'}</div>;
    }

    const { rerender, getByTestId } = render(<Harness active={true} />);
    expect(request).toHaveBeenCalledTimes(1);

    // Desactivamos antes de que wakeLock.request('screen') resuelva
    rerender(<Harness active={false} />);

    await act(async () => {
      resolveRequest({ released: false, release });
      await Promise.resolve();
    });

    expect(release).toHaveBeenCalledTimes(1);
    expect(getByTestId('state').textContent).toBe('unlocked');
  });

  it('active-workout-store: no sobrescribe series offline al recargar y hacer pull de la misma sesión', async () => {
    const reqId = 'req-offline-merge-1';
    const localDraft: ActiveWorkoutDraft = {
      clientRequestId: reqId,
      sessionKind: 'strength',
      editingWorkoutId: null,
      routineId: null,
      name: 'Empuje',
      dateIso: '2026-12-28',
      startedAt: 1700000000,
      notes: '',
      preWorkout: false,
      metaUpdatedAtMs: 1700000050000,
      blocks: [
        {
          exerciseId: 10,
          equipment: 'barbell',
          targetHint: null,
          defaultReps: 8,
          updatedAtMs: 1700000100000,
          sets: [
            {
              uid: 'set-1',
              weightInput: '80',
              loadLabel: null,
              repsInput: '8',
              rirInput: '2',
              setType: 'normal',
              isCompleted: true,
              completedAt: 1700000100,
              updatedAtMs: 1700000100000,
            },
          ],
        },
      ],
      climbingRoutes: [],
    };

    const serverStaleDraft: ActiveWorkoutDraft = {
      ...localDraft,
      metaUpdatedAtMs: 1700000010000,
      blocks: [
        {
          exerciseId: 10,
          equipment: 'barbell',
          targetHint: null,
          defaultReps: 8,
          updatedAtMs: 1700000010000,
          sets: [
            {
              uid: 'set-1',
              weightInput: '80',
              loadLabel: null,
              repsInput: '8',
              rirInput: '',
              setType: 'normal',
              isCompleted: false,
              completedAt: null,
              updatedAtMs: 1700000010000,
            },
          ],
        },
      ],
    };

    // Simulamos recarga de PWA: el borrador con la serie completada está en localStorage,
    // sin pendingPushDirty en RAM ni en sync meta (caso peor).
    window.localStorage.setItem('petao:active-workout-draft:v1', JSON.stringify(localDraft));

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/live-workout') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            unchanged: false,
            revision: 1,
            updatedAt: 1700000010,
            draft: serverStaleDraft,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          unchanged: false,
          revision: 2,
          updatedAt: 1700000101,
          draft: localDraft,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const store = await import('../src/client/lib/active-workout-store.js');
    const stop = store.initLiveWorkoutBackgroundSync();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    const afterPull = store.getActiveWorkoutDraft();
    expect(afterPull?.blocks[0]?.sets[0]?.isCompleted).toBe(true);
    expect(afterPull?.blocks[0]?.sets[0]?.rirInput).toBe('2');

    stop();
  });

  it('active-workout-store: no resucita un borrador del servidor si el usuario cerró la sesión offline', async () => {
    window.localStorage.setItem(
      'petao:active-workout-sync-meta:v1',
      JSON.stringify({
        lastKnownRevision: 1,
        pendingPushDirty: false,
        pendingForceReplace: false,
        pendingClearAtMs: 1700000200000,
      })
    );

    const serverOldDraft: ActiveWorkoutDraft = {
      clientRequestId: 'req-old-closed',
      sessionKind: 'strength',
      editingWorkoutId: null,
      routineId: null,
      name: 'Sesión ya cerrada',
      dateIso: '2026-12-28',
      startedAt: 1700000000,
      notes: '',
      preWorkout: false,
      blocks: [],
      climbingRoutes: [],
    };

    const fetchMock = vi.fn().mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return new Response(
          JSON.stringify({ unchanged: false, revision: 2, updatedAt: 1700000201, draft: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          unchanged: false,
          revision: 1,
          updatedAt: 1700000100,
          draft: serverOldDraft,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const store = await import('../src/client/lib/active-workout-store.js');
    const stop = store.initLiveWorkoutBackgroundSync();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    expect(store.getActiveWorkoutDraft()).toBeNull();
    stop();
  });

  it('public/sw.js protege la revalidación SWR con apiCacheGeneration tras mutaciones', () => {
    const sw = readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
    expect(sw).toContain('let apiCacheGeneration = 0');
    expect(sw).toContain('startGeneration === apiCacheGeneration');
    expect(sw).toContain('bumpApiCacheGeneration()');
  });
});
