import type {
  ClimbingColorId,
} from './common.js';
import type {
  CardioActivitySubtype,
  CardioBestEffortDistanceId,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutPerceivedDifficulty,
} from './fitness.js';

export interface TrazaMusicStatusDTO {
  app: 'traza';
  totalScrobbles: number;
  latestScrobbleId: number | null;
  latestPlayedAt: number | null;
  totalTracks: number;
  ratedTracks: number;
  tracksWithFeatures: number;
  lastLastfmSyncAt: number | null;
  lastPlexSyncAt: number | null;
  serverTime: number;
}

export interface TrazaMusicTrackFeaturesDTO {
  bpm: number | null;
  beatStability: number | null;
  musicalKey: string | null;
  camelotCode: string | null;
  energy: number | null;
  valence: number | null;
  arousal: number | null;
  danceability: number | null;
  acousticness: number | null;
  instrumentalness: number | null;
  vocalPresence: number | null;
  loudnessLufs: number | null;
  dynamicRangeDb: number | null;
  isLive: boolean | null;
  mood: string | null;
  moods: string[];
  macroGenre: string | null;
  genres: string[];
  lyricTheme: string | null;
  durationMs: number | null;
  extra: Record<string, unknown> | null;
  modelVersion: string | null;
  analyzedAt: number | null;
  updatedAt: number;
}

export interface TrazaMusicWindowItemDTO {
  scrobbleId: number;
  startedAt: number;
  endedAt: number;
  rawEndedAt: number;
  durationMs: number;
  isEstimatedDuration: boolean;
  overlapSec: number;
  overlapRatio: number;
  offsetIntoTrackSec: number | null;
  track: {
    trackId: number | null;
    title: string;
    artistName: string;
    albumTitle: string | null;
    /** Estrellas Plex 0–5 (0 = sin valorar). */
    rating: number;
    /** Escuchas totales de Last.fm (Traza ≥ 0.3.0). Opcional: payloads cacheados antiguos no lo traen. */
    playCount?: number | null;
    durationMs: number;
    genres: string[];
    features: TrazaMusicTrackFeaturesDTO | null;
  };
}

export interface TrazaMusicWindowSummaryDTO {
  scrobbleCount: number;
  uniqueTracks: number;
  uniqueArtists: number;
  listeningSec: number;
  listeningCoverageRatio: number;
  firstStartedAt: number | null;
  lastEndedAt: number | null;
  silenceBeforeWindowEndSec: number | null;
  featuresCoverageRatio: number;
  weightedAcoustics: {
    avgBpm: number | null;
    minBpm: number | null;
    maxBpm: number | null;
    avgBeatStability: number | null;
    avgEnergy: number | null;
    avgValence: number | null;
    avgArousal: number | null;
    avgDanceability: number | null;
    avgLoudnessLufs: number | null;
    highEnergyShare: number | null;
    highArousalShare: number | null;
    calmShare: number | null;
    instrumentalShare: number | null;
  };
  dominantMood: string | null;
  dominantMacroGenre: string | null;
  topMoods: Array<{ mood: string; listeningSec: number; scrobbles: number }>;
  topMacroGenres: Array<{ macroGenre: string; listeningSec: number; scrobbles: number }>;
  topGenres: Array<{ genre: string; listeningSec: number; scrobbles: number }>;
  topLyricThemes: Array<{ lyricTheme: string; listeningSec: number; scrobbles: number }>;
  topArtists: Array<{ artistId: number | null; artistName: string; listeningSec: number; scrobbles: number }>;
  topTracks: Array<{
    trackId: number | null;
    title: string;
    artistName: string;
    rating: number;
    listeningSec: number;
    scrobbles: number;
    bpm: number | null;
    energy: number | null;
    mood: string | null;
  }>;
}

export interface TrazaMusicWindowMetaDTO {
  from: number;
  to: number;
  durationSec: number;
  isPointQuery: boolean;
}

export interface TrazaMusicWindowResultDTO {
  id: string;
  window: TrazaMusicWindowMetaDTO;
  items?: TrazaMusicWindowItemDTO[];
  summary?: TrazaMusicWindowSummaryDTO;
}

