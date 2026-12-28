import type {
  CoachLiveStateDTO,
  CoachStreamEventDTO,
} from '../../../shared/types.js';
import { getLocale } from '../../i18n/index.js';
import type { LiveToolTraceItem } from './CoachLiveStreamCard.js';
import { appendStreamTokens, cleanStreamText, type StreamToken } from './stream-utils.js';

export const IDLE_LIVE_STATE: CoachLiveStateDTO = {
  active: false,
  runId: null,
  period: null,
  rangeStart: null,
  scope: null,
  strategy: null,
  phase: null,
  completedPhases: [],
  tailText: '',
  tailChannel: null,
};

export interface CoachLiveReducerState {
  liveState: CoachLiveStateDTO;
  liveTools: LiveToolTraceItem[];
  streamTokens: StreamToken[];
  tailChannel: CoachLiveStateDTO['tailChannel'];
  nextTokenId: number;
}

export const INITIAL_COACH_LIVE_REDUCER_STATE: CoachLiveReducerState = {
  liveState: IDLE_LIVE_STATE,
  liveTools: [],
  streamTokens: [],
  tailChannel: null,
  nextTokenId: 1,
};

/** Parsea el campo `data` de un MessageEvent SSE comprobando que coincida con el tipo esperado. */
export function parseCoachStreamEvent<T extends CoachStreamEventDTO['type']>(
  rawData: string,
  expectedType: T
): Extract<CoachStreamEventDTO, { type: T }> | null {
  try {
    const parsed = JSON.parse(rawData) as CoachStreamEventDTO;
    return parsed.type === expectedType
      ? (parsed as Extract<CoachStreamEventDTO, { type: T }>)
      : null;
  } catch {
    return null;
  }
}

/** Reduce los eventos EventSource del análisis en vivo del Coach a un estado inmutable. */
export function reduceCoachLiveEvent(
  state: CoachLiveReducerState,
  ev: CoachStreamEventDTO
): CoachLiveReducerState {
  switch (ev.type) {
    case 'snapshot': {
      const cleaned = cleanStreamText(ev.state.tailText, ev.state.tailChannel, getLocale());
      if (cleaned) {
        const res = appendStreamTokens([], cleaned, state.nextTokenId, { animate: false });
        return {
          ...state,
          liveState: ev.state,
          tailChannel: ev.state.tailChannel,
          streamTokens: res.tokens,
          nextTokenId: res.nextId,
        };
      }
      return {
        ...state,
        liveState: ev.state,
        tailChannel: ev.state.tailChannel,
        streamTokens: [],
      };
    }
    case 'run_start':
      return {
        ...state,
        tailChannel: null,
        liveState: {
          active: true,
          runId: ev.runId,
          period: ev.period,
          rangeStart: ev.rangeStart,
          scope: ev.scope ?? null,
          strategy: ev.strategy,
          phase: null,
          completedPhases: [],
          tailText: '',
          tailChannel: null,
        },
        liveTools: [],
        streamTokens: [],
      };
    case 'tool_call':
      return {
        ...state,
        liveTools: [
          ...state.liveTools,
          {
            id: `${ev.runId}-${ev.round}-${ev.toolName}-${state.liveTools.length}`,
            round: ev.round,
            toolName: ev.toolName,
            args: ev.args,
            done: false,
          },
        ],
      };
    case 'tool_result': {
      const idx = state.liveTools.findIndex(
        (item) => !item.done && item.round === ev.round && item.toolName === ev.toolName
      );
      if (idx === -1) {
        return {
          ...state,
          liveTools: [
            ...state.liveTools,
            {
              id: `${ev.runId}-${ev.round}-${ev.toolName}-${state.liveTools.length}`,
              round: ev.round,
              toolName: ev.toolName,
              summary: ev.summary,
              evidenceIds: ev.evidenceIds,
              done: true,
            },
          ],
        };
      }
      return {
        ...state,
        liveTools: state.liveTools.map((item, i) =>
          i === idx
            ? {
                ...item,
                summary: ev.summary,
                evidenceIds: ev.evidenceIds,
                done: true,
              }
            : item
        ),
      };
    }
    case 'phase_start':
      return {
        ...state,
        tailChannel: null,
        liveState: {
          ...state.liveState,
          active: true,
          runId: ev.runId,
          phase: ev.phase,
          tailText: '',
          tailChannel: null,
        },
        streamTokens: [],
      };
    case 'delta': {
      const cleaned = cleanStreamText(ev.text, ev.channel);
      const channelChanged = state.tailChannel !== null && state.tailChannel !== ev.channel;
      let nextStreamTokens = state.streamTokens;
      let nextTokenId = state.nextTokenId;
      if (channelChanged) {
        if (cleaned) {
          const res = appendStreamTokens([], cleaned, nextTokenId, { animate: true });
          nextTokenId = res.nextId;
          nextStreamTokens = res.tokens;
        } else {
          nextStreamTokens = [];
        }
      } else if (cleaned) {
        const res = appendStreamTokens(nextStreamTokens, cleaned, nextTokenId, { animate: true });
        nextTokenId = res.nextId;
        nextStreamTokens = res.tokens;
      }
      return {
        ...state,
        tailChannel: ev.channel,
        streamTokens: nextStreamTokens,
        nextTokenId,
        liveState: {
          ...state.liveState,
          active: true,
          tailChannel: ev.channel,
          phase:
            state.liveState.phase && state.liveState.phase.role === ev.role
              ? { ...state.liveState.phase, channel: ev.channel }
              : state.liveState.phase,
        },
      };
    }
    case 'phase_done':
      return {
        ...state,
        liveState: {
          ...state.liveState,
          completedPhases: [
            ...state.liveState.completedPhases.filter((cp) => cp.role !== ev.role),
            { role: ev.role, label: ev.label, ms: ev.ms, tokens: ev.tokens },
          ],
        },
      };
    case 'run_done':
      return {
        ...state,
        tailChannel: null,
        liveState: IDLE_LIVE_STATE,
        liveTools: [],
        streamTokens: [],
      };
    default:
      return state;
  }
}
