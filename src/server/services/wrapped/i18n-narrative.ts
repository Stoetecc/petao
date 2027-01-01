import type {
  AnnualWrappedAthleticProfileDTO,
  AnnualWrappedAthleticTier,
  AnnualWrappedPayloadDTO,
} from '../../../shared/types.js';
import {
  ATHLETIC_PROFILE_PROMPT_VERSION,
  buildDeterministicHeadline,
  type DeterministicHeadlineInput,
} from './helpers.js';

export type WrappedLocale = 'es' | 'en';

export interface ArchetypeResolutionInput {
  isUnlocked: boolean;
  totalWorkouts: number;
  strengthSessions: number;
  climbingSessions: number;
  cardioSessions: number;
  cardioDistanceKm: number;
  cardioElevationGainM: number;
  h1Workouts: number;
  h2Workouts: number;
  completedRoutes: number;
  totalPrs: number;
  biggestE1RmDeltaPct: number;
  biggestE1RmConsolidated: boolean;
  bestWeeklyStreak: number;
  checkinDays: number;
  loggedDays: number;
  playbookLawsCount: number;
  year: number;
  locale: WrappedLocale;
}

export function resolveWrappedArchetype(
  input: ArchetypeResolutionInput
): { archetypeId: string; archetypeTitle: string; archetypeReason: string } {
  const {
    isUnlocked,
    totalWorkouts,
    strengthSessions,
    climbingSessions,
    cardioSessions,
    cardioDistanceKm,
    cardioElevationGainM,
    h1Workouts,
    h2Workouts,
    completedRoutes,
    totalPrs,
    biggestE1RmDeltaPct,
    biggestE1RmConsolidated,
    bestWeeklyStreak,
    checkinDays,
    loggedDays,
    playbookLawsCount,
    year,
    locale,
  } = input;
  const en = locale === 'en';

  if (!isUnlocked) {
    return {
      archetypeId: 'en_construccion',
      archetypeTitle: en ? 'Baseline in Progress' : 'Temporada en Construcción',
      archetypeReason: en
        ? 'Log a few more sessions or tracked days to unlock your full annual athletic profile.'
        : 'Registra unas sesiones o días más para desbloquear tu perfil atlético anual completo.',
    };
  }

  const strongDisciplines = [
    strengthSessions >= 6,
    climbingSessions >= 4,
    cardioSessions >= 6 || cardioDistanceKm >= 40,
  ].filter(Boolean).length;

  if (strongDisciplines >= 2) {
    const parts: string[] = [];
    if (strengthSessions >= 6) parts.push(en ? `${strengthSessions} strength` : `${strengthSessions} de fuerza`);
    if (climbingSessions >= 4) parts.push(en ? `${climbingSessions} climbing` : `${climbingSessions} de escalada`);
    if (cardioSessions >= 6 || cardioDistanceKm >= 40) {
      parts.push(
        cardioDistanceKm >= 40
          ? `${Math.round(cardioDistanceKm)} km ${en ? 'cardio/GPS' : 'cardio/GPS'}`
          : en
            ? `${cardioSessions} cardio`
            : `${cardioSessions} de cardio`
      );
    }
    return {
      archetypeId: 'hibrido_total',
      archetypeTitle: en ? 'Hybrid Athlete' : 'Atleta Híbrido',
      archetypeReason: en
        ? `Balanced multi-discipline season combining ${parts.join(', ')}.`
        : `Temporada multidisciplinar equilibrada combinando ${parts.join(', ')}.`,
    };
  }

  if (cardioElevationGainM >= 2500 && cardioSessions >= strengthSessions) {
    return {
      archetypeId: 'explorador_desnivel',
      archetypeTitle: en ? 'Elevation Explorer' : 'Explorador de Cumbres',
      archetypeReason: en
        ? `${Math.round(cardioElevationGainM)} m of climbing elevation across ${Math.round(cardioDistanceKm)} km.`
        : `${Math.round(cardioElevationGainM)} m de desnivel positivo acumulados en ${Math.round(cardioDistanceKm)} km.`,
    };
  }

  if (cardioSessions >= strengthSessions && cardioDistanceKm >= 60) {
    return {
      archetypeId: 'motor_fondo',
      archetypeTitle: en ? 'Endurance Engine' : 'Motor de Fondo',
      archetypeReason: en
        ? `${Math.round(cardioDistanceKm)} km logged across ${cardioSessions} cardio and GPS sessions.`
        : `${Math.round(cardioDistanceKm)} km registrados a lo largo de ${cardioSessions} sesiones de cardio y rutas GPS.`,
    };
  }

  if (climbingSessions >= strengthSessions && climbingSessions >= 6) {
    return {
      archetypeId: 'especialista_vertical',
      archetypeTitle: en ? 'Vertical Specialist' : 'Especialista Vertical',
      archetypeReason: en
        ? `${climbingSessions} wall sessions with ${completedRoutes} routes sent and technical focus.`
        : `${climbingSessions} sesiones en pared con ${completedRoutes} vías encadenadas y foco técnico.`,
    };
  }

  if (
    strengthSessions >= 20 &&
    ((biggestE1RmConsolidated && biggestE1RmDeltaPct >= 8) || totalPrs >= 15)
  ) {
    return {
      archetypeId: 'arquitecto_fuerza',
      archetypeTitle: en ? 'Strength Architect' : 'Arquitecto de Fuerza',
      archetypeReason: en
        ? `${strengthSessions} strength sessions and ${totalPrs} personal records consolidated in ${year}.`
        : `${strengthSessions} sesiones de fuerza y ${totalPrs} récords personales consolidados en ${year}.`,
    };
  }

  if (bestWeeklyStreak >= 8) {
    return {
      archetypeId: 'metronomo_constancia',
      archetypeTitle: en ? 'Consistency Metronome' : 'Metrónomo de Constancia',
      archetypeReason: en
        ? `${bestWeeklyStreak} consecutive weeks hitting your weekly training target.`
        : `${bestWeeklyStreak} semanas consecutivas cumpliendo tu objetivo de entrenamiento.`,
    };
  }

  if (totalWorkouts >= 14 && h1Workouts >= 2 && h2Workouts >= h1Workouts * 1.6) {
    return {
      archetypeId: 'remontada_semestral',
      archetypeTitle: en ? 'Second-Half Surge' : 'Aceleración de Segunda Mitad',
      archetypeReason: en
        ? `Strong momentum shift: ${h1Workouts} workouts in H1 vs ${h2Workouts} in H2.`
        : `Fuerte cambio de ritmo: ${h1Workouts} sesiones en el 1.er semestre frente a ${h2Workouts} en el 2.º.`,
    };
  }

  if ((checkinDays >= 90 || loggedDays >= 150) && playbookLawsCount > 0) {
    return {
      archetypeId: 'atleta_autorregulado',
      archetypeTitle: en ? 'Autoregulated Athlete' : 'Atleta Autorregulado',
      archetypeReason: en
        ? `Data-guided training backed by ${checkinDays} check-ins and ${playbookLawsCount} active Playbook laws.`
        : `Entrenamiento guiado por datos con ${checkinDays} check-ins y ${playbookLawsCount} leyes activas en el Playbook.`,
    };
  }

  return {
    archetypeId: 'base_solida',
    archetypeTitle: en ? 'Solid Athletic Base' : 'Base Atlética Sólida',
    archetypeReason: en
      ? `${totalWorkouts} sessions completed in ${year} building a sustainable habit.`
      : `${totalWorkouts} sesiones completadas en ${year} construyendo un hábito sostenible.`,
  };
}

