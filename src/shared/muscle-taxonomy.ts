import type { DiscomfortZoneId } from './checkins.js';
import type { ExerciseEquipment } from './types.js';

export const MUSCLE_GROUPS = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'core',
  'cardio',
  'full_body',
  'other',
] as const;

export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

export const STRENGTH_MUSCLE_GROUPS: readonly MuscleGroup[] = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'core',
] as const;

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, string> = {
  chest: 'Pecho',
  back: 'Espalda',
  shoulders: 'Hombro',
  biceps: 'Bíceps',
  triceps: 'Tríceps',
  forearms: 'Antebrazo',
  quads: 'Cuádriceps',
  hamstrings: 'Isquios',
  glutes: 'Glúteo y Cadera',
  calves: 'Gemelo y Sóleo',
  core: 'Core',
  cardio: 'Cardio',
  full_body: 'Full Body',
  other: 'Otro',
};

export interface MuscleGroupVisual {
  hex: string;
  dotCls: string;
  badgeCls: string;
  activeChipCls: string;
  borderLeftCls: string;
}

export const MUSCLE_GROUP_VISUALS: Record<MuscleGroup, MuscleGroupVisual> = {
  chest: {
    hex: '#f43f5e',
    dotCls: 'bg-rose-400',
    badgeCls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    activeChipCls: 'bg-rose-500/20 text-rose-200 border-rose-500/50',
    borderLeftCls: 'border-l-rose-500/80',
  },
  back: {
    hex: '#38bdf8',
    dotCls: 'bg-sky-400',
    badgeCls: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    activeChipCls: 'bg-sky-500/20 text-sky-200 border-sky-500/50',
    borderLeftCls: 'border-l-sky-500/80',
  },
  shoulders: {
    hex: '#f59e0b',
    dotCls: 'bg-amber-400',
    badgeCls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    activeChipCls: 'bg-amber-500/20 text-amber-200 border-amber-500/50',
    borderLeftCls: 'border-l-amber-500/80',
  },
  biceps: {
    hex: '#a78bfa',
    dotCls: 'bg-violet-400',
    badgeCls: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
    activeChipCls: 'bg-violet-500/20 text-violet-200 border-violet-500/50',
    borderLeftCls: 'border-l-violet-500/80',
  },
  triceps: {
    hex: '#e879f9',
    dotCls: 'bg-fuchsia-400',
    badgeCls: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/35',
    activeChipCls: 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-500/50',
    borderLeftCls: 'border-l-fuchsia-500/80',
  },
  forearms: {
    hex: '#2dd4bf',
    dotCls: 'bg-teal-400',
    badgeCls: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
    activeChipCls: 'bg-teal-500/20 text-teal-200 border-teal-500/50',
    borderLeftCls: 'border-l-teal-500/80',
  },
  quads: {
    hex: '#34d399',
    dotCls: 'bg-emerald-400',
    badgeCls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    activeChipCls: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/50',
    borderLeftCls: 'border-l-emerald-500/80',
  },
  hamstrings: {
    hex: '#fb923c',
    dotCls: 'bg-orange-400',
    badgeCls: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
    activeChipCls: 'bg-orange-500/20 text-orange-200 border-orange-500/50',
    borderLeftCls: 'border-l-orange-500/80',
  },
  glutes: {
    hex: '#818cf8',
    dotCls: 'bg-indigo-400',
    badgeCls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
    activeChipCls: 'bg-indigo-500/20 text-indigo-200 border-indigo-500/50',
    borderLeftCls: 'border-l-indigo-500/80',
  },
  calves: {
    hex: '#a3e635',
    dotCls: 'bg-lime-400',
    badgeCls: 'bg-lime-500/15 text-lime-300 border-lime-500/35',
    activeChipCls: 'bg-lime-500/20 text-lime-200 border-lime-500/50',
    borderLeftCls: 'border-l-lime-500/80',
  },
  core: {
    hex: '#22d3ee',
    dotCls: 'bg-cyan-400',
    badgeCls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
    activeChipCls: 'bg-cyan-500/20 text-cyan-200 border-cyan-500/50',
    borderLeftCls: 'border-l-cyan-500/80',
  },
  cardio: {
    hex: '#f87171',
    dotCls: 'bg-red-400',
    badgeCls: 'bg-red-500/15 text-red-300 border-red-500/35',
    activeChipCls: 'bg-red-500/20 text-red-200 border-red-500/50',
    borderLeftCls: 'border-l-red-500/80',
  },
  full_body: {
    hex: '#facc15',
    dotCls: 'bg-yellow-400',
    badgeCls: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/35',
    activeChipCls: 'bg-yellow-500/20 text-yellow-200 border-yellow-500/50',
    borderLeftCls: 'border-l-yellow-500/80',
  },
  other: {
    hex: '#a1a1aa',
    dotCls: 'bg-zinc-400',
    badgeCls: 'bg-zinc-800/80 text-zinc-300 border-zinc-700',
    activeChipCls: 'bg-zinc-800 text-zinc-100 border-zinc-600',
    borderLeftCls: 'border-l-zinc-500/70',
  },
};

