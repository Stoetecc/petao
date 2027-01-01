import type { CoachSignalDTO } from '../../../shared/types.js';
import {
  buildConfounderNote,
  type DetectCoachSignalsParams,
} from './signals/context.js';
import { appendRecoveryAndSleepSignals } from './signals/recovery-and-sleep.js';
import { appendTrainingAndWellbeingSignals } from './signals/training-and-wellbeing.js';

export function detectCoachSignals(params: DetectCoachSignalsParams): CoachSignalDTO[] {
  const signals: CoachSignalDTO[] = [];
  const checkinByDate = new Map((params.dailyCheckins ?? []).map((c) => [c.dateIso, c]));
  const anchorIso = params.rangeEnd ?? params.input.rangeEnd;
  const confounderNote = buildConfounderNote(
    checkinByDate,
    anchorIso,
    params.tagLabels,
    params.workouts,
    params.timeZone,
    params.locale ?? 'es'
  );

  const { maxAcwr } = appendRecoveryAndSleepSignals(params, signals, anchorIso, confounderNote);
  appendTrainingAndWellbeingSignals(params, signals, checkinByDate, anchorIso, maxAcwr);

  return signals.sort((a, b) => b.score - a.score);
}
