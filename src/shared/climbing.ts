export const CLIMBING_COLOR_IDS = [
  'blue',
  'green',
  'orange',
  'yellow',
  'purple',
  'red',
  'black',
] as const;

export type ClimbingColorId = (typeof CLIMBING_COLOR_IDS)[number];

export interface ClimbingLevelDef {
  id: ClimbingColorId;
  colorEs: string;
  levelEs: string;
  gradeRange: string;
  score: number;
  hex: string;
}

export const NATURAL_CLIMB_LEVELS: readonly ClimbingLevelDef[] = [
  { id: 'blue', colorEs: 'Azul', levelEs: 'Start', gradeRange: 'IV-V', score: 25, hex: '#0ea5e9' },
  { id: 'green', colorEs: 'Verde', levelEs: 'Iniciación', gradeRange: 'V-6A', score: 35, hex: '#10b981' },
  { id: 'orange', colorEs: 'Naranja', levelEs: 'Básico', gradeRange: 'V+-6A+', score: 40, hex: '#f97316' },
  { id: 'yellow', colorEs: 'Amarillo', levelEs: 'Medio', gradeRange: '6A+-6B+', score: 50, hex: '#eab308' },
  { id: 'purple', colorEs: 'Morado', levelEs: 'Avanzado', gradeRange: '6B-6C+', score: 58, hex: '#a855f7' },
  { id: 'red', colorEs: 'Rojo', levelEs: 'Perfeccionamiento', gradeRange: '6C-7A+', score: 68, hex: '#ef4444' },
  { id: 'black', colorEs: 'Negro', levelEs: 'Competición', gradeRange: '7A+↑', score: 78, hex: '#27272a' },
] as const;

export const CLIMBING_LEVEL_BY_ID: Record<ClimbingColorId, ClimbingLevelDef> = {
  blue: NATURAL_CLIMB_LEVELS[0]!,
  green: NATURAL_CLIMB_LEVELS[1]!,
  orange: NATURAL_CLIMB_LEVELS[2]!,
  yellow: NATURAL_CLIMB_LEVELS[3]!,
  purple: NATURAL_CLIMB_LEVELS[4]!,
  red: NATURAL_CLIMB_LEVELS[5]!,
  black: NATURAL_CLIMB_LEVELS[6]!,
};

export const COMMON_CLIMBING_GRADES = [
  'IV',
  'V',
  'V+',
  '6A',
  '6A+',
  '6B',
  '6B+',
  '6C',
  '6C+',
  '7A',
  '7A+',
  '7B',
] as const;

const MANUAL_GRADE_SCORES: Record<string, number> = {
  III: 10,
  '3': 10,
  'III+': 15,
  '3+': 15,
  'IV-': 18,
  '4-': 18,
  IV: 20,
  '4': 20,
  '4A': 20,
  'IV+': 25,
  '4+': 25,
  '4B': 25,
  '4C': 25,
  'V-': 28,
  '5-': 28,
  '5A': 28,
  V: 30,
  '5': 30,
  '5B': 30,
  'V+': 35,
  '5+': 35,
  '5C': 35,
  '5C+': 35,
  '6A': 40,
  '6A+': 45,
  '6B': 50,
  '6B+': 55,
  '6C': 60,
  '6C+': 65,
  '7A': 70,
  '7A+': 75,
  '7B': 80,
  '7B+': 85,
  '7C': 90,
  '7C+': 95,
  '8A': 100,
  '8A+': 105,
  '8B': 110,
  '8B+': 115,
  '8C': 120,
  '8C+': 125,
  '9A': 130,
  '9A+': 135,
  '9B': 140,
  '9B+': 145,
  '9C': 150,
  '9C+': 155,
  V0: 25,
  V1: 30,
  V2: 35,
  V3: 40,
  V4: 50,
  V5: 60,
  V6: 65,
  V7: 70,
  V8: 75,
  V9: 85,
  V10: 90,
  V11: 100,
  V12: 105,
  V13: 110,
  V14: 115,
  V15: 120,
  V16: 125,
  V17: 130,
};

const VALID_COLOR_SET = new Set<string>(CLIMBING_COLOR_IDS);

export function normalizeManualClimbingGrade(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, '').toUpperCase();
  if (!cleaned) return null;
  return MANUAL_GRADE_SCORES[cleaned] !== undefined ? cleaned : null;
}

export function parseManualClimbingGradeScore(raw: string | null | undefined): number | null {
  const norm = normalizeManualClimbingGrade(raw);
  if (!norm) return null;
  return MANUAL_GRADE_SCORES[norm] ?? null;
}

export function normalizeClimbingColors(
  colors: ReadonlyArray<string> | null | undefined
): ClimbingColorId[] {
  if (!Array.isArray(colors) || colors.length === 0) return [];
  const chosen = new Set<ClimbingColorId>();
  for (const c of colors) {
    if (typeof c !== 'string') continue;
    const low = c.trim().toLowerCase();
    if (VALID_COLOR_SET.has(low)) {
      chosen.add(low as ClimbingColorId);
    }
  }
  const ordered: ClimbingColorId[] = [];
  for (const id of CLIMBING_COLOR_IDS) {
    if (chosen.has(id)) {
      ordered.push(id);
      if (ordered.length >= 3) break;
    }
  }
  return ordered;
}

