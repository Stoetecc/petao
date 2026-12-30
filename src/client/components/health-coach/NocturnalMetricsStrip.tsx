import { useI18n } from '../../i18n/index.js';
import type { GlossaryTermId } from '../../lib/glossary.js';
import { TermTooltip } from '../TermTooltip.js';

export function NocturnalMetricsStrip({
  respiratoryRateBrpm,
  respiratoryRateZ,
  skinTempDeviationC,
  spo2AvgPct,
}: {
  respiratoryRateBrpm?: number | null;
  respiratoryRateZ?: number | null;
  skinTempDeviationC?: number | null;
  spo2AvgPct?: number | null;
}) {
  const { locale } = useI18n();
  if (respiratoryRateBrpm == null && skinTempDeviationC == null && spo2AvgPct == null) {
    return null;
  }

  const items: Array<{ key: string; termId: GlossaryTermId; label: string; value: string; alert: boolean }> = [];

  if (respiratoryRateBrpm != null) {
    items.push({
      key: 'rr',
      termId: 'respiratory_rate',
      label: locale === 'en' ? 'RR' : 'FR',
      value: `${respiratoryRateBrpm} ${locale === 'en' ? 'brpm' : 'rpm'}`,
      alert: respiratoryRateZ != null && respiratoryRateZ >= 2,
    });
  }

  if (skinTempDeviationC != null) {
    const sign = skinTempDeviationC >= 0 ? '+' : '';
    items.push({
      key: 'temp',
      termId: 'skin_temp',
      label: 'Temp',
      value: `${sign}${skinTempDeviationC} °C`,
      alert: skinTempDeviationC >= 0.5,
    });
  }

  if (spo2AvgPct != null) {
    items.push({
      key: 'spo2',
      termId: 'spo2',
      label: 'SpO₂',
      value: `${spo2AvgPct} %`,
      alert: spo2AvgPct < 94,
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-500 tabular-nums">
      <span>{locale === 'en' ? 'Night:' : 'Noche:'}</span>
      {items.map((item, idx) => (
        <span key={item.key} className="inline-flex items-center gap-1.5">
          {idx > 0 && <span aria-hidden="true">·</span>}
          <span className={item.alert ? 'text-amber-300 font-medium' : undefined}>
            <TermTooltip termId={item.termId}>{item.label}</TermTooltip> {item.value}
          </span>
        </span>
      ))}
    </div>
  );
}
