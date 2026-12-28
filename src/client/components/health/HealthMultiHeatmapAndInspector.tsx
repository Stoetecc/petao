import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Clock,
  Edit3,
  Flame,
  Footprints,
  HeartPulse,
  MapPin,
  Moon,
  Thermometer,
  Wind,
} from 'lucide-react';
import {
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
} from '../../../shared/checkins.js';
import type {
  HealthHeatmapDayEntryDTO,
  HealthHeatmapMetric,
  HealthTelemetryDTO,
} from '../../../shared/types.js';
import { resolveDailyTagMeta, useDailyTagMap } from '../../lib/checkins.js';
import { formatPace, formatSleepMinutes } from '../../lib/fitness-constants.js';
import { formatDateIso, formatNumber } from '../../lib/format.js';
import { ACTIVITY_META, HeatmapGrid, type HeatmapCell } from '../HeatmapGrid.js';
import { TermTooltip } from '../TermTooltip.js';
import { useI18n } from '../../i18n/index.js';
import { getDiscomfortZoneLabel } from '../../i18n/domain-labels.js';

const METRIC_CONFIG: Record<
  HealthHeatmapMetric,
  {
    label: string;
    accent: 'sky' | 'violet' | 'cyan' | 'emerald' | 'amber';
    unitLabel: string;
    subtitle: string;
  }
> = {
  readiness: {
    label: 'Readiness',
    accent: 'sky',
    unitLabel: 'pts',
    subtitle: 'Escala diaria de disponibilidad autonómica (0–100)',
  },
  sleep: {
    label: 'Sueño',
    accent: 'violet',
    unitLabel: 'h',
    subtitle: 'Duración nocturna frente a tu objetivo configurado',
  },
  hrv: {
    label: 'VFC',
    accent: 'cyan',
    unitLabel: 'ms',
    subtitle: 'Variabilidad cardíaca nocturna respecto a tu media móvil 30d',
  },
  steps: {
    label: 'Pasos',
    accent: 'emerald',
    unitLabel: 'pasos',
    subtitle: 'Umbrales diarios (4.000 · 7.500 · 10.000+ pasos)',
  },
  active_kcal: {
    label: 'Kcal act.',
    accent: 'amber',
    unitLabel: 'kcal',
    subtitle: 'Gasto calórico activo diario (250 · 450 · 700+ kcal)',
  },
};

