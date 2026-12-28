import { useEffect, useRef, useState } from 'react';
import { Brain, CheckCircle2, Loader2, Sparkles, Wrench } from 'lucide-react';
import type { CoachLiveStateDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import type { StreamToken } from './stream-utils.js';

export interface LiveToolTraceItem {
  id: string;
  round: number;
  toolName: string;
  args?: Record<string, unknown>;
  summary?: string;
  evidenceIds?: string[];
  done: boolean;
}

const TOOL_LABELS: Record<string, string> = {
  query_conditioned_split: 'Comparativa condicionada A/B',
  query_partial_correlation: 'Correlación parcial',
  inspect_interaction_matrix: 'Matriz de interacción 2×2',
  inspect_exercise_deep: 'Inspección de ejercicio',
  inspect_muscle_volume_recovery: 'Volumen y recuperación muscular',
  inspect_day_timeline: 'Zoom temporal del día',
  search_similar_episodes: 'Memoria de episodios similares',
  test_hypothesis_rule: 'Test estadístico de hipótesis',
};

interface CoachLiveStreamCardProps {
  liveState: CoachLiveStateDTO;
  tokens: StreamToken[];
  isStarting: boolean;
  liveTools?: LiveToolTraceItem[];
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

export function CoachLiveStreamCard({
  liveState,
  tokens,
  isStarting,
  liveTools = [],
}: CoachLiveStreamCardProps) {
  const { t } = useI18n();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const phase = liveState.phase;
  const activeChannel = phase?.channel ?? liveState.tailChannel;

  useEffect(() => {
    if (!liveState.active && !isStarting) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => clearInterval(id);
  }, [liveState.active, isStarting, phase?.startedAt]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const overflow = el.scrollHeight - el.clientHeight;
    el.scrollTop = overflow > 0 ? overflow : 0;
  }, [tokens, phase?.role, activeChannel]);

  if (!liveState.active && !isStarting) {
    return null;
  }

  const totalPhases = phase?.total ?? 0;
  const currentIdx = phase?.index ?? 0;
  const progressPct =
    totalPhases > 0 ? Math.min(100, Math.max(8, Math.round((currentIdx / totalPhases) * 100))) : 10;

  const elapsedMs = phase?.startedAt ? nowMs - phase.startedAt : 0;

  return (
    <div
      className="rounded-2xl bg-zinc-900/85 border border-violet-500/35 p-4 space-y-3 shadow-lg shadow-violet-950/15"
      aria-live="polite"
    >
      {/* Phase header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Loader2 className="w-4 h-4 text-violet-400 animate-spin shrink-0" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {phase ? (
                <span className="text-xs font-semibold text-zinc-100">
                  {t('coach.live.phase', { index: phase.index, total: phase.total, label: phase.label })}
                </span>
              ) : (
                <span className="text-xs font-semibold text-zinc-100">
                  {t('coach.live.starting')}
                </span>
              )}
              {liveState.scope && liveState.scope !== 'overview' && (
                <span className="text-[10px] font-medium text-violet-200 px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-500/30">
                  Preset: {liveState.scope}
                </span>
              )}
              {phase?.model && (
                <span className="text-[10px] font-mono text-zinc-400 px-1.5 py-0.5 rounded bg-zinc-950/80 border border-zinc-800 truncate max-w-[200px]">
                  {phase.model}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {activeChannel === 'thinking' ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-violet-500/15 text-violet-300 border border-violet-500/30">
              <Brain className="w-3 h-3" />
              <span>{t('coach.live.thinking')}</span>
            </span>
          ) : activeChannel === 'output' ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30">
              <Sparkles className="w-3 h-3" />
              <span>{t('coach.live.writing')}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-zinc-800 text-zinc-400 border border-zinc-700">
              <span>{t('coach.live.waitingModel')}</span>
            </span>
          )}

          {phase && (
            <span className="text-[11px] font-mono tabular-nums text-zinc-400">
              {formatElapsed(elapsedMs)}
            </span>
          )}
        </div>
      </div>

      {/* Progress bar + completed phase pills */}
      <div className="space-y-2">
        <div className="h-1.5 w-full rounded-full bg-zinc-950 overflow-hidden border border-zinc-800/80">
          <div
            className="h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-400 transition-all duration-500"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {liveState.completedPhases.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {liveState.completedPhases.map((cp) => (
              <span
                key={cp.role}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] bg-emerald-500/10 text-emerald-300 border border-emerald-500/20"
              >
                <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
                <span>{cp.label}</span>
                <span className="text-emerald-400/70 font-mono tabular-nums">
                  {(cp.ms / 1000).toFixed(1)}s
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Live deterministic tool calls trace */}
      {liveTools.length > 0 && (
        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-2.5 space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
            <Wrench className="w-3 h-3" />
            <span>{t('coach.live.toolsTitle', { count: liveTools.length })}</span>
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
            {liveTools.map((tl) => (
              <div
                key={tl.id}
                className="rounded-lg bg-zinc-900/80 border border-zinc-800/70 px-2.5 py-1.5 space-y-1 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {tl.done ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                    ) : (
                      <Loader2 className="w-3 h-3 text-violet-400 animate-spin shrink-0" />
                    )}
                    <span className="font-medium text-zinc-200 truncate">
                      {TOOL_LABELS[tl.toolName] ? t(`coach.tool.${tl.toolName}` as Parameters<typeof t>[0]) : tl.toolName}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-zinc-500 shrink-0">R{tl.round}</span>
                </div>
                {tl.summary && <p className="text-[10px] text-zinc-400 leading-snug">{tl.summary}</p>}
                {tl.evidenceIds && tl.evidenceIds.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {tl.evidenceIds.map((eid) => (
                      <span
                        key={eid}
                        className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-violet-500/10 border border-violet-500/25 text-violet-300"
                      >
                        {eid}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Fixed 3-line document-style streaming viewport with token-by-token reverse-blur */}
      <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/90 px-3 py-2">
        <div
          ref={viewportRef}
          className="h-[4.125rem] overflow-hidden text-xs leading-[1.375rem] text-left break-words"
        >
          {tokens.length > 0 ? (
            <p className={activeChannel === 'thinking' ? 'text-zinc-400 italic' : 'text-zinc-200'}>
              {tokens.map((tok) =>
                tok.isSpace ? (
                  tok.text
                ) : (
                  <span
                    key={tok.id}
                    className={tok.animate ? 'coach-token-unblur' : undefined}
                    style={
                      tok.animate && tok.delayMs > 0
                        ? { animationDelay: `${tok.delayMs}ms` }
                        : undefined
                    }
                  >
                    {tok.text}
                  </span>
                )
              )}
              <span
                className="inline-block w-1.5 h-3.5 ml-1 align-middle rounded-sm bg-violet-400/80 animate-pulse"
                aria-hidden="true"
              />
            </p>
          ) : (
            <p className="text-zinc-500">
              {t('coach.live.waitingTokens')}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
