import type { WorkoutHrZonesDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { TermTooltip } from '../TermTooltip.js';

function formatZoneMin(sec: number): string {
  const mins = Math.round(sec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${m}m`;
  }
  return `${mins}m`;
}

export function WorkoutHrZonesBar({ hrZones }: { hrZones: WorkoutHrZonesDTO }) {
  const { t } = useI18n();
  const total = Math.max(1, hrZones.totalSec);
  const items = [
    {
      key: 'light',
      label: t('telemetry.zone.light'),
      sec: hrZones.lightSec,
      cls: 'bg-sky-400',
      textCls: 'text-sky-300',
    },
    {
      key: 'moderate',
      label: t('telemetry.zone.moderate'),
      sec: hrZones.moderateSec,
      cls: 'bg-emerald-400',
      textCls: 'text-emerald-300',
    },
    {
      key: 'vigorous',
      label: t('telemetry.zone.vigorous'),
      sec: hrZones.vigorousSec,
      cls: 'bg-amber-400',
      textCls: 'text-amber-300',
    },
    {
      key: 'peak',
      label: t('telemetry.zone.peak'),
      sec: hrZones.peakSec,
      cls: 'bg-rose-500',
      textCls: 'text-rose-300',
    },
  ];

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
        <span>
          <TermTooltip termId="hr_zones">{t('telemetry.hrZones')}</TermTooltip>
        </span>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 tabular-nums">
          {items
            .filter((it) => it.sec > 0)
            .map((it) => (
              <span key={it.key} className={it.textCls}>
                {it.label}: {formatZoneMin(it.sec)} ({Math.round((it.sec / total) * 100)}%)
              </span>
            ))}
        </div>
      </div>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-zinc-800/80">
        {items.map((it) =>
          it.sec > 0 ? (
            <div
              key={it.key}
              className={`${it.cls} h-full`}
              style={{ width: `${(it.sec / total) * 100}%` }}
              title={`${it.label}: ${formatZoneMin(it.sec)}`}
            />
          ) : null
        )}
      </div>
    </div>
  );
}
