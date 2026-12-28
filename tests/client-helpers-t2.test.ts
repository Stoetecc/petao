import { describe, expect, it } from 'vitest';
import { buildCalendarDays, parseIsoParts } from '../src/client/components/DateInput.js';
import { applyBlockEquipmentSelection } from '../src/client/components/fitness/sessions/ActiveStrengthWorkoutPanel.js';
import { buildExerciseGoogleSearchUrl } from '../src/client/components/fitness/ExerciseSearchButton.js';
import { buildRepeatedStrengthBlocks } from '../src/client/components/fitness/useWorkoutLauncher.js';
import {
  applyCoachChatStreamEvent,
  CHAT_SCROLL_BOTTOM_THRESHOLD_PX,
  computeNextAutoScrollPinned,
  isNearChatBottom,
  parseCoachChatSseFrame,
  type LiveToolStep,
} from '../src/client/components/health-coach/CoachChatPanel.js';
import {
  IDLE_LIVE_STATE,
  INITIAL_COACH_LIVE_REDUCER_STATE,
  parseCoachStreamEvent,
  reduceCoachLiveEvent,
} from '../src/client/components/health-coach/CoachPanel.js';
import type { DraftExerciseBlock } from '../src/client/lib/active-workout.js';
import type { FitnessExerciseDTO, FitnessWorkoutDTO } from '../src/shared/types.js';

function makeExercise(overrides: Partial<FitnessExerciseDTO> = {}): FitnessExerciseDTO {
  return {
    id: 1,
    name: 'Press banca',
    muscleGroup: 'chest',
    secondaryMuscles: ['triceps'],
    primarySubgroups: [],
    secondarySubgroups: [],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: null,
    loadOptions: [],
    notes: null,
    archived: false,
    workoutCount: 0,
    previousSession: null,
    best1RmKg: null,
    bestWeightKg: null,
    byEquipment: [],
    createdAt: 1700000000,
    updatedAt: 1700000000,
    ...overrides,
  };
}

