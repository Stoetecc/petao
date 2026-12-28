import { useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AnnualWrappedStatusDTO } from '../../shared/types.js';
import { apiFetch } from '../lib/api.js';
import { useI18n } from '../i18n/index.js';
import { FitnessSectionHeader } from '../components/fitness/FitnessSectionHeader.js';
import { useWorkoutLauncher } from '../components/fitness/useWorkoutLauncher.js';
import { CoachPanel } from '../components/health-coach/CoachPanel.js';

export function CoachPage() {
  const { t } = useI18n();
  const { startEmptyWorkout, startClimbingWorkout } = useWorkoutLauncher();
  const wrappedStatusQ = useQuery({
    queryKey: ['wrapped-status'],
    queryFn: () => apiFetch<AnnualWrappedStatusDTO>('/api/wrapped'),
    staleTime: 10 * 60_000,
  });

  const targetYear =
    wrappedStatusQ.data?.bannerTargetYear ??
    wrappedStatusQ.data?.availableYears[0] ??
    wrappedStatusQ.data?.currentYear ??
    new Date().getFullYear();

  return (
    <div className="space-y-5">
      <FitnessSectionHeader
        section="coach"
        onStartEmptyWorkout={startEmptyWorkout}
        onStartClimbingWorkout={() => {
          void startClimbingWorkout();
        }}
      />

      <div className="rounded-2xl bg-gradient-to-r from-violet-500/15 via-zinc-900/90 to-emerald-500/15 border border-violet-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Sparkles className="w-4 h-4 text-violet-300 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-zinc-100">
              Petao Wrapped {targetYear}
            </p>
            <p className="text-[11px] text-zinc-400">
              {t('coach.page.wrappedDesc')}
            </p>
          </div>
        </div>
        <Link
          to={`/wrapped/${targetYear}`}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 text-zinc-950 font-semibold text-xs shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{t('coach.page.viewWrapped', { year: targetYear })}</span>
        </Link>
      </div>

      <CoachPanel />
    </div>
  );
}