export const MUSCLE_SUBGROUPS = [
  'chest_upper',
  'chest_mid',
  'chest_lower',
  'back_lats',
  'back_upper',
  'back_traps',
  'back_erectors',
  'shoulders_front',
  'shoulders_side',
  'shoulders_rear',
  'shoulders_rotator_serratus',
  'biceps_long',
  'biceps_short',
  'biceps_brachialis',
  'triceps_long',
  'triceps_lateral_medial',
  'forearms_flexors',
  'forearms_extensors',
  'quads_vasti',
  'quads_rectus',
  'hamstrings_hinge',
  'hamstrings_curl',
  'glutes_max',
  'glutes_med',
  'hip_adductors',
  'calves_gastrocnemius',
  'calves_soleus',
  'calves_tibialis',
  'core_rectus',
  'core_anti_extension',
  'core_obliques',
] as const;

export type MuscleSubgroup = (typeof MUSCLE_SUBGROUPS)[number];

export type RoutineSplitAffinity = 'push' | 'pull' | 'legs' | 'upper' | 'core' | 'full';

export type SubgroupAuditTier = 'essential' | 'detail';

export const ROUTINE_AUDIT_PRESETS = ['essential', 'balanced', 'bodybuilding'] as const;
export type RoutineAuditPreset = (typeof ROUTINE_AUDIT_PRESETS)[number];

export interface RoutineAuditPresetMeta {
  id: RoutineAuditPreset;
  label: string;
  shortLabel: string;
  description: string;
}

export const ROUTINE_AUDIT_PRESET_META: Record<RoutineAuditPreset, RoutineAuditPresetMeta> = {
  essential: {
    id: 'essential',
    label: 'Esencial (80/20)',
    shortLabel: 'Esencial',
    description:
      'Evalúa patrones troncales y antagonistas de lesión/escalada, aceptando cobertura por sinergia.',
  },
  balanced: {
    id: 'balanced',
    label: 'Equilibrado',
    shortLabel: 'Equilibrado',
    description:
      'Mantiene los 31 subgrupos y da por cubiertos los que alcanzan el MEV por sinergia.',
  },
  bodybuilding: {
    id: 'bodybuilding',
    label: 'Detalle 31/31',
    shortLabel: 'Detalle 31/31',
    description:
      'Modo estricto de hipertrofia total: exige trabajo directo en cada uno de los 31 subgrupos.',
  },
};

export const ESSENTIAL_SUBGROUP_IDS: ReadonlySet<MuscleSubgroup> = new Set<MuscleSubgroup>([
  'chest_mid',
  'back_lats',
  'back_upper',
  'back_erectors',
  'shoulders_front',
  'shoulders_side',
  'shoulders_rear',
  'biceps_short',
  'triceps_lateral_medial',
  'quads_vasti',
  'hamstrings_hinge',
  'hamstrings_curl',
  'glutes_max',
  'calves_gastrocnemius',
  'core_rectus',
  'core_anti_extension',
]);

export function getSubgroupAuditTier(subgroup: MuscleSubgroup): SubgroupAuditTier {
  return ESSENTIAL_SUBGROUP_IDS.has(subgroup) ? 'essential' : 'detail';
}

export function isSubgroupAuditedInPreset(
  def: MuscleSubgroupDef,
  preset: RoutineAuditPreset,
  climbingSessions28d: number
): boolean {
  if (preset !== 'essential') return true;
  if (ESSENTIAL_SUBGROUP_IDS.has(def.id)) return true;
  if (def.isClimbingAntagonist && climbingSessions28d > 0) return true;
  return false;
}

export interface MuscleSubgroupDef {
  id: MuscleSubgroup;
  parentGroup: MuscleGroup;
  label: string;
  shortLabel: string;
  functionHint: string;
  mevWeeklySets: number;
  mavWeeklySets: [number, number];
  climbingStimulusPerSession: number;
  isClimbingAntagonist: boolean;
  splitAffinity: readonly RoutineSplitAffinity[];
  discomfortZones: readonly DiscomfortZoneId[];
}

