import type { AppLocale } from '../../shared/i18n.js';
import {
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUP_VISUALS,
} from '../../shared/muscle-taxonomy.js';
import type {
  CoachExerciseTargetDTO,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  WorkoutSetType,
} from '../../shared/types.js';
import { getLocale } from '../i18n/index.js';
import { getMuscleGroupLabel } from '../i18n/domain-labels.js';
import type { DraftSuggestedTarget } from './active-workout.js';
import { formatKg, formatReps } from './active-workout.js';
import { formatIsoDateInMadrid, formatNumber } from './format.js';

export type FitnessSection = 'sessions' | 'routines' | 'routes' | 'body' | 'health' | 'coach' | 'profile';

export const SECTION_PATHS: Record<FitnessSection, string> = {
  sessions: '/',
  routines: '/routines',
  routes: '/routes',
  body: '/body',
  health: '/health',
  coach: '/coach',
  profile: '/body',
};

export const MUSCLE_LABELS: Record<MuscleGroup, string> = MUSCLE_GROUP_LABELS;
export { MUSCLE_GROUP_VISUALS };

export const EQUIPMENT_LABELS: Record<ExerciseEquipment, string> = {
  barbell: 'Barra',
  dumbbell: 'Mancuerna',
  machine: 'Máquina',
  cable: 'Polea',
  bodyweight: 'Peso corporal',
  kettlebell: 'Kettlebell',
  band: 'Banda',
  cardio: 'Cardio',
  other: 'Otro',
};

const EQUIPMENT_LABELS_EN: Record<ExerciseEquipment, string> = {
  barbell: 'Barbell',
  dumbbell: 'Dumbbell',
  machine: 'Machine',
  cable: 'Cable',
  bodyweight: 'Bodyweight',
  kettlebell: 'Kettlebell',
  band: 'Band',
  cardio: 'Cardio',
  other: 'Other',
};

export function getEquipmentLabel(
  eq: ExerciseEquipment,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en' ? EQUIPMENT_LABELS_EN[eq] : EQUIPMENT_LABELS[eq];
}

export function getMuscleLabelLocalized(
  mg: MuscleGroup,
  locale: AppLocale = getLocale()
): string {
  return getMuscleGroupLabel(mg, locale);
}

export const LOAD_MODE_LABELS: Record<ExerciseLoadMode, string> = {
  weight: 'Peso (kg)',
  assisted: 'Asistencia / contrapeso (kg, menos es mejor)',
  bodyweight: 'Solo repeticiones (sin peso)',
  options: 'Opciones / Variantes (ej. 2 piernas, 1 pierna)',
  custom_number: 'Número con unidad propia (ej. placa, nivel)',
};

const LOAD_MODE_LABELS_EN: Record<ExerciseLoadMode, string> = {
  weight: 'Weight (kg)',
  assisted: 'Assisted / counterweight (kg, lower is better)',
  bodyweight: 'Reps only (no weight)',
  options: 'Options / Variants (e.g. 2 legs, 1 leg)',
  custom_number: 'Custom unit number (e.g. plate, level)',
};

export function getLoadModeLabel(
  mode: ExerciseLoadMode,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en' ? LOAD_MODE_LABELS_EN[mode] : LOAD_MODE_LABELS[mode];
}

export const SET_TYPE_META: Record<
  WorkoutSetType,
  { short: string; label: string; badgeClass: string }
