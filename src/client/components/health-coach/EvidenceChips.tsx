import {
  Activity,
  AlertCircle,
  Calendar,
  Dumbbell,
  GitCompare,
  Layers,
  Scale,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import type { CoachEvidenceItemDTO, CoachEvidenceKind } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { getConfidenceLabelText } from '../../i18n/domain-labels.js';
import { ModalDialog } from '../ModalDialog.js';

function getKindIcon(kind?: CoachEvidenceKind) {
  switch (kind) {
    case 'signal':
      return AlertCircle;
    case 'correlation':
    case 'partial_correlation':
      return TrendingUp;
    case 'interaction_2x2':
      return GitCompare;
    case 'muscle_volume':
      return Layers;
    case 'exercise':
    case 'session_quality':
      return Dumbbell;
    case 'body':
      return Scale;
    case 'day':
    case 'checkin':
      return Calendar;
    default:
      return Activity;
  }
}

function shortenLabel(text: string, max = 28): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

function formatMetricValue(val: number | string | null): string {
  if (val === null) return '—';
  if (typeof val === 'number') {
    return Number.isInteger(val) ? String(val) : String(Math.round(val * 100) / 100);
  }
  return val;
}

export function EvidenceChips({
  refs,
  evidenceById,
  onSelect,
}: {
  refs?: string[];
  evidenceById?: Record<string, CoachEvidenceItemDTO>;
  onSelect: (item: CoachEvidenceItemDTO) => void;
}) {
  const { t } = useI18n();
  if (!refs || refs.length === 0) return null;
  const uniqueRefs = [...new Set(refs.map((r) => r.trim()).filter(Boolean))];
  if (uniqueRefs.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1 mt-1.5">
      {uniqueRefs.map((refId) => {
        const item = evidenceById?.[refId];
        const Icon = getKindIcon(item?.kind);
        const label = shortenLabel(item?.title ?? refId);
        const found = Boolean(item);
        const fallbackItem: CoachEvidenceItemDTO = {
          id: refId,
          kind: 'signal',
          domain: 'evidencia',
          title: refId,
          summary: t('coach.evidence.noDetail'),
          metrics: {},
          confidence: 'baja',
        };

        return (
          <button
            key={refId}
            type="button"
            onClick={() => onSelect(item ?? fallbackItem)}
            title={item ? `${item.title} — ${item.summary}` : refId}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] border transition-colors cursor-pointer ${
              found
                ? 'bg-violet-500/10 border-violet-500/30 text-violet-200 hover:bg-violet-500/20'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-200 hover:bg-amber-500/20'
            }`}
          >
            <Icon className="w-2.5 h-2.5 shrink-0 opacity-85" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function EvidenceDetailModal({
  item,
  onClose,
}: {
  item: CoachEvidenceItemDTO | null;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  if (!item) return null;

  const metricEntries = Object.entries(item.metrics).filter(
    ([, v]) => v !== null && v !== undefined && v !== ''
  );

  const confidenceBadge =
    item.confidence === 'alta'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : item.confidence === 'media'
        ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
        : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  return (
    <ModalDialog
      open={item !== null}
      onClose={onClose}
      ariaLabel={item ? `${item.title}` : undefined}
      mobilePlacement="bottom"
      closeOnBackdropClick
      dialogClassName="sm:max-w-lg"
      panelClassName="w-full rounded-t-2xl sm:rounded-2xl bg-zinc-900 border border-violet-500/30 p-5 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
    >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-violet-300">
                <Sparkles className="w-2.5 h-2.5" />
                {item.id}
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-300 capitalize">
                {item.domain}
              </span>
              <span className={`text-[10px] px-2 py-0.5 rounded-md border ${confidenceBadge}`}>
                {t('coach.evidence.confidence', { level: getConfidenceLabelText(item.confidence, locale) })}
              </span>
            </div>
            <h4 className="text-sm font-semibold text-zinc-100">{item.title}</h4>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer shrink-0"
            aria-label={t('coach.evidence.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-zinc-300 leading-relaxed bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3">
          {item.summary}
        </p>

        {(item.dateIso || item.n != null || item.coverage != null || item.unit) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
            {item.dateIso && (
              <span className="px-2 py-0.5 rounded-lg bg-zinc-950 border border-zinc-800 font-mono">
                {t('coach.evidence.date', { date: item.dateIso })}
              </span>
            )}
            {item.n != null && (
              <span className="px-2 py-0.5 rounded-lg bg-zinc-950 border border-zinc-800 tabular-nums">
                {t('coach.evidence.sample', { n: item.n })}
              </span>
            )}
            {item.coverage != null && (
              <span className="px-2 py-0.5 rounded-lg bg-zinc-950 border border-zinc-800 tabular-nums">
                {t('coach.evidence.coverage', { pct: Math.round(item.coverage * 100) })}
              </span>
            )}
            {item.unit && (
              <span className="px-2 py-0.5 rounded-lg bg-zinc-950 border border-zinc-800">
                {t('coach.evidence.unit', { unit: item.unit })}
              </span>
            )}
          </div>
        )}

        {metricEntries.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {metricEntries.map(([key, val]) => (
              <div
                key={key}
                className="rounded-xl bg-zinc-950/90 border border-zinc-800/80 px-3 py-2 flex flex-col gap-0.5"
              >
                <span className="text-[10px] font-mono text-zinc-500 truncate">{key}</span>
                <span className="text-xs font-semibold text-zinc-100 tabular-nums">
                  {formatMetricValue(val)}
                </span>
              </div>
            ))}
          </div>
        )}
      </ModalDialog>
  );
}
