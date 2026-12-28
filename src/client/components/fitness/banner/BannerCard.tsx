import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Award,
  CalendarDays,
  Dumbbell,
  Flame,
  Footprints,
  HeartPulse,
  Minus,
  Moon,
  Mountain,
  Play,
  Scale,
  Target,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import type {
  BannerAccent,
  BannerCardDTO,
  BannerIconKey,
  BannerSeverity,
} from '../../../../shared/types.js';
import { useI18n } from '../../../i18n/index.js';
import { getBannerWidgetMeta } from '../../../i18n/domain-labels.js';
import { AnnotatedText } from '../../TermTooltip.js';
import { useCountUp } from './useCountUp.js';

const ICON_MAP: Record<BannerIconKey, typeof Dumbbell> = {
  dumbbell: Dumbbell,
  flame: Flame,
  award: Award,
  scale: Scale,
  heart: HeartPulse,
  moon: Moon,
  trophy: Trophy,
  target: Target,
  play: Play,
  activity: Activity,
  trending: TrendingUp,
  calendar: CalendarDays,
  footprints: Footprints,
  alert: AlertTriangle,
  mountain: Mountain,
};

const ACCENT_TEXT: Record<BannerAccent, string> = {
  emerald: 'text-emerald-400',
  orange: 'text-orange-400',
  amber: 'text-amber-400',
  cyan: 'text-cyan-400',
  sky: 'text-sky-400',
  violet: 'text-violet-400',
  rose: 'text-rose-400',
  zinc: 'text-zinc-400',
};

const ACCENT_STROKE: Record<BannerAccent, string> = {
  emerald: 'stroke-emerald-400',
  orange: 'stroke-orange-400',
  amber: 'stroke-amber-400',
  cyan: 'stroke-cyan-400',
  sky: 'stroke-sky-400',
  violet: 'stroke-violet-400',
  rose: 'stroke-rose-400',
  zinc: 'stroke-zinc-400',
};

const ACCENT_BG_DOT: Record<BannerAccent, string> = {
  emerald: 'bg-emerald-400',
  orange: 'bg-orange-400',
  amber: 'bg-amber-400',
  cyan: 'bg-cyan-400',
  sky: 'bg-sky-400',
  violet: 'bg-violet-400',
  rose: 'bg-rose-400',
  zinc: 'bg-zinc-400',
};

const SEVERITY_CARD: Record<BannerSeverity, string> = {
  alert: 'bg-rose-950/25 border-rose-500/50',
  warning: 'bg-amber-950/20 border-amber-500/45',
  positive:
    'bg-zinc-900/75 border-emerald-500/40 shadow-[0_0_20px_-8px] shadow-emerald-500/40',
  info: 'bg-zinc-900/70 border-zinc-800/80',
};

const REASON_CHIP: Record<BannerSeverity, string> = {
  alert: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  warning: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  positive: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  info: 'bg-zinc-800/80 text-zinc-300 border-zinc-700/80',
};

import { getLocale } from '../../../i18n/index.js';

const WEEK_DAY_LABELS_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const WEEK_DAY_LABELS_EN = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function ProgressRing({
  current,
  target,
  accent,
}: {
  current: number;
  target: number;
  accent: BannerAccent;
}) {
  const size = 36;
  const strokeWidth = 3.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = target > 0 ? Math.min(1, Math.max(0, current / target)) : 0;
  const offset = circumference * (1 - pct);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="-rotate-90 shrink-0"
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        className="stroke-zinc-800"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        className={`${ACCENT_STROKE[accent]} transition-all duration-500`}
        strokeWidth={strokeWidth}
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        strokeLinecap="round"
      />
    </svg>
  );
}

