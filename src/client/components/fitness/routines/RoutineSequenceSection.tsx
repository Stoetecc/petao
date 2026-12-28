import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CalendarClock,
  GripVertical,
  ListOrdered,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  FitnessRoutineDTO,
  RoutineRecommendationMode,
  RoutineSequenceSkipPolicy,
  SettingsDTO,
} from '../../../../shared/types.js';
import { apiFetch } from '../../../lib/api.js';
import { invalidateSwApiDataCache } from '../../../lib/coach-recovery.js';
import { useI18n } from '../../../i18n/index.js';
import { useToast } from '../../Toast.js';

interface RoutineSequenceSectionProps {
  routines: ReadonlyArray<FitnessRoutineDTO>;
}

interface DragPayload {
  source: 'available' | 'sequence';
  routineId: number;
  fromIndex?: number;
}

const DRAG_MIME = 'application/x-petao-routine-block';

export function RoutineSequenceSection({ routines }: RoutineSequenceSectionProps) {
  const toast = useToast();
  const { t } = useI18n();
  const qc = useQueryClient();

  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [dropSlotIndex, setDropSlotIndex] = useState<number | null>(null);

  const settingsQ = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsDTO>('/api/settings'),
    staleTime: 60_000,
  });

  const saveMut = useMutation({
    mutationFn: (patch: {
      fitnessRoutineRecommendationMode?: RoutineRecommendationMode;
      fitnessRoutineSequence?: number[];
      fitnessRoutineSequenceSkipPolicy?: RoutineSequenceSkipPolicy;
    }) =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(patch),
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['settings'], updated);
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
      void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
      invalidateSwApiDataCache();
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : t('sequence.saveError')
      );
    },
  });

  const mode: RoutineRecommendationMode =
    settingsQ.data?.fitnessRoutineRecommendationMode ?? 'free_freshness';
  const skipPolicy: RoutineSequenceSkipPolicy =
    settingsQ.data?.fitnessRoutineSequenceSkipPolicy ?? 'recover_skipped';
  const savedSequence = settingsQ.data?.fitnessRoutineSequence ?? [];

  const routineById = useMemo(() => {
    const map = new Map<number, FitnessRoutineDTO>();
    for (const r of routines) map.set(r.id, r);
    return map;
  }, [routines]);

  const activeSequence = useMemo(() => {
    const seen = new Set<number>();
    const out: FitnessRoutineDTO[] = [];
    for (const id of savedSequence) {
      const rt = routineById.get(id);
      if (rt && !seen.has(id)) {
        seen.add(id);
        out.push(rt);
      }
    }
    return out;
  }, [savedSequence, routineById]);

  const activeSeqIds = useMemo(
    () => activeSequence.map((r) => r.id),
    [activeSequence]
  );

  const availableRoutines = useMemo(() => {
    const used = new Set(activeSeqIds);
    return routines.filter((r) => !used.has(r.id));
  }, [routines, activeSeqIds]);

  if (settingsQ.isLoading && !settingsQ.data) {
    return null;
  }

  if (settingsQ.isError && !settingsQ.data) {
    return (
      <section className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-200">
        <span>{t('sequence.loadError')}</span>
        <button
          type="button"
          onClick={() => void settingsQ.refetch()}
          className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 cursor-pointer"
        >
          {t('sequence.retry')}
        </button>
      </section>
    );
  }

  if (routines.length === 0) {
    return null;
  }

  const persistSequence = (nextIds: number[], autoEnableFixed = false) => {
    const patch: {
      fitnessRoutineSequence: number[];
      fitnessRoutineRecommendationMode?: RoutineRecommendationMode;
    } = { fitnessRoutineSequence: nextIds };
    if (autoEnableFixed && mode === 'free_freshness') {
      patch.fitnessRoutineRecommendationMode = 'fixed_sequence';
    }
    saveMut.mutate(patch);
  };

  const handleSetMode = (nextMode: RoutineRecommendationMode) => {
    if (nextMode === mode) return;
    saveMut.mutate({ fitnessRoutineRecommendationMode: nextMode });
  };

  const handleSetSkipPolicy = (nextPolicy: RoutineSequenceSkipPolicy) => {
    if (nextPolicy === skipPolicy) return;
    saveMut.mutate({ fitnessRoutineSequenceSkipPolicy: nextPolicy });
  };

  const handleAddToSequence = (routineId: number, insertAt?: number) => {
    if (activeSeqIds.includes(routineId)) return;
    if (activeSeqIds.length >= 21) {
      toast.error(t('sequence.maxError'));
      return;
    }
    const next = [...activeSeqIds];
    if (insertAt !== undefined && insertAt >= 0 && insertAt <= next.length) {
      next.splice(insertAt, 0, routineId);
    } else {
      next.push(routineId);
    }
    persistSequence(next);
  };

  const handleRemoveFromSequence = (routineId: number) => {
    const next = activeSeqIds.filter((id) => id !== routineId);
    persistSequence(next);
  };

  const handleMoveInSequence = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    if (fromIndex < 0 || fromIndex >= activeSeqIds.length) return;
    const clampedTo = Math.max(0, Math.min(activeSeqIds.length - 1, toIndex));
    if (clampedTo === fromIndex) return;
    const next = [...activeSeqIds];
    const [moved] = next.splice(fromIndex, 1);
    if (moved === undefined) return;
    next.splice(clampedTo, 0, moved);
    persistSequence(next);
  };

  const handleLoadAllRoutines = () => {
    const next = routines.map((r) => r.id).slice(0, 21);
    const patch: {
      fitnessRoutineSequence: number[];
      fitnessRoutineRecommendationMode?: RoutineRecommendationMode;
    } = { fitnessRoutineSequence: next };
    if (mode === 'free_freshness') {
      patch.fitnessRoutineRecommendationMode = 'fixed_sequence';
    }
    saveMut.mutate(patch, {
      onSuccess: () => {
        toast.success(
          routines.length > 21
            ? t('sequence.loadedFirst21')
            : t('sequence.loadedAll')
        );
      },
    });
  };

  const handleClearSequence = () => {
    persistSequence([]);
  };

  const parseDragPayload = (e: React.DragEvent): DragPayload | null => {
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as DragPayload;
        if (typeof parsed.routineId === 'number' && parsed.routineId > 0) {
          return parsed;
        }
      } catch {
        // fallback al estado React
      }
    }
    return dragging;
  };

  const handleDragStart = (e: React.DragEvent, payload: DragPayload) => {
    setDragging(payload);
    e.dataTransfer.effectAllowed = payload.source === 'sequence' ? 'move' : 'copy';
    try {
      e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', String(payload.routineId));
    } catch {
      // noop
    }
  };

  const handleDragEnd = () => {
    setDragging(null);
    setDropSlotIndex(null);
  };

  const handleDragOverSlot = (e: React.DragEvent, slotIdx: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = dragging?.source === 'sequence' ? 'move' : 'copy';
    if (dropSlotIndex !== slotIdx) {
      setDropSlotIndex(slotIdx);
    }
  };

  const handleDropOnSlot = (e: React.DragEvent, slotIdx: number) => {
    e.preventDefault();
    const payload = parseDragPayload(e);
    setDragging(null);
    setDropSlotIndex(null);
    if (!payload || saveMut.isPending) return;

    if (payload.source === 'available') {
      handleAddToSequence(payload.routineId, slotIdx);
      return;
    }

    if (payload.source === 'sequence' && payload.fromIndex !== undefined) {
      const targetIdx = slotIdx >= activeSeqIds.length ? activeSeqIds.length - 1 : slotIdx;
      handleMoveInSequence(payload.fromIndex, targetIdx);
    }
  };

  const isFixedMode = mode === 'fixed_sequence';

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="w-4 h-4 text-orange-400 shrink-0" />
            <h2 className="text-sm font-semibold text-zinc-100">{t('sequence.title')}</h2>
            {!isFixedMode && activeSequence.length > 0 && (
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 border border-zinc-700/80">
                {t('sequence.pausedBadge')}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-500">
            {t('sequence.subtitle')}
          </p>
        </div>

        {/* Selector de modo */}
        <div
          role="group"
          aria-label={t('sequence.modeAria')}
          className="inline-flex rounded-xl bg-zinc-950 border border-zinc-800 p-1 gap-1 w-full sm:w-auto"
        >
          <button
            type="button"
            aria-pressed={isFixedMode}
            disabled={saveMut.isPending}
            onClick={() => handleSetMode('fixed_sequence')}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-60 ${
              isFixedMode
                ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <ListOrdered className="w-3.5 h-3.5 shrink-0" />
            <span>{t('sequence.fixedBtn')}</span>
          </button>
          <button
            type="button"
            aria-pressed={!isFixedMode}
            disabled={saveMut.isPending}
            onClick={() => handleSetMode('free_freshness')}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-60 ${
              !isFixedMode
                ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{t('sequence.freeBtn')}</span>
          </button>
        </div>
      </div>

      {/* Explicación breve del modo activo */}
      <p className="text-[11px] text-zinc-400 leading-relaxed rounded-xl bg-zinc-950/60 border border-zinc-800/70 px-3 py-2">
        {isFixedMode ? (
          activeSequence.length === 0 ? (
            <>
              <strong className="text-zinc-200">{t('sequence.explainFixedEmptyBold')}</strong>
              {t('sequence.explainFixedEmptyRest')}
            </>
          ) : (
            <>
              <strong className="text-zinc-200">{t('sequence.explainFixedBold')}</strong>
              {t('sequence.explainFixedRest')}
            </>
          )
        ) : (
          <>
            <strong className="text-zinc-200">{t('sequence.explainFreeBold')}</strong>
            {t('sequence.explainFreeRest')}
          </>
        )}
      </p>

      {/* Secuencia de bloques */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-300">
            {t('sequence.orderLabel', {
              n: activeSequence.length,
              unit: activeSequence.length === 1 ? t('sequence.dayOne') : t('sequence.dayMany'),
            })}
          </span>
          <div className="flex items-center gap-2">
            {activeSequence.length === 0 && (
              <button
                type="button"
                disabled={saveMut.isPending}
                onClick={handleLoadAllRoutines}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-300 text-[11px] font-medium cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3 h-3" />
                <span>{t('sequence.loadAllBtn')}</span>
              </button>
            )}
            {activeSequence.length > 0 && (
              <button
                type="button"
                disabled={saveMut.isPending}
                onClick={handleClearSequence}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-zinc-500 hover:text-zinc-300 cursor-pointer disabled:opacity-50"
                title={t('sequence.clearTitle')}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('sequence.clearBtn')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Huecos secuenciales */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {activeSequence.map((rt, idx) => {
            const isOver = dropSlotIndex === idx;
            const isSelfDragging =
              dragging?.source === 'sequence' && dragging.fromIndex === idx;
            return (
              <div
                key={rt.id}
                draggable
                onDragStart={(e) =>
                  handleDragStart(e, {
                    source: 'sequence',
                    routineId: rt.id,
                    fromIndex: idx,
                  })
                }
                onDragEnd={handleDragEnd}
                onDragOver={(e) => handleDragOverSlot(e, idx)}
                onDragLeave={(e) => {
                  if (
                    dropSlotIndex === idx &&
                    !e.currentTarget.contains(e.relatedTarget as Node | null)
                  ) {
                    setDropSlotIndex(null);
                  }
                }}
                onDrop={(e) => handleDropOnSlot(e, idx)}
                className={`rounded-xl border p-3 transition flex flex-col gap-2 select-none ${
                  isOver
                    ? 'border-orange-400 bg-orange-500/10'
                    : isFixedMode
                      ? 'border-zinc-700/80 bg-zinc-950/90'
                      : 'border-zinc-800/80 bg-zinc-950/50 opacity-80'
                } ${isSelfDragging ? 'opacity-40' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-orange-300">
                    <GripVertical className="w-3.5 h-3.5 text-zinc-500 cursor-grab shrink-0 hidden sm:inline" />
                    <span>{t('sequence.dayBadge', { n: idx + 1 })}</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0 || saveMut.isPending}
                      onClick={() => handleMoveInSequence(idx, idx - 1)}
                      aria-label={t('sequence.moveBeforeAria', { name: rt.name })}
                      title={t('sequence.moveBeforeTitle')}
                      className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5 sm:hidden" />
                      <ArrowLeft className="w-3.5 h-3.5 hidden sm:inline" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === activeSequence.length - 1 || saveMut.isPending}
                      onClick={() => handleMoveInSequence(idx, idx + 1)}
                      aria-label={t('sequence.moveAfterAria', { name: rt.name })}
                      title={t('sequence.moveAfterTitle')}
                      className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5 sm:hidden" />
                      <ArrowRight className="w-3.5 h-3.5 hidden sm:inline" />
                    </button>
                    <button
                      type="button"
                      disabled={saveMut.isPending}
                      onClick={() => handleRemoveFromSequence(rt.id)}
                      aria-label={t('sequence.removeAria', { name: rt.name })}
                      title={t('sequence.removeTitle')}
                      className="ml-1.5 p-2 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: rt.color }}
                  />
                  <span className="text-xs font-semibold text-zinc-100 truncate">
                    {rt.name}
                  </span>
                </div>
              </div>
            );
          })}

          {/* Hueco final para arrastrar */}
          <div
            onDragOver={(e) => handleDragOverSlot(e, activeSequence.length)}
            onDragLeave={(e) => {
              if (
                dropSlotIndex === activeSequence.length &&
                !e.currentTarget.contains(e.relatedTarget as Node | null)
              ) {
                setDropSlotIndex(null);
              }
            }}
            onDrop={(e) => handleDropOnSlot(e, activeSequence.length)}
            className={`rounded-xl border-2 border-dashed p-3 min-h-[76px] flex flex-col items-center justify-center text-center gap-1 transition ${
              dropSlotIndex === activeSequence.length
                ? 'border-orange-400 bg-orange-500/10 text-orange-200'
                : 'border-zinc-800 text-zinc-500'
            }`}
          >
            <Plus className="w-4 h-4 opacity-75" />
            <span className="text-[11px]">
              {activeSequence.length === 0
                ? t('sequence.dropFirst')
                : t('sequence.dropNext', { n: activeSequence.length + 1 })}
            </span>
          </div>
        </div>

        {/* Bandeja de rutinas disponibles */}
        {availableRoutines.length > 0 && (
          <div className="pt-2 space-y-1.5">
            <span className="text-[11px] font-medium text-zinc-400">
              {t('sequence.availableLabel')}
            </span>
            <div className="flex flex-wrap gap-2">
              {availableRoutines.map((rt) => (
                <div
                  key={rt.id}
                  draggable
                  onDragStart={(e) =>
                    handleDragStart(e, { source: 'available', routineId: rt.id })
                  }
                  onDragEnd={handleDragEnd}
                  className="inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 hover:border-orange-500/40 text-xs text-zinc-200 cursor-grab active:cursor-grabbing select-none"
                >
                  <GripVertical className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: rt.color }}
                  />
                  <span className="truncate max-w-[180px]">{rt.name}</span>
                  <button
                    type="button"
                    disabled={saveMut.isPending}
                    onClick={() => handleAddToSequence(rt.id)}
                    aria-label={t('sequence.addAria', { name: rt.name })}
                    title={t('sequence.addTitle')}
                    className="p-1 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 text-orange-300 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Toggle de política cuando se salta un día (visible en modo secuencia fija) */}
      {isFixedMode && (
        <div className="pt-3 border-t border-zinc-800/70 space-y-2">
          <div className="text-xs font-medium text-zinc-200">
            {t('sequence.skipQuestion')}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={skipPolicy === 'recover_skipped'}
              disabled={saveMut.isPending}
              onClick={() => handleSetSkipPolicy('recover_skipped')}
              className={`text-left rounded-xl border p-3 transition cursor-pointer disabled:opacity-60 ${
                skipPolicy === 'recover_skipped'
                  ? 'border-orange-500/50 bg-orange-500/10'
                  : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-100">
                  {t('sequence.skipRecoverTitle')}
                </span>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    skipPolicy === 'recover_skipped' ? 'bg-orange-400' : 'bg-zinc-700'
                  }`}
                />
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed mt-1">
                {t('sequence.skipRecoverDesc')}
              </p>
            </button>

            <button
              type="button"
              aria-pressed={skipPolicy === 'advance'}
              disabled={saveMut.isPending}
              onClick={() => handleSetSkipPolicy('advance')}
              className={`text-left rounded-xl border p-3 transition cursor-pointer disabled:opacity-60 ${
                skipPolicy === 'advance'
                  ? 'border-orange-500/50 bg-orange-500/10'
                  : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-100">
                  {t('sequence.skipAdvanceTitle')}
                </span>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    skipPolicy === 'advance' ? 'bg-orange-400' : 'bg-zinc-700'
                  }`}
                />
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed mt-1">
                {t('sequence.skipAdvanceDesc')}
              </p>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