> = {
  normal: {
    short: 'N',
    label: 'Normal',
    badgeClass: 'bg-zinc-800 text-zinc-200 border-zinc-700',
  },
  warmup: {
    short: 'C',
    label: 'Calentamiento',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  dropset: {
    short: 'D',
    label: 'Dropset',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  failure: {
    short: 'F',
    label: 'Al fallo',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
};

const SET_TYPE_META_EN: Record<WorkoutSetType, { short: string; label: string }> = {
  normal: { short: 'N', label: 'Normal' },
  warmup: { short: 'W', label: 'Warmup' },
  dropset: { short: 'D', label: 'Dropset' },
  failure: { short: 'F', label: 'Failure' },
};

export function getSetTypeMeta(
  setType: WorkoutSetType,
  locale: AppLocale = getLocale()
): { short: string; label: string; badgeClass: string } {
  const base = SET_TYPE_META[setType];
  if (locale === 'en') {
    const en = SET_TYPE_META_EN[setType];
    return { ...base, short: en.short, label: en.label };
  }
  return base;
}

export const SET_TYPE_ORDER: WorkoutSetType[] = ['normal', 'warmup', 'dropset', 'failure'];

export const SUGGESTED_ACTION_META: Record<
  DraftSuggestedTarget['progressionAction'],
  { label: string; cls: string }
> = {
  push: { label: 'Subir', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  hold: { label: 'Consolidar', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  deload: { label: 'Descarga', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  new: { label: 'Nuevo', cls: 'bg-zinc-800 text-zinc-300 border-zinc-700' },
};

const SUGGESTED_ACTION_EN: Record<DraftSuggestedTarget['progressionAction'], string> = {
  push: 'Push',
  hold: 'Hold',
  deload: 'Deload',
  new: 'New',
};

export function getSuggestedActionMeta(
  action: DraftSuggestedTarget['progressionAction'],
  locale: AppLocale = getLocale()
): { label: string; cls: string } {
  const base = SUGGESTED_ACTION_META[action];
  return locale === 'en' ? { ...base, label: SUGGESTED_ACTION_EN[action] } : base;
}

export const CLIMBING_COLOR_ROLE_META: Record<
  'warmup' | 'working' | 'project',
  { label: string; badgeCls: string; buttonBorderCls: string }
> = {
  warmup: {
    label: 'Calent.',
    badgeCls: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    buttonBorderCls: 'border-sky-500/45 hover:border-sky-400/70',
  },
  working: {
    label: 'Objetivo',
    badgeCls: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    buttonBorderCls: 'border-amber-500/50 hover:border-amber-400/70',
  },
  project: {
    label: 'Proyecto',
    badgeCls: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
    buttonBorderCls: 'border-violet-500/45 hover:border-violet-400/70',
  },
};

const CLIMBING_COLOR_ROLE_EN: Record<'warmup' | 'working' | 'project', string> = {
  warmup: 'Warmup',
  working: 'Target',
  project: 'Project',
};

export function getClimbingColorRoleMeta(
  role: 'warmup' | 'working' | 'project',
  locale: AppLocale = getLocale()
): { label: string; badgeCls: string; buttonBorderCls: string } {
  const base = CLIMBING_COLOR_ROLE_META[role];
  return locale === 'en' ? { ...base, label: CLIMBING_COLOR_ROLE_EN[role] } : base;
}

export function toDraftSuggestedTarget(t: CoachExerciseTargetDTO): DraftSuggestedTarget {
  return {
    recommendedWeightKg: t.recommendedWeightKg,
    recommendedReps: t.recommendedReps,
    recommendedRir: t.recommendedRir ?? null,
    progressionAction: t.progressionAction,
    rationale: t.rationale,
    lastEquipment: t.lastEquipment ?? null,
  };
}

export function formatSuggestedTargetSummary(params: {
  target: DraftSuggestedTarget;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  locale?: AppLocale;
}): string {
  const { target, loadMode, loadUnit, locale = getLocale() } = params;
  const repsTxt = target.recommendedReps != null ? formatReps(target.recommendedReps) : '-';
  let main: string;
  if (loadMode === 'assisted' && target.recommendedWeightKg != null) {
    main =
      target.recommendedWeightKg > 0
        ? `−${formatKg(target.recommendedWeightKg)}kg ${locale === 'en' ? 'assist' : 'ayuda'} × ${repsTxt}`
        : `${locale === 'en' ? 'Unassisted' : 'Sin ayuda'} × ${repsTxt}`;
  } else if (
    (loadMode === 'weight' || loadMode === 'custom_number') &&
    target.recommendedWeightKg != null
  ) {
    const unitSuffix = loadMode === 'weight' ? 'kg' : loadUnit ? ` ${loadUnit}` : '';
    main = `${formatKg(target.recommendedWeightKg)}${unitSuffix} × ${repsTxt}`;
  } else {
    main = `${repsTxt} reps`;
  }
  const rirTxt = target.recommendedRir != null ? ` · RIR ${target.recommendedRir}` : '';
  return `${main}${rirTxt}`;
}

export function makeUid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function makeWorkoutRequestId(): string {
  return `wreq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function todayLocalIso(date: Date = new Date()): string {
  return formatIsoDateInMadrid(date);
}

export function formatVolume(vol: number): string {
  if (vol >= 1000) {
    return `${(vol / 1000).toFixed(1)} t`;
  }
  return `${formatNumber(Math.round(vol))} kg`;
}

export function formatElapsedSeconds(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatSleepMinutes(mins: number | null): string {
  if (mins == null || mins <= 0) return '—';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatPace(secPerKm: number | null, options?: { includeUnit?: boolean }): string {
  if (secPerKm == null || secPerKm <= 0) return '—';
  const total = Math.round(secPerKm);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  const core = `${min}:${String(sec).padStart(2, '0')}`;
  return options?.includeUnit === false ? core : `${core} /km`;
}
