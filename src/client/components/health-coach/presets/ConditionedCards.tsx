import type { CoachConditionedComparisonDTO } from '../../../../shared/types.js';
import { AnnotatedText, TermTooltip } from '../../TermTooltip.js';

export function ConditionedCards({
  items,
  emptyMessage,
}: {
  items: CoachConditionedComparisonDTO[];
  emptyMessage?: string;
}) {
  if (items.length === 0) {
    if (!emptyMessage) return null;
    return <p className="text-xs text-zinc-500">{emptyMessage}</p>;
  }

  return (
    <div className="grid md:grid-cols-2 gap-2.5">
      {items.map((c) => {
        const deltaText = c.delta > 0 ? `+${c.delta}` : `${c.delta}`;
        return (
          <div
            key={c.id}
            className={`rounded-xl border p-3 space-y-1.5 ${
              c.highlight
                ? 'bg-violet-500/8 border-violet-500/30'
                : 'bg-zinc-950/60 border-zinc-800/80'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-xs font-semibold text-zinc-200">
                <AnnotatedText text={c.title} />
              </h4>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums shrink-0 ${
                  c.highlight
                    ? 'bg-violet-500/20 text-violet-200'
                    : 'bg-zinc-900 text-zinc-300 border border-zinc-800'
                }`}
              >
                {deltaText} {c.unit}
                {c.deltaPct !== null ? ` (${c.deltaPct > 0 ? `+${c.deltaPct}` : c.deltaPct}%)` : ''}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
              <div className="rounded-lg bg-zinc-900/80 px-2.5 py-1.5">
                <div className="text-zinc-400 truncate">
                  {c.conditionALabel} (<TermTooltip termId="sample_size">n={c.nA}</TermTooltip>)
                </div>
                <div className="text-zinc-100 font-semibold">
                  {c.meanA} {c.unit}
                </div>
              </div>
              <div className="rounded-lg bg-zinc-900/80 px-2.5 py-1.5">
                <div className="text-zinc-400 truncate">
                  {c.conditionBLabel} (<TermTooltip termId="sample_size">n={c.nB}</TermTooltip>)
                </div>
                <div className="text-zinc-100 font-semibold">
                  {c.meanB} {c.unit}
                </div>
              </div>
            </div>

            <p className="text-[11px] text-zinc-400 leading-snug">
              <AnnotatedText text={c.interpretation} />
            </p>
          </div>
        );
      })}
    </div>
  );
}