export function buildLocalizedHeadline(
  input: DeterministicHeadlineInput,
  locale: WrappedLocale
): string {
  return buildDeterministicHeadline(input, locale);
}

export function buildCompassHighlights(input: {
  year: number;
  totalPrs: number;
  biggestE1RmGain: { name: string; deltaPct: number; isConsolidated?: boolean } | null;
  totalMinutes: number;
  neglectedGroup: { label: string; effectiveSets: number; protectedByDiscomfort?: boolean } | null;
  totalEffectiveMuscleSets: number;
  bestWeeklyStreak: number;
  avgHrvMs: number | null;
  totalSleepHours: number;
  healthModuleEnabled: boolean;
  weeklyGoal: number;
  cardioDistanceKm: number;
  locale: WrappedLocale;
}): string[] {
  const {
    year,
    totalPrs,
    biggestE1RmGain,
    totalMinutes,
    neglectedGroup,
    totalEffectiveMuscleSets,
    bestWeeklyStreak,
    avgHrvMs,
    totalSleepHours,
    healthModuleEnabled,
    weeklyGoal,
    cardioDistanceKm,
    locale,
  } = input;

  if (locale === 'en') {
    const first =
      totalPrs > 0
        ? `Consolidate the ${totalPrs} PRs earned${
            biggestE1RmGain && biggestE1RmGain.isConsolidated !== false
              ? `, led by +${biggestE1RmGain.deltaPct}% on ${biggestE1RmGain.name}`
              : ''
          }.`
        : cardioDistanceKm >= 50
          ? `Build on the ${Math.round(cardioDistanceKm)} km covered in cardio and GPS routes.`
          : `You accumulated ${Math.round(totalMinutes / 60)} hours of active training.`;
    const second =
      neglectedGroup && totalEffectiveMuscleSets > 0
        ? neglectedGroup.protectedByDiscomfort
          ? `Keep managing ${neglectedGroup.label} load carefully while discomfort history stays elevated.`
          : `${year + 1} balance target: allocate more weekly volume to ${neglectedGroup.label} (${neglectedGroup.effectiveSets} effective sets).`
        : `Aim to match or beat your ${bestWeeklyStreak}-week streak hitting your weekly goal.`;
    const third =
      avgHrvMs !== null
        ? `Recovery anchor: protect your ${avgHrvMs} ms average HRV baseline across ${totalSleepHours} h of tracked sleep.`
        : healthModuleEnabled
          ? `Keep logging sleep and daily check-ins to sharpen recovery decisions in ${year + 1}.`
          : `Sustain your weekly frequency (${weeklyGoal} days/week) and steady load progression in ${year + 1}.`;
    return [first, second, third];
  }

  const first =
    totalPrs > 0
      ? `Consolidar los ${totalPrs} récords logrados${
          biggestE1RmGain && biggestE1RmGain.isConsolidated !== false
            ? `, con foco en el +${biggestE1RmGain.deltaPct}% de ${biggestE1RmGain.name}`
            : ''
        }.`
      : cardioDistanceKm >= 50
        ? `Construir sobre los ${Math.round(cardioDistanceKm)} km acumulados en cardio y rutas GPS.`
        : `Acumulaste ${Math.round(totalMinutes / 60)} horas de entrenamiento activo.`;
  const second =
    neglectedGroup && totalEffectiveMuscleSets > 0
      ? neglectedGroup.protectedByDiscomfort
        ? `Seguir gestionando con cabeza la carga sobre ${neglectedGroup.label} por el historial de molestias registrado.`
        : `Objetivo de equilibrio ${year + 1}: dar más volumen semanal a ${neglectedGroup.label} (${neglectedGroup.effectiveSets} series efectivas).`
      : `Mantener o superar tu racha récord de ${bestWeeklyStreak} semanas cumpliendo objetivo.`;
  const third =
    avgHrvMs !== null
      ? `Ancla de recuperación: proteger tu base de HRV (${avgHrvMs} ms) y ${totalSleepHours} h de sueño registradas.`
      : healthModuleEnabled
        ? `Seguir registrando sueño y check-ins diarios para afinar la recuperación en ${year + 1}.`
        : `Sostener tu frecuencia semanal (${weeklyGoal} días/semana) y progresión de cargas en ${year + 1}.`;
  return [first, second, third];
}

