import { useState } from 'react';
import { Check, Copy, Pencil, Timer, X } from 'lucide-react';
import {
  CLIMBING_LEVEL_BY_ID,
  NATURAL_CLIMB_LEVELS,
  normalizeClimbingColors,
  normalizeManualClimbingGrade,
} from '../../../../shared/climbing.js';
import type { ClimbingColorId } from '../../../../shared/types.js';
import {
  type DraftClimbingRoute,
  formatCycleDuration,
} from '../../../lib/active-workout.js';
import { useI18n } from '../../../i18n/index.js';
import {
  formatLocalizedClimbingRouteLabel,
  getClimbingColorLabel,
} from '../../../i18n/domain-labels.js';

export interface ClimbingRouteRowCardProps {
  route: DraftClimbingRoute;
  index: number;
  cadenceEnabled: boolean;
  cycleSeconds: number | null | undefined;
  recommendedMaxAttempts: number | null;
  onUpdate: (patch: Partial<DraftClimbingRoute>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export function ClimbingRouteRowCard({
  route,
  index,
  cadenceEnabled,
  cycleSeconds,
  recommendedMaxAttempts,
  onUpdate,
  onDuplicate,
  onDelete,
}: ClimbingRouteRowCardProps) {
  const { t, locale } = useI18n();
  const [isEditing, setIsEditing] = useState(false);

  const normGrade = normalizeManualClimbingGrade(route.manualGradeInput);
  const hasInvalidGrade =
    route.manualGradeInput.trim().length > 0 && normGrade === null;
  const routeTitle = formatLocalizedClimbingRouteLabel(
    { colors: route.colors, manualGrade: normGrade },
    locale
  );

  const toggleColor = (colorId: ClimbingColorId) => {
    const exists = route.colors.includes(colorId);
    const nextColors = exists
      ? route.colors.filter((c) => c !== colorId)
      : normalizeClimbingColors([...route.colors, colorId]);
    onUpdate({ colors: nextColors });
  };

  return (
    <div
      className={`rounded-2xl border p-2.5 sm:p-3 space-y-2 transition-colors ${
        route.isCompleted
          ? 'bg-zinc-950/90 border-amber-500/35'
          : 'bg-zinc-950/70 border-zinc-800/90'
      }`}
    >
      {/* Fila compacta */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="h-7 px-2 inline-flex items-center rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums shrink-0">
            R{index + 1}
          </span>
          {route.colors.length > 0 && (
            <div className="flex items-center gap-1 shrink-0">
              {route.colors.map((c) => (
                <span
                  key={c}
                  className="w-3 h-3 rounded-full border border-white/25"
                  style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                />
              ))}
            </div>
          )}
          <span className="text-sm font-semibold text-zinc-100 truncate">
            {routeTitle}
          </span>
          {cadenceEnabled && route.isCompleted && cycleSeconds != null && (
            <span
              title={t('workout.climbing.cycleTitle')}
              className="hidden sm:inline-flex h-6 px-1.5 items-center gap-1 rounded-md bg-amber-500/10 border border-amber-500/25 text-[10px] font-mono text-amber-200 tabular-nums select-none shrink-0"
            >
              <Timer className="w-2.5 h-2.5 shrink-0" />
              {t('workout.strength.cycleLabel', { dur: formatCycleDuration(cycleSeconds) })}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 shrink-0">
          {/* Control compacto -1 / intentos / +1 */}
          <div className="inline-flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onUpdate({ attempts: Math.max(1, route.attempts - 1) })}
              aria-label={t('workout.climbing.subAttemptAria', { n: index + 1 })}
              className="h-8 w-8 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-semibold text-zinc-300 cursor-pointer touch-manipulation"
            >
              -1
            </button>
            <span className="h-8 min-w-[44px] px-1.5 inline-flex items-center justify-center rounded-lg bg-zinc-900/70 border border-zinc-800 text-[11px] font-medium text-zinc-200 tabular-nums">
              {route.attempts}
            </span>
            <button
              type="button"
              onClick={() => onUpdate({ attempts: Math.min(100, route.attempts + 1) })}
              aria-label={t('workout.climbing.addAttemptAria', { n: index + 1 })}
              className="h-8 w-8 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-semibold text-zinc-300 cursor-pointer touch-manipulation"
            >
              +1
            </button>
          </div>

          {/* Toggle 1 toque Encadenada <-> Proyecto */}
          <button
            type="button"
            onClick={() => {
              const nextDone = !route.isCompleted;
              onUpdate({
                isCompleted: nextDone,
                completedAt: nextDone ? Math.floor(Date.now() / 1000) : null,
              });
            }}
            aria-pressed={route.isCompleted}
            className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors touch-manipulation cursor-pointer ${
              route.isCompleted
                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Check className="w-3 h-3 shrink-0" />
            <span>
              {route.isCompleted
                ? t('workout.climbing.toppedShort')
                : t('workout.climbing.projectShort')}
            </span>
          </button>

          {/* Duplicar +1 */}
          <button
            type="button"
            onClick={onDuplicate}
            title={t('workout.climbing.duplicateTitle')}
            aria-label={`${t('workout.climbing.duplicateTitle')} (#${index + 1})`}
            className="h-8 px-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer touch-manipulation"
          >
            <Copy className="w-3 h-3" />
            <span>+1</span>
          </button>

          {/* Botón desplegable Editar */}
          <button
            type="button"
            aria-expanded={isEditing}
            aria-label={t('workout.climbing.editRouteAria', { n: index + 1 })}
            onClick={() => setIsEditing((prev) => !prev)}
            className={`h-8 px-2 rounded-lg border text-[11px] inline-flex items-center gap-1 cursor-pointer touch-manipulation transition-colors ${
              isEditing
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-200 font-medium'
                : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300'
            }`}
          >
            <Pencil className="w-3 h-3" />
            <span>{isEditing ? t('workout.climbing.doneEditBtn') : t('workout.climbing.editBtn')}</span>
          </button>

          {/* Borrar */}
          <button
            type="button"
            onClick={onDelete}
            aria-label={t('workout.climbing.deleteRouteAria', { n: index + 1 })}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-zinc-500 hover:text-rose-400 active:bg-zinc-800 touch-manipulation cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!isEditing && route.notes.trim().length > 0 && (
        <p className="text-[11px] text-zinc-400 pl-1 truncate">{route.notes}</p>
      )}

      {/* Panel de edición desplegable bajo demanda */}
      {isEditing && (
        <div className="pt-2 border-t border-zinc-800/70 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {NATURAL_CLIMB_LEVELS.map((lvl) => {
              const active = route.colors.includes(lvl.id);
              return (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => toggleColor(lvl.id)}
                  aria-pressed={active}
                  title={`${getClimbingColorLabel(lvl.id, locale)} (${lvl.gradeRange})`}
                  className={`min-h-8 px-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors touch-manipulation cursor-pointer ${
                    active
                      ? 'bg-zinc-800 border-amber-400/60 text-zinc-100'
                      : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0"
                    style={{ backgroundColor: lvl.hex }}
                  />
                  <span>{getClimbingColorLabel(lvl.id, locale)}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[120px_1fr] gap-2">
            <input
              type="text"
              value={route.manualGradeInput}
              onChange={(e) => onUpdate({ manualGradeInput: e.target.value })}
              placeholder={t('workout.climbing.routeGradePlaceholder')}
              aria-label={t('workout.climbing.routeGradeAria', { n: index + 1 })}
              className={`h-9 w-full rounded-lg bg-zinc-900 border px-2.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none ${
                hasInvalidGrade
                  ? 'border-rose-500/70'
                  : 'border-zinc-800 focus:border-amber-500/60'
              }`}
            />
            <input
              type="text"
              value={route.notes}
              onChange={(e) => onUpdate({ notes: e.target.value })}
              placeholder={t('workout.climbing.routeNotePlaceholder')}
              aria-label={t('workout.climbing.routeNoteAria', { n: index + 1 })}
              className="h-9 w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 text-base sm:text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/60"
            />
          </div>
        </div>
      )}

      {recommendedMaxAttempts != null && route.attempts > recommendedMaxAttempts && (
        <p className="text-[11px] text-amber-300/90">
          {t('workout.climbing.overAttemptsWarn', { n: recommendedMaxAttempts })}
        </p>
      )}
    </div>
  );
}
