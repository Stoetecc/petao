import {
  useEffect,
  useRef,
  useState,
  type TouchEvent as ReactTouchEvent,
  type UIEvent as ReactUIEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  CoachChatMessageDTO,
  CoachChatStreamEventDTO,
  CoachChatThreadDTO,
  CoachChatThreadDetailDTO,
  CoachEvidenceCatalogDTO,
  CoachEvidenceItemDTO,
  CoachPeriod,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { getLocale, useI18n } from '../../i18n/index.js';
import { InlineMarkdown } from '../InlineMarkdown.js';
import { useToast } from '../Toast.js';
import { EvidenceChips, EvidenceDetailModal } from './EvidenceChips.js';

interface CoachChatPanelProps {
  period: CoachPeriod;
  rangeStart: string;
}

export interface LiveToolStep {
  round: number;
  toolName: string;
  summary?: string;
}

/** Parsea un frame SSE individual en un evento tipado de chat, o null si viene vacío/malformado. */
export function parseCoachChatSseFrame(frame: string): CoachChatStreamEventDTO | null {
  const dataLines = frame
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart());
  if (dataLines.length === 0) return null;
  try {
    return JSON.parse(dataLines.join('\n')) as CoachChatStreamEventDTO;
  } catch {
    return null;
  }
}

/** Aplica un evento SSE de streaming al estado acumulado de texto y herramientas activas. */
export function applyCoachChatStreamEvent(
  state: { streamingText: string; streamingTools: LiveToolStep[] },
  ev: CoachChatStreamEventDTO
): { streamingText: string; streamingTools: LiveToolStep[] } {
  if (ev.type === 'tool_call') {
    return {
      ...state,
      streamingText: '',
      streamingTools: [...state.streamingTools, { round: ev.round, toolName: ev.toolName }],
    };
  }
  if (ev.type === 'tool_result') {
    let targetIdx = -1;
    for (let i = state.streamingTools.length - 1; i >= 0; i -= 1) {
      const item = state.streamingTools[i]!;
      if (item.toolName === ev.toolName && item.summary === undefined) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) {
      targetIdx =
        state.streamingTools.length > 0 &&
        state.streamingTools[state.streamingTools.length - 1]!.toolName === ev.toolName
          ? state.streamingTools.length - 1
          : -1;
    }
    if (targetIdx === -1) return state;
    return {
      ...state,
      streamingTools: state.streamingTools.map((item, idx) =>
        idx === targetIdx ? { ...item, summary: ev.summary } : item
      ),
    };
  }
  if (ev.type === 'delta' && ev.channel === 'output') {
    return {
      ...state,
      streamingText: state.streamingText + ev.text,
    };
  }
  return state;
}

export const CHAT_SCROLL_BOTTOM_THRESHOLD_PX = 48;

export interface ChatScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/** Indica si el contenedor de mensajes está pegado o muy cerca del final. */
export function isNearChatBottom(
  metrics: ChatScrollMetrics,
  thresholdPx = CHAT_SCROLL_BOTTOM_THRESHOLD_PX
): boolean {
  const distanceFromBottom = Math.max(
    0,
    metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight
  );
  return distanceFromBottom <= thresholdPx;
}

/**
 * Calcula si el chat debe seguir pegado al final tras un evento de scroll.
 * - Si no hay overflow real, permanece pegado.
 * - Si el usuario sube el scroll (incluso unos pocos píxeles) y no es un clamp al fondo, se desancla de inmediato.
 * - Si llega cerca del final (<= thresholdPx), vuelve a anclarse.
 * - En cualquier otro caso (p. ej. bajando sin llegar aún al final), conserva el estado previo.
 */
export function computeNextAutoScrollPinned(params: {
  wasPinned: boolean;
  prevScrollTop: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  thresholdPx?: number;
}): boolean {
  const {
    wasPinned,
    prevScrollTop,
    scrollTop,
    scrollHeight,
    clientHeight,
    thresholdPx = CHAT_SCROLL_BOTTOM_THRESHOLD_PX,
  } = params;

  if (scrollHeight <= clientHeight + 1) {
    return true;
  }

  const distanceFromBottom = Math.max(0, scrollHeight - scrollTop - clientHeight);
  if (scrollTop < prevScrollTop - 2 && distanceFromBottom > 4) {
    return false;
  }

  if (distanceFromBottom <= thresholdPx) {
    return true;
  }

  return wasPinned;
}