export interface WorkoutSoundtrackMomentDTO {
  kind: 'set' | 'route';
  targetId: number;
  label: string;
  isPr: boolean;
  completedAt: number;
  trackTitle: string;
  artistName: string;
  albumTitle: string | null;
  offsetIntoTrackSec: number | null;
  bpm: number | null;
  energy: number | null;
  mood: string | null;
  macroGenre: string | null;
  isExactTimestamp: true;
}

export interface WorkoutSoundtrackDTO {
  workoutId: number;
  configured: boolean;
  available: boolean;
  fromCache: boolean;
  sourceError?: string | null;
  window: TrazaMusicWindowMetaDTO;
  summary: TrazaMusicWindowSummaryDTO | null;
  items: TrazaMusicWindowItemDTO[];
  moments: WorkoutSoundtrackMomentDTO[];
}

export interface DailyMusicFeatures {
  dateIso: string;
  preSleepListeningMin: number | null;
  preSleepHasMusic: boolean;
  preSleepMusicBpm: number | null;
  preSleepMusicEnergy: number | null;
  preSleepMusicArousal: number | null;
  preSleepMusicLufs: number | null;
  preSleepCalmShare: number | null;
  preSleepSilenceBeforeMin: number | null;
  preSleepDominantMood: string | null;
  preSleepDominantMacroGenre: string | null;
  workoutMusicBpm: number | null;
  workoutMusicEnergy: number | null;
  workoutMusicCoverage: number | null;
  workoutDominantMood: string | null;
}

export interface AnnualWrappedListItemDTO {
  year: number;
  status: string;
  isPreview: boolean;
  generatedAt: number;
  notifiedAt: number | null;
}

export interface AnnualWrappedStatusDTO {
  currentYear: number;
  showNewYearBanner: boolean;
  bannerTargetYear: number | null;
  availableYears: number[];
  snapshots: AnnualWrappedListItemDTO[];
}

export interface AnnualWrappedNarrativeDTO {
  source: 'llm' | 'deterministic';
  headline: string;
  archetypeTitle: string;
  archetypeTagline: string;
  compassHighlights: string[];
  model?: string | null;
}

export type AnnualWrappedMovementPatternId = 'push' | 'pull' | 'knee' | 'hinge' | 'core';

export type AnnualWrappedAthleticTier = 'base' | 'consolidado' | 'avanzado' | 'elite';

export interface AnnualWrappedAthleticRadarDTO {
  consistency: number;
  strength: number;
  endurance: number;
  progression: number;
  recovery: number;
  versatility: number;
}

export interface AnnualWrappedAthleticPillarDTO {
  title: string;
  detail: string;
}

export interface AnnualWrappedAnecdotesDTO {
  laziestMonth: { month: string; workouts: number } | null;
  longestSession: { name: string; dateIso: string; minutes: number; preWorkout: boolean } | null;
  shortestSession: { name: string; dateIso: string; minutes: number } | null;
  prsList: string[];
  topExercises: Array<{ name: string; setsCount: number; volumeKg: number }>;
  fullMuscleMap: Array<{ label: string; effectiveSets: number }>;
  discomfortZones: Array<{ zoneId: string; label: string; daysCount: number }>;
  sleepExtremes: {
    shortestSleep: { dateIso: string; hours: number; bedtime: string | null } | null;
    latestBedtime: { dateIso: string; bedtime: string; sleepHours: number | null } | null;
    nightsUnder6h: number;
    worstHrvNight: {
      dateIso: string;
      hrvMs: number;
      sleepHours: number | null;
      restingHrBpm: number | null;
    } | null;
    bestHrvNight: AnnualWrappedPayloadDTO['health']['bestRecoveryNight'];
  };
  workoutNotes: Array<{ dateIso: string; workout: string; note: string }>;
  checkinNotes: Array<{ dateIso: string; energy: number | null; stress: number | null; note: string }>;
}

