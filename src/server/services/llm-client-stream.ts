import type { LlmDeltaHandler, LlmToolCall } from './llm-client.js';

export interface ChatCompletionResult {
  content: string;
  toolCalls: LlmToolCall[];
  finishReason?: string;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
}

const MAX_STRUCTURED_VISIBLE_OUTPUT_CHARS = 16_000;

export function createLlmAbortError(message = 'Petición LLM cancelada'): Error {
  return new DOMException(message, 'AbortError');
}

export function hasRunawayVisibleRepetition(visibleText: string): boolean {
  if (visibleText.length < 720) return false;
  const windowText = visibleText.slice(-1_400);
  const probe = windowText.slice(-70);
  if (probe.trim().length < 45) return false;
  let count = 0;
  let fromIdx = 0;
  while (fromIdx <= windowText.length - probe.length) {
    const found = windowText.indexOf(probe, fromIdx);
    if (found === -1) break;
    count += 1;
    if (count >= 4) return true;
    fromIdx = found + probe.length;
  }
  return false;
}

export function extractJsonText(raw: string): string {
  let text = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  return text.trim();
}

export async function readLlmSseCompletion(
  res: Response,
  onDelta?: LlmDeltaHandler,
  signal?: AbortSignal,
  guardStructuredLoop = false
): Promise<ChatCompletionResult> {
  if (signal?.aborted) {
    throw createLlmAbortError();
  }
  if (!res.body) {
    return { content: '', toolCalls: [] };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  let buffer = '';
  let content = '';
  let finishReason: string | undefined;
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  let reasoningTokens: number | undefined;

  const toolCallMap = new Map<number, { id: string; name: string; arguments: string }>();

  // Lightweight state machine to route inline <think>...</think> blocks to 'thinking'
  let inThinkTag = false;
  let tagBuf = '';
  let visibleOutputChars = 0;
  let abortedByLoopGuard = false;

  const emitContentChunk = (rawText: string) => {
    if (!onDelta || !rawText) return;
    tagBuf += rawText;

    while (tagBuf.length > 0) {
      const targetTag = inThinkTag ? '</think>' : '<think>';
      const lower = tagBuf.toLowerCase();
      const idx = lower.indexOf(targetTag);

      if (idx !== -1) {
        if (idx > 0) {
          onDelta({
            channel: inThinkTag ? 'thinking' : 'output',
            text: tagBuf.slice(0, idx),
          });
        }
        tagBuf = tagBuf.slice(idx + targetTag.length);
        inThinkTag = !inThinkTag;
        continue;
      }

      const lastLt = tagBuf.lastIndexOf('<');
      if (lastLt !== -1 && tagBuf.length - lastLt < targetTag.length) {
        const candidate = tagBuf.slice(lastLt).toLowerCase();
        if (targetTag.startsWith(candidate)) {
          if (lastLt > 0) {
            onDelta({
              channel: inThinkTag ? 'thinking' : 'output',
              text: tagBuf.slice(0, lastLt),
            });
            tagBuf = tagBuf.slice(lastLt);
          }
          break;
        }
      }

      onDelta({
        channel: inThinkTag ? 'thinking' : 'output',
        text: tagBuf,
      });
      tagBuf = '';
    }
  };

  const flushTagBuf = () => {
    if (onDelta && tagBuf.length > 0) {
      onDelta({
        channel: inThinkTag ? 'thinking' : 'output',
        text: tagBuf,
      });
    }
    tagBuf = '';
  };

  const mergeToolCalls = (
    items:
      | Array<{
          index?: number;
          id?: string;
          function?: { name?: string; arguments?: string };
        }>
      | undefined
  ) => {
    if (!Array.isArray(items)) return;
    for (let i = 0; i < items.length; i += 1) {
      const tc = items[i]!;
      const idx = typeof tc.index === 'number' ? tc.index : i;
      const entry = toolCallMap.get(idx) ?? { id: '', name: '', arguments: '' };
      if (tc.id) entry.id = tc.id;
      if (tc.function?.name) entry.name += tc.function.name;
      if (tc.function?.arguments) entry.arguments += tc.function.arguments;
      toolCallMap.set(idx, entry);
    }
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, '').trim();
    if (!line || !line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try {
      const chunk = JSON.parse(payload) as {
        choices?: Array<{
          finish_reason?: string | null;
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
          message?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
            tool_calls?: Array<{
              index?: number;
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
      const choice = chunk.choices?.[0];
      const reasoningPiece =
        choice?.delta?.reasoning_content ??
        choice?.delta?.reasoning ??
        choice?.message?.reasoning_content ??
        choice?.message?.reasoning ??
        null;
      if (reasoningPiece) {
        onDelta?.({ channel: 'thinking', text: reasoningPiece });
      }

      const contentPiece = choice?.delta?.content ?? choice?.message?.content ?? null;
      if (contentPiece) {
        content += contentPiece;
        emitContentChunk(contentPiece);
        if (guardStructuredLoop && !inThinkTag) {
          visibleOutputChars += contentPiece.length;
          const visibleSlice = content.replace(/<think>[\s\S]*?<\/think>/gi, '');
          if (
            visibleOutputChars > MAX_STRUCTURED_VISIBLE_OUTPUT_CHARS ||
            hasRunawayVisibleRepetition(visibleSlice)
          ) {
            abortedByLoopGuard = true;
            finishReason = 'length';
          }
        }
      }

      mergeToolCalls(choice?.delta?.tool_calls);
      mergeToolCalls(choice?.message?.tool_calls);

      if (choice?.finish_reason) {
        finishReason = choice.finish_reason;
      }
      if (chunk.usage?.prompt_tokens != null) {
        promptTokens = chunk.usage.prompt_tokens;
      }
      if (chunk.usage?.completion_tokens != null) {
        completionTokens = chunk.usage.completion_tokens;
      }
      if (chunk.usage?.completion_tokens_details?.reasoning_tokens != null) {
        reasoningTokens = chunk.usage.completion_tokens_details.reasoning_tokens;
      }
    } catch {
      // Ignore malformed SSE comment/partial ping frames
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        throw createLlmAbortError();
      }
      const { value, done } = await reader.read();
      if (signal?.aborted) {
        throw createLlmAbortError();
      }
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nlIdx = buffer.indexOf('\n');
      while (nlIdx !== -1) {
        processLine(buffer.slice(0, nlIdx));
        buffer = buffer.slice(nlIdx + 1);
        if (abortedByLoopGuard) break;
        nlIdx = buffer.indexOf('\n');
      }
      if (abortedByLoopGuard) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    if (!abortedByLoopGuard) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const tailLine of buffer.split('\n')) {
          processLine(tailLine);
        }
      }
    }
    flushTagBuf();
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }

  const toolCalls: LlmToolCall[] = [...toolCallMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([idx, tc]) => ({
      id: tc.id || `call_${idx + 1}`,
      name: tc.name.trim(),
      arguments: tc.arguments,
    }))
    .filter((tc) => tc.name.length > 0);

  return {
    content,
    toolCalls,
    finishReason,
    promptTokens,
    completionTokens,
    reasoningTokens,
  };
}
