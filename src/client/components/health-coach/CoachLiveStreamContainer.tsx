import { useEffect, useReducer } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CoachStreamEventDTO } from '../../../shared/types.js';
import { invalidateSwApiDataCache } from '../../lib/coach-recovery.js';
import { CoachLiveStreamCard } from './CoachLiveStreamCard.js';
import {
  INITIAL_COACH_LIVE_REDUCER_STATE,
  parseCoachStreamEvent,
  reduceCoachLiveEvent,
} from './coach-live-reducer.js';

export function CoachLiveStreamContainer({ isStarting }: { isStarting: boolean }) {
  const qc = useQueryClient();
  const [liveReducerState, dispatchLiveEvent] = useReducer(
    reduceCoachLiveEvent,
    INITIAL_COACH_LIVE_REDUCER_STATE
  );
  const { liveState, liveTools, streamTokens } = liveReducerState;

  useEffect(() => {
    const es = new EventSource('/api/health-coach/stream', { withCredentials: true });

    const dispatchTypedEvent = <T extends CoachStreamEventDTO['type']>(
      raw: MessageEvent<string>,
      expectedType: T
    ): boolean => {
      const ev = parseCoachStreamEvent(raw.data, expectedType);
      if (!ev) return false;
      dispatchLiveEvent(ev);
      return true;
    };

    const onSnapshot = (e: Event) => {
      dispatchTypedEvent(e as MessageEvent<string>, 'snapshot');
    };
    const onRunStart = (e: Event) => {
      dispatchTypedEvent(e as MessageEvent<string>, 'run_start');
    };
    const onToolCall = (e: Event) => {
      dispatchTypedEvent(e as MessageEvent<string>, 'tool_call');
    };
    const onToolResult = (e: Event) => {
      dispatchTypedEvent(e as MessageEvent<string>, 'tool_result');
    };
    const onPhaseStart = (e: Event) => {
      dispatchTypedEvent(e as MessageEvent<string>, 'phase_start');
    };
    const onDelta = (e: Event) => {
      dispatchTypedEvent(e as MessageEvent<string>, 'delta');
    };
    const onPhaseDone = (e: Event) => {
      dispatchTypedEvent(e as MessageEvent<string>, 'phase_done');
    };
    const onRunDone = (e: Event) => {
      if (!dispatchTypedEvent(e as MessageEvent<string>, 'run_done')) return;
      void invalidateSwApiDataCache();
      void qc.invalidateQueries({ queryKey: ['health-coach-runs'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-hypotheses'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-playbook'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-status'] });
    };

    es.addEventListener('snapshot', onSnapshot);
    es.addEventListener('run_start', onRunStart);
    es.addEventListener('phase_start', onPhaseStart);
    es.addEventListener('tool_call', onToolCall);
    es.addEventListener('tool_result', onToolResult);
    es.addEventListener('delta', onDelta);
    es.addEventListener('phase_done', onPhaseDone);
    es.addEventListener('run_done', onRunDone);

    return () => {
      es.removeEventListener('snapshot', onSnapshot);
      es.removeEventListener('run_start', onRunStart);
      es.removeEventListener('phase_start', onPhaseStart);
      es.removeEventListener('tool_call', onToolCall);
      es.removeEventListener('tool_result', onToolResult);
      es.removeEventListener('delta', onDelta);
      es.removeEventListener('phase_done', onPhaseDone);
      es.removeEventListener('run_done', onRunDone);
      es.close();
    };
  }, [qc]);

  return (
    <CoachLiveStreamCard
      liveState={liveState}
      tokens={streamTokens}
      isStarting={isStarting}
      liveTools={liveTools}
    />
  );
}