const SUGGESTED_PROMPT_KEYS = [
  'coach.chat.prompt1',
  'coach.chat.prompt2',
  'coach.chat.prompt3',
] as const;

export function CoachChatPanel({ period, rangeStart }: CoachChatPanelProps) {
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();

  const [activeThreadId, setActiveThreadId] = useState<number | null>(null);
  const [inputText, setInputText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [streamingTools, setStreamingTools] = useState<LiveToolStep[]>([]);
  const [expandedToolsMsgIds, setExpandedToolsMsgIds] = useState<Record<number, boolean>>({});
  const [selectedEvidence, setSelectedEvidence] = useState<CoachEvidenceItemDTO | null>(null);
  const [liveCatalog, setLiveCatalog] = useState<CoachEvidenceCatalogDTO | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const isAutoScrollPinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeStreamIdRef = useRef(0);

  const abortActiveStream = () => {
    activeStreamIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
    setPendingUserMessage(null);
    setStreamingText('');
    setStreamingTools([]);
  };

  useEffect(() => {
    return () => {
      activeStreamIdRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const threadsQ = useQuery({
    queryKey: ['health-coach-chat-threads'],
    queryFn: () => apiFetch<{ items: CoachChatThreadDTO[] }>('/api/health-coach/chat/threads'),
  });

  const threads = threadsQ.data?.items ?? [];

  useEffect(() => {
    if (activeThreadId == null && threads.length > 0) {
      setActiveThreadId(threads[0]!.id);
    }
  }, [activeThreadId, threads]);

  const threadDetailQ = useQuery({
    queryKey: ['health-coach-chat-thread', activeThreadId],
    enabled: activeThreadId != null,
    queryFn: () =>
      apiFetch<CoachChatThreadDetailDTO>(`/api/health-coach/chat/threads/${activeThreadId}`),
  });

  const createThreadMut = useMutation({
    mutationFn: (title?: string) =>
      apiFetch<CoachChatThreadDTO>('/api/health-coach/chat/threads', {
        method: 'POST',
        body: JSON.stringify({
          title: title ?? t('coach.chat.newChat'),
          contextPeriod: period,
          contextRangeStart: rangeStart,
        }),
      }),
    onSuccess: (created) => {
      setActiveThreadId(created.id);
      setLiveCatalog(null);
      qc.invalidateQueries({ queryKey: ['health-coach-chat-threads'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.chat.createError'));
    },
  });

  const deleteThreadMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ deleted: boolean }>(`/api/health-coach/chat/threads/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: (_, deletedId) => {
      if (activeThreadId === deletedId) {
        setActiveThreadId(null);
        setLiveCatalog(null);
      }
      qc.invalidateQueries({ queryKey: ['health-coach-chat-threads'] });
      toast.success(t('coach.chat.deleted'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.chat.deleteError'));
    },
  });

  const messages: CoachChatMessageDTO[] = threadDetailQ.data?.messages ?? [];
  const evidenceById =
    liveCatalog?.byId ?? threadDetailQ.data?.evidenceCatalog?.byId ?? undefined;

  const scrollContainerToBottom = (behavior: ScrollBehavior = 'auto') => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
    if (behavior === 'smooth' && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: maxScrollTop, behavior: 'smooth' });
      return;
    }
    el.scrollTop = maxScrollTop;
    lastScrollTopRef.current = el.scrollTop;
  };

  const handleMessagesScroll = (e: ReactUIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    const nextPinned = computeNextAutoScrollPinned({
      wasPinned: isAutoScrollPinnedRef.current,
      prevScrollTop: lastScrollTopRef.current,
      scrollTop,
      scrollHeight,
      clientHeight,
    });
    lastScrollTopRef.current = scrollTop;
    isAutoScrollPinnedRef.current = nextPinned;
    setShowScrollToBottom(
      !nextPinned && scrollHeight - clientHeight > CHAT_SCROLL_BOTTOM_THRESHOLD_PX
    );
  };

  const handleMessagesWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    const el = messagesContainerRef.current;
    if (e.deltaY < 0 && el && el.scrollHeight > el.clientHeight && el.scrollTop > 0) {
      isAutoScrollPinnedRef.current = false;
      setShowScrollToBottom(true);
    }
  };

  const handleMessagesTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleMessagesTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current == null) return;
    const currentY = e.touches[0]?.clientY;
    const el = messagesContainerRef.current;
    if (
      currentY != null &&
      currentY - touchStartYRef.current > 4 &&
      el &&
      el.scrollHeight > el.clientHeight &&
      el.scrollTop > 0
    ) {
      isAutoScrollPinnedRef.current = false;
      setShowScrollToBottom(true);
    }
  };

  const handleMessagesTouchEnd = () => {
    touchStartYRef.current = null;
  };

  const scrollToBottomAndPin = () => {
    isAutoScrollPinnedRef.current = true;
    setShowScrollToBottom(false);
    scrollContainerToBottom(isStreaming ? 'auto' : 'smooth');
  };

  useEffect(() => {
    isAutoScrollPinnedRef.current = true;
    lastScrollTopRef.current = 0;
    setShowScrollToBottom(false);
  }, [activeThreadId]);

  useEffect(() => {
    if (!isAutoScrollPinnedRef.current) return;
    scrollContainerToBottom('auto');
  }, [activeThreadId, messages, streamingText, streamingTools.length, pendingUserMessage]);

  const sendPrompt = async (rawPrompt: string) => {
    const content = rawPrompt.trim();
    if (!content || isStreaming) return;

    let targetThreadId = activeThreadId;
    if (targetThreadId == null) {
      try {
        const created = await createThreadMut.mutateAsync(t('coach.chat.newChat'));
        targetThreadId = created.id;
      } catch {
        return;
      }
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const streamId = ++activeStreamIdRef.current;
    const isCurrent = () => activeStreamIdRef.current === streamId && !controller.signal.aborted;

    setInputText('');
    setIsStreaming(true);
    isAutoScrollPinnedRef.current = true;
    setShowScrollToBottom(false);
    setPendingUserMessage(content);
    setStreamingText('');
    setStreamingTools([]);

    try {
      const response = await fetch(`/api/health-coach/chat/threads/${targetThreadId}/messages`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Petao-Locale': getLocale(),
        },
        body: JSON.stringify({ content }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        let msg = `Error ${response.status}`;
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload.error) msg = payload.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const processFrame = async (frame: string) => {
        if (!isCurrent()) return;
        const ev = parseCoachChatSseFrame(frame);
        if (!ev || !isCurrent()) return;

        if (ev.type === 'tool_call' || ev.type === 'tool_result') {
          setStreamingTools((prev) =>
            applyCoachChatStreamEvent({ streamingText: '', streamingTools: prev }, ev).streamingTools
          );
          if (ev.type === 'tool_call') {
            setStreamingText('');
          }
        } else if (ev.type === 'delta' && ev.channel === 'output') {
          setStreamingText((prev) =>
            applyCoachChatStreamEvent({ streamingText: prev, streamingTools: [] }, ev).streamingText
          );
        } else if (ev.type === 'done') {
          if (ev.evidenceCatalog) {
            setLiveCatalog(ev.evidenceCatalog);
          }
          await qc.invalidateQueries({
            queryKey: ['health-coach-chat-thread', targetThreadId],
          });
          await qc.invalidateQueries({ queryKey: ['health-coach-chat-threads'] });
        } else if (ev.type === 'error') {
          toast.error(ev.error);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const tailFrame of buffer.split(/\r?\n\r?\n/)) {
              await processFrame(tailFrame);
            }
          }
          break;
        }
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          await processFrame(frame);
        }
      }
    } catch (err) {
      if ((err instanceof Error && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      if (isCurrent()) {
        toast.error(err instanceof Error ? err.message : t('coach.chat.sendError'));
      }
    } finally {
      if (activeStreamIdRef.current === streamId) {
        abortControllerRef.current = null;
        setIsStreaming(false);
        setPendingUserMessage(null);
        setStreamingText('');
        setStreamingTools([]);
      }
    }
  };

  const toggleTools = (msgId: number) => {
    setExpandedToolsMsgIds((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Sidebar hilos */}
      <aside className="lg:col-span-4 rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <MessageSquare className="w-4 h-4 text-violet-400" />
            <span>{t('coach.chat.conversationsCount', { count: threads.length })}</span>
          </div>
          <button
            type="button"
            disabled={createThreadMut.isPending || isStreaming}
            onClick={() => createThreadMut.mutate(t('coach.chat.newChat'))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/40 text-violet-200 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('coach.chat.newShort')}</span>
          </button>
        </div>

        {threads.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4 text-center">
            {t('coach.chat.emptySidebar')}
          </p>
        ) : (
          <div className="space-y-1.5 max-h-60 lg:max-h-[460px] overflow-y-auto pr-1">
            {threads.map((thread) => {
              const isSelected = thread.id === activeThreadId;
              return (
                <div
                  key={thread.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition-colors ${
                    isSelected
                      ? 'bg-violet-500/15 border-violet-500/40 text-violet-100'
                      : 'bg-zinc-950/70 border-zinc-800/80 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (thread.id !== activeThreadId) {
                        abortActiveStream();
                        setActiveThreadId(thread.id);
                        setLiveCatalog(null);
                      }
                    }}
                    className="flex-1 text-left min-w-0 cursor-pointer"
                  >
                    <p className="font-medium truncate">{thread.title}</p>
                    <p className="text-[10px] text-zinc-500 mt-0.5">
                      {thread.contextRangeStart
                        ? `${thread.contextPeriod ?? 'day'} · ${thread.contextRangeStart}`
                        : t('coach.chat.currentContext')}
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() => deleteThreadMut.mutate(thread.id)}
                    title={t('coach.chat.deleteThread')}
                    className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </aside>

      {/* Área principal de chat */}
      <section className="lg:col-span-8 rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 flex flex-col min-h-[460px] max-h-[680px]">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-800/80">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {t('coach.chat.headerTitle')}
            </h3>
          </div>
          <span className="text-[11px] text-zinc-500">
            {t('coach.chat.headerSubtitle')}
          </span>
        </div>

        {/* Historial */}
        <div className="relative flex-1 min-h-0 flex flex-col">
          <div
            ref={messagesContainerRef}
            onScroll={handleMessagesScroll}
            onWheel={handleMessagesWheel}
            onTouchStart={handleMessagesTouchStart}
            onTouchMove={handleMessagesTouchMove}
            onTouchEnd={handleMessagesTouchEnd}
            onTouchCancel={handleMessagesTouchEnd}
            className="flex-1 min-h-0 overflow-y-auto py-3 space-y-3 pr-1"
          >
          {messages.length === 0 && !pendingUserMessage && (
            <div className="py-8 space-y-4 text-center">
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                {t('coach.chat.emptyBody')}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {SUGGESTED_PROMPT_KEYS.map((key) => {
                  const q = t(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={isStreaming}
                      onClick={() => void sendPrompt(q)}
                      className="px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-violet-500/15 border border-zinc-800 hover:border-violet-500/35 text-xs text-zinc-300 hover:text-violet-200 cursor-pointer transition-colors"
                    >
                      {q}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {messages.map((m) => {
            const isUser = m.role === 'user';
            const toolsOpen = Boolean(expandedToolsMsgIds[m.id]);
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                    isUser
                      ? 'bg-violet-500/20 border border-violet-500/35 text-violet-100'
                      : 'bg-zinc-950/85 border border-zinc-800 text-zinc-200'
                  }`}
                >
                  {!isUser && m.toolCalls.length > 0 && (
                    <div className="border-b border-zinc-800/80 pb-1.5">
                      <button
                        type="button"
                        onClick={() => toggleTools(m.id)}
                        className="inline-flex items-center gap-1 text-[11px] text-violet-300 hover:text-violet-200 cursor-pointer"
                      >
                        <Wrench className="w-3 h-3" />
                        <span>{t('coach.chat.toolCallsCount', { count: m.toolCalls.length })}</span>
                        {toolsOpen ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                      {toolsOpen && (
                        <ul className="mt-1.5 space-y-1 text-[11px] text-zinc-400">
                          {m.toolCalls.map((tc, idx) => (
                            <li key={idx} className="font-mono bg-zinc-900/70 rounded px-2 py-1">
                              <span className="text-violet-300">{tc.name}</span>
                              {tc.summary ? ` → ${tc.summary}` : ''}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <p className="whitespace-pre-wrap leading-relaxed">
                    {isUser ? (
                      m.content
                    ) : (
                      <InlineMarkdown
                        text={m.content}
                        annotateGlossary
                        strongClassName="font-bold text-zinc-100"
                      />
                    )}
                  </p>

                  {!isUser && m.evidenceRefs.length > 0 && (
                    <EvidenceChips
                      refs={m.evidenceRefs}
                      evidenceById={evidenceById}
                      onSelect={setSelectedEvidence}
                    />
                  )}

                  {!isUser && (m.model || m.ms != null) && (
                    <p className="text-[10px] text-zinc-500 tabular-nums">
                      {m.model ?? 'LLM'}
                      {m.ms != null ? ` · ${(m.ms / 1000).toFixed(1)}s` : ''}
                    </p>
                  )}
                </div>
              </div>
            );
          })}

          {pendingUserMessage && (
            <div className="flex flex-col items-end">
              <div className="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs bg-violet-500/20 border border-violet-500/35 text-violet-100">
                <p className="whitespace-pre-wrap">{pendingUserMessage}</p>
              </div>
            </div>
          )}

          {isStreaming && (
            <div className="flex flex-col items-start">
              <div className="max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs bg-zinc-950/90 border border-violet-500/35 text-zinc-200 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] text-violet-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('coach.chat.investigating')}</span>
                </div>
                {streamingTools.length > 0 && (
                  <ul className="space-y-1 text-[11px] text-zinc-400">
                    {streamingTools.map((tool, i) => (
                      <li key={i} className="font-mono">
                        · {tool.toolName}
                        {tool.summary ? ` → ${tool.summary}` : '...'}
                      </li>
                    ))}
                  </ul>
                )}
                {streamingText && (
                  <p className="whitespace-pre-wrap leading-relaxed">
                    <InlineMarkdown
                      text={streamingText}
                      strongClassName="font-bold text-zinc-100"
                    />
                  </p>
                )}
              </div>
            </div>
          )}
          </div>

          {showScrollToBottom && (
            <button
              type="button"
              onClick={scrollToBottomAndPin}
              aria-label={t('coach.chat.scrollBottomAria')}
              className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-zinc-900/95 hover:bg-zinc-800 border border-violet-500/45 text-violet-200 text-[11px] font-medium shadow-lg shadow-black/40 backdrop-blur-sm cursor-pointer transition-colors"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>{t('coach.chat.scrollBottom')}</span>
            </button>
          )}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt(inputText);
          }}
          className="pt-3 border-t border-zinc-800/80 flex items-center gap-2"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            disabled={isStreaming}
            placeholder={t('coach.chat.placeholder')}
            className="flex-1 h-10 px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-500/50 disabled:opacity-50"
          />
          {isStreaming ? (
            <button
              type="button"
              onClick={abortActiveStream}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/45 text-rose-100 text-xs font-semibold cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('coach.chat.stop')}</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!inputText.trim()}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-violet-500/25 hover:bg-violet-500/35 border border-violet-500/45 text-violet-100 text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('coach.chat.send')}</span>
            </button>
          )}
        </form>
      </section>

      <EvidenceDetailModal
        item={selectedEvidence}
        onClose={() => setSelectedEvidence(null)}
      />
    </div>
  );
}