export const MUSCLE_SUBGROUP_DEFS: readonly MuscleSubgroupDef[] = [
  // Chest (3)
  {
    id: 'chest_upper',
    parentGroup: 'chest',
    label: 'Pecho superior (clavicular)',
    shortLabel: 'Pecho sup.',
    functionHint: 'Presses inclinados 30–45° y cruces de abajo a arriba',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['push', 'upper', 'full'],
    discomfortZones: ['shoulder', 'wrist'],
  },
  {
    id: 'chest_mid',
    parentGroup: 'chest',
    label: 'Pecho medio (esternocostal)',
    shortLabel: 'Pecho medio',
    functionHint: 'Press plano, aperturas y cruces horizontales',
    mevWeeklySets: 4,
    mavWeeklySets: [6, 12],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['push', 'upper', 'full'],
    discomfortZones: ['shoulder', 'wrist'],
  },
  {
    id: 'chest_lower',
    parentGroup: 'chest',
    label: 'Pecho inferior (costal)',
    shortLabel: 'Pecho inf.',
    functionHint: 'Fondos en paralelas, press declinado y cruces altos a bajos',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 8],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['push', 'upper', 'full'],
    discomfortZones: ['shoulder', 'elbow'],
  },
  // Back (4)
  {
    id: 'back_lats',
    parentGroup: 'back',
    label: 'Dorsal ancho (tracción vertical)',
    shortLabel: 'Dorsal',
    functionHint: 'Dominadas, jalones y pull-over con brazo recto',
    mevWeeklySets: 4,
    mavWeeklySets: [8, 14],
    climbingStimulusPerSession: 2.0,
    isClimbingAntagonist: false,
    splitAffinity: ['pull', 'upper', 'full'],
    discomfortZones: ['shoulder', 'elbow', 'fingers_pulleys'],
  },
  {
    id: 'back_upper',
    parentGroup: 'back',
    label: 'Espalda alta y romboides',
    shortLabel: 'Espalda alta',
    functionHint: 'Remos con codos abiertos, pecho apoyado o en polea media',
    mevWeeklySets: 4,
    mavWeeklySets: [8, 14],
    climbingStimulusPerSession: 1.0,
    isClimbingAntagonist: false,
    splitAffinity: ['pull', 'upper', 'full'],
    discomfortZones: ['shoulder', 'lower_back'],
  },
  {
    id: 'back_traps',
    parentGroup: 'back',
    label: 'Trapecio superior',
    shortLabel: 'Trapecio sup.',
    functionHint: 'Encogimientos y carga pesada de cintura escapular',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['pull', 'upper', 'full'],
    discomfortZones: ['shoulder'],
  },
  {
    id: 'back_erectors',
    parentGroup: 'back',
    label: 'Erectores espinales (lumbar)',
    shortLabel: 'Erectores',
    functionHint: 'Hiperextensiones 45°, buenos días y peso muerto',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 8],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'pull', 'full'],
    discomfortZones: ['lower_back'],
  },
  // Shoulders (4)
  {
    id: 'shoulders_front',
    parentGroup: 'shoulders',
    label: 'Deltoides anterior',
    shortLabel: 'Delt. ant.',
    functionHint: 'Press militar, press con mancuernas y elevación frontal',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['push', 'upper', 'full'],
    discomfortZones: ['shoulder', 'wrist'],
  },
  {
    id: 'shoulders_side',
    parentGroup: 'shoulders',
    label: 'Deltoides lateral',
    shortLabel: 'Delt. lateral',
    functionHint: 'Elevaciones laterales en polea, mancuerna o máquina',
    mevWeeklySets: 4,
    mavWeeklySets: [8, 16],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['push', 'upper', 'full'],
    discomfortZones: ['shoulder'],
  },
  {
    id: 'shoulders_rear',
    parentGroup: 'shoulders',
    label: 'Deltoides posterior',
    shortLabel: 'Delt. post.',
    functionHint: 'Face pull, pájaros y peck deck inverso (antagonista clave)',
    mevWeeklySets: 4,
    mavWeeklySets: [8, 14],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: true,
    splitAffinity: ['pull', 'push', 'upper', 'full'],
    discomfortZones: ['shoulder'],
  },
  {
    id: 'shoulders_rotator_serratus',
    parentGroup: 'shoulders',
    label: 'Manguito rotador y serrato',
    shortLabel: 'Rotad. / Serrato',
    functionHint: 'Rotación externa en polea, push-up plus y wall slides',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 6],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: true,
    splitAffinity: ['push', 'pull', 'upper', 'core'],
    discomfortZones: ['shoulder'],
  },
  // Biceps (3)
  {
    id: 'biceps_long',
    parentGroup: 'biceps',
    label: 'Bíceps cabeza larga',
    shortLabel: 'Bíceps larga',
    functionHint: 'Curl inclinado con mancuernas o polea desde atrás (hombro extendido)',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['pull', 'upper', 'full'],
    discomfortZones: ['elbow', 'shoulder'],
  },
  {
    id: 'biceps_short',
    parentGroup: 'biceps',
    label: 'Bíceps cabeza corta',
    shortLabel: 'Bíceps corta',
    functionHint: 'Curl predicador / Scott, spider curl o barra supina',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 10],
    climbingStimulusPerSession: 0.5,
    isClimbingAntagonist: false,
    splitAffinity: ['pull', 'upper', 'full'],
    discomfortZones: ['elbow', 'wrist'],
  },
  {
    id: 'biceps_brachialis',
    parentGroup: 'biceps',
    label: 'Braquial y braquiorradial',
    shortLabel: 'Braquial',
    functionHint: 'Curl martillo, agarre neutro y curl invertido',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 8],
    climbingStimulusPerSession: 1.5,
    isClimbingAntagonist: false,
    splitAffinity: ['pull', 'upper', 'full'],
    discomfortZones: ['elbow', 'forearm'],
  },
  // Triceps (2)
  {
    id: 'triceps_long',
    parentGroup: 'triceps',
    label: 'Tríceps cabeza larga (sobre cabeza)',
    shortLabel: 'Tríceps larga',
    functionHint: 'Extensión tras nuca, katana en polea o press francés inclinado',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: true,
    splitAffinity: ['push', 'upper', 'full'],
    discomfortZones: ['elbow', 'shoulder'],
  },
  {
    id: 'triceps_lateral_medial',
    parentGroup: 'triceps',
    label: 'Tríceps lateral y medial',
    shortLabel: 'Tríceps lat/med',
    functionHint: 'Jalón en polea alta con cuerda/barra y press cerrado',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 12],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: true,
    splitAffinity: ['push', 'upper', 'full'],
    discomfortZones: ['elbow', 'wrist'],
  },
  // Forearms (2)
  {
    id: 'forearms_flexors',
    parentGroup: 'forearms',
    label: 'Flexores de muñeca y agarre',
    shortLabel: 'Flex. agarre',
    functionHint: 'Curl de muñeca, paseo del granjero y suspensiones',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 8],
    climbingStimulusPerSession: 2.5,
    isClimbingAntagonist: false,
    splitAffinity: ['pull', 'upper', 'full'],
    discomfortZones: ['fingers_pulleys', 'forearm', 'wrist'],
  },
  {
    id: 'forearms_extensors',
    parentGroup: 'forearms',
    label: 'Extensores de muñeca (antagonista)',
    shortLabel: 'Ext. muñeca',
    functionHint: 'Extensión de muñeca inversa y pronación/supinación (salud de codo/escalada)',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 6],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: true,
    splitAffinity: ['pull', 'push', 'upper', 'full'],
    discomfortZones: ['forearm', 'wrist', 'elbow'],
  },
  // Quads (2)
  {
    id: 'quads_vasti',
    parentGroup: 'quads',
    label: 'Vastos (sentadilla y prensa)',
    shortLabel: 'Vastos cuád.',
    functionHint: 'Sentadilla, prensa, hack squat y búlgaras',
    mevWeeklySets: 4,
    mavWeeklySets: [8, 14],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: ['knee', 'hip', 'lower_back'],
  },
  {
    id: 'quads_rectus',
    parentGroup: 'quads',
    label: 'Recto femoral (extensión rodilla)',
    shortLabel: 'Recto femoral',
    functionHint: 'Extensión de cuádriceps en máquina o sissy squat (cadera fija)',
    mevWeeklySets: 3,
    mavWeeklySets: [5, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: ['knee'],
  },
  // Hamstrings (2)
  {
    id: 'hamstrings_hinge',
    parentGroup: 'hamstrings',
    label: 'Isquios en bisagra de cadera',
    shortLabel: 'Isquios bisagra',
    functionHint: 'Peso muerto rumano, piernas rígidas y buenos días',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'pull', 'full'],
    discomfortZones: ['lower_back', 'hip'],
  },
  {
    id: 'hamstrings_curl',
    parentGroup: 'hamstrings',
    label: 'Isquios en flexión de rodilla',
    shortLabel: 'Curl femoral',
    functionHint: 'Curl femoral sentado/tumbado y nórdico (trabaja cabeza corta del bíceps femoral)',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: ['knee'],
  },
  // Glutes & Hip (3)
  {
    id: 'glutes_max',
    parentGroup: 'glutes',
    label: 'Glúteo mayor',
    shortLabel: 'Glúteo mayor',
    functionHint: 'Hip thrust, puente de glúteo y zancadas profundas',
    mevWeeklySets: 4,
    mavWeeklySets: [6, 12],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: ['hip', 'lower_back'],
  },
  {
    id: 'glutes_med',
    parentGroup: 'glutes',
    label: 'Glúteo medio (abducción)',
    shortLabel: 'Glúteo medio',
    functionHint: 'Abducción de cadera en máquina/polea y monster walks',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 8],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: ['hip'],
  },
  {
    id: 'hip_adductors',
    parentGroup: 'glutes',
    label: 'Aductores de cadera',
    shortLabel: 'Aductores',
    functionHint: 'Máquina de aductores y plancha Copenhagen',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 8],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: ['hip'],
  },
  // Calves & Lower leg (3)
  {
    id: 'calves_gastrocnemius',
    parentGroup: 'calves',
    label: 'Gastrocnemio (rodilla recta)',
    shortLabel: 'Gemelo recto',
    functionHint: 'Elevación de talones de pie o en prensa con piernas extendidas',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 12],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: ['knee'],
  },
  {
    id: 'calves_soleus',
    parentGroup: 'calves',
    label: 'Sóleo (rodilla flexionada)',
    shortLabel: 'Sóleo',
    functionHint: 'Elevación de talones sentado (rodilla a 90°)',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 10],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: [],
  },
  {
    id: 'calves_tibialis',
    parentGroup: 'calves',
    label: 'Tibial anterior',
    shortLabel: 'Tibial ant.',
    functionHint: 'Elevaciones tibiales en pared o con barra/mancuerna (estabilidad de tobillo)',
    mevWeeklySets: 2,
    mavWeeklySets: [3, 6],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['legs', 'full'],
    discomfortZones: [],
  },
  // Core (3)
  {
    id: 'core_rectus',
    parentGroup: 'core',
    label: 'Recto abdominal (flexión)',
    shortLabel: 'Recto abd.',
    functionHint: 'Crunch en polea, elevación de piernas colgado y crunch declinado',
    mevWeeklySets: 3,
    mavWeeklySets: [6, 12],
    climbingStimulusPerSession: 0,
    isClimbingAntagonist: false,
    splitAffinity: ['core', 'legs', 'upper', 'full'],
    discomfortZones: ['lower_back'],
  },
  {
    id: 'core_anti_extension',
    parentGroup: 'core',
    label: 'Core profundo (anti-extensión)',
    shortLabel: 'Anti-extensión',
    functionHint: 'Rueda abdominal (ab wheel), dead bug y plancha RKC',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 8],
    climbingStimulusPerSession: 1.0,
    isClimbingAntagonist: false,
    splitAffinity: ['core', 'upper', 'legs', 'full'],
    discomfortZones: ['lower_back', 'shoulder'],
  },
  {
    id: 'core_obliques',
    parentGroup: 'core',
    label: 'Oblicuos y anti-rotación',
    shortLabel: 'Oblicuos',
    functionHint: 'Press Pallof en polea, woodchopper y maleta unilateral',
    mevWeeklySets: 2,
    mavWeeklySets: [4, 8],
    climbingStimulusPerSession: 0.5,
    isClimbingAntagonist: false,
    splitAffinity: ['core', 'upper', 'legs', 'full'],
    discomfortZones: ['lower_back'],
  },
] as const;

