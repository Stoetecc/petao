import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '../../i18n/index.js';
import { formatNumber } from '../../lib/format.js';

export function SettingsSection({
  id,
  icon: Icon,
  iconClassName = 'text-zinc-300',
  title,
  description,
  meta,
  children,
}: {
  id?: string;
  icon: LucideIcon;
  iconClassName?: string;
  title: string;
  description: string;
  meta?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="space-y-4 pt-6 border-t border-zinc-800/80 scroll-mt-20">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0 mt-0.5">
            <Icon className={`w-4 h-4 ${iconClassName}`} />
          </div>
          <div>
            <h2 className="text-base font-semibold text-zinc-100 tracking-tight">{title}</h2>
            <p className="text-xs text-zinc-400 mt-0.5">{description}</p>
          </div>
        </div>
        {meta && <span className="text-[11px] text-zinc-500">{meta}</span>}
      </div>

      <div className="space-y-4">{children}</div>
    </section>
  );
}

export function StatusPill({ status }: { status: 'idle' | 'running' | 'success' | 'error' }) {
  const { t } = useI18n();
  const styles = {
    idle: 'bg-zinc-800 text-zinc-400',
    running: 'bg-sky-500/20 text-sky-300 border border-sky-500/30',
    success: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
    error: 'bg-rose-500/15 text-rose-300 border border-rose-500/30',
  };
  const labels = {
    idle: t('settings.statusIdle'),
    running: t('settings.statusRunning'),
    success: t('settings.statusSuccess'),
    error: t('settings.statusError'),
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}

export function ProgressBar({ processed, total }: { processed: number; total: number }) {
  const { locale } = useI18n();
  const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
  return (
    <div className="space-y-1">
      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
        <div className="h-full bg-sky-500 transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-[11px] text-zinc-500 tabular-nums text-right">
        {formatNumber(processed, undefined, locale)} / {formatNumber(total, undefined, locale)} ({pct}%)
      </p>
    </div>
  );
}
