import { useNavigate } from 'react-router-dom';
import {
  ClipboardList,
  Clock,
  Dumbbell,
  HeartPulse,
  Mountain,
  Play,
  Route,
  Scale,
  Sparkles,
  User,
} from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n/index.js';
import { useActiveWorkoutDraft } from '../../lib/active-workout-store.js';
import {
  type FitnessSection,
  SECTION_PATHS,
} from '../../lib/fitness-constants.js';
import { ElapsedWorkoutClock } from './sessions/ElapsedWorkoutClock.js';

export const SECTION_META: Record<
  FitnessSection,
  {
    titleKey: TranslationKey;
    subtitleKey: TranslationKey;
    icon: typeof Dumbbell;
    iconClass: string;
  }
> = {
  sessions: {
    titleKey: 'fitness.section.sessions.title',
    subtitleKey: 'fitness.section.sessions.subtitle',
    icon: Dumbbell,
    iconClass: 'text-emerald-400',
  },
  routines: {
    titleKey: 'fitness.section.routines.title',
    subtitleKey: 'fitness.section.routines.subtitle',
    icon: ClipboardList,
    iconClass: 'text-orange-400',
  },
  routes: {
    titleKey: 'fitness.section.routes.title',
    subtitleKey: 'fitness.section.routes.subtitle',
    icon: Route,
    iconClass: 'text-teal-400',
  },
  body: {
    titleKey: 'fitness.section.body.title',
    subtitleKey: 'fitness.section.body.subtitle',
    icon: Scale,
    iconClass: 'text-cyan-400',
  },
  health: {
    titleKey: 'fitness.section.health.title',
    subtitleKey: 'fitness.section.health.subtitle',
    icon: HeartPulse,
    iconClass: 'text-sky-400',
  },
  coach: {
    titleKey: 'fitness.section.coach.title',
    subtitleKey: 'fitness.section.coach.subtitle',
    icon: Sparkles,
    iconClass: 'text-violet-400',
  },
  profile: {
    titleKey: 'fitness.section.profile.title',
    subtitleKey: 'fitness.section.profile.subtitle',
    icon: User,
    iconClass: 'text-zinc-300',
  },
};

export interface FitnessSectionHeaderProps {
  section: FitnessSection;
  onStartEmptyWorkout: () => void;
  onStartClimbingWorkout: () => void;
}

export function FitnessSectionHeader({
  section,
  onStartEmptyWorkout,
  onStartClimbingWorkout,
}: FitnessSectionHeaderProps) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const [draft] = useActiveWorkoutDraft();

  const isMobileFocusedWorkout = Boolean(draft && section === 'sessions');
  const activeMeta = SECTION_META[section];
  const ActiveSectionIcon = activeMeta.icon;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 flex items-center gap-2.5">
          <ActiveSectionIcon className={`w-6 h-6 ${activeMeta.iconClass}`} />
          <span>{t(activeMeta.titleKey)}</span>
        </h1>
        <p
          className={`text-xs text-zinc-400 mt-0.5 ${
            isMobileFocusedWorkout ? 'hidden sm:block' : ''
          }`}
        >
          {t(activeMeta.subtitleKey)}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!draft ? (
          section === 'sessions' ? (
            <>
              <button
                type="button"
                onClick={onStartEmptyWorkout}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{t('fitness.freeWorkout')}</span>
              </button>
              <button
                type="button"
                onClick={onStartClimbingWorkout}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 font-semibold text-xs transition-colors cursor-pointer"
              >
                <Mountain className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('fitness.climbingSession')}</span>
              </button>
            </>
          ) : null
        ) : (
          <button
            type="button"
            onClick={() => navigate(SECTION_PATHS.sessions)}
            className={`items-center gap-2 px-3.5 py-2 rounded-xl font-semibold text-xs cursor-pointer ${
              draft.sessionKind === 'indoor_climbing'
                ? 'bg-amber-500/20 border border-amber-500/40 text-amber-200'
                : 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-200'
            } ${isMobileFocusedWorkout ? 'hidden sm:inline-flex' : 'inline-flex'}`}
          >
            <Clock
              className={`w-3.5 h-3.5 animate-pulse ${
                draft.sessionKind === 'indoor_climbing' ? 'text-amber-400' : 'text-emerald-400'
              }`}
            />
            <span className="tabular-nums">
              {draft.editingWorkoutId ? (
                t('fitness.editingClimbing')
              ) : (
                <ElapsedWorkoutClock
                  startedAt={draft.startedAt}
                  prefix={t('fitness.inProgressPrefix')}
                />
              )}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

export function FitnessPageSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-20 rounded-2xl bg-zinc-900 border border-zinc-800" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="h-24 rounded-2xl bg-zinc-900 border border-zinc-800" />
        <div className="h-24 rounded-2xl bg-zinc-900 border border-zinc-800" />
        <div className="h-24 rounded-2xl bg-zinc-900 border border-zinc-800" />
        <div className="h-24 rounded-2xl bg-zinc-900 border border-zinc-800" />
      </div>
      <div className="h-64 rounded-2xl bg-zinc-900 border border-zinc-800" />
    </div>
  );
}