export const MUSCLE_SUBGROUP_BY_ID: Record<MuscleSubgroup, MuscleSubgroupDef> = Object.fromEntries(
  MUSCLE_SUBGROUP_DEFS.map((d) => [d.id, d])
) as Record<MuscleSubgroup, MuscleSubgroupDef>;

export const SUBGROUPS_BY_MUSCLE_GROUP: Record<MuscleGroup, readonly MuscleSubgroupDef[]> = (() => {
  const out: Record<MuscleGroup, MuscleSubgroupDef[]> = {
    chest: [],
    back: [],
    shoulders: [],
    biceps: [],
    triceps: [],
    forearms: [],
    quads: [],
    hamstrings: [],
    glutes: [],
    calves: [],
    core: [],
    cardio: [],
    full_body: [],
    other: [],
  };
  for (const def of MUSCLE_SUBGROUP_DEFS) {
    out[def.parentGroup].push(def);
  }
  return out;
})();

const VALID_SUBGROUP_SET = new Set<string>(MUSCLE_SUBGROUPS);
const VALID_MUSCLE_GROUP_SET = new Set<string>(MUSCLE_GROUPS);

export function isValidMuscleGroup(val: string): val is MuscleGroup {
  return VALID_MUSCLE_GROUP_SET.has(val);
}

