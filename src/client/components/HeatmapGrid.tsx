import { useRef, useState, type CSSProperties, type FocusEvent, type MouseEvent } from 'react';
import type {
  FitnessHeatmapActivityBreakdownDTO,
  WorkoutActivityKind,
} from '../../shared/types.js';
import { formatDateIso, formatNumber } from '../lib/format.js';
import { t, useI18n } from '../i18n/index.js';

export interface HeatmapCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  minutes?: number;
  activities?: FitnessHeatmapActivityBreakdownDTO[];
}

interface HeatmapGridProps {
  cells: HeatmapCell[];
  accent?: 'amber' | 'emerald' | 'cyan' | 'rose' | 'sky' | 'violet';
  unitLabel?: string;
  colorMode?: 'mono' | 'activity';
  selectedDate?: string | null;
  onSelectCell?: (cell: HeatmapCell) => void;
}

interface HoveredCell {
  cell: HeatmapCell;
  x: number;
  y: number;
  align: 'left' | 'center' | 'right';
}

const AMBER_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-zinc-800/70',
  1: 'bg-amber-950/90',
  2: 'bg-amber-700/80',
  3: 'bg-amber-500/90',
  4: 'bg-amber-400',
};

const EMERALD_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-zinc-800/70',
  1: 'bg-emerald-950/90',
  2: 'bg-emerald-700/80',
  3: 'bg-emerald-500/90',
  4: 'bg-emerald-400',
};

const CYAN_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-zinc-800/70',
  1: 'bg-cyan-950/90',
  2: 'bg-cyan-700/80',
  3: 'bg-cyan-500/90',
  4: 'bg-cyan-400',
};

const ROSE_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-zinc-800/70',
  1: 'bg-rose-950/90',
  2: 'bg-rose-700/80',
  3: 'bg-rose-500/90',
  4: 'bg-rose-400',
};

const SKY_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-zinc-800/70',
  1: 'bg-sky-950/90',
  2: 'bg-sky-700/80',
  3: 'bg-sky-500/90',
  4: 'bg-sky-400',
};

const VIOLET_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-zinc-800/70',
  1: 'bg-violet-950/90',
  2: 'bg-violet-700/80',
  3: 'bg-violet-500/90',
  4: 'bg-violet-400',
};

export const ACTIVITY_META: Record<
  WorkoutActivityKind,
  { label: string; dotClass: string; solidHex: string }
> = {
  indoor_climbing: {
    label: 'Escalada indoor',
    dotClass: 'bg-amber-400',
    solidHex: '#f59e0b',
  },
  strength: {
    label: 'Fuerza',
    dotClass: 'bg-rose-400',
    solidHex: '#f43f5e',
  },
  walking: {
    label: 'Caminata',
    dotClass: 'bg-emerald-400',
    solidHex: '#10b981',
  },
  other: {
    label: 'Otros',
    dotClass: 'bg-sky-400',
    solidHex: '#38bdf8',
  },
};

function buildSplitGradient(activities: FitnessHeatmapActivityBreakdownDTO[]): string {
  const n = Math.min(activities.length, 4);
  const stops: string[] = [];
  for (let i = 0; i < n; i++) {
    const kind = activities[i]!.kind;
    const color = ACTIVITY_META[kind].solidHex;
    const startPct = Math.round((i / n) * 100);
    const endPct = Math.round(((i + 1) / n) * 100);
    stops.push(`${color} ${startPct}% ${endPct}%`);
  }
  return `linear-gradient(135deg, ${stops.join(', ')})`;
}

function formatHeatmapDate(isoDate: string): string {
  return formatDateIso(isoDate);
}