describe('Auditoría T2 — Helpers puros de UI cliente (AUD-084)', () => {
  describe('DateInput (parseIsoParts & buildCalendarDays)', () => {
    it('valida límites de año 1880..2100 y formatos inválidos en parseIsoParts', () => {
      expect(parseIsoParts('1880-01-01')).toEqual({ year: 1880, month: 1, day: 1 });
      expect(parseIsoParts('2100-12-31')).toEqual({ year: 2100, month: 12, day: 31 });
      expect(parseIsoParts(' 2026-07-09 ')).toEqual({ year: 2026, month: 7, day: 9 });

      expect(parseIsoParts('1879-12-31')).toBeNull();
      expect(parseIsoParts('2101-01-01')).toBeNull();
      expect(parseIsoParts('2026-00-10')).toBeNull();
      expect(parseIsoParts('2026-13-10')).toBeNull();
      expect(parseIsoParts('2026-05-00')).toBeNull();
      expect(parseIsoParts('2026-05-32')).toBeNull();
      expect(parseIsoParts('09/07/2026')).toBeNull();
    });

    it('genera cuadrícula de 42 días iniciando en lunes, febrero bisiesto/no bisiesto y cambio de año', () => {
      // Junio 2025 empieza en domingo -> 6 días de padding (mayo 26..31) antes del 1 de junio
      const june2025 = buildCalendarDays(2025, 6);
      expect(june2025).toHaveLength(42);
      expect(june2025[0]).toEqual({ iso: '2025-05-26', day: 26, inCurrentMonth: false });
      expect(june2025[6]).toEqual({ iso: '2025-06-01', day: 1, inCurrentMonth: true });

      // Febrero 2024 bisiesto vs 2025 no bisiesto
      const feb2024 = buildCalendarDays(2024, 2);
      expect(feb2024.filter((c) => c.inCurrentMonth)).toHaveLength(29);
      const feb2025 = buildCalendarDays(2025, 2);
      expect(feb2025.filter((c) => c.inCurrentMonth)).toHaveLength(28);

      // Diciembre 2026 -> transición a enero 2027 en el relleno final
      const dec2026 = buildCalendarDays(2026, 12);
      expect(dec2026).toHaveLength(42);
      expect(dec2026.some((c) => c.iso === '2027-01-01' && !c.inCurrentMonth)).toBe(true);
    });
  });

  describe('CoachChatPanel (parseCoachChatSseFrame & applyCoachChatStreamEvent)', () => {
    it('parsea frames SSE simples/multilínea e ignora comentarios o JSON corrupto', () => {
      expect(
        parseCoachChatSseFrame('event: delta\ndata: {"type":"delta","channel":"output","text":"Hola"}')
      ).toEqual({ type: 'delta', channel: 'output', text: 'Hola' });

      expect(parseCoachChatSseFrame(': ping\n\nevent: keepalive')).toBeNull();
      expect(parseCoachChatSseFrame('data: {"type":"delta",\ndata: "channel":"output","text":"!"}')).toEqual({
        type: 'delta',
        channel: 'output',
        text: '!',
      });
      expect(parseCoachChatSseFrame('data: {malformed-json')).toBeNull();
    });

    it('aplica tool_call, tool_result y delta diferenciando canales output vs thinking', () => {
      let state: { streamingText: string; streamingTools: LiveToolStep[] } = {
        streamingText: '',
        streamingTools: [],
      };

      state = applyCoachChatStreamEvent(state, {
        type: 'tool_call',
        round: 1,
        toolName: 'inspect_day_timeline',
        args: { dateIso: '2026-12-10' },
      });
      expect(state.streamingTools).toEqual([{ round: 1, toolName: 'inspect_day_timeline' }]);

      state = applyCoachChatStreamEvent(state, {
        type: 'tool_result',
        round: 1,
        toolName: 'inspect_day_timeline',
        summary: 'Sueño 7.5 h',
        evidenceIds: ['day:2026-12-10'],
      });
      expect(state.streamingTools).toEqual([
        { round: 1, toolName: 'inspect_day_timeline', summary: 'Sueño 7.5 h' },
      ]);

      // Canal thinking no debe acumularse en streamingText visible
      const afterThinking = applyCoachChatStreamEvent(state, {
        type: 'delta',
        channel: 'thinking',
        text: 'Razonamiento interno',
      });
      expect(afterThinking.streamingText).toBe('');

      const afterOut1 = applyCoachChatStreamEvent(afterThinking, {
        type: 'delta',
        channel: 'output',
        text: 'Hola ',
      });
      const afterOut2 = applyCoachChatStreamEvent(afterOut1, {
        type: 'delta',
        channel: 'output',
        text: 'atleta.',
      });
      expect(afterOut2.streamingText).toBe('Hola atleta.');

      // error mantiene estado inmutable
      const afterErr = applyCoachChatStreamEvent(afterOut2, { type: 'error', error: 'Boom' });
      expect(afterErr).toBe(afterOut2);

      // un tool_call en una ronda posterior limpia cualquier borrador previo de streamingText
      const afterNextTool = applyCoachChatStreamEvent(afterOut2, {
        type: 'tool_call',
        round: 2,
        toolName: 'inspect_muscle_volume_recovery',
        args: {},
      });
      expect(afterNextTool.streamingText).toBe('');
      expect(afterNextTool.streamingTools).toHaveLength(2);
    });

    it('detecta cercanía al fondo y desancla/re-ancla el auto-scroll según el desplazamiento del usuario', () => {
      expect(
        isNearChatBottom({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500 })
      ).toBe(true);
      expect(
        isNearChatBottom({
          scrollTop: 500 - CHAT_SCROLL_BOTTOM_THRESHOLD_PX,
          scrollHeight: 1000,
          clientHeight: 500,
        })
      ).toBe(true);
      expect(
        isNearChatBottom({
          scrollTop: 500 - CHAT_SCROLL_BOTTOM_THRESHOLD_PX - 1,
          scrollHeight: 1000,
          clientHeight: 500,
        })
      ).toBe(false);

      // Sin overflow real permanece anclado
      expect(
        computeNextAutoScrollPinned({
          wasPinned: false,
          prevScrollTop: 0,
          scrollTop: 0,
          scrollHeight: 400,
          clientHeight: 500,
        })
      ).toBe(true);

      // Usuario sube aunque sea 15 px desde el fondo mientras estaba anclado -> se desancla de inmediato
      expect(
        computeNextAutoScrollPinned({
          wasPinned: true,
          prevScrollTop: 500,
          scrollTop: 485,
          scrollHeight: 1000,
          clientHeight: 500,
        })
      ).toBe(false);

      // Usuario desanclado baja un poco pero sigue lejos del fondo -> sigue desanclado
      expect(
        computeNextAutoScrollPinned({
          wasPinned: false,
          prevScrollTop: 200,
          scrollTop: 320,
          scrollHeight: 1000,
          clientHeight: 500,
        })
      ).toBe(false);

      // Usuario desanclado baja hasta entrar en el umbral -> vuelve a anclarse
      expect(
        computeNextAutoScrollPinned({
          wasPinned: false,
          prevScrollTop: 320,
          scrollTop: 460,
          scrollHeight: 1000,
          clientHeight: 500,
        })
      ).toBe(true);

      // Usuario anclado avanzando hacia abajo (p. ej. animación smooth tras pulsar «Ir al final») -> mantiene anclaje
      expect(
        computeNextAutoScrollPinned({
          wasPinned: true,
          prevScrollTop: 200,
          scrollTop: 350,
          scrollHeight: 1000,
          clientHeight: 500,
        })
      ).toBe(true);

      // Contenido encoge al terminar streaming y el navegador clampa scrollTop pegado al fondo -> mantiene anclaje
      expect(
        computeNextAutoScrollPinned({
          wasPinned: true,
          prevScrollTop: 500,
          scrollTop: 470,
          scrollHeight: 970,
          clientHeight: 500,
        })
      ).toBe(true);
    });
  });

  describe('CoachPanel (parseCoachStreamEvent & reduceCoachLiveEvent)', () => {
    it('valida tipos de evento y reduce un ciclo completo hasta run_done', () => {
      expect(
        parseCoachStreamEvent(JSON.stringify({ type: 'run_done', runId: 5, status: 'done' }), 'run_done')
      ).toEqual({ type: 'run_done', runId: 5, status: 'done' });
      expect(
        parseCoachStreamEvent(JSON.stringify({ type: 'run_start', runId: 5 }), 'run_done')
      ).toBeNull();
      expect(parseCoachStreamEvent('{bad-json', 'snapshot')).toBeNull();

      let s = INITIAL_COACH_LIVE_REDUCER_STATE;

      s = reduceCoachLiveEvent(s, {
        type: 'snapshot',
        state: {
          ...IDLE_LIVE_STATE,
          active: true,
          runId: 10,
          tailChannel: 'output',
          tailText: 'Texto previo',
        },
      });
      expect(s.liveState.runId).toBe(10);
      expect(s.streamTokens.map((t) => t.text).join('')).toContain('Texto previo');

      s = reduceCoachLiveEvent(s, {
        type: 'run_start',
        runId: 11,
        period: 'day',
        rangeStart: '2026-12-11',
        scope: 'overview',
        strategy: 'v2_investigator',
      });
      expect(s.liveState.runId).toBe(11);
      expect(s.liveTools).toEqual([]);
      expect(s.streamTokens).toEqual([]);

      s = reduceCoachLiveEvent(s, {
        type: 'phase_start',
        runId: 11,
        phase: {
          role: 'investigator',
          label: 'Investigando',
          index: 1,
          total: 3,
          model: 'test-model',
          channel: null,
          startedAt: 1000,
        },
      });
      s = reduceCoachLiveEvent(s, {
        type: 'tool_call',
        runId: 11,
        round: 1,
        toolName: 'inspect_day_timeline',
        args: {},
      });
      s = reduceCoachLiveEvent(s, {
        type: 'tool_result',
        runId: 11,
        round: 1,
        toolName: 'inspect_day_timeline',
        summary: 'OK',
        evidenceIds: ['day:2026-12-11'],
      });
      // tool_result huérfano también se registra como done
      s = reduceCoachLiveEvent(s, {
        type: 'tool_result',
        runId: 11,
        round: 1,
        toolName: 'orphan_tool',
        summary: 'Huérfano',
        evidenceIds: [],
      });
      expect(s.liveTools).toHaveLength(2);
      expect(s.liveTools[0]?.done).toBe(true);
      expect(s.liveTools[1]?.toolName).toBe('orphan_tool');

      // Delta en thinking y cambio de canal a output (debe limpiar streamTokens previos)
      s = reduceCoachLiveEvent(s, {
        type: 'delta',
        runId: 11,
        role: 'investigator',
        channel: 'thinking',
        text: 'Pensando...',
      });
      expect(s.streamTokens.map((t) => t.text).join('')).toContain('Pensando');

      s = reduceCoachLiveEvent(s, {
        type: 'delta',
        runId: 11,
        role: 'investigator',
        channel: 'output',
        text: 'Respuesta final',
      });
      const outText = s.streamTokens.map((t) => t.text).join('');
      expect(outText).toContain('Respuesta final');
      expect(outText).not.toContain('Pensando');

      // phase_done deduplica mismo role
      s = reduceCoachLiveEvent(s, {
        type: 'phase_done',
        runId: 11,
        role: 'investigator',
        label: 'Investigando',
        ms: 100,
        tokens: 20,
      });
      s = reduceCoachLiveEvent(s, {
        type: 'phase_done',
        runId: 11,
        role: 'investigator',
        label: 'Investigando v2',
        ms: 150,
        tokens: 30,
      });
      expect(s.liveState.completedPhases).toHaveLength(1);
      expect(s.liveState.completedPhases[0]?.label).toBe('Investigando v2');

      // run_done resetea estado limpio
      s = reduceCoachLiveEvent(s, {
        type: 'run_done',
        runId: 11,
        period: 'day',
        rangeStart: '2026-12-11',
        status: 'done',
      });
      expect(s.liveState).toEqual(IDLE_LIVE_STATE);
      expect(s.liveTools).toEqual([]);
      expect(s.streamTokens).toEqual([]);
      expect(s.tailChannel).toBeNull();
    });
  });

  describe('ActiveStrengthWorkoutPanel (applyBlockEquipmentSelection)', () => {
    it('reconstruye bloques sin series completadas y rellena solo vacías cuando ya hay completadas, conservando assisted y options', () => {
      let seq = 0;
      const makeUid = () => `u_${++seq}`;

      const exercise = makeExercise({
        id: 1,
        name: 'Press banca',
        equipment: null,
        byEquipment: [
          {
            equipment: 'dumbbell',
            bestWeightKg: 26,
            best1RmKg: 34,
            workoutCount: 3,
            previousSession: {
              workoutId: 1,
              workoutName: 'Empuje previo',
              dateIso: '2026-12-01',
              sets: [{ setNumber: 1, setType: 'normal', weightKg: 24, loadLabel: null, reps: 10, rir: 2 }],
            },
          },
        ],
      });

      const emptyDraftBlocks: DraftExerciseBlock[] = [
        {
          exerciseId: 1,
          equipment: null,
          targetHint: '2 × 10',
          defaultReps: 10,
          suggestedTarget: {
            recommendedWeightKg: 26,
            recommendedReps: 10,
            recommendedRir: 2,
            lastEquipment: 'dumbbell',
            progressionAction: 'push',
            rationale: 'Subir carga',
          },
          sets: [
            { uid: 's1', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '10', rirInput: '', isCompleted: false },
          ],
        },
      ];

      const rebuilt = applyBlockEquipmentSelection({
        blocks: emptyDraftBlocks,
        blockIndex: 0,
        nextVal: 'dumbbell',
        exercise,
        loadMode: 'weight',
        defaultLoadLabel: null,
        makeUid,
      });
      expect(rebuilt[0]?.equipment).toBe('dumbbell');
      expect(rebuilt[0]?.sets[0]?.weightInput).toBe('26');

      // Con una serie completada y otra con peso manual, solo rellena la fila vacía no completada
      const assistedEx = makeExercise({
        id: 2,
        loadMode: 'assisted',
        equipment: null,
        byEquipment: [
          {
            equipment: 'machine',
            bestWeightKg: 0,
            best1RmKg: null,
            workoutCount: 2,
            previousSession: {
              workoutId: 2,
              workoutName: 'Tirón previo',
              dateIso: '2026-12-02',
              sets: [
                { setNumber: 1, setType: 'normal', weightKg: 15, loadLabel: null, reps: 8, rir: 2 },
                { setNumber: 2, setType: 'normal', weightKg: 10, loadLabel: null, reps: 8, rir: 1 },
                { setNumber: 3, setType: 'normal', weightKg: 0, loadLabel: null, reps: 6, rir: 1 },
              ],
            },
          },
        ],
      });

      const partialBlocks: DraftExerciseBlock[] = [
        {
          exerciseId: 2,
          equipment: null,
          targetHint: null,
          defaultReps: 8,
          sets: [
            { uid: 'a1', setType: 'normal', weightInput: '20', loadLabel: null, repsInput: '8', rirInput: '2', isCompleted: true },
            { uid: 'a2', setType: 'normal', weightInput: '12', loadLabel: null, repsInput: '8', rirInput: '2', isCompleted: false },
            { uid: 'a3', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '', rirInput: '', isCompleted: false },
          ],
        },
      ];

      const mergedPartial = applyBlockEquipmentSelection({
        blocks: partialBlocks,
        blockIndex: 0,
        nextVal: 'machine',
        exercise: assistedEx,
        loadMode: 'assisted',
        defaultLoadLabel: null,
        makeUid,
      });
      expect(mergedPartial[0]?.sets[0]?.weightInput).toBe('20');
      expect(mergedPartial[0]?.sets[1]?.weightInput).toBe('12');
      expect(mergedPartial[0]?.sets[2]?.weightInput).toBe('0');
      expect(mergedPartial[0]?.sets[2]?.repsInput).toBe('6');

      // loadMode options conserva loadLabel
      const optionsEx = makeExercise({
        id: 3,
        loadMode: 'options',
        loadOptions: ['Verde', 'Morada'],
        byEquipment: [
          {
            equipment: 'band',
            bestWeightKg: null,
            best1RmKg: null,
            workoutCount: 1,
            previousSession: {
              workoutId: 3,
              workoutName: 'Bandas previo',
              dateIso: '2026-12-03',
              sets: [{ setNumber: 1, setType: 'normal', weightKg: 0, loadLabel: 'Morada', reps: 12, rir: 2 }],
            },
          },
        ],
      });
      const optResult = applyBlockEquipmentSelection({
        blocks: [
          {
            exerciseId: 3,
            equipment: null,
            targetHint: null,
            defaultReps: 12,
            sets: [
              { uid: 'o1', setType: 'normal', weightInput: '', loadLabel: 'Verde', repsInput: '12', rirInput: '', isCompleted: false },
            ],
          },
        ],
        blockIndex: 0,
        nextVal: 'band',
        exercise: optionsEx,
        loadMode: 'options',
        defaultLoadLabel: 'Verde',
        makeUid,
      });
      expect(optResult[0]?.sets[0]?.loadLabel).toBe('Morada');

      // Con pirámide previa y suggestedTarget, solo la serie máxima recibe el objetivo (tanto en reconstrucción como en relleno parcial)
      const pyramidEx = makeExercise({
        id: 4,
        name: 'Sentadilla libre',
        equipment: null,
        byEquipment: [
          {
            equipment: 'barbell',
            bestWeightKg: 90,
            best1RmKg: 105,
            workoutCount: 4,
            previousSession: {
              workoutId: 4,
              workoutName: 'Pierna previa',
              dateIso: '2026-12-03',
              sets: [
                { setNumber: 1, setType: 'normal', weightKg: 20, loadLabel: null, reps: 11, rir: 4 },
                { setNumber: 2, setType: 'normal', weightKg: 50, loadLabel: null, reps: 10, rir: 3 },
                { setNumber: 3, setType: 'normal', weightKg: 70, loadLabel: null, reps: 10, rir: 2 },
                { setNumber: 4, setType: 'normal', weightKg: 90, loadLabel: null, reps: 5, rir: 2 },
              ],
            },
          },
        ],
      });

      const pyramidSuggestedTarget = {
        recommendedWeightKg: 92.5,
        recommendedReps: 5,
        recommendedRir: 2,
        lastEquipment: 'barbell' as const,
        progressionAction: 'push' as const,
        rationale: 'Subir carga',
      };

      const pyramidFull = applyBlockEquipmentSelection({
        blocks: [
          {
            exerciseId: 4,
            equipment: null,
            targetHint: '3 × 8-10 reps',
            defaultReps: 9,
            suggestedTarget: pyramidSuggestedTarget,
            sets: [
              { uid: 'p1', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '9', rirInput: '', isCompleted: false },
            ],
          },
        ],
        blockIndex: 0,
        nextVal: 'barbell',
        exercise: pyramidEx,
        loadMode: 'weight',
        defaultLoadLabel: null,
        makeUid,
      });

      expect(pyramidFull[0]?.sets).toHaveLength(4);
      expect(pyramidFull[0]?.sets[0]).toMatchObject({ weightInput: '20', repsInput: '11', rirInput: '4' });
      expect(pyramidFull[0]?.sets[1]).toMatchObject({ weightInput: '50', repsInput: '10', rirInput: '3' });
      expect(pyramidFull[0]?.sets[2]).toMatchObject({ weightInput: '70', repsInput: '10', rirInput: '2' });
      expect(pyramidFull[0]?.sets[3]).toMatchObject({ weightInput: '92.5', repsInput: '5', rirInput: '2' });

      const pyramidPartial = applyBlockEquipmentSelection({
        blocks: [
          {
            exerciseId: 4,
            equipment: null,
            targetHint: '3 × 8-10 reps',
            defaultReps: 9,
            suggestedTarget: pyramidSuggestedTarget,
            sets: [
              { uid: 'pp1', setType: 'normal', weightInput: '20', loadLabel: null, repsInput: '11', rirInput: '4', isCompleted: true },
              { uid: 'pp2', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '', rirInput: '', isCompleted: false },
              { uid: 'pp3', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '', rirInput: '', isCompleted: false },
              { uid: 'pp4', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '', rirInput: '', isCompleted: false },
            ],
          },
        ],
        blockIndex: 0,
        nextVal: 'barbell',
        exercise: pyramidEx,
        loadMode: 'weight',
        defaultLoadLabel: null,
        makeUid,
      });

      expect(pyramidPartial[0]?.sets[0]).toMatchObject({ weightInput: '20', repsInput: '11', isCompleted: true });
      expect(pyramidPartial[0]?.sets[1]).toMatchObject({ weightInput: '50', repsInput: '10', rirInput: '3' });
      expect(pyramidPartial[0]?.sets[2]).toMatchObject({ weightInput: '70', repsInput: '10', rirInput: '2' });
      expect(pyramidPartial[0]?.sets[3]).toMatchObject({ weightInput: '92.5', repsInput: '5', rirInput: '2' });
    });
  });

  describe('useWorkoutLauncher (buildRepeatedStrengthBlocks)', () => {
    it('agrupa por (exerciseId, equipment), separa equipamientos distintos y mapea assisted/bodyweight/options', () => {
      let seq = 0;
      const makeUid = () => `rep_${++seq}`;
      const exMap = new Map<number, FitnessExerciseDTO>([
        [1, makeExercise({ id: 1, name: 'Press banca', equipment: null, loadMode: 'weight' })],
        [2, makeExercise({ id: 2, name: 'Fondos asistidos', equipment: 'machine', loadMode: 'assisted' })],
        [3, makeExercise({ id: 3, name: 'Flexiones', equipment: 'bodyweight', loadMode: 'bodyweight' })],
        [4, makeExercise({ id: 4, name: 'Facepull banda', equipment: 'band', loadMode: 'options', loadOptions: ['Suave', 'Fuerte'] })],
      ]);

      const pastSets: FitnessWorkoutDTO['sets'] = [
        {
          id: 1, exerciseId: 1, exerciseName: 'Press banca', muscleGroup: 'chest',
          equipment: 'barbell', loadMode: 'weight', loadUnit: null, setNumber: 1, setType: 'normal',
          weightKg: 80, loadLabel: null, reps: 8, rir: 2, isCompleted: true, isPr: false,
        },
        {
          id: 2, exerciseId: 1, exerciseName: 'Press banca', muscleGroup: 'chest',
          equipment: 'dumbbell', loadMode: 'weight', loadUnit: null, setNumber: 2, setType: 'normal',
          weightKg: 30, loadLabel: null, reps: 10, rir: 1, isCompleted: true, isPr: true,
        },
        {
          id: 3, exerciseId: 1, exerciseName: 'Press banca', muscleGroup: 'chest',
          equipment: 'barbell', loadMode: 'weight', loadUnit: null, setNumber: 3, setType: 'normal',
          weightKg: 85, loadLabel: null, reps: 6, rir: 1, isCompleted: true, isPr: false,
        },
        {
          id: 4, exerciseId: 2, exerciseName: 'Fondos asistidos', muscleGroup: 'triceps',
          equipment: 'machine', loadMode: 'assisted', loadUnit: null, setNumber: 1, setType: 'normal',
          weightKg: 0, loadLabel: null, reps: 8, rir: null, isCompleted: true, isPr: false,
        },
        {
          id: 5, exerciseId: 3, exerciseName: 'Flexiones', muscleGroup: 'chest',
          equipment: 'bodyweight', loadMode: 'bodyweight', loadUnit: null, setNumber: 1, setType: 'normal',
          weightKg: 0, loadLabel: null, reps: 15, rir: 2, isCompleted: true, isPr: false,
        },
        {
          id: 6, exerciseId: 4, exerciseName: 'Facepull banda', muscleGroup: 'shoulders',
          equipment: 'band', loadMode: 'options', loadUnit: null, setNumber: 1, setType: 'normal',
          weightKg: 0, loadLabel: null, reps: 15, rir: 2, isCompleted: true, isPr: false,
        },
      ];

      const blocks = buildRepeatedStrengthBlocks(pastSets, exMap, makeUid);
      expect(blocks).toHaveLength(5);
      expect(blocks[0]).toMatchObject({ exerciseId: 1, equipment: 'barbell' });
      expect(blocks[0]?.sets).toHaveLength(2);
      expect(blocks[0]?.sets.every((s) => s.isCompleted === false)).toBe(true);
      expect(blocks[1]).toMatchObject({ exerciseId: 1, equipment: 'dumbbell' });
      expect(blocks[1]?.sets).toHaveLength(1);
      expect(blocks[2]?.sets[0]?.weightInput).toBe('0'); // assisted 0kg -> '0'
      expect(blocks[3]?.sets[0]?.weightInput).toBe(''); // bodyweight -> ''
      expect(blocks[4]?.sets[0]?.loadLabel).toBe('Suave'); // options fallback al primer option
    });
  });

  describe('buildExerciseGoogleSearchUrl', () => {
    it('construye la URL de búsqueda en Google codificada con sufijo ejercicio', () => {
      expect(buildExerciseGoogleSearchUrl('Pájaros con mancuernas')).toBe(
        'https://www.google.com/search?q=P%C3%A1jaros%20con%20mancuernas%20ejercicio'
      );
      expect(buildExerciseGoogleSearchUrl('  Facepull  ')).toBe(
        'https://www.google.com/search?q=Facepull%20ejercicio'
      );
      expect(buildExerciseGoogleSearchUrl('   ')).toBe(
        'https://www.google.com/search?q=ejercicio'
      );
    });
  });
});