export function HealthMultiHeatmapAndInspector({
  telemetry,
  selectedYear,
  onChangeYear,
  onEditDate,
  onEditCheckinDate,
}: {
  telemetry: HealthTelemetryDTO;
  selectedYear: number | null;
  onChangeYear: (year: number | null) => void;
  onEditDate: (dateIso: string) => void;
  onEditCheckinDate?: (dateIso: string) => void;
}) {
  const { tagBySlug } = useDailyTagMap();
  const { t, locale } = useI18n();
  const [metric, setMetric] = useState<HealthHeatmapMetric>('readiness');
  const [selectedDate, setSelectedDate] = useState<string | null>(
    telemetry.referenceDateIso ?? telemetry.todayIso
  );

  const dayMap = useMemo(
    () => new Map(telemetry.heatmapDays.map((d) => [d.dateIso, d])),
    [telemetry.heatmapDays]
  );

  useEffect(() => {
    if (selectedDate && dayMap.has(selectedDate)) return;
    const fallback =
      telemetry.referenceDateIso && dayMap.has(telemetry.referenceDateIso)
        ? telemetry.referenceDateIso
        : dayMap.has(telemetry.todayIso)
          ? telemetry.todayIso
          : telemetry.heatmapDays.at(-1)?.dateIso ?? null;
    setSelectedDate(fallback);
  }, [dayMap, selectedDate, telemetry.heatmapDays, telemetry.referenceDateIso, telemetry.todayIso]);

  const cells: HeatmapCell[] = useMemo(() => {
    return telemetry.heatmapDays.map((d) => {
      if (metric === 'readiness') {
        return {
          date: d.dateIso,
          count: d.readinessScore ?? 0,
          level: d.readinessLevel,
        };
      }
      if (metric === 'sleep') {
        return {
          date: d.dateIso,
          count: d.sleepMinutes != null ? Math.round((d.sleepMinutes / 60) * 10) / 10 : 0,
          level: d.sleepLevel,
        };
      }
      if (metric === 'hrv') {
        return {
          date: d.dateIso,
          count: d.hrvMs != null ? Math.round(d.hrvMs * 10) / 10 : 0,
          level: d.hrvLevel,
        };
      }
      if (metric === 'active_kcal') {
        return {
          date: d.dateIso,
          count: d.activeCaloriesKcal ?? 0,
          level: d.activeKcalLevel,
        };
      }
      return {
        date: d.dateIso,
        count: d.steps ?? 0,
        level: d.stepsLevel,
      };
    });
  }, [metric, telemetry.heatmapDays]);

  const cfg = METRIC_CONFIG[metric];
  const cfgLabel = t(`hmap.m.${metric}.label` as Parameters<typeof t>[0]);
  const cfgSubtitle = t(`hmap.m.${metric}.sub` as Parameters<typeof t>[0]);
  const cfgUnit =
    metric === 'readiness'
      ? t('hmap.m.readiness.unit')
      : metric === 'steps'
        ? t('hmap.m.steps.unit')
        : cfg.unitLabel;
  const activeDay: HealthHeatmapDayEntryDTO | null =
    (selectedDate ? dayMap.get(selectedDate) : null) ?? telemetry.heatmapDays.at(-1) ?? null;

  const sleepTotalStages = activeDay
    ? (activeDay.sleepDeepMinutes ?? 0) +
      (activeDay.sleepRemMinutes ?? 0) +
      (activeDay.sleepLightMinutes ?? 0) +
      (activeDay.sleepAwakeMinutes ?? 0)
    : 0;

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            {t('hmap.title')}
          </h2>
          <p className="text-xs text-zinc-500">
            {cfgSubtitle}{t('hmap.subtitleSuffix')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-[11px]">
            {(Object.keys(METRIC_CONFIG) as HealthHeatmapMetric[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMetric(m)}
                className={`px-2 py-1 rounded-lg cursor-pointer ${
                  metric === m
                    ? 'bg-zinc-800 text-zinc-100 font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t(`hmap.m.${m}.label` as Parameters<typeof t>[0])}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeYear(null)}
              className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer ${
                selectedYear === null
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              365d
            </button>
            {telemetry.availableYears.map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => onChangeYear(yr)}
                className={`px-2.5 py-1 rounded-lg text-xs tabular-nums cursor-pointer ${
                  selectedYear === yr
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {yr}
              </button>
            ))}
          </div>
        </div>
      </div>

      <HeatmapGrid
        cells={cells}
        accent={cfg.accent}
        unitLabel={cfgUnit}
        selectedDate={activeDay?.dateIso ?? null}
        onSelectCell={(cell) => setSelectedDate(cell.date)}
      />

      {/* Selected Day X-Ray Inspector */}
      {activeDay && (
        <div className="rounded-xl bg-zinc-950/85 border border-zinc-800/90 p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-zinc-100">
                {t('hmap.xrayTitle', { date: formatDateIso(activeDay.dateIso) })}
              </span>
              {activeDay.source && (
                <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-400">
                  {activeDay.source}
                </span>
              )}
              {activeDay.readinessScore !== null && (
                <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-[11px] font-medium text-sky-300 tabular-nums">
                  <TermTooltip termId="readiness">{cfgLabel === 'Readiness' ? 'Readiness' : 'Readiness'}</TermTooltip> {activeDay.readinessScore}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {onEditCheckinDate && (
                <button
                  type="button"
                  onClick={() => onEditCheckinDate(activeDay.dateIso)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-sky-300 cursor-pointer"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>{activeDay.checkin ? t('hmap.editCheckin') : t('hmap.addCheckin')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onEditDate(activeDay.dateIso)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 cursor-pointer"
              >
                <Edit3 className="w-3 h-3" />
                <span>{t('hmap.editDay')}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
            <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <Moon className="w-3 h-3 text-violet-400" />
                <span>{t('health.colSleep')}</span>
              </div>
              <div className="font-semibold text-zinc-100 mt-1">
                {formatSleepMinutes(activeDay.sleepMinutes)}
              </div>
              <div className="text-[10px] text-zinc-500">
                {activeDay.bedtimeHHMM && activeDay.waketimeHHMM
                  ? `${activeDay.bedtimeHHMM} → ${activeDay.waketimeHHMM}`
                  : activeDay.sleepEfficiencyPct !== null
                    ? t('hmap.effShort', { pct: activeDay.sleepEfficiencyPct })
                    : '—'}
              </div>
            </div>

            <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <Activity className="w-3 h-3 text-cyan-400" />
                <span>
                  <TermTooltip termId="hrv">VFC</TermTooltip> /{' '}
                  <TermTooltip termId="rhr">FC rep</TermTooltip>
                </span>
              </div>
              <div className="font-semibold text-zinc-100 mt-1">
                {activeDay.hrvMs !== null ? `${activeDay.hrvMs} ms` : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">
                FCr: {activeDay.restingHrBpm !== null ? `${activeDay.restingHrBpm} bpm` : '—'}
              </div>
            </div>

            <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <Wind className="w-3 h-3 text-sky-400" />
                <span>
                  <TermTooltip termId="spo2">SpO₂</TermTooltip> /{' '}
                  <TermTooltip termId="respiratory_rate">Resp.</TermTooltip>
                </span>
              </div>
              <div className="font-semibold text-zinc-100 mt-1">
                {activeDay.spo2AvgPct !== null ? `${activeDay.spo2AvgPct}%` : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">
                <TermTooltip termId="respiratory_rate">FR</TermTooltip>:{' '}
                {activeDay.respiratoryRateBrpm !== null
                  ? `${activeDay.respiratoryRateBrpm} rpm`
                  : '—'}
              </div>
            </div>

            <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <Thermometer className="w-3 h-3 text-amber-400" />
                <span>
                  <TermTooltip termId="skin_temp">ΔTemp piel</TermTooltip>
                </span>
              </div>
              <div className="font-semibold text-zinc-100 mt-1">
                {activeDay.skinTempDeviationC !== null
                  ? `${activeDay.skinTempDeviationC > 0 ? `+${activeDay.skinTempDeviationC}` : activeDay.skinTempDeviationC} °C`
                  : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">
                <TermTooltip termId="sleep_efficiency">{t('hmap.effSleep')}</TermTooltip>:{' '}
                {activeDay.sleepEfficiencyPct !== null ? `${activeDay.sleepEfficiencyPct}%` : '—'}
              </div>
            </div>

            <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <Footprints className="w-3 h-3 text-emerald-400" />
                <span>{t('hmap.stepsDist')}</span>
              </div>
              <div className="font-semibold text-zinc-100 mt-1">
                {activeDay.steps !== null ? formatNumber(activeDay.steps) : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">
                {activeDay.distanceKm !== null ? `${activeDay.distanceKm} km` : '—'} ·{' '}
                {activeDay.activeMinutes !== null ? t('hmap.actShort', { n: activeDay.activeMinutes }) : '—'}
              </div>
            </div>

            <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                <Flame className="w-3 h-3 text-amber-400" />
                <span>{t('hmap.kcalActTot')}</span>
              </div>
              <div className="font-semibold text-zinc-100 mt-1">
                {activeDay.activeCaloriesKcal !== null ? `${activeDay.activeCaloriesKcal} kcal` : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">
                Total:{' '}
                {activeDay.totalCaloriesKcal !== null ? `${activeDay.totalCaloriesKcal} kcal` : '—'}
              </div>
            </div>
          </div>

          {sleepTotalStages > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-zinc-400 tabular-nums">
                <span>{t('hmap.stagesTitle')}</span>
                <span>
                  Prof {activeDay.sleepDeepMinutes ?? 0}m · REM {activeDay.sleepRemMinutes ?? 0}m ·
                  Lig {activeDay.sleepLightMinutes ?? 0}m · Desp {activeDay.sleepAwakeMinutes ?? 0}m
                </span>
              </div>
              <div className="h-2 rounded-full bg-zinc-900 overflow-hidden flex">
                <div
                  className="bg-indigo-500"
                  style={{ width: `${((activeDay.sleepDeepMinutes ?? 0) / sleepTotalStages) * 100}%` }}
                />
                <div
                  className="bg-purple-500"
                  style={{ width: `${((activeDay.sleepRemMinutes ?? 0) / sleepTotalStages) * 100}%` }}
                />
                <div
                  className="bg-sky-400/80"
                  style={{ width: `${((activeDay.sleepLightMinutes ?? 0) / sleepTotalStages) * 100}%` }}
                />
                <div
                  className="bg-amber-500/80"
                  style={{ width: `${((activeDay.sleepAwakeMinutes ?? 0) / sleepTotalStages) * 100}%` }}
                />
              </div>
            </div>
          )}

          {activeDay.checkin && (
            <div className="pt-2 border-t border-zinc-800/70 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-zinc-400">{t('hmap.checkinTitle')}</span>
                <div className="flex items-center gap-2 tabular-nums text-zinc-300">
                  {activeDay.checkin.energyScore != null && (
                    <span>{t('checkin.energyShort', { n: activeDay.checkin.energyScore })}</span>
                  )}
                  {activeDay.checkin.stressScore != null && (
                    <span>{t('checkin.stressShort', { n: activeDay.checkin.stressScore })}</span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeDay.checkin.tags.map((slug) => (
                  <span
                    key={slug}
                    className="px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/25 text-[10px] text-sky-200"
                  >
                    {resolveDailyTagMeta(slug, tagBySlug).label}
                  </span>
                ))}
                {DISCOMFORT_ZONE_IDS.filter((z) => activeDay.checkin?.discomforts[z] != null).map(
                  (z) => {
                    const sev = activeDay.checkin!.discomforts[z]!;
                    return (
                      <span
                        key={z}
                        className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/35 text-[10px] text-rose-200"
                      >
                        {getDiscomfortZoneLabel(z, locale)} {sev}/3
                      </span>
                    );
                  }
                )}
              </div>
              {activeDay.checkin.notes && (
                <p className="text-[11px] text-zinc-400 italic">“{activeDay.checkin.notes}”</p>
              )}
            </div>
          )}

          {activeDay.workouts.length > 0 && (
            <div className="pt-2 border-t border-zinc-800/70 space-y-1.5">
              <div className="text-[11px] font-medium text-zinc-400">
                {t('hmap.workoutsTitle', { n: activeDay.workouts.length })}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activeDay.workouts.map((w) => {
                  const meta = ACTIVITY_META[w.activityKind];
                  const hrPct =
                    w.avgHrBpm != null && telemetry.goals.estimatedMaxHrBpm
                      ? Math.round((w.avgHrBpm / telemetry.goals.estimatedMaxHrBpm) * 100)
                      : null;
                  return (
                    <div
                      key={w.id}
                      className="rounded-lg bg-zinc-900/80 border border-zinc-800 px-3 py-2 flex flex-col gap-1.5 text-xs tabular-nums"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-zinc-100">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: meta.solidHex }}
                            />
                            <span className="truncate">{w.name}</span>
                            {w.preWorkout && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 text-[10px]">
                                Pre
                              </span>
                            )}
                            {w.hasGps && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[10px]">
                                <MapPin className="w-2.5 h-2.5" />
                                {w.routePlaceLabel ?? 'GPS'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-2 mt-0.5">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {w.durationMinutes} min
                            </span>
                            {w.distanceMeters != null && w.distanceMeters > 0 && (
                              <span>{(w.distanceMeters / 1000).toFixed(2)} km</span>
                            )}
                            {w.elevationGainMeters != null && w.elevationGainMeters > 0 && (
                              <span className="text-amber-300/90">+{w.elevationGainMeters} m</span>
                            )}
                            {w.caloriesKcal != null && <span>{w.caloriesKcal} kcal</span>}
                            {w.activeZoneMinutes != null && <span>{t('hmap.zoneMin', { n: w.activeZoneMinutes })}</span>}
                            {w.paceSecPerKm != null && <span>{formatPace(w.paceSecPerKm)}</span>}
                          </div>
                        </div>
                        {w.avgHrBpm != null && (
                          <div className="text-right shrink-0">
                            <div className="inline-flex items-center gap-1 text-rose-300 font-semibold">
                              <HeartPulse className="w-3.5 h-3.5" />
                              <span>{w.avgHrBpm} bpm</span>
                            </div>
                            <div className="text-[10px] text-zinc-500">
                              {w.maxHrBpm != null ? `máx ${w.maxHrBpm}` : ''}
                              {w.maxHrBpm != null && hrPct != null ? ' · ' : ''}
                              {hrPct != null ? t('hmap.maxPctHr', { pct: hrPct }) : ''}
                            </div>
                          </div>
                        )}
                      </div>
                      {w.hrZones && w.hrZones.totalSec > 0 && (
                        <div className="h-1.5 rounded-full bg-zinc-950 overflow-hidden flex">
                          {w.hrZones.lightSec > 0 && (
                            <div
                              className="bg-sky-400"
                              style={{ width: `${(w.hrZones.lightSec / w.hrZones.totalSec) * 100}%` }}
                            />
                          )}
                          {w.hrZones.moderateSec > 0 && (
                            <div
                              className="bg-emerald-400"
                              style={{ width: `${(w.hrZones.moderateSec / w.hrZones.totalSec) * 100}%` }}
                            />
                          )}
                          {w.hrZones.vigorousSec > 0 && (
                            <div
                              className="bg-amber-400"
                              style={{ width: `${(w.hrZones.vigorousSec / w.hrZones.totalSec) * 100}%` }}
                            />
                          )}
                          {w.hrZones.peakSec > 0 && (
                            <div
                              className="bg-rose-500"
                              style={{ width: `${(w.hrZones.peakSec / w.hrZones.totalSec) * 100}%` }}
                            />
                          )}
                        </div>
                      )}
                      <div className="flex justify-end">
                        <Link
                          to={
                            w.hasGps ||
                            w.activityKind === 'walking' ||
                            (w.distanceMeters != null && w.distanceMeters >= 200)
                              ? `/routes?workout=${w.id}`
                              : `/?workout=${w.id}`
                          }
                          className="text-[10px] font-medium text-sky-300 hover:text-sky-200 underline underline-offset-2"
                        >
                          {w.hasGps ||
                          w.activityKind === 'walking' ||
                          (w.distanceMeters != null && w.distanceMeters >= 200)
                            ? t('hmap.viewRoute')
                            : t('hmap.viewSession')}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
