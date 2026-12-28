import { describe, expect, it } from 'vitest';
import { resolveNextRoutineInSequence } from '../src/shared/routine-sequence.js';

describe('resolveNextRoutineInSequence', () => {
  const active = [1, 2, 3, 4];

  it('devuelve null si la secuencia está vacía o no tiene rutinas activas', () => {
    expect(
      resolveNextRoutineInSequence({
        sequence: [],
        activeRoutineIds: active,
        workoutsAsc: [],
        skipPolicy: 'recover_skipped',
      })
    ).toBeNull();

    expect(
      resolveNextRoutineInSequence({
        sequence: [99, 100],
        activeRoutineIds: active,
        workoutsAsc: [],
        skipPolicy: 'advance',
      })
    ).toBeNull();
  });

  it('devuelve el Día 1 si no hay sesiones previas de la secuencia', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [{ routineId: 99, dateIso: '2026-12-10' }],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toEqual({
      routineId: 1,
      position: 1,
      length: 4,
      lastCycleRoutineId: null,
      recoveredSkipped: false,
      activeSequence: [1, 2, 3, 4],
    });
  });

  it('avanza secuencialmente en modo normal (1 -> 2 -> 3 -> 4 -> 1)', () => {
    const workouts = [
      { routineId: 1, dateIso: '2026-12-01' },
      { routineId: 2, dateIso: '2026-12-03' },
    ];
    expect(
      resolveNextRoutineInSequence({
        sequence: [1, 2, 3, 4],
        activeRoutineIds: active,
        workoutsAsc: workouts,
        skipPolicy: 'recover_skipped',
      })
    ).toMatchObject({
      routineId: 3,
      position: 3,
      length: 4,
      lastCycleRoutineId: 2,
      recoveredSkipped: false,
    });

    expect(
      resolveNextRoutineInSequence({
        sequence: [1, 2, 3, 4],
        activeRoutineIds: active,
        workoutsAsc: [
          ...workouts,
          { routineId: 3, dateIso: '2026-12-05' },
          { routineId: 4, dateIso: '2026-12-07' },
        ],
        skipPolicy: 'recover_skipped',
      })
    ).toMatchObject({
      routineId: 1,
      position: 1,
      lastCycleRoutineId: 4,
      recoveredSkipped: false,
    });
  });

  it('advance: tras salto 1,2,4 siempre sigue hacia delante (4 -> 1)', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 1, dateIso: '2026-12-01' },
        { routineId: 2, dateIso: '2026-12-03' },
        { routineId: 4, dateIso: '2026-12-05' },
      ],
      skipPolicy: 'advance',
    });
    expect(res).toMatchObject({
      routineId: 1,
      position: 1,
      lastCycleRoutineId: 4,
      recoveredSkipped: false,
    });
  });

  it('recover_skipped: tras salto 1,2,4 recupera el 3 pendiente y luego cierra al 1', () => {
    const resAfterSkip = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 1, dateIso: '2026-12-01' },
        { routineId: 2, dateIso: '2026-12-03' },
        { routineId: 4, dateIso: '2026-12-05' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(resAfterSkip).toMatchObject({
      routineId: 3,
      position: 3,
      lastCycleRoutineId: 4,
      recoveredSkipped: true,
    });

    const resAfterRecover = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 1, dateIso: '2026-12-01' },
        { routineId: 2, dateIso: '2026-12-03' },
        { routineId: 4, dateIso: '2026-12-05' },
        { routineId: 3, dateIso: '2026-12-07' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(resAfterRecover).toMatchObject({
      routineId: 1,
      position: 1,
      lastCycleRoutineId: 3,
      recoveredSkipped: false,
    });
  });

  it('recover_skipped: reinicia el ciclo al volver a una rutina anterior (1,2,3,1,2 -> 3)', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 1, dateIso: '2026-12-01' },
        { routineId: 2, dateIso: '2026-12-02' },
        { routineId: 3, dateIso: '2026-12-03' },
        { routineId: 1, dateIso: '2026-12-05' },
        { routineId: 2, dateIso: '2026-12-06' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toMatchObject({
      routineId: 3,
      position: 3,
      lastCycleRoutineId: 2,
      recoveredSkipped: false,
    });
  });

  it('recover_skipped: ignora repetición consecutiva de la misma rutina (1,2,2 -> 3)', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 1, dateIso: '2026-12-01' },
        { routineId: 2, dateIso: '2026-12-02' },
        { routineId: 2, dateIso: '2026-12-03' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toMatchObject({
      routineId: 3,
      position: 3,
      lastCycleRoutineId: 2,
      recoveredSkipped: false,
    });
  });

  it('filtra rutinas archivadas/borradas y duplicados manteniendo el orden', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [10, 2, 99, 2, 3, 4],
      activeRoutineIds: [2, 3, 4],
      workoutsAsc: [
        { routineId: 10, dateIso: '2026-12-01' },
        { routineId: 2, dateIso: '2026-12-02' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toEqual({
      routineId: 3,
      position: 2,
      length: 3,
      lastCycleRoutineId: 2,
      recoveredSkipped: false,
      activeSequence: [2, 3, 4],
    });
  });

  it('recover_skipped: si el ciclo empieza a mitad en el Día 2 ([2]), avanza al Día 3 sin marcar Día 1 pendiente', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [{ routineId: 2, dateIso: '2026-12-18' }],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toMatchObject({
      routineId: 3,
      position: 3,
      length: 4,
      lastCycleRoutineId: 2,
      recoveredSkipped: false,
    });
  });

  it('recover_skipped: al completar un ciclo iniciado en Día 2 ([2, 3, 4, 1]), reinicia en Día 2 sin repetir Día 1', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 2, dateIso: '2026-12-10' },
        { routineId: 3, dateIso: '2026-12-12' },
        { routineId: 4, dateIso: '2026-12-14' },
        { routineId: 1, dateIso: '2026-12-16' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toMatchObject({
      routineId: 2,
      position: 2,
      length: 4,
      lastCycleRoutineId: 1,
      recoveredSkipped: false,
    });
  });

  it('recover_skipped: si se salta el Día 3 en un ciclo iniciado en Día 2 ([2, 4]), recupera el Día 3 pendiente', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 2, dateIso: '2026-12-10' },
        { routineId: 4, dateIso: '2026-12-12' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toMatchObject({
      routineId: 3,
      position: 3,
      length: 4,
      lastCycleRoutineId: 4,
      recoveredSkipped: true,
    });
  });

  it('recover_skipped: tras completar un ciclo [1,2,3,4], saltar el Día 1 y hacer Día 2 recupera el Día 1', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 1, dateIso: '2026-12-01' },
        { routineId: 2, dateIso: '2026-12-03' },
        { routineId: 3, dateIso: '2026-12-05' },
        { routineId: 4, dateIso: '2026-12-07' },
        { routineId: 2, dateIso: '2026-12-09' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toMatchObject({
      routineId: 1,
      position: 1,
      length: 4,
      lastCycleRoutineId: 2,
      recoveredSkipped: true,
    });
  });

  it('recover_skipped: repetición consecutiva del último día de un ciclo completado [1,2,3,4,4,1,2,4] recupera el Día 3', () => {
    const res = resolveNextRoutineInSequence({
      sequence: [1, 2, 3, 4],
      activeRoutineIds: active,
      workoutsAsc: [
        { routineId: 1, dateIso: '2026-12-01' },
        { routineId: 2, dateIso: '2026-12-03' },
        { routineId: 3, dateIso: '2026-12-05' },
        { routineId: 4, dateIso: '2026-12-07' },
        { routineId: 4, dateIso: '2026-12-08' },
        { routineId: 1, dateIso: '2026-12-10' },
        { routineId: 2, dateIso: '2026-12-12' },
        { routineId: 4, dateIso: '2026-12-14' },
      ],
      skipPolicy: 'recover_skipped',
    });
    expect(res).toMatchObject({
      routineId: 3,
      position: 3,
      length: 4,
      lastCycleRoutineId: 4,
      recoveredSkipped: true,
    });
  });
});