export function isValidMuscleSubgroup(val: string): val is MuscleSubgroup {
  return VALID_SUBGROUP_SET.has(val);
}

export function normalizeTextForClassification(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function deriveSecondaryMuscleGroupsFromSubgroups(
  primaryGroup: MuscleGroup,
  primarySubgroups: readonly MuscleSubgroup[],
  secondarySubgroups: readonly MuscleSubgroup[],
  explicitSecondaryMuscles: readonly MuscleGroup[] = []
): MuscleGroup[] {
  const seen = new Set<MuscleGroup>();
  const out: MuscleGroup[] = [];
  const push = (mg: MuscleGroup) => {
    if (mg === primaryGroup || !isValidMuscleGroup(mg) || seen.has(mg)) return;
    seen.add(mg);
    out.push(mg);
  };
  for (const sg of primarySubgroups) {
    const def = MUSCLE_SUBGROUP_BY_ID[sg];
    if (def) push(def.parentGroup);
  }
  for (const sg of secondarySubgroups) {
    const def = MUSCLE_SUBGROUP_BY_ID[sg];
    if (def) push(def.parentGroup);
  }
  for (const mg of explicitSecondaryMuscles) {
    push(mg);
  }
  return out;
}

export interface ExerciseClassificationInference {
  suggestedMuscleGroup: MuscleGroup;
  primarySubgroups: MuscleSubgroup[];
  secondarySubgroups: MuscleSubgroup[];
  derivedSecondaryMuscles: MuscleGroup[];
}

function dedupeSubgroups(
  list: readonly MuscleSubgroup[],
  exclude: ReadonlySet<MuscleSubgroup> = new Set()
): MuscleSubgroup[] {
  const seen = new Set<MuscleSubgroup>();
  const out: MuscleSubgroup[] = [];
  for (const item of list) {
    if (!isValidMuscleSubgroup(item) || exclude.has(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * Clasificador heurístico determinista que asigna subgrupos primarios/secundarios
 * (y propone reclasificación a `calves` o `forearms` cuando el nombre es inequívoco).
 */
export function inferExerciseClassification(params: {
  name: string;
  muscleGroup?: MuscleGroup | null;
  secondaryMuscles?: readonly MuscleGroup[];
  equipment?: ExerciseEquipment | null;
}): ExerciseClassificationInference {
  const norm = normalizeTextForClassification(params.name);
  const equipment = params.equipment ?? null;
  let group: MuscleGroup =
    params.muscleGroup && isValidMuscleGroup(params.muscleGroup) ? params.muscleGroup : 'other';

  const isTibial = /(\btibial|\btibialis|dorsiflex)/.test(norm);
  const isCalf = /(gemelo|soleo|elevacion de talon|talones|calf|calves)/.test(norm) || isTibial;
  const isForearmSpecific =
    /(antebrazo|muneca|wrist|pronacion|supinacion|granjero|farmer|dead hang|suspension pasiva|pinza|pinch|finger curl)/.test(
      norm
    );

  if (isCalf && (group === 'other' || group === 'quads' || group === 'hamstrings' || group === 'glutes' || group === 'calves')) {
    group = 'calves';
  } else if (
    isForearmSpecific &&
    (group === 'other' || group === 'biceps' || group === 'back' || group === 'forearms')
  ) {
    group = 'forearms';
  } else if (group === 'other') {
    if (/(press banca|press de banca|press inclinado|press declinado|apertura|cruce|pec deck|peck deck|flexion|push up)/.test(norm)) {
      group = 'chest';
    } else if (
      /(dominada|jalon|remo|pullover|pull over|encogimiento|shrug|hiperextension|lumbar)/.test(norm) ||
      (/(peso muerto|deadlift)/.test(norm) && !/(rumano)/.test(norm))
    ) {
      group = 'back';
    } else if (/(press militar|press hombro|elevacion lateral|elevaciones laterales|face pull|pajaro|rotacion externa|manguito|serrato|arnold)/.test(norm)) {
      group = 'shoulders';
    } else if (/(curl|biceps|martillo|predicador|scott|concentrado)/.test(norm) && !/(femoral|isquio|muneca|wrist)/.test(norm)) {
      group = 'biceps';
    } else if (/(triceps|frances|tras nuca|fondos|katana|patada|pushdown)/.test(norm)) {
      group = 'triceps';
    } else if (/(sentadilla|prensa|extension\s+(?:de\s+)?(?:cuadriceps|piernas?)|zancada|bulgara|hack|sissy)/.test(norm)) {
      group = 'quads';
    } else if (/(peso muerto rumano|rumano|curl femoral|isquio|nordic|buenos dias|flexion\s+(?:de\s+)?(?:rodilla|piernas?))/.test(norm)) {
      group = 'hamstrings';
    } else if (/(hip thrust|gluteo|abduccion|aductor|puente de gluteo)/.test(norm)) {
      group = 'glutes';
    } else if (/(crunch|abdominal|plancha|rueda abdominal|ab wheel|pallof|oblicuo|woodchopper|dead bug|elevacion de piernas)/.test(norm)) {
      group = 'core';
    }
  }

  let primary: MuscleSubgroup[] = [];
  let secondary: MuscleSubgroup[] = [];

  switch (group) {
    case 'chest': {
      if (/(inclinad|clavicular|bajo a alto|low to high|incline)/.test(norm)) {
        primary = ['chest_upper'];
        secondary = ['chest_mid', 'shoulders_front', 'triceps_lateral_medial'];
      } else if (/(fondo|dip|declinad|alto a bajo|high to low|decline)/.test(norm)) {
        primary = ['chest_lower'];
        secondary = ['chest_mid', 'triceps_lateral_medial', 'shoulders_front'];
      } else if (/(apertura|peck|pec|cruce|fly|contractor)/.test(norm)) {
        primary = ['chest_mid'];
        secondary = ['chest_upper', 'shoulders_front'];
      } else {
        primary = ['chest_mid'];
        secondary = ['chest_upper', 'shoulders_front', 'triceps_lateral_medial'];
      }
      if (equipment === 'cable' && /(apertura|cruce|fly)/.test(norm)) {
        secondary = secondary.filter((s) => s !== 'triceps_lateral_medial');
      }
      break;
    }
    case 'back': {
      if (/(encogimiento|shrug|trapecio sup|upright)/.test(norm)) {
        primary = ['back_traps'];
        secondary = ['back_upper', 'forearms_flexors'];
      } else if (/(hiperextension|lumbar|buenos dias|erector|back extension|superman)/.test(norm)) {
        primary = ['back_erectors'];
        secondary = ['glutes_max', 'hamstrings_hinge'];
      } else if (/(peso muerto convencional|peso muerto|deadlift)/.test(norm) && !/(rumano)/.test(norm)) {
        primary = ['back_erectors', 'hamstrings_hinge'];
        secondary = ['glutes_max', 'back_traps', 'forearms_flexors'];
      } else if (/(dominada|jalon|pull up|chin up|pulldown|pullover|pull over|pulley|serratus)/.test(norm)) {
        primary = ['back_lats'];
        secondary = /(pullover|pulldown recto|brazo recto)/.test(norm)
          ? ['triceps_long', 'shoulders_rotator_serratus']
          : ['back_upper', 'biceps_brachialis', 'biceps_short', 'forearms_flexors'];
      } else if (/(remo|row|seal|pendlay|gironda|t bar)/.test(norm)) {
        primary = /(unilateral|mancuerna|cerrado|gironda|serrucho)/.test(norm)
          ? ['back_upper', 'back_lats']
          : ['back_upper'];
        secondary = ['back_lats', 'shoulders_rear', 'biceps_brachialis', 'forearms_flexors'];
      } else {
        primary = ['back_lats'];
        secondary = ['back_upper', 'biceps_brachialis', 'forearms_flexors'];
      }
      break;
    }
    case 'shoulders': {
      if (/(face pull|pajaro|posterior|inverso|reverse fly|rear delt)/.test(norm)) {
        primary = ['shoulders_rear'];
        secondary = ['back_upper', 'shoulders_rotator_serratus'];
      } else if (/(rotacion externa|manguito|rotator|serrato|serratus|wall slide|push up plus|facepull)/.test(norm)) {
        primary = ['shoulders_rotator_serratus'];
        secondary = ['shoulders_rear'];
      } else if (/(lu raise)/.test(norm)) {
        primary = ['shoulders_side'];
        secondary = ['back_traps', 'shoulders_front'];
      } else if (/(lateral|laterales|side raise)/.test(norm)) {
        primary = ['shoulders_side'];
        secondary = [];
      } else if (/(press|militar|arnold|frontal|front raise|overhead)/.test(norm)) {
        primary = ['shoulders_front'];
        secondary = ['shoulders_side', 'triceps_lateral_medial', 'chest_upper'];
      } else {
        primary = ['shoulders_side'];
        secondary = ['shoulders_front'];
      }
      break;
    }
    case 'biceps': {
      if (/(martillo|hammer|neutro|invertido|reverse curl|braquial|braquiorradial|zottman)/.test(norm)) {
        primary = ['biceps_brachialis'];
        secondary = ['biceps_long', 'forearms_flexors'];
      } else if (/(inclinado|bayesiano|bayesian|detras|behind|incline)/.test(norm)) {
        primary = ['biceps_long'];
        secondary = ['biceps_short', 'biceps_brachialis'];
      } else if (/(predicador|scott|spider|concentrado|arana|preacher)/.test(norm)) {
        primary = ['biceps_short'];
        secondary = ['biceps_brachialis'];
      } else {
        primary = ['biceps_short', 'biceps_long'];
        secondary = ['biceps_brachialis', 'forearms_flexors'];
      }
      break;
    }
    case 'triceps': {
      if (/(tras\s+nuca|sobre\s+(?:la\s+)?cabeza|overhead|frances|french|skull|rompecraneos|katana)/.test(norm)) {
        primary = ['triceps_long'];
        secondary = ['triceps_lateral_medial'];
      } else if (/(fondo|dip)/.test(norm)) {
        primary = ['triceps_lateral_medial', 'triceps_long'];
        secondary = ['chest_lower', 'shoulders_front'];
      } else {
        primary = ['triceps_lateral_medial'];
        secondary = ['triceps_long'];
      }
      break;
    }
    case 'forearms': {
      if (/(curl invertido|curl inverso|reverse curl)/.test(norm)) {
        primary = ['forearms_extensors'];
        secondary = ['biceps_brachialis'];
      } else if (/(extensor|extension de muneca|inverso|reverse wrist|pronacion|supinacion)/.test(norm)) {
        primary = ['forearms_extensors'];
        secondary = [];
      } else if (/(granjero|farmer)/.test(norm)) {
        primary = ['forearms_flexors'];
        secondary = ['back_traps', 'core_obliques'];
      } else {
        primary = ['forearms_flexors'];
        secondary = [];
      }
      break;
    }
    case 'quads': {
      if (/(extension\s+(?:de\s+)?(?:cuadriceps|piernas?)|sissy|leg\s+extension|ext\s+de\s+piernas?)/.test(norm)) {
        primary = ['quads_rectus'];
        secondary = ['quads_vasti'];
      } else if (/(sentadilla|squat|prensa|hack|bulgara|zancada|lunge|step up)/.test(norm)) {
        primary = ['quads_vasti'];
        secondary = /(bulgara|zancada|lunge|profunda)/.test(norm)
          ? ['glutes_max', 'hip_adductors']
          : ['glutes_max', 'core_anti_extension'];
      } else {
        primary = ['quads_vasti'];
        secondary = ['glutes_max'];
      }
      break;
    }
    case 'hamstrings': {
      if (/(nordic|nordico|pelota|fitball|swiss ball|slider|desliz)/.test(norm)) {
        primary = ['hamstrings_curl'];
        secondary = ['glutes_max'];
      } else if (/(curl|femoral\s+sentado|femoral\s+tumbado|flexion\s+(?:de\s+)?(?:rodilla|piernas?)|leg\s+curl)/.test(norm)) {
        primary = ['hamstrings_curl'];
        secondary = ['calves_gastrocnemius'];
      } else {
        primary = ['hamstrings_hinge'];
        secondary = ['glutes_max', 'back_erectors'];
      }
      break;
    }
    case 'glutes': {
      if (/(aductor|adductor|copenhagen)/.test(norm)) {
        primary = ['hip_adductors'];
        secondary = ['glutes_med'];
      } else if (/(abduccion|abductor|gluteo medio|monster walk|clamshell|banda lateral)/.test(norm)) {
        primary = ['glutes_med'];
        secondary = ['glutes_max'];
      } else {
        primary = ['glutes_max'];
        secondary = /(hip thrust|puente)/.test(norm)
          ? ['hamstrings_hinge', 'glutes_med']
          : ['hamstrings_hinge', 'quads_vasti'];
      }
      break;
    }
    case 'calves': {
      if (isTibial) {
        primary = ['calves_tibialis'];
        secondary = [];
      } else if (/(sentado|soleo|seated|flexionada)/.test(norm)) {
        primary = ['calves_soleus'];
        secondary = ['calves_gastrocnemius'];
      } else {
        primary = ['calves_gastrocnemius'];
        secondary = ['calves_soleus'];
      }
      break;
    }
    case 'core': {
      if (/(pallof|oblicuo|woodchopper|rotacion|giro|russian twist|maleta|suitcase|side plank|plancha lateral)/.test(norm)) {
        primary = ['core_obliques'];
        secondary = ['core_anti_extension'];
      } else if (/(rueda|ab wheel|plancha|plank|dead bug|hollow|body saw|anti extension)/.test(norm)) {
        primary = ['core_anti_extension'];
        secondary = ['core_rectus'];
      } else {
        primary = ['core_rectus'];
        secondary = ['core_anti_extension', 'core_obliques'];
      }
      break;
    }
    case 'full_body': {
      primary = ['quads_vasti', 'glutes_max', 'back_upper'];
      secondary = ['core_anti_extension', 'shoulders_front'];
      break;
    }
    case 'cardio':
    case 'other':
    default: {
      primary = [];
      secondary = [];
      break;
    }
  }

  const primarySet = new Set<MuscleSubgroup>(primary);
  const cleanPrimary = dedupeSubgroups(primary);
  const cleanSecondary = dedupeSubgroups(secondary, primarySet);
  const derivedSecondaryMuscles = deriveSecondaryMuscleGroupsFromSubgroups(
    group,
    cleanPrimary,
    cleanSecondary,
    params.secondaryMuscles
  );

  return {
    suggestedMuscleGroup: group,
    primarySubgroups: cleanPrimary,
    secondarySubgroups: cleanSecondary,
    derivedSecondaryMuscles,
  };
}