export function buildPosterMeta(input: {
  year: number;
  isPreview: boolean;
  totalWorkouts: number;
  totalHours: number;
  strengthSessions: number;
  volumeTons: number;
  totalPrs: number;
  climbingSessions: number;
  completedRoutes: number;
  cardioSessions: number;
  cardioDistanceKm: number;
  cardioElevationGainM: number;
  totalSteps: number;
  totalSets: number;
  musicHasData: boolean;
  topArtistName: string | null;
  bestWeeklyStreak: number;
  archetypeTitle: string;
  locale: WrappedLocale;
}): AnnualWrappedPayloadDTO['poster'] {
  const en = input.locale === 'en';
  const stats: Array<{ label: string; value: string; accent: string }> = [
    { label: en ? 'Sessions' : 'Sesiones', value: String(input.totalWorkouts), accent: 'emerald' },
    { label: en ? 'Active hours' : 'Horas activas', value: `${input.totalHours} h`, accent: 'emerald' },
  ];

  // Tarjeta 3 adaptada al deporte predominante
  if (input.volumeTons > 0 && input.strengthSessions >= input.cardioSessions) {
    stats.push({ label: en ? 'Tonnage' : 'Tonelaje', value: `${input.volumeTons} t`, accent: 'orange' });
  } else if (input.cardioDistanceKm >= 10) {
    stats.push({
      label: en ? 'Cardio / GPS' : 'Cardio / GPS',
      value: `${Math.round(input.cardioDistanceKm)} km`,
      accent: 'teal',
    });
  } else {
    stats.push({
      label: en ? 'Effective sets' : 'Series efectivas',
      value: String(input.totalSets),
      accent: 'orange',
    });
  }

  // Tarjeta 4: PRs si existen, o desnivel/racha
  if (input.totalPrs > 0) {
    stats.push({ label: en ? 'Records (PR)' : 'Récords (PR)', value: String(input.totalPrs), accent: 'amber' });
  } else if (input.cardioElevationGainM >= 300) {
    stats.push({
      label: en ? 'Elevation +' : 'Desnivel +',
      value: `${Math.round(input.cardioElevationGainM)} m`,
      accent: 'teal',
    });
  } else {
    stats.push({
      label: en ? 'Best streak' : 'Mejor racha',
      value: en ? `${input.bestWeeklyStreak} wks` : `${input.bestWeeklyStreak} sem`,
      accent: 'amber',
    });
  }

  // Tarjeta 5: escalada, distancia cardio o pasos
  if (input.climbingSessions > 0 && input.completedRoutes > 0) {
    stats.push({
      label: en ? 'Routes sent' : 'Vías encadenadas',
      value: String(input.completedRoutes),
      accent: 'sky',
    });
  } else if (input.cardioDistanceKm >= 10 && stats[2]?.label !== (en ? 'Cardio / GPS' : 'Cardio / GPS')) {
    stats.push({
      label: en ? 'GPS distance' : 'Distancia GPS',
      value: `${Math.round(input.cardioDistanceKm)} km`,
      accent: 'teal',
    });
  } else if (input.totalSteps > 0) {
    stats.push({
      label: en ? 'Annual steps' : 'Pasos anuales',
      value: `${Math.round(input.totalSteps / 1000)}k`,
      accent: 'sky',
    });
  } else {
    stats.push({
      label: en ? 'Work sets' : 'Series totales',
      value: String(input.totalSets),
      accent: 'sky',
    });
  }

  // Tarjeta 6: artista top si hay Traza Music o mejor racha
  if (input.musicHasData && input.topArtistName) {
    stats.push({
      label: en ? 'Top artist' : 'Artista top',
      value: input.topArtistName,
      accent: 'violet',
    });
  } else {
    stats.push({
      label: en ? 'Best streak' : 'Mejor racha',
      value: en ? `${input.bestWeeklyStreak} wks` : `${input.bestWeeklyStreak} sem`,
      accent: 'violet',
    });
  }

  return {
    title: `PETAO WRAPPED ${input.year}`,
    subtitle: input.isPreview
      ? en
        ? `Preview ${input.year}`
        : `Avance ${input.year}`
      : en
        ? `Final recap ${input.year}`
        : `Resumen definitivo ${input.year}`,
    archetypeTitle: input.archetypeTitle,
    stats,
  };
}

