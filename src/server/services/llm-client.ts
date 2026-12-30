import {
  createLlmAbortError as createAbortError,
  extractJsonText,
  readLlmSseCompletion,
  type ChatCompletionResult,
} from './llm-client-stream.js';
import {
  LM_STUDIO_IDLE_TTL_SEC,
  LM_STUDIO_STANDARD_CONTEXT,
  LmStudioModelManager,
} from './lmstudio-model-manager.js';

export { extractJsonText };

export interface LlmCallResult<T> {
  data: T;
  raw: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  ms: number;
}

export type LlmDeltaHandler = (delta: { channel: 'thinking' | 'output'; text: string }) => void;

export interface LlmToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

export interface LlmTurnResult {
  content: string;
  toolCalls: LlmToolCall[];
  finishReason?: string;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  ms: number;
}

export class LlmUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmUnreachableError';
  }
}

export class LlmOutputError extends Error {
  constructor(
    message: string,
    public readonly raw: string
  ) {
    super(message);
    this.name = 'LlmOutputError';
  }
}

export class LlmClient {
  private readonly modelManager: LmStudioModelManager;

  constructor(
    private readonly getBaseUrl: () => string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.modelManager = new LmStudioModelManager(() => this.baseUrl(), this.fetchImpl);
  }

  private baseUrl(): string {
    return this.getBaseUrl().replace(/\/+$/, '');
  }

  async listModels(timeoutMs = 5_000): Promise<string[]> {
    try {
      return await this.modelManager.listModels(timeoutMs);
    } catch (err) {
      if (err instanceof LlmUnreachableError) throw err;
      throw new LlmUnreachableError(
        err instanceof Error ? err.message : 'No se pudo conectar con LM Studio'
      );
    }
  }

