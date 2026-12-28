import type {
  CoachLiveStateDTO,
  CoachStreamChannel,
  CoachStreamEventDTO,
} from '../../../shared/types.js';

const DELTA_BATCH_MS = 75;
const LIVE_TAIL_MAX_CHARS = 1200;

export function createIdleLiveState(): CoachLiveStateDTO {
  return {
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
}

export class CoachLiveStreamHub {
  private readonly liveListeners = new Set<(event: CoachStreamEventDTO) => void>();
  private liveState: CoachLiveStateDTO = createIdleLiveState();
  private pendingDelta: {
    runId: number;
    role: string;
    channel: CoachStreamChannel;
    text: string;
  } | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  getLiveState(): CoachLiveStateDTO {
    return {
      ...this.liveState,
      completedPhases: [...this.liveState.completedPhases],
    };
  }

  getStateRef(): CoachLiveStateDTO {
    return this.liveState;
  }

  setState(next: CoachLiveStateDTO): void {
    this.liveState = next;
  }

  resetToIdle(): void {
    this.liveState = createIdleLiveState();
  }

  subscribe(listener: (event: CoachStreamEventDTO) => void): () => void {
    this.liveListeners.add(listener);
    return () => {
      this.liveListeners.delete(listener);
    };
  }

  emit(event: CoachStreamEventDTO): void {
    for (const listener of this.liveListeners) {
      try {
        listener(event);
      } catch {
        // Ignore dead listeners
      }
    }
  }

  flushDelta(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.pendingDelta) return;
    const d = this.pendingDelta;
    this.pendingDelta = null;

    if (this.liveState.active && this.liveState.runId === d.runId) {
      if (this.liveState.tailChannel !== d.channel) {
        this.liveState.tailText = d.text.slice(-LIVE_TAIL_MAX_CHARS);
        this.liveState.tailChannel = d.channel;
      } else {
        this.liveState.tailText = (this.liveState.tailText + d.text).slice(-LIVE_TAIL_MAX_CHARS);
      }
      if (this.liveState.phase && this.liveState.phase.role === d.role) {
        this.liveState.phase = { ...this.liveState.phase, channel: d.channel };
      }
    }

    this.emit({
      type: 'delta',
      runId: d.runId,
      role: d.role,
      channel: d.channel,
      text: d.text,
    });
  }

  queueDelta(runId: number, role: string, channel: CoachStreamChannel, text: string): void {
    if (!text) return;
    if (
      this.pendingDelta &&
      this.pendingDelta.runId === runId &&
      this.pendingDelta.role === role &&
      this.pendingDelta.channel === channel
    ) {
      this.pendingDelta.text += text;
    } else {
      this.flushDelta();
      this.pendingDelta = { runId, role, channel, text };
    }

    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushDelta();
      }, DELTA_BATCH_MS);
    }
  }
}