export function buildDeterministicAthleticProfile(
  payload: AnnualWrappedPayloadDTO,
  locale: WrappedLocale = 'es'
): AnnualWrappedAthleticProfileDTO {
  const en = locale === 'en';
  const totalWorkouts = payload.overview.totalWorkouts;
  const tier: AnnualWrappedAthleticTier =
    totalWorkouts >= 150
      ? 'elite'
      : totalWorkouts >= 80
        ? 'avanzado'
        : totalWorkouts >= 30
          ? 'consolidado'
          : 'base';

  const disciplineTag =
    payload.overview.cardioSessions > 0 && payload.overview.strengthSessions > 0
      ? en
        ? 'Strength + Endurance'
        : 'Fuerza + Fondo'
      : payload.climbing.sessionsCount >= 4 && payload.overview.strengthSessions >= 6
        ? en
          ? 'Strength + Climbing'
          : 'Fuerza + Escalada'
        : payload.climbing.sessionsCount >= payload.overview.strengthSessions &&
            payload.climbing.sessionsCount >= 4
          ? en
            ? 'Indoor Climbing'
            : 'Escalada Indoor'
          : payload.overview.cardioSessions >= payload.overview.strengthSessions &&
              payload.overview.cardioSessions >= 4
            ? en
              ? 'Cardio & GPS'
              : 'Cardio y GPS'
            : en
              ? 'Strength Training'
              : 'Entrenamiento de Fuerza';

  const numLocale = en ? 'en-US' : 'es-ES';
  const signatureStrength = payload.strength.topExercise
    ? {
        title: payload.strength.topExercise.name,
        detail: en
          ? `${payload.strength.topExercise.setsCount} effective sets · ${payload.strength.topExercise.volumeKg.toLocaleString(numLocale)} kg lifted`
          : `${payload.strength.topExercise.setsCount} series efectivas · ${payload.strength.topExercise.volumeKg.toLocaleString(numLocale)} kg movidos`,
      }
    : payload.cardioRoutes?.longestRoute
      ? {
          title: payload.cardioRoutes.longestRoute.name,
          detail: en
            ? `${payload.cardioRoutes.longestRoute.distanceKm} km longest session`
            : `${payload.cardioRoutes.longestRoute.distanceKm} km en tu sesión más larga`,
        }
      : {
          title: en ? 'Weekly execution' : 'Ejecución semanal',
          detail: en
            ? `${payload.overview.totalWorkouts} sessions · ${payload.overview.totalHours} h total`
            : `${payload.overview.totalWorkouts} sesiones · ${payload.overview.totalHours} h acumuladas`,
        };

  let keyHabit = {
    title: en ? 'Consistency habit' : 'Hábito de constancia',
    detail: en
      ? `Best streak of ${payload.overview.bestWeeklyStreak} consecutive weeks on goal`
      : `Mejor racha de ${payload.overview.bestWeeklyStreak} semanas seguidas en objetivo`,
  };
  if (payload.overview.topRoutine) {
    keyHabit = {
      title: payload.overview.topRoutine.name,
      detail: en
        ? `Repeated ${payload.overview.topRoutine.count} times across ${payload.year}`
        : `Repetida ${payload.overview.topRoutine.count} veces a lo largo de ${payload.year}`,
    };
  } else if (payload.overview.favoriteWeekday && payload.overview.favoriteTimeSlot) {
    keyHabit = {
      title: payload.overview.favoriteWeekday,
      detail: payload.overview.favoriteTimeSlot,
    };
  }

  let competitiveEdge = {
    title: en ? 'Steady volume' : 'Volumen sostenido',
    detail: en
      ? `${payload.overview.activeDays} active days and ${payload.overview.totalHours} h of training.`
      : `${payload.overview.activeDays} días activos y ${payload.overview.totalHours} h de entrenamiento.`,
  };
  if (payload.strength.biggestE1RmGain && payload.strength.biggestE1RmGain.isConsolidated !== false) {
    competitiveEdge = {
      title: payload.strength.biggestE1RmGain.name,
      detail: en
        ? `+${payload.strength.biggestE1RmGain.deltaPct}% consolidated e1RM (${payload.strength.biggestE1RmGain.startE1RmKg} → ${payload.strength.biggestE1RmGain.endE1RmKg} kg).`
        : `+${payload.strength.biggestE1RmGain.deltaPct}% de e1RM consolidado (${payload.strength.biggestE1RmGain.startE1RmKg} → ${payload.strength.biggestE1RmGain.endE1RmKg} kg).`,
    };
  } else if ((payload.habitsAndBody.disciplinedLowEnergyWorkouts ?? 0) >= 3) {
    competitiveEdge = {
      title: en ? 'High-friction resilience' : 'Constancia en días duros',
      detail: en
        ? `${payload.habitsAndBody.disciplinedLowEnergyWorkouts} sessions completed on low-energy or high-stress days.`
        : `${payload.habitsAndBody.disciplinedLowEnergyWorkouts} sesiones completadas en días de baja energía o estrés alto.`,
    };
  } else if (payload.health.avgHrvMs !== null) {
    competitiveEdge = {
      title: en ? 'Autonomic foundation' : 'Base autonómica',
      detail: en
        ? `Average HRV of ${payload.health.avgHrvMs} ms across ${payload.health.loggedDays} tracked days.`
        : `HRV media de ${payload.health.avgHrvMs} ms en ${payload.health.loggedDays} días registrados.`,
    };
  }

  let blindSpot = {
    title: en ? 'More context needed' : 'Falta contexto anual',
    detail: en
      ? 'Keep logging check-ins and sessions to pinpoint your main limiting factor.'
      : 'Sigue registrando check-ins y sesiones para detectar tu principal factor limitante.',
  };
  if (payload.anatomy.neglectedGroup && payload.anatomy.totalEffectiveSets > 0) {
    if (payload.anatomy.neglectedGroup.protectedByDiscomfort) {
      blindSpot = {
        title: en
          ? `${payload.anatomy.neglectedGroup.label} (managed)`
          : `${payload.anatomy.neglectedGroup.label} (carga cuidada)`,
        detail: en
          ? `Lower volume (${payload.anatomy.neglectedGroup.effectiveSets} sets) aligns with reported discomfort in that chain.`
          : `Menor volumen (${payload.anatomy.neglectedGroup.effectiveSets} series) coherente con las molestias registradas en esa zona.`,
      };
    } else {
      blindSpot = {
        title: en
          ? `Low ${payload.anatomy.neglectedGroup.label} share`
          : `Bajo foco en ${payload.anatomy.neglectedGroup.label}`,
        detail: en
          ? `Only ${payload.anatomy.neglectedGroup.effectiveSets} effective sets logged across ${payload.year}.`
          : `Solo ${payload.anatomy.neglectedGroup.effectiveSets} series efectivas registradas en todo ${payload.year}.`,
      };
    }
  } else if (payload.habitsAndBody.topDiscomfort) {
    blindSpot = {
      title: en
        ? `Watch ${payload.habitsAndBody.topDiscomfort.label}`
        : `Vigilar ${payload.habitsAndBody.topDiscomfort.label}`,
      detail: en
        ? `Reported on ${payload.habitsAndBody.topDiscomfort.daysCount} check-in days.`
        : `Molestia reportada en ${payload.habitsAndBody.topDiscomfort.daysCount} días de check-in.`,
    };
  }

  const seasonChronicle = en
    ? `In ${payload.year}, you logged ${payload.overview.totalWorkouts} sessions (${payload.overview.totalHours} h across ${payload.overview.activeDays} active days)${payload.strength.volumeTons > 0 ? `, lifting ${payload.strength.volumeTons} t` : ''}${payload.climbing.completedRoutes > 0 ? ` and sending ${payload.climbing.completedRoutes} climbing routes` : ''}${payload.cardioRoutes && payload.cardioRoutes.totalDistanceKm > 0 ? ` with ${payload.cardioRoutes.totalDistanceKm} km of cardio/GPS work` : ''}.\n\nYour peak rhythm arrived in ${payload.overview.peakMonth?.monthLabel ?? payload.year} with a best streak of ${payload.overview.bestWeeklyStreak} consecutive weeks hitting your goal.`
    : `En ${payload.year} completaste ${payload.overview.totalWorkouts} sesiones (${payload.overview.totalHours} h en ${payload.overview.activeDays} días activos)${payload.strength.volumeTons > 0 ? `, moviendo ${payload.strength.volumeTons} t` : ''}${payload.climbing.completedRoutes > 0 ? ` y encadenando ${payload.climbing.completedRoutes} vías de escalada` : ''}${payload.cardioRoutes && payload.cardioRoutes.totalDistanceKm > 0 ? ` junto a ${payload.cardioRoutes.totalDistanceKm} km de cardio y rutas GPS` : ''}.\n\nTu pico de volumen llegó en ${payload.overview.peakMonth?.monthLabel ?? payload.year}, sosteniendo una mejor racha de ${payload.overview.bestWeeklyStreak} semanas consecutivas cumpliendo objetivo.`;

  const auditParts: string[] = [];
  if (payload.anatomy.neglectedGroup && !payload.anatomy.neglectedGroup.protectedByDiscomfort) {
    auditParts.push(
      en
        ? `Volume distribution shows a clear skew: ${payload.anatomy.neglectedGroup.label} ended the year with only ${payload.anatomy.neglectedGroup.effectiveSets} effective sets.`
        : `El reparto de volumen muestra un sesgo claro: ${payload.anatomy.neglectedGroup.label} cerró el año con solo ${payload.anatomy.neglectedGroup.effectiveSets} series efectivas.`
    );
  }
  if (payload.health.medianBedtime && (payload.health.chronotypeLabel === 'Búho nocturno' || payload.health.chronotypeLabel === 'Night owl')) {
    auditParts.push(
      en
        ? `A median bedtime of ${payload.health.medianBedtime} leaves recovery margin on the table.`
        : `Una hora mediana de acostarte a las ${payload.health.medianBedtime} deja margen de recuperación sobre la mesa.`
    );
  } else if ((payload.strength.preWorkoutPct ?? 0) >= 40) {
    auditParts.push(
      en
        ? `${payload.strength.preWorkoutPct}% of sessions relied on pre-workout — worth auditing sleep hygiene before adding more stimulants.`
        : `El ${payload.strength.preWorkoutPct}% de las sesiones incluyeron pre-entreno: conviene revisar la base de sueño antes de depender de estimulantes.`
    );
  }
  if (auditParts.length === 0) {
    auditParts.push(
      en
        ? `Solid baseline across ${payload.overview.totalWorkouts} sessions. The next leap comes from tightening consistency in lower-volume months and tracking effort consistently.`
        : `Base sólida en ${payload.overview.totalWorkouts} sesiones. El siguiente salto está en blindar la constancia en los meses flojos y registrar el esfuerzo con regularidad.`
    );
  }

  return {
    promptVersion: ATHLETIC_PROFILE_PROMPT_VERSION,
    source: 'deterministic',
    model: null,
    tier,
    disciplineTag,
    title: payload.coach.archetypeTitle,
    motto:
      payload.strength.totalPrs > 0
        ? en
          ? `${payload.strength.totalPrs} records earned through disciplined progression.`
          : `${payload.strength.totalPrs} récords construidos a base de progresión real.`
        : en
          ? `${payload.overview.totalWorkouts} sessions stacking durable athletic capacity.`
          : `${payload.overview.totalWorkouts} sesiones construyendo capacidad atlética real.`,
    signatureStrength,
    keyHabit,
    competitiveEdge,
    blindSpot,
    seasonChronicle,
    honestAudit: auditParts.join('\n\n'),
  };
}
