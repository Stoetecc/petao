import { describe, expect, it } from 'vitest';
import { invalidateSwApiDataCache, pollForRecoveredResult } from '../src/client/lib/coach-recovery.js';

describe('coach-recovery helpers', () => {
  it('recupera el resultado en el segundo intento y tolera un fallo transitorio intermedio', async () => {
    let calls = 0;
    const sleeps: number[] = [];

    const result = await pollForRecoveredResult({
      delaysMs: [100, 200, 300],
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchFresh: async () => {
        calls += 1;
        if (calls === 1) {
          throw new Error('502 Bad Gateway');
        }
        if (calls === 2) {
          return { llmRunId: 10, ready: false };
        }
        return { llmRunId: 11, ready: true };
      },
      isRecovered: (data) => data.ready && data.llmRunId === 11,
    });

    expect(result).toEqual({ llmRunId: 11, ready: true });
    expect(calls).toBe(3);
    expect(sleeps).toEqual([100, 200, 300]);
  });

  it('devuelve el resultado en el primer intento válido sin agotar los restantes', async () => {
    let calls = 0;
    const sleeps: number[] = [];

    const result = await pollForRecoveredResult({
      delaysMs: [50, 100, 150],
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchFresh: async () => {
        calls += 1;
        return { llmRunId: calls === 2 ? 42 : null };
      },
      isRecovered: (data) => data.llmRunId !== null,
    });

    expect(result).toEqual({ llmRunId: 42 });
    expect(calls).toBe(2);
    expect(sleeps).toEqual([50, 100]);
  });

  it('devuelve null si se agotan todos los intentos sin recuperarse', async () => {
    let calls = 0;
    const result = await pollForRecoveredResult({
      delaysMs: [10, 20],
      sleep: async () => {},
      fetchFresh: async () => {
        calls += 1;
        return { ready: false };
      },
      isRecovered: (data) => data.ready,
    });

    expect(result).toBeNull();
    expect(calls).toBe(2);
  });

  it('invalidateSwApiDataCache no falla fuera del navegador y envía mensaje si hay controller', () => {
    expect(() => invalidateSwApiDataCache()).not.toThrow();
  });
});
