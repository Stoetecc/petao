import { Sparkles } from 'lucide-react';
import type {
  CoachEvidenceItemDTO,
  CoachRunSummaryDTO,
} from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { HighlightUnmatchedText } from './CoachUnmatchedText.js';
import { EvidenceChips } from './EvidenceChips.js';

interface CoachPresetAiCardProps {
  activePresetRun: CoachRunSummaryDTO | null;
  presetUnmatched: string[];
  evidenceById: Record<string, CoachEvidenceItemDTO> | undefined;
  isGenerating: boolean;
  onRetry: () => void;
  onSelectEvidence: (item: CoachEvidenceItemDTO) => void;
}

export function CoachPresetAiCard({
  activePresetRun,
  presetUnmatched,
  evidenceById,
  isGenerating,
  onRetry,
  onSelectEvidence,
}: CoachPresetAiCardProps) {
  const { t } = useI18n();
  if (!activePresetRun) return null;

  if (activePresetRun.status !== 'done' || !activePresetRun.output) {
    return (
      <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-amber-200">
          {t('coach.presetAi.status', { status: activePresetRun.status })}
          {activePresetRun.error ? ` — ${activePresetRun.error}` : ''}
        </span>
        <button
          type="button"
          disabled={isGenerating}
          onClick={onRetry}
          className="px-2.5 py-1 rounded-lg bg-amber-400 text-zinc-950 font-semibold cursor-pointer"
        >
          {t('app.retry')}
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-zinc-950/85 border border-violet-500/25 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
        <span className="inline-flex items-center gap-1.5 font-semibold text-violet-300">
          <Sparkles className="w-3.5 h-3.5" />
          {t('coach.presetAi.title')}
        </span>
        {activePresetRun.metrics && (
          <span className="font-mono">
            {((activePresetRun.metrics.totalMs ?? 0) / 1000).toFixed(1)}s ·{' '}
            {activePresetRun.metrics.totalTokens ?? 0} tok
            {activePresetRun.metrics.numberCheck && (
              <>
                {' '}
                · {activePresetRun.metrics.numberCheck.matched}/
                {activePresetRun.metrics.numberCheck.total} num
              </>
            )}
          </span>
        )}
      </div>
      <p className="text-sm font-semibold text-zinc-100">
        <HighlightUnmatchedText
          text={activePresetRun.output.titular}
          unmatched={presetUnmatched}
        />
      </p>
      <p className="text-xs text-zinc-300 leading-relaxed">
        <HighlightUnmatchedText
          text={activePresetRun.output.resumen}
          unmatched={presetUnmatched}
        />
      </p>
      {presetUnmatched.length > 0 && (
        <p className="text-[11px] text-amber-300">
          {t('coach.presetAi.unmatched', { items: presetUnmatched.join(', ') })}
        </p>
      )}
      {(activePresetRun.output.alertas.length > 0 ||
        activePresetRun.output.sugerencias.length > 0) && (
        <div className="grid sm:grid-cols-2 gap-2 pt-1 text-xs">
          {activePresetRun.output.alertas.length > 0 && (
            <ul className="space-y-1.5 text-amber-200/90">
              {activePresetRun.output.alertas.map((a, idx) => (
                <li key={idx}>
                  •{' '}
                  <HighlightUnmatchedText text={a.texto} unmatched={presetUnmatched} />
                  <EvidenceChips
                    refs={a.evidenceRefs}
                    evidenceById={evidenceById}
                    onSelect={onSelectEvidence}
                  />
                </li>
              ))}
            </ul>
          )}
          {activePresetRun.output.sugerencias.length > 0 && (
            <ul className="space-y-1 text-violet-200/90">
              {activePresetRun.output.sugerencias.map((s, idx) => (
                <li key={idx}>
                  → <HighlightUnmatchedText text={s.texto} unmatched={[]} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