export interface AnnualWrappedAthleticProfileDTO {
  promptVersion?: number;
  source: 'llm' | 'deterministic';
  model?: string | null;
  tier: AnnualWrappedAthleticTier;
  disciplineTag: string;
  title: string;
  motto: string;
  signatureStrength: AnnualWrappedAthleticPillarDTO;
  keyHabit: AnnualWrappedAthleticPillarDTO;
  competitiveEdge: AnnualWrappedAthleticPillarDTO;
  blindSpot: AnnualWrappedAthleticPillarDTO;
  seasonChronicle: string;
  honestAudit: string;
}

export interface AnnualWrappedPayloadDTO {
  payloadVersion?: number;
  locale?: 'es' | 'en';
  year: number;
  isPreview: boolean;
  isUnlocked: boolean;
  unlockProgress: {
    workouts: number;
    targetWorkouts: number;
    trackedDays: number;
    targetTrackedDays: number;
  };
  frozenSettings?: {
    weeklyGoal: number;
    healthModuleEnabled: boolean;
  };
  generatedAt: number;
  overview: {
    totalWorkouts: number;
    strengthSessions: number;
    climbingSessions: number;
    cardioSessions: number;
    otherSessions: number;
    activeDays: number;
    totalMinutes: number;
    totalHours: number;
    strengthMinutes?: number;
    climbingMinutes?: number;
    cardioMinutes?: number;
    timeEquivalenceLabel?: string;
    bestWeeklyStreak: number;
    weeklyGoal: number;
    firstActiveMonth: number | null;
    favoriteWeekday: string | null;
    favoriteTimeSlot: string | null;
    peakMonth: { month?: number; monthLabel: string; workouts: number } | null;
    monthlyWorkouts?: Array<{ month: number; label: string; workouts: number }>;
    yearOverYear?: {
      prevYear: number;
      workoutsDelta: number;
      workoutsDeltaPct: number | null;
      volumeTonsDelta: number | null;
      totalHoursDelta: number;
      isYtdComparison?: boolean;
      cutoffMmDd?: string | null;
    } | null;
    topRoutine?: { name: string; count: number } | null;
    walkingSessions?: number;
    walkingKm?: number;
    perceivedDifficulty?: {
      totalLogged: number;
      dominant: { id: WorkoutPerceivedDifficulty; count: number; pct: number } | null;
      counts: Partial<Record<WorkoutPerceivedDifficulty, number>>;
    } | null;
  };
  strength: {
    totalVolumeKg: number;
    volumeTons: number;
    equivalenceLabel: string;
    totalSets: number;
    totalPrs: number;
    topExercise: { name: string; setsCount: number; volumeKg: number } | null;
    biggestE1RmGain: {
      name: string;
      startE1RmKg: number;
      endE1RmKg: number;
      deltaKg: number;
      deltaPct: number;
      sessionsCount?: number;
      isConsolidated?: boolean;
    } | null;
    avgRir?: number | null;
    failureOrDropSets?: number;
    preWorkoutSessions?: number;
    preWorkoutPct?: number | null;
    favoriteEquipment?: { id: string; label: string; setsCount: number } | null;
    avgWorkoutHrBpm?: number | null;
    totalWorkoutCaloriesKcal?: number;
  };
  anatomy: {
    totalEffectiveSets: number;
    sessionsWithSets?: number;
    totalStrengthSessions?: number;
    topGroups: Array<{
      group: MuscleGroup;
      label: string;
      hex: string;
      effectiveSets: number;
      pct: number;
    }>;
    movementPatterns?: Array<{
      id: AnnualWrappedMovementPatternId;
      label: string;
      effectiveSets: number;
      pct: number;
    }>;
    neglectedGroup: {
      group: MuscleGroup;
      label: string;
      effectiveSets: number;
      protectedByDiscomfort?: boolean;
    } | null;
    topSubgroups?: Array<{
      subgroup: MuscleSubgroup;
      label: string;
      group: MuscleGroup;
      effectiveSets: number;
    }>;
    neglectedEssentialSubgroup?: {
      subgroup: MuscleSubgroup;
      label: string;
      group: MuscleGroup;
      effectiveSets: number;
    } | null;
  };
  cardioRoutes?: {
    sessionsCount: number;
    gpsRoutesCount: number;
    totalDistanceKm: number;
    totalElevationGainM: number;
    subtypeBreakdown: Array<{
      subtype: CardioActivitySubtype;
      label: string;
      sessionsCount: number;
      distanceKm: number;
    }>;
    longestRoute: {
      name: string;
      dateIso: string;
      distanceKm: number;
      elevationGainM: number | null;
    } | null;
    bestEfforts: Array<{
      distanceId: CardioBestEffortDistanceId;
      label: string;
      durationSec: number;
      paceSecPerKm: number;
      dateIso: string;
      workoutName: string;
    }>;
    aerobicEfficiency: {
      subtypeLabel: string;
      avgMetersPerBeat: number;
      firstHalfAvg: number | null;
      secondHalfAvg: number | null;
      deltaPct: number | null;
      sampleCount: number;
    } | null;
  } | null;
  climbing: {
    sessionsCount: number;
    totalRoutes: number;
    completedRoutes: number;
    sendRatePct: number | null;
    flashCount: number;
    flashRatePct: number | null;
    totalAttempts: number;
    prCount: number;
    bestGradeLabel: string | null;
    verticalMetersEst: number;
    verticalEquivalence: string;
    colorBreakdown: Array<{
      colorId: ClimbingColorId;
      label: string;
      hex: string;
      count: number;
      completedCount: number;
    }>;
    nemesisRoute: { label: string; attempts: number; dateIso: string; isCompleted?: boolean } | null;
  };
  health: {
    loggedDays: number;
    totalSteps: number;
    totalKm: number;
    geoEquivalence: string;
    avgDailySteps: number | null;
    totalSleepHours: number;
    totalSleepDays: number;
    deepAndRemPct: number | null;
    avgHrvMs: number | null;
    avgRestingHrBpm: number | null;
    bestRecoveryNight: {
      dateIso: string;
      hrvMs: number;
      sleepMinutes: number | null;
      restingHrBpm: number | null;
    } | null;
    q1VsQ4: {
      q1Hrv: number | null;
      q4Hrv: number | null;
      q1Rhr: number | null;
      q4Rhr: number | null;
    };
    medianBedtime?: string | null;
    medianWakeTime?: string | null;
    chronotypeLabel?: string | null;
    deepSleepHours?: number;
    remSleepHours?: number;
    totalActiveCaloriesKcal?: number;
    totalActiveMinutes?: number;
    minRestingHrBpm?: number | null;
    avgSpo2Pct?: number | null;
    avgRespiratoryRate?: number | null;
  };
  habitsAndBody: {
    checkinDays: number;
    bestEnergyMonth: { monthLabel: string; avgEnergy: number } | null;
    topTags: Array<{ slug: string; label: string; count: number }>;
    topCorrelation: { label: string; rho: number; n: number; effectText?: string } | null;
    weightStartKg: number | null;
    weightEndKg: number | null;
    weightDeltaKg: number | null;
    weightMinEmaKg?: number | null;
    weightMaxEmaKg?: number | null;
    weightSpanDays?: number;
    bodyArcKind?: 'gain' | 'cut' | 'recomp_cycle' | 'stable' | 'insufficient_span' | null;
    avgEnergyScore?: number | null;
    avgStressScore?: number | null;
    checkinCalendar?: Array<{
      dateIso: string;
      energyScore: number | null;
      stressScore: number | null;
    }>;
    disciplinedLowEnergyWorkouts?: number;
    topDiscomfort?: { zoneId: string; label: string; daysCount: number } | null;
    bodyFatStartPct?: number | null;
    bodyFatEndPct?: number | null;
    bodyFatDeltaPct?: number | null;
    muscleMassStartKg?: number | null;
    muscleMassEndKg?: number | null;
    muscleMassDeltaKg?: number | null;
  };
  music: {
    configured: boolean;
    hasData: boolean;
    listeningWorkoutHours: number;
    workoutsWithMusic: number;
    silentWorkouts: number;
    monkModePct: number | null;
    avgWorkoutBpm: number | null;
    avgWorkoutEnergy: number | null;
    dominantMood: string | null;
    dominantMacroGenre: string | null;
    topTracks: Array<{
      title: string;
      artistName: string;
      scrobbles: number;
      listeningMin: number;
    }>;
    topArtists: Array<{
      artistName: string;
      scrobbles: number;
      listeningMin: number;
    }>;
    talismanTracks: Array<{
      title: string;
      artistName: string;
      hits: number;
      isExactTimestamp: boolean;
      sampleLabel: string;
    }>;
    bestHrvNightMusic: {
      avgBpm: number | null;
      avgEnergy: number | null;
      calmShare: number | null;
      dominantMood: string | null;
    } | null;
  };
  coach: {
    archetypeId: string;
    archetypeTitle: string;
    archetypeReason: string;
    playbookLaws: Array<{
      title: string;
      domain: string;
      summary: string;
      confidence: string;
    }>;
    narrative: AnnualWrappedNarrativeDTO;
    coachChatCount?: number;
    athleticRadar: AnnualWrappedAthleticRadarDTO;
    athleticProfile: AnnualWrappedAthleticProfileDTO;
    anecdotes?: AnnualWrappedAnecdotesDTO;
  };
  poster: {
    title: string;
    subtitle: string;
    archetypeTitle: string;
    stats: Array<{ label: string; value: string; accent: string }>;
  };
}