export function computeClimbingRouteScore(
  colors: ReadonlyArray<ClimbingColorId>,
  manualGrade: string | null | undefined
): number {
  const manualScore = parseManualClimbingGradeScore(manualGrade);
  if (manualScore !== null) return manualScore;
  const normColors = normalizeClimbingColors(colors);
  if (normColors.length === 0) return 0;
  const sum = normColors.reduce((acc, c) => acc + CLIMBING_LEVEL_BY_ID[c].score, 0);
  return Math.round((sum / normColors.length) * 10) / 10;
}

export function formatClimbingRouteLabel(params: {
  colors: ReadonlyArray<ClimbingColorId>;
  manualGrade: string | null | undefined;
}): string {
  const normGrade = normalizeManualClimbingGrade(params.manualGrade);
  const colors = normalizeClimbingColors(params.colors);

  if (colors.length > 0 && normGrade) {
    const names = colors.map((c) => CLIMBING_LEVEL_BY_ID[c].colorEs).join(' / ');
    return `${names} · ${normGrade}`;
  }
  if (normGrade) {
    return normGrade;
  }
  if (colors.length === 1) {
    const def = CLIMBING_LEVEL_BY_ID[colors[0]!];
    return `${def.colorEs} (${def.gradeRange})`;
  }
  if (colors.length > 1) {
    return colors.map((c) => CLIMBING_LEVEL_BY_ID[c].colorEs).join(' / ');
  }
  return 'Sin grado';
}

export function formatClimbingRouteShortBadge(params: {
  colors: ReadonlyArray<ClimbingColorId>;
  manualGrade: string | null | undefined;
}): string {
  const normGrade = normalizeManualClimbingGrade(params.manualGrade);
  if (normGrade) return normGrade;
  const colors = normalizeClimbingColors(params.colors);
  if (colors.length === 1) {
    const def = CLIMBING_LEVEL_BY_ID[colors[0]!];
    return `${def.colorEs} (${def.gradeRange})`;
  }
  if (colors.length > 1) {
    return colors.map((c) => CLIMBING_LEVEL_BY_ID[c].colorEs).join('/');
  }
  return '—';
}

const FRENCH_GRADE_SCALE: ReadonlyArray<{ grade: string; score: number }> = [
  { grade: 'IV', score: 20 },
  { grade: 'IV+', score: 25 },
  { grade: 'V', score: 30 },
  { grade: 'V+', score: 35 },
  { grade: '6A', score: 40 },
  { grade: '6A+', score: 45 },
  { grade: '6B', score: 50 },
  { grade: '6B+', score: 55 },
  { grade: '6C', score: 60 },
  { grade: '6C+', score: 65 },
  { grade: '7A', score: 70 },
  { grade: '7A+', score: 75 },
  { grade: '7B', score: 80 },
  { grade: '7B+', score: 85 },
  { grade: '7C', score: 90 },
  { grade: '7C+', score: 95 },
  { grade: '8A', score: 100 },
  { grade: '8A+', score: 105 },
  { grade: '8B', score: 110 },
  { grade: '8B+', score: 115 },
  { grade: '8C', score: 120 },
  { grade: '8C+', score: 125 },
  { grade: '9A', score: 130 },
];

/** Devuelve el color Natural Climb más difícil de una ruta (mayor score). */
export function hardestClimbingColor(
  colors: ReadonlyArray<ClimbingColorId | string> | null | undefined
): ClimbingColorId | null {
  const norm = normalizeClimbingColors(colors);
  if (norm.length === 0) return null;
  let best = norm[0]!;
  for (const c of norm) {
    if (CLIMBING_LEVEL_BY_ID[c].score >= CLIMBING_LEVEL_BY_ID[best].score) {
      best = c;
    }
  }
  return best;
}

/** Asigna un score numérico al nivel Natural Climb más cercano (en empate, el más difícil). */
export function climbingColorForScore(score: number): ClimbingColorId | null {
  if (!Number.isFinite(score) || score <= 0) return null;
  let best = NATURAL_CLIMB_LEVELS[0]!;
  let bestDist = Math.abs(score - best.score);
  for (const lvl of NATURAL_CLIMB_LEVELS) {
    const dist = Math.abs(score - lvl.score);
    if (dist < bestDist || (Math.abs(dist - bestDist) < 1e-6 && lvl.score > best.score)) {
      best = lvl;
      bestDist = dist;
    }
  }
  return best.id;
}

/** Convierte un gradeScore numérico al grado francés aproximado más cercano (ej. 6A+). */
export function formatApproxGradeFromScore(score: number): string {
  if (!Number.isFinite(score) || score <= 0) return '—';
  let best = FRENCH_GRADE_SCALE[0]!;
  let bestDist = Math.abs(score - best.score);
  for (const item of FRENCH_GRADE_SCALE) {
    const dist = Math.abs(score - item.score);
    if (dist < bestDist || (Math.abs(dist - bestDist) < 1e-6 && item.score > best.score)) {
      best = item;
      bestDist = dist;
    }
  }
  return best.grade;
}