function MiniSparkline({
  points,
  accent,
}: {
  points: number[];
  accent: BannerAccent;
}) {
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 120;
  const h = 28;
  const padY = 3;

  const coords = points
    .map((v, idx) => {
      const x = points.length === 1 ? w / 2 : (idx / (points.length - 1)) * w;
      const y = h - padY - ((v - min) / span) * (h - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="w-full h-7 mt-2 overflow-visible"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        className={ACCENT_STROKE[accent]}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
}

function TrendChip({
  trend,
}: {
  trend: NonNullable<BannerCardDTO['trend']>;
}) {
  const { deltaPct, direction, goodWhen } = trend;
  let colorClass = 'text-zinc-400 bg-zinc-800/70';
  if (direction !== 'flat' && goodWhen !== 'neutral') {
    const isGood = direction === goodWhen;
    colorClass = isGood
      ? 'text-emerald-300 bg-emerald-500/15'
      : 'text-rose-300 bg-rose-500/15';
  }

  const Icon =
    direction === 'up' ? ArrowUp : direction === 'down' ? ArrowDown : Minus;

  return (
    <span
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium tabular-nums ${colorClass}`}
    >
      <Icon className="w-2.5 h-2.5" />
      {deltaPct !== null ? `${deltaPct > 0 ? '+' : ''}${deltaPct}%` : '—'}
    </span>
  );
}

interface BannerCardProps {
  card: BannerCardDTO;
  className?: string;
  onStartRoutineId?: (routineId: number) => void;
  onStartClimbing?: () => void;
  onGoto?: (subTab: 'sessions' | 'routines' | 'body') => void;
}

export function BannerCard({
  card,
  className = '',
  onStartRoutineId,
  onStartClimbing,
  onGoto,
}: BannerCardProps) {
  const { locale, t } = useI18n();
  const localizedMeta = getBannerWidgetMeta(card.id, locale);
  const Icon = ICON_MAP[card.icon] ?? Dumbbell;
  const hasValue = card.value !== null;
  const formattedValue = useCountUp(card.value, card.decimals ?? 0);
  const isStringVal = typeof card.value === 'string';
  const displayTitle = locale === 'en' ? localizedMeta.title : card.title;
  const displayActionLabel =
    locale === 'en' && localizedMeta.actionLabel ? localizedMeta.actionLabel : card.action?.label;

  return (
    <div
      className={`rounded-2xl border p-4 flex flex-col justify-between transition-colors ${SEVERITY_CARD[card.severity]} ${className}`}
    >
      <div>
        <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="truncate font-medium">
            <AnnotatedText text={displayTitle} onlyFirstPerTerm />
          </span>
          <Icon className={`w-4 h-4 shrink-0 ${ACCENT_TEXT[card.accent]}`} />
        </div>

        {card.reason && (
          <div className="mt-1.5">
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${REASON_CHIP[card.severity]}`}
            >
              {card.reason}
            </span>
          </div>
        )}

        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p
              className={`font-semibold tabular-nums leading-tight ${
                !hasValue
                  ? 'text-2xl text-zinc-500'
                  : isStringVal
                    ? 'text-lg sm:text-xl text-zinc-100 truncate'
                    : 'text-2xl text-zinc-100'
              }`}
            >
              {hasValue ? formattedValue : '—'}
              {hasValue && card.unit && (
                <span className="text-sm font-normal text-zinc-400 ml-1">
                  {card.unit}
                </span>
              )}
            </p>
          </div>

          {hasValue && card.progress && (
            <ProgressRing
              current={card.progress.current}
              target={card.progress.target}
              accent={card.accent}
            />
          )}
        </div>

        {hasValue && card.weekDots && card.weekDots.length === 7 && (
          <div className="flex items-center gap-1.5 mt-2" aria-label={t('banner.weekDotsAria')}>
            {card.weekDots.map((active, idx) => (
              <div key={idx} className="flex flex-col items-center gap-0.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    active ? ACCENT_BG_DOT[card.accent] : 'bg-zinc-800'
                  }`}
                />
                <span className="text-[9px] text-zinc-500 leading-none">
                  {(getLocale() === 'en' ? WEEK_DAY_LABELS_EN : WEEK_DAY_LABELS_ES)[idx]}
                </span>
              </div>
            ))}
          </div>
        )}

        {hasValue && card.sparkline && card.sparkline.length >= 2 && (
          <MiniSparkline points={card.sparkline} accent={card.accent} />
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-[11px] text-zinc-400 leading-snug line-clamp-2">
          <AnnotatedText text={card.subtitle} onlyFirstPerTerm />
        </p>
        {hasValue && card.trend && <TrendChip trend={card.trend} />}
      </div>

      {hasValue && card.action && (
        <div className="mt-2.5 pt-2 border-t border-zinc-800/70">
          <button
            type="button"
            onClick={() => {
              if (!card.action) return;
              if (card.action.type === 'start_routine') {
                onStartRoutineId?.(card.action.routineId);
              } else if (card.action.type === 'start_climbing') {
                onStartClimbing?.();
              } else {
                onGoto?.(card.action.subTab);
              }
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-medium transition-colors cursor-pointer"
          >
            <Play className="w-3 h-3 fill-current" />
            <span>{displayActionLabel}</span>
          </button>
        </div>
      )}
    </div>
  );
}
