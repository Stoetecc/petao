import { CloudOff, RefreshCw, Trash2 } from 'lucide-react';
import type { ActiveWorkoutDraft } from '../../../lib/active-workout.js';
import { formatDateIso } from '../../../lib/format.js';
import {
  type QueuedWorkoutItem,
  removeQueuedWorkout,
  retryQueuedWorkout,
} from '../../../lib/offline-workout-queue.js';
import { useI18n } from '../../../i18n/index.js';

export interface OfflineQueueBannerProps {
  queueItems: ReadonlyArray<QueuedWorkoutItem>;
  isOnline: boolean;
  syncingCount: number;
  onSyncNow: () => void;
  onRestoreDraft: (draft: ActiveWorkoutDraft) => void;
}

export function OfflineQueueBanner({
  queueItems,
  isOnline,
  syncingCount,
  onSyncNow,
  onRestoreDraft,
}: OfflineQueueBannerProps) {
  const { t } = useI18n();

  if (queueItems.length === 0) return null;

  return (
    <section className="rounded-2xl bg-zinc-900/80 border border-amber-500/35 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
          <CloudOff className="w-4 h-4 text-amber-300 shrink-0" />
          <span>{t('sessions.queueTitle', { count: queueItems.length })}</span>
        </div>
        {isOnline && (
          <button
            type="button"
            disabled={syncingCount > 0}
            onClick={onSyncNow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-semibold text-emerald-100 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingCount > 0 ? 'animate-spin' : ''}`} />
            <span>{syncingCount > 0 ? t('sessions.syncingBtn') : t('sessions.syncNow')}</span>
          </button>
        )}
      </div>

      <div className="space-y-2">
        {queueItems.map((item) => (
          <div
            key={item.queueId}
            className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-zinc-100 truncate">{item.name}</span>
                <span className="text-[11px] text-zinc-400">{formatDateIso(item.dateIso)}</span>
                {item.summaryLabel && (
                  <span className="text-[11px] text-zinc-300 tabular-nums">
                    · {item.summaryLabel}
                  </span>
                )}
              </div>
              <p
                className={`text-[11px] mt-0.5 ${
                  item.status === 'failed_permanent'
                    ? 'text-rose-300'
                    : item.status === 'syncing'
                      ? 'text-emerald-300'
                      : 'text-amber-300/90'
                }`}
              >
                {item.status === 'syncing'
                  ? t('sessions.queueSyncing')
                  : item.status === 'failed_permanent'
                    ? t('sessions.queueSaveError', {
                        error: item.lastError ?? t('sessions.queueReviewDraft'),
                      })
                    : isOnline
                      ? t('sessions.queuePendingSync')
                      : t('sessions.queuePendingNet')}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {item.draftSnapshot && (
                <button
                  type="button"
                  disabled={item.status === 'syncing'}
                  onClick={() => {
                    const p = item.request.payload;
                    const frozenFinishedAt =
                      item.draftSnapshot!.frozenFinishedAt ??
                      (item.request.method === 'POST' && typeof p.finishedAt === 'number'
                        ? p.finishedAt
                        : null);
                    const frozenDurationMinutes =
                      item.draftSnapshot!.frozenDurationMinutes ??
                      (item.request.method === 'POST' && typeof p.durationMinutes === 'number'
                        ? p.durationMinutes
                        : null);
                    onRestoreDraft({
                      ...item.draftSnapshot!,
                      ...(frozenFinishedAt != null ? { frozenFinishedAt } : {}),
                      ...(frozenDurationMinutes != null ? { frozenDurationMinutes } : {}),
                    });
                    removeQueuedWorkout(item.queueId);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200 cursor-pointer disabled:opacity-50"
                >
                  {t('sessions.editDraft')}
                </button>
              )}
              {item.status === 'failed_permanent' && (
                <>
                  <button
                    type="button"
                    onClick={() => retryQueuedWorkout(item.queueId)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] text-emerald-200 cursor-pointer"
                  >
                    {t('sessions.retry')}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeQueuedWorkout(item.queueId)}
                    title={t('sessions.discardFailed')}
                    aria-label={t('sessions.discardFailed')}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