  private async requestChatCompletion(opts: {
    model: string;
    messages: LlmMessage[];
    tools?: LlmToolDefinition[];
    toolChoice?: 'auto' | 'none';
    schemaName?: string;
    jsonSchema?: Record<string, unknown>;
    temperature?: number;
    maxTokens?: number;
    reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
    timeoutMs: number;
    onDelta?: LlmDeltaHandler;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    if (opts.signal?.aborted) {
      throw createAbortError();
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, opts.timeoutMs);
    const onExternalAbort = () => controller.abort();
    opts.signal?.addEventListener('abort', onExternalAbort, { once: true });

    const payloadBody: Record<string, unknown> = {
      model: opts.model,
      messages: opts.messages,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      ...(opts.reasoningEffort ? { reasoning_effort: opts.reasoningEffort } : {}),
      ttl: LM_STUDIO_IDLE_TTL_SEC,
      stream: true,
      stream_options: { include_usage: true },
    };

    if (opts.tools && opts.tools.length > 0) {
      payloadBody.tools = opts.tools;
      payloadBody.tool_choice = opts.toolChoice ?? 'auto';
    }

    if (opts.jsonSchema && opts.schemaName) {
      payloadBody.response_format = {
        type: 'json_schema',
        json_schema: {
          name: opts.schemaName,
          strict: true,
          schema: opts.jsonSchema,
        },
      };
    }

    const serializedBody = JSON.stringify(payloadBody);
    const sendCompletion = (body: string) =>
      this.fetchImpl(`${this.baseUrl()}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body,
      });

    try {
      await this.modelManager.ensureLoaded(opts.model, {
        desiredContext: LM_STUDIO_STANDARD_CONTEXT,
        signal: controller.signal,
      });

      let activePayload: Record<string, unknown> = { ...payloadBody };
      let res = await sendCompletion(JSON.stringify(activePayload));

      if (!res.ok) {
        let bodyText = await res.text().catch(() => '');
        if (!opts.signal?.aborted && res.status === 400 && /no models loaded|model.*not loaded/i.test(bodyText)) {
          const loaded = await this.modelManager.forceLoad(opts.model, {
            contextLength: LM_STUDIO_STANDARD_CONTEXT,
            signal: controller.signal,
          });
          if (loaded) {
            res = await sendCompletion(JSON.stringify(activePayload));
            if (!res.ok) {
              bodyText = await res.text().catch(() => '');
            }
          }
        }

        if (
          !res.ok &&
          (res.status === 400 || res.status === 422) &&
          activePayload.ttl !== undefined &&
          /\bttl\b|unrecognized key/i.test(bodyText) &&
          !opts.signal?.aborted
        ) {
          const { ttl: _omittedTtl, ...withoutTtl } = activePayload;
          activePayload = withoutTtl;
          res = await sendCompletion(JSON.stringify(activePayload));
          if (!res.ok) {
            bodyText = await res.text().catch(() => '');
          }
        }

        if (
          !res.ok &&
          (res.status === 400 || res.status === 422) &&
          activePayload.reasoning_effort !== undefined &&
          !opts.signal?.aborted
        ) {
          const { reasoning_effort: _omitted, ...fallbackPayload } = activePayload;
          activePayload = fallbackPayload;
          res = await sendCompletion(JSON.stringify(activePayload));
          if (!res.ok) {
            bodyText = await res.text().catch(() => '');
          }
        }

        if (!res.ok) {
          if (res.status >= 500 || res.status === 404) {
            throw new LlmUnreachableError(
              `HTTP ${res.status} en /chat/completions: ${bodyText.slice(0, 200)}`
            );
          }
          throw new Error(`HTTP ${res.status} en /chat/completions: ${bodyText.slice(0, 200)}`);
        }
      }

      const contentType = res.headers?.get?.('content-type') ?? '';
      if (contentType.includes('text/event-stream') && res.body) {
        return await readLlmSseCompletion(
          res,
          opts.onDelta,
          controller.signal,
          Boolean(opts.jsonSchema)
        );
      }

      const json = (await res.json()) as {
        choices?: Array<{
          finish_reason?: string | null;
          message?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          completion_tokens_details?: { reasoning_tokens?: number };
        };
      };
      const choice = json.choices?.[0];
      const reasoning =
        choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? '';
      const content = choice?.message?.content ?? '';
      const toolCalls: LlmToolCall[] = Array.isArray(choice?.message?.tool_calls)
        ? choice.message.tool_calls
            .map((tc, idx) => ({
              id: tc.id || `call_${idx + 1}`,
              name: tc.function?.name?.trim() ?? '',
              arguments: tc.function?.arguments ?? '{}',
            }))
            .filter((tc) => tc.name.length > 0)
        : [];

      if (opts.onDelta) {
        if (reasoning) {
          opts.onDelta({ channel: 'thinking', text: reasoning });
        }
        if (content) {
          const thinkMatch = content.match(/^<think>([\s\S]*?)<\/think>([\s\S]*)$/i);
          if (thinkMatch) {
            if (thinkMatch[1]) opts.onDelta({ channel: 'thinking', text: thinkMatch[1] });
            if (thinkMatch[2]) opts.onDelta({ channel: 'output', text: thinkMatch[2] });
          } else {
            opts.onDelta({ channel: 'output', text: content });
          }
        }
      }
      return {
        content,
        toolCalls,
        finishReason: choice?.finish_reason ?? undefined,
        promptTokens: json.usage?.prompt_tokens,
        completionTokens: json.usage?.completion_tokens,
        reasoningTokens: json.usage?.completion_tokens_details?.reasoning_tokens,
      };
    } catch (err) {
      if (opts.signal?.aborted) {
        throw createAbortError();
      }
      if (err instanceof LlmUnreachableError) throw err;
      if (timedOut || (err instanceof Error && err.name === 'AbortError')) {
        throw new LlmUnreachableError(`Timeout (${opts.timeoutMs} ms) llamando al LLM`);
      }
      if (
        err instanceof TypeError ||
        (err instanceof Error &&
          /fetch|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|network|terminated/i.test(
            err.message
          ))
      ) {
        throw new LlmUnreachableError(err instanceof Error ? err.message : 'Error de red LLM');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async chatTurn(opts: {
    model: string;
    messages: LlmMessage[];
    tools?: LlmToolDefinition[];
    toolChoice?: 'auto' | 'none';
    schemaName?: string;
    jsonSchema?: Record<string, unknown>;
    temperature?: number;
    maxTokens?: number;
    reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
    timeoutMs?: number;
    onDelta?: LlmDeltaHandler;
    signal?: AbortSignal;
  }): Promise<LlmTurnResult> {
    const startedAt = Date.now();
    const res = await this.requestChatCompletion({
      model: opts.model,
      messages: opts.messages,
      tools: opts.tools,
      toolChoice: opts.toolChoice,
      schemaName: opts.schemaName,
      jsonSchema: opts.jsonSchema,
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
      reasoningEffort: opts.reasoningEffort,
      timeoutMs: opts.timeoutMs ?? 600_000,
      onDelta: opts.onDelta,
      signal: opts.signal,
    });
    return {
      ...res,
      ms: Math.max(1, Date.now() - startedAt),
    };
  }

  async chatJson<T>(opts: {
    model: string;
    system: string;
    user: string;
    schemaName: string;
    jsonSchema: Record<string, unknown>;
    validate: (x: unknown) => T;
    messages?: LlmMessage[];
    temperature?: number;
    maxTokens?: number;
    reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
    timeoutMs?: number;
    onDelta?: LlmDeltaHandler;
    signal?: AbortSignal;
  }): Promise<LlmCallResult<T>> {
    if (opts.signal?.aborted) {
      throw createAbortError();
    }
    const timeoutMs = opts.timeoutMs ?? 600_000;
    const startedAt = Date.now();

    const messages: LlmMessage[] = opts.messages
      ? [...opts.messages]
      : [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.user },
        ];

    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let lastRaw = '';
    let lastError = 'Respuesta vacía';
    let retryReasoningEffort: 'none' | undefined;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const resp = await this.requestChatCompletion({
        model: opts.model,
        messages,
        schemaName: opts.schemaName,
        jsonSchema: opts.jsonSchema,
        temperature: opts.temperature,
        maxTokens: opts.maxTokens,
        reasoningEffort: retryReasoningEffort ?? opts.reasoningEffort,
        timeoutMs,
        onDelta: opts.onDelta,
        signal: opts.signal,
      });
      lastRaw = resp.content;
      totalPromptTokens += resp.promptTokens ?? 0;
      totalCompletionTokens += resp.completionTokens ?? 0;

      try {
        const cleaned = extractJsonText(resp.content);
        const parsedJson: unknown = JSON.parse(cleaned);
        const validated = opts.validate(parsedJson);
        return {
          data: validated,
          raw: resp.content,
          model: opts.model,
          promptTokens: totalPromptTokens || undefined,
          completionTokens: totalCompletionTokens || undefined,
          ms: Math.max(1, Date.now() - startedAt),
        };
      } catch (err) {
        const baseErr = err instanceof Error ? err.message : 'JSON inválido';
        const truncated = resp.finishReason === 'length';
        lastError = truncated
          ? `respuesta truncada por límite de longitud (reasoning_tokens=${resp.reasoningTokens ?? '?'}): ${baseErr}`
          : baseErr;
        if (attempt === 0) {
          if (truncated) {
            retryReasoningEffort = 'none';
            const retryNote =
              'Tu respuesta anterior se cortó por límite de longitud. Sé mucho más breve y devuelve EXCLUSIVAMENTE un JSON compacto y completo que cumpla el esquema.';
            const lastIdx = messages.length - 1;
            const lastMsg = messages[lastIdx];
            if (lastMsg && lastMsg.role === 'user' && typeof lastMsg.content === 'string') {
              messages[lastIdx] = {
                ...lastMsg,
                content: `${lastMsg.content}\n\n[Reintento por límite de longitud]: ${retryNote}`,
              };
            } else {
              messages.push({ role: 'assistant', content: '(respuesta truncada)' });
              messages.push({ role: 'user', content: retryNote });
            }
          } else {
            messages.push({ role: 'assistant', content: resp.content });
            messages.push({
              role: 'user',
              content: `Tu respuesta anterior no cumple el esquema JSON requerido (${baseErr}). Devuelve EXCLUSIVAMENTE un objeto JSON válido que respete el esquema.`,
            });
          }
        }
      }
    }

    throw new LlmOutputError(
      `El modelo ${opts.model} devolvió un JSON inválido tras reintento: ${lastError}`,
      lastRaw
    );
  }

  async embed(
    model: string,
    input: string[],
    timeoutMs = 60_000,
    signal?: AbortSignal
  ): Promise<number[][]> {
    if (input.length === 0) return [];
    if (signal?.aborted) {
      throw createAbortError();
    }
    const timeoutSig = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
    try {
      await this.modelManager.ensureLoaded(model, {
        isEmbedding: true,
        signal: combinedSignal,
      });

      const sendEmbed = () =>
        this.fetchImpl(`${this.baseUrl()}/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: combinedSignal,
          body: JSON.stringify({ model, input }),
        });

      let res = await sendEmbed();
      if (!res.ok && res.status === 400 && !signal?.aborted) {
        const bodyText = await res.text().catch(() => '');
        if (/no models loaded|model.*not loaded/i.test(bodyText)) {
          const loaded = await this.modelManager.forceLoad(model, {
            isEmbedding: true,
            signal: combinedSignal,
          });
          if (loaded) {
            res = await sendEmbed();
          }
        }
      }
      if (!res.ok) {
        if (res.status >= 500 || res.status === 404) {
          throw new LlmUnreachableError(`HTTP ${res.status} en /embeddings`);
        }
        throw new LlmOutputError(`HTTP ${res.status} en /embeddings`, '');
      }
      const json = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
      return Array.isArray(json.data) ? json.data.map((d) => d.embedding ?? []) : [];
    } catch (err) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      if (err instanceof LlmUnreachableError) throw err;
      throw new LlmUnreachableError(
        err instanceof Error ? `No se pudo conectar con /embeddings: ${err.message}` : 'Error de red en /embeddings'
      );
    }
  }
}
