import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { createGracefulShutdown } from '../src/server/shutdown.js';
import { getTodayIsoMadrid, nowUnix, shiftDateIso } from '../src/server/utils/time.js';
import type {
  CoachChatStreamEventDTO,
  CoachChatThreadDTO,
  CoachChatThreadDetailDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const activeContexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch, shutdownSignal?: AbortSignal): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-coach-chat-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
    fetchImpl,
    shutdownSignal,
  });
  activeContexts.push(ctx);
  return ctx;
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

afterEach(() => {
  while (activeContexts.length > 0) {
    try {
      activeContexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // ignore close error
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function sseResponse(frames: Array<Record<string, unknown>>): Response {
  const body =
    frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

describe('Coach Chat Analítico Multi-turno (H6)', () => {
  it('gestiona ciclo CRUD de hilos y transmite SSE con tool_call, tool_result, delta y done persistiendo mensajes y evidencias', async () => {
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const yesterdayIso = shiftDateIso(todayIso, -1);

    let chatTurnCall = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/embeddings')) {
        return new Response(
          JSON.stringify({ data: [{ embedding: [0.1, 0.2, 0.3, 0.4] }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/chat/completions')) {
        chatTurnCall += 1;
        if (chatTurnCall === 1) {
          return sseResponse([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'tc_day_1',
                        function: {
                          name: 'inspect_day_bundle',
                          arguments: JSON.stringify({ dateIso: yesterdayIso, radiusDays: 1 }),
                        },
                      },
                    ],
                  },
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ]);
        }

        return sseResponse([
          { choices: [{ delta: { content: 'Ayer registraste 7.5 h de sueño y HRV de 64 ms ' } }] },
          { choices: [{ delta: { content: `[day:${yesterdayIso}].` } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]);
      }
      throw new Error(`Unexpected fetch URL in chat test: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const now = nowUnix();
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO health_daily_logs (date_iso, steps, sleep_minutes, resting_hr_bpm, hrv_ms, source, updated_at)
         VALUES (?, 9200, 450, 51, 64, 'google_health', ?), (?, 8500, 440, 52, 61, 'google_health', ?)`
      )
      .run(yesterdayIso, now, todayIso, now);

    const cookie = await loginCookie(ctx);

    // 1. Create thread
    const createRes = await ctx.app.request('/api/health-coach/chat/threads', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ contextPeriod: 'day', contextRangeStart: todayIso }),
    });
    expect(createRes.status).toBe(201);
    const thread = (await createRes.json()) as CoachChatThreadDTO;
    expect(thread.title).toBe('Nueva consulta');

    // 2. List threads
    const listRes = await ctx.app.request('/api/health-coach/chat/threads', {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { items: CoachChatThreadDTO[] };
    expect(listJson.items.some((t) => t.id === thread.id)).toBe(true);

    // 3. Send message and read SSE events
    const msgRes = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '¿Cómo fue mi HRV ayer?' }),
    });
    expect(msgRes.status).toBe(200);
    const rawSse = await msgRes.text();
    const events: CoachChatStreamEventDTO[] = [];
    for (const block of rawSse.split(/\r?\n\r?\n/)) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart());
      if (dataLines.length === 0) continue;
      events.push(JSON.parse(dataLines.join('\n')) as CoachChatStreamEventDTO);
    }

    expect(events.some((e) => e.type === 'tool_call' && e.toolName === 'inspect_day_bundle')).toBe(
      true
    );
    expect(events.some((e) => e.type === 'tool_result' && e.toolName === 'inspect_day_bundle')).toBe(
      true
    );
    expect(events.some((e) => e.type === 'delta' && e.channel === 'output')).toBe(true);
    const doneEv = events.find((e) => e.type === 'done');
    expect(doneEv).toBeDefined();
    if (doneEv?.type === 'done') {
      expect(doneEv.thread.title).toContain('HRV');
      expect(doneEv.message.evidenceRefs).toContain(`day:${yesterdayIso}`);
      expect(doneEv.message.toolCalls.length).toBe(1);
    }

    // 4. Verify persistence via GET /chat/threads/:id
    const detailRes = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}`, {
      headers: { Cookie: cookie },
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as CoachChatThreadDetailDTO;
    expect(detail.messages.length).toBe(2);
    expect(detail.messages[0]?.role).toBe('user');
    expect(detail.messages[1]?.role).toBe('assistant');
    expect(detail.messages[1]?.evidenceRefs).toContain(`day:${yesterdayIso}`);

    // 5. Delete thread (cascades messages)
    const delRes = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(delRes.status).toBe(200);

    const afterDel = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}`, {
      headers: { Cookie: cookie },
    });
    expect(afterDel.status).toBe(404);
  });

  it('cancela llamada bloqueada al LLM al abortar sin persistir mensajes huérfanos y libera runSerialized (AUD-020)', async () => {
    let chatCall = 0;
    const mockFetch: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/embeddings')) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      if (url.endsWith('/chat/completions')) {
        chatCall += 1;
        if (chatCall === 1) {
          return new Promise<Response>((_resolve, reject) => {
            const sig = init?.signal;
            if (sig?.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            sig?.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true }
            );
          });
        }
        return Promise.resolve(
          sseResponse([
            { choices: [{ delta: { content: 'Respuesta limpia tras aborto.' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ])
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const thread = ctx.healthCoach.createChatThread({ title: 'Nueva consulta' });

    const ac = new AbortController();
    const firstPromise = ctx.healthCoach.sendChatMessageStream(
      thread.id,
      'Pregunta cancelada',
      () => {},
      ac.signal
    );

    // Esperar a que la primera petición llegue a fetch('/chat/completions') y abortarla
    await vi.waitFor(() => {
      expect(chatCall).toBe(1);
    });
    ac.abort();

    let caught: unknown = null;
    try {
      await firstPromise;
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).name).toBe('AbortError');

    // No deben quedar mensajes huérfanos ni título cambiado en SQLite
    const countRow = ctx.dbCtx.sqlite
      .prepare('SELECT COUNT(*) AS c FROM coach_chat_messages WHERE thread_id = ?')
      .get(thread.id) as { c: number };
    expect(countRow.c).toBe(0);
    expect(ctx.healthCoach.getChatThread(thread.id)?.thread.title).toBe('Nueva consulta');

    // Una nueva petición en runSerialized se ejecuta inmediatamente sin bloqueo
    const secondEvents: CoachChatStreamEventDTO[] = [];
    await ctx.healthCoach.sendChatMessageStream(thread.id, 'Segunda pregunta', (ev) => {
      secondEvents.push(ev);
    });
    expect(chatCall).toBe(2);
    expect(secondEvents.some((e) => e.type === 'done')).toBe(true);

    const detail = ctx.healthCoach.getChatThread(thread.id);
    expect(detail?.messages.length).toBe(2);
    expect(detail?.messages[0]?.content).toBe('Segunda pregunta');
    expect(detail?.messages[1]?.content).toBe('Respuesta limpia tras aborto.');
  });

  it('garantiza orden secuencial estricto en onEvent asíncrono antes de tool_call y done (AUD-020)', async () => {
    let chatTurnCall = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [{ embedding: [0.2, 0.3] }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        chatTurnCall += 1;
        if (chatTurnCall === 1) {
          return sseResponse([
            { choices: [{ delta: { content: 'A' } }] },
            { choices: [{ delta: { content: 'B' } }] },
            { choices: [{ delta: { content: 'C' } }] },
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'tc_order',
                        function: { name: 'inspect_day_bundle', arguments: '{}' },
                      },
                    ],
                  },
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ]);
        }
        return sseResponse([
          { choices: [{ delta: { content: 'D' } }] },
          { choices: [{ delta: { content: 'E' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const thread = ctx.healthCoach.createChatThread();
    const received: string[] = [];

    await ctx.healthCoach.sendChatMessageStream(thread.id, 'Orden de deltas', async (ev) => {
      if (ev.type === 'delta') {
        // Latencia inversa para forzar desorden si no hubiese cola secuencial
        const delay = ev.text === 'A' ? 25 : ev.text === 'B' ? 10 : 1;
        await new Promise((r) => setTimeout(r, delay));
        received.push(`delta:${ev.text}`);
      } else {
        received.push(ev.type);
      }
    });

    expect(received).toEqual([
      'delta:A',
      'delta:B',
      'delta:C',
      'tool_call',
      'tool_result',
      'delta:D',
      'delta:E',
      'done',
    ]);
  });

  it('cierra el stream SSE de GET /api/health-coach/stream al disparar shutdownSignal (AUD-041)', async () => {
    const shutdownController = new AbortController();
    const ctx = createTestContext(undefined, shutdownController.signal);
    const cookie = await loginCookie(ctx);

    const res = await ctx.app.request('/api/health-coach/stream', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    expect(res.body).not.toBeNull();

    const reader = res.body!.getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);

    shutdownController.abort();

    // El lector SSE debe completar limpiamente tras el abort de apagado
    let done = false;
    for (let i = 0; i < 5; i += 1) {
      const next = await Promise.race([
        reader.read(),
        new Promise<{ done: boolean; value?: Uint8Array }>((_res, rej) =>
          setTimeout(() => rej(new Error('Stream SSE no cerró tras shutdownSignal')), 1_500)
        ),
      ]);
      if (next.done) {
        done = true;
        break;
      }
    }
    expect(done).toBe(true);
    reader.releaseLock();
  });

  it('createGracefulShutdown es idempotente, cierra conexiones y aplica timeout de seguridad (AUD-041)', () => {
    vi.useFakeTimers();
    try {
      // Caso A: cierre normal + llamada duplicada
      const shutdownControllerA = new AbortController();
      let closeCbA: (() => void) | null = null;
      const stopA = vi.fn();
      const closeDbA = vi.fn();
      const exitA = vi.fn();
      const closeAllA = vi.fn();
      const shutdownA = createGracefulShutdown({
        scheduler: { stop: stopA },
        dbCtx: { close: closeDbA },
        server: {
          close: (cb) => {
            closeCbA = cb;
          },
          closeAllConnections: closeAllA,
        },
        shutdownController: shutdownControllerA,
        timeoutMs: 2_000,
        exit: exitA,
        log: () => {},
      });

      shutdownA();
      shutdownA();

      expect(shutdownControllerA.signal.aborted).toBe(true);
      expect(stopA).toHaveBeenCalledTimes(1);
      expect(closeAllA).toHaveBeenCalledTimes(1);
      expect(closeCbA).not.toBeNull();

      closeCbA!();
      expect(closeDbA).toHaveBeenCalledTimes(1);
      expect(exitA).toHaveBeenCalledTimes(1);
      expect(exitA).toHaveBeenCalledWith(0);

      // Caso B: fallback por timeout cuando server.close no invoca callback
      const shutdownControllerB = new AbortController();
      const closeDbB = vi.fn();
      const exitB = vi.fn();
      const closeAllB = vi.fn();
      const shutdownB = createGracefulShutdown({
        scheduler: { stop: () => {} },
        dbCtx: { close: closeDbB },
        server: {
          close: () => {
            // Simula socket colgado que nunca dispara el callback
          },
          closeAllConnections: closeAllB,
        },
        shutdownController: shutdownControllerB,
        timeoutMs: 2_000,
        exit: exitB,
        log: () => {},
      });

      shutdownB();
      expect(closeDbB).not.toHaveBeenCalled();
      expect(exitB).not.toHaveBeenCalled();

      vi.advanceTimersByTime(2_000);
      expect(closeAllB).toHaveBeenCalledTimes(2);
      expect(closeDbB).toHaveBeenCalledTimes(1);
      expect(exitB).toHaveBeenCalledTimes(1);
      expect(exitB).toHaveBeenCalledWith(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('createGracefulShutdown espera al drenaje asíncrono de scheduler.stop() antes de cerrar SQLite', async () => {
    let resolveStop!: () => void;
    const stopPromise = new Promise<void>((resolve) => {
      resolveStop = resolve;
    });
    const events: string[] = [];

    const shutdown = createGracefulShutdown({
      scheduler: {
        stop: () =>
          stopPromise.then(() => {
            events.push('scheduler.drained');
          }),
      },
      dbCtx: {
        close: () => {
          events.push('db.closed');
        },
      },
      server: {
        close: (cb) => {
          events.push('server.closed');
          cb();
        },
      },
      shutdownController: new AbortController(),
      timeoutMs: 2_000,
      exit: (code) => {
        events.push(`exit:${code}`);
      },
      log: () => {},
    });

    shutdown();
    await Promise.resolve();
    expect(events).toEqual(['server.closed']);

    resolveStop();
    await new Promise((r) => setTimeout(r, 10));
    expect(events).toEqual(['server.closed', 'scheduler.drained', 'db.closed', 'exit:0']);
  });

  it('cubre multi-turno con historial, agotamiento maxToolRounds sin tools, JSON malformado en tool_calls, citas, error SSE y 404 (AUD-083)', async () => {
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const yesterdayIso = shiftDateIso(todayIso, -1);

    const capturedPayloads: Array<{
      messages: Array<{ role: string; content: string | null }>;
      tools?: unknown[];
    }> = [];
    let chatMode:
      | 'turn1'
      | 'turn2'
      | 'exhaust_with_bare_ref'
      | 'exhaust_empty_final'
      | 'mid_stream_error' = 'turn1';
    let callCounter = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        callCounter += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content: string | null }>;
          tools?: unknown[];
        };
        capturedPayloads.push(body);

        if (chatMode === 'turn1') {
          return sseResponse([
            { choices: [{ delta: { content: 'Tu escalada aumentó la fatiga de tirón.' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]);
        }
        if (chatMode === 'turn2') {
          return sseResponse([
            { choices: [{ delta: { content: `Dormiste bien ayer [day:${yesterdayIso}].` } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]);
        }
        if (chatMode === 'exhaust_with_bare_ref') {
          if (callCounter <= 2) {
            // JSON vacío y JSON truncado en tool_calls dentro de maxToolRounds = 2
            return sseResponse([
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: `tc_empty_args_${callCounter}`,
                          function: { name: 'inspect_day_timeline', arguments: '' },
                        },
                        {
                          index: 1,
                          id: `tc_bad_json_${callCounter}`,
                          function: { name: 'inspect_climbing_sessions', arguments: '{"limit":' },
                        },
                      ],
                    },
                    finish_reason: 'tool_calls',
                  },
                ],
              },
            ]);
          }
          // Síntesis final tras agotar maxToolRounds: sin tools y cita sin corchetes
          return sseResponse([
            {
              choices: [
                {
                  delta: {
                    content: `Según el registro day:${yesterdayIso}, tu sueño fue adecuado.`,
                  },
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]);
        }
        if (chatMode === 'exhaust_empty_final') {
          if (callCounter <= 2) {
            return sseResponse([
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: `tc_tool_ids_${callCounter}`,
                          function: {
                            name: 'inspect_day_timeline',
                            arguments: JSON.stringify({ dateIso: yesterdayIso, radiusDays: 1 }),
                          },
                        },
                      ],
                    },
                    finish_reason: 'tool_calls',
                  },
                ],
              },
            ]);
          }
          // Síntesis final vacía -> fallback textual + fallback evidenceRefs de tools
          return sseResponse([
            { choices: [{ delta: { content: '   ' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]);
        }
        if (chatMode === 'mid_stream_error') {
          return new Response('LM Studio error', { status: 500 });
        }
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const parseSse = (raw: string): CoachChatStreamEventDTO[] => {
      const out: CoachChatStreamEventDTO[] = [];
      for (const frame of raw.split(/\r?\n\r?\n/)) {
        const dataLines = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart());
        if (dataLines.length === 0) continue;
        out.push(JSON.parse(dataLines.join('\n')) as CoachChatStreamEventDTO);
      }
      return out;
    };

    const ctx = createTestContext(mockFetch);
    const now = nowUnix();
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO health_daily_logs (date_iso, steps, sleep_minutes, resting_hr_bpm, hrv_ms, source, updated_at)
         VALUES (?, 9000, 460, 52, 65, 'google_health', ?), (?, 8100, 440, 53, 62, 'google_health', ?)`
      )
      .run(yesterdayIso, now, todayIso, now);
    ctx.settings.update({ coachMaxToolRounds: 2 });

    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    // 404 en rutas de hilo inexistente
    const postMissing = await ctx.app.request('/api/health-coach/chat/threads/99999/messages', {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Hola' }),
    });
    expect(postMissing.status).toBe(404);
    const delMissing = await ctx.app.request('/api/health-coach/chat/threads/99999', {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(delMissing.status).toBe(404);

    // 1) Multi-turno en hilo existente
    const createRes = await ctx.app.request('/api/health-coach/chat/threads', {
      method: 'POST',
      headers,
      body: JSON.stringify({ contextPeriod: 'day', contextRangeStart: todayIso }),
    });
    const thread = (await createRes.json()) as CoachChatThreadDTO;

    chatMode = 'turn1';
    const r1 = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: '¿Cómo afectó la escalada a mi tirón?' }),
    });
    const ev1 = parseSse(await r1.text());
    const done1 = ev1.find((e) => e.type === 'done');
    expect(done1?.type).toBe('done');
    const assignedTitle = done1?.type === 'done' ? done1.thread.title : '';
    expect(assignedTitle).toContain('escalada');

    chatMode = 'turn2';
    const r2 = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: '¿Y mi descanso de ayer?' }),
    });
    const ev2 = parseSse(await r2.text());
    const done2 = ev2.find((e) => e.type === 'done');
    expect(done2?.type).toBe('done');
    if (done2?.type === 'done') {
      expect(done2.thread.title).toBe(assignedTitle);
    }
    const turn2SentMsgs = capturedPayloads[1]!.messages;
    expect(turn2SentMsgs.some((m) => m.role === 'user' && m.content?.includes('escalada'))).toBe(true);
    expect(
      turn2SentMsgs.some((m) => m.role === 'assistant' && m.content?.includes('fatiga de tirón'))
    ).toBe(true);

    // 2) Agotamiento maxToolRounds (sin tools en síntesis) + JSON malformado + cita sin corchetes
    capturedPayloads.length = 0;
    callCounter = 0;
    chatMode = 'exhaust_with_bare_ref';
    const r3 = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Revisa herramientas vacías y síntesis' }),
    });
    const ev3 = parseSse(await r3.text());
    expect(capturedPayloads).toHaveLength(3);
    expect(capturedPayloads[0]!.tools?.length).toBeGreaterThan(0);
    expect(capturedPayloads[1]!.tools?.length).toBeGreaterThan(0);
    expect(capturedPayloads[2]!.tools).toBeUndefined();
    const done3 = ev3.find((e) => e.type === 'done');
    expect(done3?.type).toBe('done');
    if (done3?.type === 'done') {
      expect(done3.message.toolCalls).toHaveLength(4);
      expect(done3.message.evidenceRefs).toContain(`day:${yesterdayIso}`);
    }

    // 3) Síntesis final vacía -> error controlado (sin inventar respuesta simulando ser del modelo)
    capturedPayloads.length = 0;
    callCounter = 0;
    chatMode = 'exhaust_empty_final';
    const r4 = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Prueba fallback texto vacío' }),
    });
    const ev4 = parseSse(await r4.text());
    const err4 = ev4.find((e) => e.type === 'error');
    expect(err4?.type).toBe('error');
    expect(ev4.find((e) => e.type === 'done')).toBeUndefined();

    // 4) Error SSE mid-stream no deja mensajes huérfanos en SQLite
    const countBeforeErr = (
      ctx.dbCtx.sqlite
        .prepare('SELECT COUNT(*) AS c FROM coach_chat_messages WHERE thread_id = ?')
        .get(thread.id) as { c: number }
    ).c;
    chatMode = 'mid_stream_error';
    const r5 = await ctx.app.request(`/api/health-coach/chat/threads/${thread.id}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Esto fallará mid-stream' }),
    });
    const ev5 = parseSse(await r5.text());
    expect(ev5.some((e) => e.type === 'error')).toBe(true);
    const countAfterErr = (
      ctx.dbCtx.sqlite
        .prepare('SELECT COUNT(*) AS c FROM coach_chat_messages WHERE thread_id = ?')
        .get(thread.id) as { c: number }
    ).c;
    expect(countAfterErr).toBe(countBeforeErr);
  });

  it('incluye rutinas activas y regla anti-espera en chat, y trata full_body como todos los músculos en inspect_muscle_volume_recovery', async () => {
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const capturedBodies: Array<{
      messages: Array<{ role: string; content: string | null; name?: string }>;
      tools?: Array<{ function: { name: string; parameters?: { properties?: { muscleGroup?: { enum?: string[] } } } } }>;
    }> = [];
    let callIdx = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        callIdx += 1;
        capturedBodies.push(JSON.parse(String(init?.body ?? '{}')));
        if (callIdx === 1) {
          return sseResponse([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'tc_full_body',
                        function: {
                          name: 'inspect_muscle_volume_recovery',
                          arguments: JSON.stringify({ muscleGroup: 'full_body' }),
                        },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            },
          ]);
        }
        return sseResponse([
          { choices: [{ delta: { content: 'Para tu Día 4 con Hip Thrust, volumen y recuperación revisados.' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const ex = ctx.fitness.createExercise({ name: 'Hip Thrust', muscleGroup: 'glutes' });
    const ex2 = ctx.fitness.createExercise({ name: 'Press Banca', muscleGroup: 'chest' });
    ctx.fitness.createRoutine({
      name: 'Día 4 - Glúteo y Pierna',
      items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 10, targetRepsMax: 12 }],
    });
    ctx.fitness.createWorkout({
      name: 'Sesión reciente',
      dateIso: todayIso,
      durationMinutes: 45,
      sets: [
        { exerciseId: ex.id, setNumber: 1, weightKg: 60, reps: 10, rir: 2, isCompleted: true },
        { exerciseId: ex2.id, setNumber: 1, weightKg: 70, reps: 8, rir: 2, isCompleted: true },
      ],
    });

    const thread = ctx.healthCoach.createChatThread({
      contextPeriod: 'day',
      contextRangeStart: todayIso,
    });
    const events: CoachChatStreamEventDTO[] = [];
    await ctx.healthCoach.sendChatMessageStream(
      thread.id,
      'hoy toca día 4 de la rutina en el gym',
      (ev) => {
        events.push(ev);
      }
    );

    expect(capturedBodies).toHaveLength(2);
    const systemMsg = capturedBodies[0]!.messages.find((m) => m.role === 'system')?.content ?? '';
    expect(systemMsg).toContain('NUNCA respondas con mensajes de espera');

    const contextMsg = capturedBodies[0]!.messages[1]?.content ?? '';
    expect(contextMsg).toContain('rutinasActivas');
    expect(contextMsg).toContain('Día 4 - Glúteo y Pierna');
    expect(contextMsg).toContain('Hip Thrust');

    const muscleTool = capturedBodies[0]!.tools?.find(
      (t) => t.function.name === 'inspect_muscle_volume_recovery'
    );
    const enumValues = muscleTool?.function.parameters?.properties?.muscleGroup?.enum ?? [];
    expect(enumValues).toContain('glutes');
    expect(enumValues).not.toContain('full_body');
    expect(enumValues).not.toContain('cardio');
    expect(enumValues).not.toContain('other');

    const toolMsg = capturedBodies[1]!.messages.find(
      (m) => m.role === 'tool' && m.name === 'inspect_muscle_volume_recovery'
    );
    const toolPayload = JSON.parse(toolMsg?.content ?? '{}') as {
      curves?: Array<{ muscleGroup: string }>;
    };
    const returnedGroups = (toolPayload.curves ?? []).map((c) => c.muscleGroup);
    expect(returnedGroups).toContain('glutes');
    expect(returnedGroups).toContain('chest');
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  it('persiste evidencias dinámicas tool:* en evidence_items_json y las fusiona al recargar el hilo', async () => {
    let chatTurn = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        chatTurn += 1;
        if (chatTurn === 1) {
          return sseResponse([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'tc_ex',
                        function: {
                          name: 'inspect_exercise_deep',
                          arguments: JSON.stringify({ exerciseName: 'Press Banca' }),
                        },
                      },
                    ],
                  },
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ]);
        }
        return sseResponse([
          { choices: [{ delta: { content: 'Tu press banca está estable según [tool:ex:1].' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const ex = ctx.fitness.createExercise({ name: 'Press Banca', muscleGroup: 'chest' });
    ctx.fitness.createWorkout({
      name: 'Empuje',
      dateIso: todayIso,
      durationMinutes: 45,
      sets: [{ exerciseId: ex.id, setNumber: 1, weightKg: 80, reps: 6, rir: 1, isCompleted: true }],
    });

    const thread = ctx.healthCoach.createChatThread({
      contextPeriod: 'day',
      contextRangeStart: todayIso,
    });
    await ctx.healthCoach.sendChatMessageStream(thread.id, '¿cómo va mi press banca?', () => {});

    const rawRow = ctx.dbCtx.sqlite
      .prepare('SELECT evidence_items_json FROM coach_chat_messages WHERE thread_id = ? AND role = ?')
      .get(thread.id, 'assistant') as { evidence_items_json: string | null };
    expect(rawRow.evidence_items_json).toBeTruthy();
    expect(rawRow.evidence_items_json).toContain('tool:ex:1');

    const reloaded = ctx.healthCoach.getChatThread(thread.id);
    expect(reloaded?.evidenceCatalog?.byId['tool:ex:1']).toBeDefined();
    expect(reloaded?.evidenceCatalog?.byId['tool:ex:1']?.title).toContain('Press Banca');
  });

  it('añade instrucción de síntesis final sin herramientas y limpia <tool_call> crudos al agotar maxRounds', async () => {
    const capturedBodies: Array<{ messages: Array<{ role: string; content?: string | null }> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content?: string | null }>;
        };
        capturedBodies.push(body);
        if (capturedBodies.length <= 2) {
          return sseResponse([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: `tc_${capturedBodies.length}`,
                        function: { name: 'inspect_muscle_volume_recovery', arguments: '{}' },
                      },
                    ],
                  },
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ]);
        }
        return sseResponse([
          {
            choices: [
              {
                delta: {
                  content: '<tool_call>{"name":"foo"}</tool_call>Síntesis final limpia.',
                },
              },
            ],
          },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    ctx.settings.update({ coachMaxToolRounds: 2 });
    const thread = ctx.healthCoach.createChatThread();
    await ctx.healthCoach.sendChatMessageStream(thread.id, 'Resumen rápido', () => {});

    expect(capturedBodies).toHaveLength(3);
    const lastUserMsg = capturedBodies[2]!.messages
      .filter((m) => m.role === 'user')
      .at(-1)?.content ?? '';
    expect(lastUserMsg).toContain('NO llames a ninguna herramienta');
    const reloaded = ctx.healthCoach.getChatThread(thread.id);
    expect(reloaded?.messages[1]?.content).toBe('Síntesis final limpia.');
  });
});
