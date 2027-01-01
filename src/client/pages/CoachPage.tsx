import { FitnessSectionHeader } from '../components/fitness/FitnessSectionHeader.js';
import { useWorkoutLauncher } from '../components/fitness/useWorkoutLauncher.js';
import { CoachPanel } from '../components/health-coach/CoachPanel.js';

export function CoachPage() {
  const { startEmptyWorkout, startClimbingWorkout } = useWorkoutLauncher();

  return (
    <div className="space-y-5">
      <FitnessSectionHeader
        section="coach"
        onStartEmptyWorkout={startEmptyWorkout}
        onStartClimbingWorkout={() => {
          void startClimbingWorkout();
        }}
      />

      <CoachPanel />
    </div>
  );
}
