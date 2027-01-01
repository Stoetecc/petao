import { RefreshCw, WifiOff } from 'lucide-react';
import { useI18n } from '../i18n/index.js';

export interface FitnessQueryErrorCardProps {
  onRetry: () => void;
  title?: string;
  subtitle?: string;
  isRetrying?: boolean;
  accent?: 'emerald' | 'orange' | 'cyan' | 'sky';
}

const ACCENT_BTN_CLS: Record<NonNullable<FitnessQueryErrorCardProps['accent']>, string> = {
  emerald: 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-200',
  orange: 'bg-orange-500/15 hover:bg-orange-500/25 border-orange-500/35 text-orange-200',
  cyan: 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/35 text-cyan-200',
  sky: 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/35 text-sky-200',
};

export function FitnessQueryErrorCard({
  onRetry,
  title,
  subtitle,
  isRetrying = false,
  accent = 'emerald',
}: FitnessQueryErrorCardProps) {
  const { t } = useI18n();

  return (
    <section
      role="alert"
      className="rounded-2xl bg-zinc-900/75 border border-rose-500/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300 shrink-0">
          <WifiOff className="w-4 h-4" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm font-semibold text-zinc-100">
            {title ?? t('fitness.errorCard.title')}
          </h2>
          <p className="text-xs text-zinc-400">
            {subtitle ?? t('fitness.errorCard.subtitle')}
          </p>
        </div>
      </div>

      <button
        type="button"
        disabled={isRetrying}
        onClick={onRetry}
        className={`inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl border text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-50 ${ACCENT_BTN_CLS[accent]}`}
      >
        <RefreshCw className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`} />
        <span>{t('app.retry')}</span>
      </button>
    </section>
  );
}
