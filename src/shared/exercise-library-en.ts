import type { AppLocale } from './i18n.js';
import type { ExerciseLibraryItemDTO } from './types.js';

export const EXERCISE_LIBRARY_EN: Record<string, { name: string; cues: string }> = {
  'press-inclinado-mancuernas': {
    name: 'Incline dumbbell press',
    cues: 'Bench at 30 deg, elbows at 45 deg to torso, brief pause at the bottom.',
  },
  'press-inclinado-barra': {
    name: 'Incline barbell press',
    cues: 'Lower the bar to the upper sternum while keeping shoulder blades retracted.',
  },
  'cruces-polea-bajo-alto': {
    name: 'Low-to-high cable flyes',
    cues: 'Set pulleys low, sweep diagonally up to collarbone height.',
  },
  'press-banca-barra': {
    name: 'Barbell bench press',
    cues: 'Controlled upper-back arch, planted feet, steady touch on mid-chest.',
  },
  'press-banca-mancuernas': {
    name: 'Flat dumbbell press',
    cues: 'Deep stretch at the bottom without losing scapular tension.',
  },
  'aperturas-peck-deck': {
    name: 'Pec deck machine flyes',
    cues: 'Soft elbow bend, bring biceps toward center without shrugging shoulders.',
  },
  'fondos-paralelas-pecho': {
    name: 'Chest parallel bar dips',
    cues: 'Lean torso slightly forward and lower until upper arms reach parallel.',
  },
  'cruces-polea-alto-bajo': {
    name: 'High-to-low cable flyes',
    cues: 'Set pulleys high, bring hands downward and in front of the abdomen.',
  },
  'dominadas-pronas': {
    name: 'Pull-ups',
    cues: 'Initiate by depressing shoulder blades and driving elbows toward the ribs.',
  },
  'jalon-pecho-polea': {
    name: 'Lat pulldown',
    cues: 'Grip slightly wider than shoulder width, pull the bar to the collarbone.',
  },
  'pullover-polea-brazo-recto': {
    name: 'Straight-arm cable rope pullover',
    cues: 'Isolate the lats without curling biceps; stretch high and drive toward hips.',
  },
  'remo-pecho-apoyado': {
    name: 'Chest-supported incline dumbbell row',
    cues: 'Elbows at ~60 deg, retract shoulder blades with a 1s pause at the top.',
  },
  'remo-barra': {
    name: 'Barbell row',
    cues: 'Stable 45 deg torso, pull toward belly button/lower sternum without swinging.',
  },
  'remo-polea-gironda': {
    name: 'Seated cable row',
    cues: 'Protract on the stretch and squeeze shoulder blades at the end of each rep.',
  },
  'encogimientos-mancuernas': {
    name: 'Dumbbell shrugs',
    cues: 'Lift shoulders toward ears slightly back and hold for 1s.',
  },
  'encogimientos-barra': {
    name: 'Barbell shrugs',
    cues: 'Keep arms straight, avoid rolling shoulders; clean vertical motion.',
  },
  'hiperextensiones-45': {
    name: '45-degree back extensions',
    cues: 'Rise to a neutral spine line without hyperextending neck or lower back.',
  },
  'buenos-dias-barra': {
    name: 'Barbell good mornings',
    cues: 'Push hips straight back while keeping the spine fully braced.',
  },
  'press-militar-barra': {
    name: 'Barbell overhead press',
    cues: 'Glutes and abs tight, press vertically and tuck head through past the bar.',
  },
  'press-hombro-mancuernas': {
    name: 'Seated dumbbell shoulder press',
    cues: 'Keep elbows slightly forward (scapular plane) to protect the shoulders.',
  },
  'elevaciones-laterales-mancuernas': {
    name: 'Dumbbell lateral raises',
    cues: 'Raise out to the sides and slightly forward to shoulder height.',
  },
  'elevaciones-laterales-polea': {
    name: 'Cable lateral raises',
    cues: 'Set pulley at wrist height for maximum tension right from the bottom.',
  },
  'elevaciones-laterales-maquina': {
    name: 'Machine lateral raises',
    cues: 'Drive from the elbows while keeping upper traps relaxed.',
  },
  'face-pull-polea': {
    name: 'Cable rope face pull',
    cues: 'Pull toward the forehead while spreading the rope into external rotation.',
  },
  'peck-deck-inverso': {
    name: 'Reverse pec deck flyes',
    cues: 'Neutral grip, sweep wide without overly pinching shoulder blades together.',
  },
  'pajaros-mancuernas': {
    name: 'Bent-over dumbbell rear delt flyes',
    cues: 'Chest-supported or hinged, sweep outward thinking about reaching away.',
  },
  'rotacion-externa-polea': {
    name: 'Cable shoulder external rotation',
    cues: 'Pin elbow to side at 90 deg, slowly rotate the forearm outward.',
  },
  'push-up-plus-serrato': {
    name: 'Scapular protraction (Push-up plus / Serratus)',
    cues: 'With arms locked, push the floor away to spread shoulder blades fully.',
  },
  'curl-inclinado-mancuernas': {
    name: 'Incline dumbbell curl',
    cues: 'Bench at 45-60 deg, elbows pointing down for maximum long-head stretch.',
  },
  'curl-bayesiano-polea': {
    name: 'Bayesian cable curl',
    cues: 'Step forward from a low pulley keeping your elbow behind the torso.',
  },
  'curl-predicador-barra-z': {
    name: 'EZ-bar preacher curl',
    cues: 'Arms resting forward on the pad, control the lowering nearly to full extension.',
  },
  'curl-spider-mancuernas': {
    name: 'Dumbbell spider curl',
    cues: 'Chest supported on incline bench, arms hanging straight down in front.',
  },
  'curl-martillo-mancuernas': {
    name: 'Dumbbell hammer curl',
    cues: 'Neutral grip (thumbs up), curl smoothly without swinging.',
  },
  'curl-martillo-cuerda-polea': {
    name: 'Cable rope hammer curl',
    cues: 'Constant tension from a low pulley using a neutral grip.',
  },
  'extension-triceps-sobre-cabeza-polea': {
    name: 'Overhead cable triceps extension',
    cues: 'Elbows fixed high ahead/overhead, fully stretch behind the head.',
  },
  'press-frances-barra-z': {
    name: 'EZ-bar skull crushers',
    cues: 'Lower the bar behind the forehead allowing elbows to drift slightly back.',
  },
  'extension-katana-mancuerna': {
    name: 'Overhead dumbbell triceps extension',
    cues: 'Single-arm or two-hand variation, deep elbow flexion at the bottom.',
  },
  'extension-triceps-polea-alta': {
    name: 'Cable triceps pushdown',
    cues: 'Keep elbows pinned at your sides and lock out cleanly at the bottom.',
  },
  'press-banca-agarre-cerrado': {
    name: 'Close-grip bench press',
    cues: 'Hands shoulder-width apart, tuck elbows close to the torso on descent.',
  },
  'curl-muneca-mancuerna': {
    name: 'Dumbbell/barbell wrist curl',
    cues: 'Rest forearms on thighs or bench, unroll fingers at bottom and curl up.',
  },
  'paseo-granjero': {
    name: 'Farmer walk',
    cues: 'Walk tall with heavy load without letting shoulders round or drop.',
  },
  'extension-muneca-inversa': {
    name: 'Reverse dumbbell wrist extension',
    cues: 'Palms down, light weight and slow tempo to help prevent elbow tendinitis.',
  },
  'curl-invertido-barra': {
    name: 'Reverse EZ-bar / cable curl',
    cues: 'Pronated shoulder-width grip, keep wrists neutral without bending back.',
  },
  'sentadilla-barra': {
    name: 'Barbell back squat',
    cues: 'Track knees over toes, squat below parallel with a braced torso.',
  },
  'prensa-piernas': {
    name: 'Leg press',
    cues: 'Feet slightly lower on the sled for knee flexion without lifting the lower back.',
  },
  'sentadilla-bulgara-mancuernas': {
    name: 'Dumbbell Bulgarian split squat',
    cues: 'Stay upright to bias quads or hinge slightly forward for more glutes.',
  },
  'extension-cuadriceps-maquina': {
    name: 'Machine leg extension',
    cues: 'Hips pinned back, pause 1s at full extension and lower under control.',
  },
  'sissy-squat-asistida': {
    name: 'Assisted sissy squat',
    cues: 'Keep hips extended in a straight line with the torso while bending knees.',
  },
  'peso-muerto-rumano': {
    name: 'Barbell Romanian deadlift',
    cues: 'Soft knees, push hips back keeping the bar close until hamstring stretch.',
  },
  'peso-muerto-rumano-mancuernas': {
    name: 'Dumbbell Romanian deadlift',
    cues: 'Control a 3s eccentric without rounding the lower back.',
  },
  'curl-femoral-sentado': {
    name: 'Seated leg curl',
    cues: 'Hips flexed at ~90 deg for greater hamstring stretch.',
  },
  'curl-femoral-tumbado': {
    name: 'Lying leg curl',
    cues: 'Keep pelvis pressed into the pad and avoid arching the lower back.',
  },
  'curl-nordico-asistido': {
    name: 'Assisted Nordic hamstring curl',
    cues: 'Lower slowly resisting bodyweight as far as possible with hips extended.',
  },
  'hip-thrust-barra': {
    name: 'Barbell hip thrust',
    cues: 'Vertical shins at the top, chin tucked, 1s pause with posterior pelvic tilt.',
  },
  'patada-gluteo-polea': {
    name: 'Cable glute kickback',
    cues: 'Extend the hip straight back without rotating the pelvis.',
  },
  'abduccion-cadera-maquina': {
    name: 'Machine hip abduction',
    cues: 'Control the return without letting pads slam together.',
  },
  'abduccion-cadera-polea': {
    name: 'Cable hip abduction',
    cues: 'Sweep the leg out laterally while keeping the toes pointing neutral.',
  },
  'aductor-maquina': {
    name: 'Machine hip adduction',
    cues: 'Progressive stretch and controlled squeeze without bouncing.',
  },
  'plancha-copenhagen': {
    name: 'Copenhagen plank',
    cues: 'Top leg elevated on a bench; bend knee for a shorter lever if needed.',
  },
  'gemelo-pie-maquina': {
    name: 'Standing calf raise',
    cues: 'Knees nearly locked, pause 2s in the bottom stretch to remove bounce.',
  },
  'gemelo-en-prensa': {
    name: 'Leg press calf raise',
    cues: 'Balls of feet on the edge of the sled, drive smoothly through big toe.',
  },
  'soleo-sentado-maquina': {
    name: 'Seated calf raise machine',
    cues: 'Knees at 90 deg, full range with a brief pause in dorsiflexion.',
  },
  'soleo-sentado-mancuerna': {
    name: 'Seated dumbbell calf raise',
    cues: 'Toes on a plate or step with a dumbbell resting on the thighs.',
  },
  'elevacion-tibial-pared': {
    name: 'Wall tibialis raise',
    cues: 'Back against a wall, feet forward, pull toes up toward the shins.',
  },
  'tibial-mancuerna-banco': {
    name: 'Seated dumbbell tibialis raise',
    cues: 'Hold a light dumbbell between feet while seated on a bench.',
  },
  'crunch-polea-alta': {
    name: 'High cable crunch',
    cues: 'Flex the spine bringing ribs toward pelvis without pulling with the hips.',
  },
  'elevacion-piernas-colgado': {
    name: 'Hanging leg raise',
    cues: 'Curl the pelvis upward at the top to truly load the abs.',
  },
  'rueda-abdominal': {
    name: 'Ab wheel rollout',
    cues: 'Maintain posterior pelvic tilt; never let the lower back sag at extension.',
  },
  'dead-bug-controlado': {
    name: 'Controlled dead bug',
    cues: 'Keep lower back flat on the floor while extending opposite arm and leg.',
  },
  'press-pallof-polea': {
    name: 'Cable Pallof press',
    cues: 'Press handle straight out from the chest while resisting torso rotation.',
  },
  'woodchopper-polea': {
    name: 'Cable woodchopper',
    cues: 'Rotate through the torso while pivoting cleanly with the back hip.',
  },
};

export function getLocalizedLibraryExercise(
  item: Pick<ExerciseLibraryItemDTO, 'slug' | 'name' | 'cues'>,
  locale: AppLocale = 'es'
): { name: string; cues: string } {
  if (locale === 'en') {
    const en = EXERCISE_LIBRARY_EN[item.slug];
    if (en) return en;
  }
  return { name: item.name, cues: item.cues };
}
