import { useSyncExternalStore } from 'react';

// Single ref-counted 1Hz shared clock across all live workout components
const sharedClockListeners = new Set<() => void>();
let sharedClockIntervalId: number | null = null;
let sharedClockNowSec = Math.floor(Date.now() / 1000);

function subscribeSharedClock(listener: () => void): () => void {
  sharedClockListeners.add(listener);
  if (sharedClockIntervalId === null && typeof window !== 'undefined') {
    sharedClockNowSec = Math.floor(Date.now() / 1000);
    sharedClockIntervalId = window.setInterval(() => {
      sharedClockNowSec = Math.floor(Date.now() / 1000);
      for (const fn of sharedClockListeners) fn();
    }, 1000);
  }
  return () => {
    sharedClockListeners.delete(listener);
    if (sharedClockListeners.size === 0 && sharedClockIntervalId !== null && typeof window !== 'undefined') {
      window.clearInterval(sharedClockIntervalId);
      sharedClockIntervalId = null;
    }
  };
}

export function useSharedClockSec(enabled: boolean): number {
  return useSyncExternalStore(
    enabled ? subscribeSharedClock : () => () => {},
    () => (enabled ? sharedClockNowSec : Math.floor(Date.now() / 1000)),
    () => 0
  );
}

export function getActiveSharedClockListenerCount(): number {
  return sharedClockListeners.size;
}

export function useActiveWorkoutClock(enabled: boolean): number {
  return useSharedClockSec(enabled);
}