export function HeatmapGrid({
  cells,
  accent = 'amber',
  unitLabel,
  colorMode = 'mono',
  selectedDate = null,
  onSelectCell,
}: HeatmapGridProps) {
  useI18n();
  const resolvedUnitLabel = unitLabel ?? t('heatmap.records');
  const containerRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<HoveredCell | null>(null);
  const palette =
    accent === 'emerald'
      ? EMERALD_COLORS
      : accent === 'cyan'
        ? CYAN_COLORS
        : accent === 'rose'
          ? ROSE_COLORS
          : accent === 'sky'
            ? SKY_COLORS
            : accent === 'violet'
              ? VIOLET_COLORS
              : AMBER_COLORS;

  // Group into columns of 7 days (oldest to newest)
  const weeks: HeatmapCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }

  if (weeks.length === 0) {
    return null;
  }

  const handleCellActivate = (
    cell: HeatmapCell,
    e: MouseEvent<HTMLDivElement> | FocusEvent<HTMLDivElement>,
  ) => {
    const container = containerRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const cellRect = e.currentTarget.getBoundingClientRect();
    const x = cellRect.left - containerRect.left + cellRect.width / 2;
    const y = cellRect.top - containerRect.top;

    let align: HoveredCell['align'] = 'center';
    if (x < 90) align = 'left';
    else if (containerRect.width - x < 90) align = 'right';

    setHovered({ cell, x, y, align });
  };

  let tooltipStyle: CSSProperties | undefined;
  if (hovered) {
    if (hovered.align === 'left') {
      tooltipStyle = { left: 0, top: hovered.y - 8, transform: 'translateY(-100%)' };
    } else if (hovered.align === 'right') {
      tooltipStyle = { right: 0, top: hovered.y - 8, transform: 'translateY(-100%)' };
    } else {
      tooltipStyle = { left: hovered.x, top: hovered.y - 8, transform: 'translate(-50%, -100%)' };
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <div
        className="overflow-x-auto pb-1"
        onScroll={() => setHovered(null)}
        onMouseLeave={() => setHovered(null)}
      >
        <div
          className="grid w-full gap-[2px] 2xl:gap-[3px]"
          style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(9px, 1fr))` }}
        >
          {weeks.map((week, wi) => (
            <div key={wi} className="flex flex-col gap-[2px] 2xl:gap-[3px]">
              {week.map((cell) => {
                const isActivity =
                  colorMode === 'activity' &&
                  cell.count > 0 &&
                  cell.activities &&
                  cell.activities.length > 0;

                let cellStyle: CSSProperties | undefined;
                let bgClass = palette[cell.level];

                if (isActivity && cell.activities) {
                  bgClass = '';
                  if (cell.activities.length === 1) {
                    cellStyle = {
                      backgroundColor: ACTIVITY_META[cell.activities[0]!.kind].solidHex,
                    };
                  } else {
                    cellStyle = {
                      backgroundImage: buildSplitGradient(cell.activities),
                    };
                  }
                }

                const isSelected = selectedDate === cell.date;
                return (
                  <div
                    key={cell.date}
                    tabIndex={0}
                    role={onSelectCell ? 'button' : undefined}
                    aria-label={`${formatHeatmapDate(cell.date)}: ${cell.count} ${resolvedUnitLabel}`}
                    aria-pressed={onSelectCell ? isSelected : undefined}
                    onMouseEnter={(e) => handleCellActivate(cell, e)}
                    onFocus={(e) => handleCellActivate(cell, e)}
                    onBlur={() => setHovered(null)}
                    onClick={onSelectCell ? () => onSelectCell(cell) : undefined}
                    onKeyDown={
                      onSelectCell
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectCell(cell);
                            }
                          }
                        : undefined
                    }
                    style={cellStyle}
                    className={`w-full aspect-square rounded-[2px] sm:rounded-[3px] ${bgClass} ${
                      isSelected
                        ? 'ring-2 ring-white ring-offset-1 ring-offset-zinc-950'
                        : 'hover:ring-1 hover:ring-white/80'
                    } focus:outline-none focus:ring-1 focus:ring-white/80 transition-colors ${
                      onSelectCell ? 'cursor-pointer' : 'cursor-default'
                    }`}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {hovered && tooltipStyle && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-20 rounded-lg bg-zinc-950/95 border border-zinc-700/80 px-2.5 py-1.5 text-xs shadow-xl backdrop-blur-sm whitespace-nowrap space-y-0.5"
          style={tooltipStyle}
        >
          <div>
            <span className="font-semibold text-zinc-100 tabular-nums">
              {formatNumber(hovered.cell.count)}
            </span>{' '}
            <span className="text-zinc-300">{resolvedUnitLabel}</span>
            {hovered.cell.minutes != null && hovered.cell.minutes > 0 && (
              <>
                <span className="text-zinc-500 mx-1.5">·</span>
                <span className="text-zinc-300 tabular-nums">{hovered.cell.minutes} min</span>
              </>
            )}
            <span className="text-zinc-500 mx-1.5">·</span>
            <span className="text-zinc-400">{formatHeatmapDate(hovered.cell.date)}</span>
          </div>
          {hovered.cell.activities && hovered.cell.activities.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-300">
              {hovered.cell.activities.map((act) => {
                const meta = ACTIVITY_META[act.kind];
                return (
                  <span key={act.kind} className="inline-flex items-center gap-1">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: meta.solidHex }}
                    />
                    <span>{t(`heatmap.activity.${act.kind}` as Parameters<typeof t>[0])}</span>
                    {act.minutes > 0 && (
                      <span className="text-zinc-500 tabular-nums">({act.minutes}m)</span>
                    )}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
