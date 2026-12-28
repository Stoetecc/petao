import { describe, expect, it, vi } from 'vitest';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_STORAGE_KEY,
  isChunkLoadError,
  reloadOnceForChunkError,
} from '../src/client/lib/lazy-retry.js';

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe('lazy-retry helpers', () => {
  it('detects browser dynamic import and chunk load errors', () => {
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module: https://petao.example/assets/SessionsPage.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://petao.example/assets/SessionsPage.js'))).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/index.css'))).toBe(true);
    const chunkErr = new Error('Loading chunk 42 failed.');
    chunkErr.name = 'ChunkLoadError';
    expect(isChunkLoadError(chunkErr)).toBe(true);
  });

  it('ignores unrelated runtime errors', () => {
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(false);
  });

  it('reloads once and enforces cooldown within CHUNK_RELOAD_COOLDOWN_MS', () => {
    const storage = createMemoryStorage();
    const reloadFn = vi.fn();

    expect(reloadOnceForChunkError(storage, 100_000, reloadFn)).toBe(true);
    expect(reloadFn).toHaveBeenCalledTimes(1);
    expect(storage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBe('100000');

    expect(reloadOnceForChunkError(storage, 100_000 + CHUNK_RELOAD_COOLDOWN_MS - 1, reloadFn)).toBe(false);
    expect(reloadFn).toHaveBeenCalledTimes(1);

    expect(reloadOnceForChunkError(storage, 100_000 + CHUNK_RELOAD_COOLDOWN_MS, reloadFn)).toBe(true);
    expect(reloadFn).toHaveBeenCalledTimes(2);
  });
});
