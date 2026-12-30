import {
  MUSCLE_GROUPS,
  MUSCLE_SUBGROUPS,
  MUSCLE_SUBGROUP_BY_ID,
  type MuscleGroup,
  type MuscleSubgroup,
} from './muscle-taxonomy.js';
import type { ExerciseEquipment } from './types.js';

let validSubgroupSet: Set<string> | null = null;
let validMuscleGroupSet: Set<string> | null = null;

function getValidSubgroupSet(): Set<string> {
  if (!validSubgroupSet) {
    validSubgroupSet = new Set<string>(MUSCLE_SUBGROUPS);
  }
  return validSubgroupSet;
}

function getValidMuscleGroupSet(): Set<string> {
  if (!validMuscleGroupSet) {
    validMuscleGroupSet = new Set<string>(MUSCLE_GROUPS);
  }
  return validMuscleGroupSet;
}

export function isValidMuscleGroup(val: string): val is MuscleGroup {
  return getValidMuscleGroupSet().has(val);
}

export function isValidMuscleSubgroup(val: string): val is MuscleSubgroup {
  return getValidSubgroupSet().has(val);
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
