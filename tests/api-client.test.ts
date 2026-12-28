import { afterEach, describe, expect, it, vi } from 'vitest';
import { invalidateQueriesForRevalidatedPath } from '../src/client/App.js';
import { ApiError, apiFetch, isOfflineOrTransientNetworkError } from '../src/client/lib/api.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('Cliente API (apiFetch & isOfflineOrTransientNetworkError)', () => {
  it('incluye credentials: include y añade Content-Type: application/json solo cuando hay body', async () => {
    const seen: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), init });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const getRes = await apiFetch<{ ok: boolean }>('/api/health');
    expect(getRes).toEqual({ ok: true });
    expect(seen[0]?.init?.credentials).toBe('include');
    expect((seen[0]?.init?.headers as Record<string, string>)['Content-Type']).toBeUndefined();

    await apiFetch<{ ok: boolean }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ theme: 'dark' }),
    });
    expect(seen[1]?.init?.credentials).toBe('include');
    expect((seen[1]?.init?.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    );
  });

  it('aborta peticiones que exceden timeoutMs y rechaza con AbortError', async () => {
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted', 'AbortError'));
        });
      })) as typeof fetch;

    await expect(apiFetch('/api/slow', { timeoutMs: 15 })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('devuelve undefined en HTTP 204 y string crudo en 200 texto plano', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('empty')) {
        return new Response(null, { status: 204 });
      }
      return new Response('pong-plain', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      });
    }) as typeof fetch;

    const empty = await apiFetch<void>('/api/empty');
    expect(empty).toBeUndefined();

    const plain = await apiFetch<string>('/api/plain');
    expect(plain).toBe('pong-plain');
  });

  it('extrae mensajes de ZodError, objetos error/message, texto plano y descarta HTML en errores HTTP', async () => {
    const responses: Array<() => Response> = [
      () =>
        new Response(JSON.stringify({ error: { issues: [{ message: 'Campo requerido' }] } }), {
          status: 400,
        }),
      () => new Response(JSON.stringify({ error: { message: 'Error estructurado' } }), { status: 422 }),
      () => new Response(JSON.stringify({ error: 'Sesión expirada' }), { status: 401 }),
      () => new Response(JSON.stringify({ message: 'Permiso denegado' }), { status: 403 }),
      () => new Response('X'.repeat(240), { status: 500 }),
      () => new Response('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', { status: 502 }),
    ];

    let idx = 0;
    globalThis.fetch = (async () => responses[idx++]!()) as typeof fetch;

    await expect(apiFetch('/api/1')).rejects.toMatchObject({
      status: 400,
      message: 'Campo requerido',
    });
    await expect(apiFetch('/api/2')).rejects.toMatchObject({
      status: 422,
      message: 'Error estructurado',
    });
    await expect(apiFetch('/api/3')).rejects.toMatchObject({
      status: 401,
      message: 'Sesión expirada',
    });
    await expect(apiFetch('/api/4')).rejects.toMatchObject({
      status: 403,
      message: 'Permiso denegado',
    });
    await expect(apiFetch('/api/5')).rejects.toMatchObject({
      status: 500,
      message: 'X'.repeat(200),
    });
    await expect(apiFetch('/api/6')).rejects.toMatchObject({
      status: 502,
      message: 'Error HTTP 502',
    });
  });

  it('clasifica correctamente errores transitorios/offline frente a errores de negocio o primitivos', () => {
    for (const status of [0, 408, 502, 503, 504]) {
      expect(isOfflineOrTransientNetworkError(new ApiError('transient', status))).toBe(true);
    }
    for (const status of [400, 401, 403, 404, 422, 500]) {
      expect(isOfflineOrTransientNetworkError(new ApiError('http', status))).toBe(false);
    }

    expect(isOfflineOrTransientNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isOfflineOrTransientNetworkError({ code: 'ECONNRESET' })).toBe(true);

    expect(isOfflineOrTransientNetworkError(null)).toBe(false);
    expect(isOfflineOrTransientNetworkError(undefined)).toBe(false);
    expect(isOfflineOrTransientNetworkError('network')).toBe(false);
    expect(isOfflineOrTransientNetworkError(503)).toBe(false);
    expect(isOfflineOrTransientNetworkError(false)).toBe(false);
  });
});

describe('invalidateQueriesForRevalidatedPath', () => {
  it('mapea todas las rutas API revalidadas a sus queryKeys e ignora rutas desconocidas', () => {
    const calls: string[][] = [];
    const spyQc = {
      invalidateQueries: (filters?: { queryKey?: readonly unknown[] }) => {
        if (filters?.queryKey) {
          calls.push(filters.queryKey.map(String));
        }
        return Promise.resolve();
      },
    };

    const run = (pathname: string, url?: string) => {
      calls.length = 0;
      invalidateQueriesForRevalidatedPath(
        spyQc as unknown as Parameters<typeof invalidateQueriesForRevalidatedPath>[0],
        pathname,
        url
      );
      return [...calls];
    };

    expect(run('/api/fitness/overview')).toEqual([['fitness-overview']]);
    expect(run('/api/fitness/routines/3')).toEqual([
      ['fitness-overview'],
      ['fitness-routine-audit'],
      ['coach-pre-workout'],
    ]);
    expect(run('/api/fitness/routine-audit')).toEqual([['fitness-routine-audit']]);
    expect(run('/api/fitness/workouts/9')).toEqual([
      ['fitness-overview'],
      ['cardio-overview'],
      ['fitness-banner'],
      ['fitness-routine-audit'],
      ['coach-pre-workout'],
    ]);
    expect(run('/api/fitness/cardio-overview')).toEqual([['cardio-overview']]);
    expect(run('/api/fitness/workouts/5/soundtrack')).toEqual([['workout-soundtrack', '5']]);
    expect(run('/api/checkins')).toEqual([
      ['daily-checkins'],
      ['daily-checkin-day'],
      ['daily-checkin-tags'],
      ['health-telemetry'],
      ['coach-pre-workout'],
      ['health-coach-analytics'],
      ['fitness-banner'],
    ]);
    expect(run('/api/fitness/exercises/4')).toEqual([
      ['fitness-overview'],
      ['fitness-exercise-history'],
    ]);
    expect(run('/api/fitness/banner')).toEqual([['fitness-banner']]);
    expect(run('/api/fitness/body-metrics')).toEqual([['fitness-overview'], ['body-telemetry']]);
    expect(run('/api/fitness/body-telemetry')).toEqual([['body-telemetry']]);
    expect(run('/api/fitness/health-logs')).toEqual([
      ['health-overview'],
      ['fitness-overview'],
      ['health-telemetry'],
    ]);
    expect(run('/api/fitness/health-telemetry')).toEqual([['health-telemetry']]);
    expect(run('/api/settings')).toEqual([['settings']]);
    expect(run('/api/health-coach/pre-workout')).toEqual([['coach-pre-workout']]);
    expect(run('/api/health-coach/runs/12')).toEqual([
      ['health-coach-runs'],
      ['health-coach-run-detail'],
    ]);
    expect(run('/api/health-coach/playbook')).toEqual([
      ['health-coach-playbook'],
      ['health-coach-hypotheses'],
    ]);
    expect(run('/api/health-coach/analytics')).toEqual([['health-coach-analytics']]);
    expect(
      run(
        '/api/health-coach/analytics',
        '/api/health-coach/analytics?period=day&rangeStart=2026-12-11&window=30d'
      )
    ).toEqual([['health-coach-analytics', 'day', '2026-12-11', '30d']]);
    expect(run('/api/unknown')).toEqual([]);
  });
});