export interface AnnualWrappedResponseDTO {
  year: number;
  isPreview: boolean;
  generatedAt: number;
  notifiedAt: number | null;
  payload: AnnualWrappedPayloadDTO;
}

export type HevyWorkoutSyncStatus = 'synced' | 'pending_mapping' | 'syncing' | 'error';

export interface HevyUnmappedExerciseDTO {
  exerciseId: number;
  exerciseName: string;
  equipmentKey: string;
}

export interface HevyWorkoutSyncInfoDTO {
  status: HevyWorkoutSyncStatus;
  hevyWorkoutId: string | null;
  syncedAt: number | null;
  lastError: string | null;
  unmappedExercises: HevyUnmappedExerciseDTO[];
}

export interface HevyTemplateDTO {
  id: string;
  title: string;
  type: string;
  primaryMuscleGroup: string;
  secondaryMuscles: string[];
  equipment: string;
  isCustom: boolean;
  thumbnailUrl: string | null;
}

export interface HevyMappingSuggestionDTO {
  template: HevyTemplateDTO;
  score: number;
  reason: string;
}

export interface HevyMappingTargetDTO {
  exerciseId: number;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  primarySubgroups: MuscleSubgroup[];
  loadMode: ExerciseLoadMode;
  equipmentKey: ExerciseEquipment | '';
  effectiveEquipment: ExerciseEquipment | null;
  mappedTemplate: HevyTemplateDTO | null;
  mappingSource: 'manual' | 'custom_created' | null;
  suggestions: HevyMappingSuggestionDTO[];
  highConfidence: boolean;
  usedInWorkoutsCount: number;
}

export interface HevyStatusDTO {
  enabled: boolean;
  apiKeyConfigured: boolean;
  autoSyncWorkouts: boolean;
  account: {
    username: string;
    url: string;
    isPro: boolean;
  } | null;
  remoteWorkoutCount: number | null;
  templatesCount: number;
  mappedTargetsCount: number;
  totalTargetsCount: number;
  syncedWorkoutsCount: number;
  pendingMappingWorkoutsCount: number;
  errorWorkoutsCount: number;
  eligibleWorkoutsCount: number;
}

export interface HevyRoutineSyncResultDTO {
  folderId: number | null;
  total: number;
  synced: number;
  skippedUnmapped: number;
  errors: number;
  items: Array<{
    routineId: number;
    name: string;
    status: 'synced' | 'skipped_unmapped' | 'error';
    hevyRoutineId: string | null;
    missingExercises: string[];
    error: string | null;
  }>;
}
