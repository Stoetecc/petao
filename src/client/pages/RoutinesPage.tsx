import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SECTION_PATHS } from '../lib/fitness-constants.js';
import {
  FitnessPageSkeleton,
  FitnessSectionHeader,
} from '../components/fitness/FitnessSectionHeader.js';
import { FitnessQueryErrorCard } from '../components/FitnessQueryErrorCard.js';
import { ExerciseCatalogSection } from '../components/fitness/routines/ExerciseCatalogSection.js';
import { RoutineSequenceSection } from '../components/fitness/routines/RoutineSequenceSection.js';
import { RoutinesSection } from '../components/fitness/routines/RoutinesSection.js';
import { SubgroupRoutineStudioSection } from '../components/fitness/routines/SubgroupRoutineStudioSection.js';
import {
  useFitnessOverview,
  useFitnessViewPreferences,
} from '../components/fitness/useFitnessOverview.js';
import { useWorkoutLauncher } from '../components/fitness/useWorkoutLauncher.js';

interface RoutinesNavigationState {
  openNewRoutine?: boolean;
  openNewExercise?: boolean;
}

export function RoutinesPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { selectedYear } = useFitnessViewPreferences();
  const { data, isLoading, isError, isFetching, refetch } = useFitnessOverview(selectedYear);
  const {
    exerciseMap,
    startEmptyWorkout,
    startClimbingWorkout,
    startFromRoutine,
  } = useWorkoutLauncher(data?.exercises);

  const navState = (location.state as RoutinesNavigationState | null) ?? null;

  const consumeNavTrigger = useCallback(() => {
    navigate(SECTION_PATHS.routines, { replace: true, state: null });
  }, [navigate]);

  if (isLoading && !data) {
    return <FitnessPageSkeleton />;
  }

  if (isError && !data) {
    return (
      <div className="space-y-5">
        <FitnessSectionHeader
          section="routines"
          onStartEmptyWorkout={startEmptyWorkout}
          onStartClimbingWorkout={() => {
            void startClimbingWorkout();
          }}
        />
        <FitnessQueryErrorCard
          accent="orange"
          isRetrying={isFetching}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  if (!data) {
    return <FitnessPageSkeleton />;
  }

  const { routines, exercises } = data;

  return (
    <div className="space-y-5">
      <FitnessSectionHeader
        section="routines"
        onStartEmptyWorkout={startEmptyWorkout}
        onStartClimbingWorkout={() => {
          void startClimbingWorkout();
        }}
      />

      <div className="space-y-5">
        <RoutinesSection
          routines={routines}
          exercises={exercises}
          exerciseMap={exerciseMap}
          openNewTrigger={Boolean(navState?.openNewRoutine)}
          onConsumeOpenNewTrigger={consumeNavTrigger}
          onStartRoutine={(rt) => {
            void startFromRoutine(rt);
          }}
        />

        <RoutineSequenceSection routines={routines} />

        <ExerciseCatalogSection
          exercises={exercises}
          openNewTrigger={Boolean(navState?.openNewExercise)}
          onConsumeOpenNewTrigger={consumeNavTrigger}
        />

        <SubgroupRoutineStudioSection exercises={exercises} />
      </div>
    </div>
  );
}
