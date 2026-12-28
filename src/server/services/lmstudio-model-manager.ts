export const LM_STUDIO_STANDARD_CONTEXT = 32_768;
export const LM_STUDIO_IDLE_TTL_SEC = 1_800;

const VERIFIED_CACHE_TTL_MS = 15_000;
const INSPECT_TIMEOUT_MS = 4_500;
const UNLOAD_TIMEOUT_MS = 30_000;
const LOAD_TIMEOUT_MS = 120_000;

interface LmStudioLoadedInstance {
  id?: string;
  config?: {
    context_length?: number;
  };
}

interface LmStudioModelEntry {
  key?: string;
  id?: string;
  type?: string;
  max_context_length?: number;
  variants?: string[];
  loaded_instances?: LmStudioLoadedInstance[];
}

export function isEmbeddingModelId(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return lower.includes('embed') || lower.includes('bge-reranker');
}

function isEmbeddingEntry(entry: LmStudioModelEntry, modelId: string): boolean {
  const type = (entry.type ?? '').toLowerCase();
  return type === 'embedding' || type === 'embeddings' || isEmbeddingModelId(modelId);
}

function createAbortError(message = 'Petición LLM cancelada'): Error {
  return new DOMException(message, 'AbortError');
}

function createCombinedSignal(parentSignal: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onParentAbort = () => ctrl.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    },
  };
}

function awaitWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export class LmStudioModelManager {
  private readonly verifiedCache = new Map<
    string,
    { ts: number; contextLength: number; maxContextLength?: number }
  >();
  private readonly inFlight = new Map<string, Promise<number | null>>();

  constructor(
    private readonly getBaseUrl: () => string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private baseUrl(): string {
    return this.getBaseUrl().replace(/\/+$/, '');
  }

  private originUrl(): string {
    return this.baseUrl().replace(/\/v1$/i, '');
  }

  private cacheKey(origin: string, model: string): string {
    return `${origin}::${model}`;
  }

  invalidate(model?: string): void {
    const origin = this.originUrl();
    if (!model) {
      for (const key of this.verifiedCache.keys()) {
        if (key.startsWith(`${origin}::`)) {
          this.verifiedCache.delete(key);
        }
      }
      return;
    }
    this.verifiedCache.delete(this.cacheKey(origin, model));
  }

  async listModels(timeoutMs = 5_000): Promise<string[]> {
    const origin = this.originUrl();
    try {
      const v1Res = await this.fetchImpl(`${origin}/api/v1/models`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (v1Res.ok) {
        const json = (await v1Res.json()) as { models?: LmStudioModelEntry[] };
        if (Array.isArray(json.models)) {
          return json.models
            .map((m) => (typeof m?.key === 'string' ? m.key.trim() : typeof m?.id === 'string' ? m.id.trim() : ''))
            .filter(Boolean);
        }
      }
    } catch {
      // Fallback to OpenAI-compatible /v1/models below
    }

    try {
      const res = await this.fetchImpl(`${this.baseUrl()}/models`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} al consultar /models`);
      }
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      return Array.isArray(json.data)
        ? json.data
            .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
            .filter(Boolean)
        : [];
    } catch (err) {
      throw err instanceof Error ? err : new Error('No se pudo conectar con LM Studio');
    }
  }

  private async postLoadModel(
    origin: string,
    model: string,
    opts: { contextLength?: number; isEmbedding?: boolean; signal?: AbortSignal }
  ): Promise<number | null> {
    if (opts.signal?.aborted) return null;
    const isEmbed = opts.isEmbedding ?? isEmbeddingModelId(model);
    const { signal, cleanup } = createCombinedSignal(opts.signal, LOAD_TIMEOUT_MS);

    try {
      const sendLoad = (body: Record<string, unknown>) =>
        this.fetchImpl(`${origin}/api/v1/models/load`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify(body),
        });

      const primaryBody: Record<string, unknown> = isEmbed
        ? { model }
        : {
            model,
            context_length: opts.contextLength ?? LM_STUDIO_STANDARD_CONTEXT,
            flash_attention: true,
          };

      let res = await sendLoad(primaryBody);
      if (!res.ok && !isEmbed && res.status === 400 && !opts.signal?.aborted) {
        res = await sendLoad({
          model,
          context_length: opts.contextLength ?? LM_STUDIO_STANDARD_CONTEXT,
        });
      }
      if (!res.ok) {
        return null;
      }

      const loaded = (await res.json().catch(() => null)) as {
        config?: { context_length?: number };
        load_config?: { context_length?: number };
        context_length?: number;
      } | null;
      const actualCtx =
        loaded?.config?.context_length ??
        loaded?.load_config?.context_length ??
        loaded?.context_length ??
        (isEmbed ? 0 : (opts.contextLength ?? LM_STUDIO_STANDARD_CONTEXT));

      this.verifiedCache.set(this.cacheKey(origin, model), {
        ts: Date.now(),
        contextLength: actualCtx,
      });
      return actualCtx;
    } catch {
      return null;
    } finally {
      cleanup();
    }
  }

  async forceLoad(
    model: string,
    opts: { contextLength?: number; isEmbedding?: boolean; signal?: AbortSignal } = {}
  ): Promise<boolean> {
    const origin = this.originUrl();
    if (!origin || !model || opts.signal?.aborted) return false;
    this.invalidate(model);
    const loadedCtx = await this.postLoadModel(origin, model, opts);
    return loadedCtx !== null;
  }

  async ensureLoaded(
    model: string,
    opts: {
      desiredContext?: number;
      minContext?: number;
      isEmbedding?: boolean;
      signal?: AbortSignal;
    } = {}
  ): Promise<number | null> {
    const origin = this.originUrl();
    if (!origin || !model) return null;
    if (opts.signal?.aborted) throw createAbortError();

    const isEmbed = opts.isEmbedding ?? isEmbeddingModelId(model);
    const desiredContext = opts.desiredContext ?? LM_STUDIO_STANDARD_CONTEXT;
    const minContext = opts.minContext ?? desiredContext;
    const key = this.cacheKey(origin, model);

    const cached = this.verifiedCache.get(key);
    if (cached && Date.now() - cached.ts < VERIFIED_CACHE_TTL_MS) {
      const effectiveMinCtx =
        typeof cached.maxContextLength === 'number' && cached.maxContextLength > 0
          ? Math.min(minContext, cached.maxContextLength)
          : minContext;
      if (isEmbed || cached.contextLength >= effectiveMinCtx) {
        return cached.contextLength;
      }
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return awaitWithAbortSignal(existing, opts.signal);
    }

    const task = (async (): Promise<number | null> => {
      const inspectSig = createCombinedSignal(undefined, INSPECT_TIMEOUT_MS);
      let body: { models?: LmStudioModelEntry[] } | null = null;
      try {
        const res = await this.fetchImpl(`${origin}/api/v1/models`, {
          method: 'GET',
          signal: inspectSig.signal,
        });
        if (!res.ok) {
          return null;
        }
        body = (await res.json().catch(() => null)) as { models?: LmStudioModelEntry[] } | null;
      } catch {
        return null;
      } finally {
        inspectSig.cleanup();
      }

      if (!body || !Array.isArray(body.models)) {
        return null;
      }

      const entry = body.models.find(
        (m) =>
          m.key === model ||
          m.id === model ||
          m.variants?.includes(model) ||
          m.loaded_instances?.some((inst) => inst.id === model)
      );
      if (!entry) {
        return null;
      }

      const entryIsEmbed = isEmbed || isEmbeddingEntry(entry, model);
      const instances = Array.isArray(entry.loaded_instances) ? entry.loaded_instances : [];

      if (entryIsEmbed) {
        if (instances.length > 0) {
          this.verifiedCache.set(key, { ts: Date.now(), contextLength: 0 });
          return 0;
        }
        return this.postLoadModel(origin, model, { isEmbedding: true });
      }

      const maxModelCtx =
        typeof entry.max_context_length === 'number' && entry.max_context_length > 0
          ? entry.max_context_length
          : desiredContext;
      const requiredCtx = Math.min(minContext, maxModelCtx);
      const loadCtx = Math.min(Math.max(desiredContext, minContext), maxModelCtx);

      if (instances.length > 0) {
        const loadedCtxs = instances
          .map((inst) => inst.config?.context_length)
          .filter((n): n is number => typeof n === 'number' && n > 0);
        if (loadedCtxs.length === 0) {
          this.verifiedCache.set(key, {
            ts: Date.now(),
            contextLength: loadCtx,
            maxContextLength: maxModelCtx,
          });
          return loadCtx;
        }
        const bestLoaded = Math.max(...loadedCtxs);
        if (bestLoaded >= requiredCtx) {
          this.verifiedCache.set(key, {
            ts: Date.now(),
            contextLength: bestLoaded,
            maxContextLength: maxModelCtx,
          });
          return bestLoaded;
        }

        // Only unload undersized instances of this exact requested model
        for (const inst of instances) {
          if (!inst.id) continue;
          const unloadSig = createCombinedSignal(undefined, UNLOAD_TIMEOUT_MS);
          try {
            await this.fetchImpl(`${origin}/api/v1/models/unload`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: unloadSig.signal,
              body: JSON.stringify({ instance_id: inst.id }),
            });
          } catch {
            // Proceed to load attempt below
          } finally {
            unloadSig.cleanup();
          }
        }
      }

      const loaded = await this.postLoadModel(origin, model, {
        contextLength: loadCtx,
        isEmbedding: false,
      });
      if (loaded !== null) {
        this.verifiedCache.set(key, {
          ts: Date.now(),
          contextLength: loaded,
          maxContextLength: maxModelCtx,
        });
      }
      return loaded;
    })();

    this.inFlight.set(key, task);
    void task.finally(() => {
      if (this.inFlight.get(key) === task) {
        this.inFlight.delete(key);
      }
    });
    return awaitWithAbortSignal(task, opts.signal);
  }
}
