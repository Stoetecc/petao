import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, real, blob, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  userAgent: text('user_agent'),
});

export const syncRuns = sqliteTable(
  'sync_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    provider: text('provider').notNull(),
    status: text('status').notNull(),
    processed: integer('processed').notNull().default(0),
    total: integer('total'),
    message: text('message').notNull().default(''),
    startedAt: integer('started_at').notNull(),
    finishedAt: integer('finished_at'),
  },
  (table) => [
    index('idx_sync_runs_provider_status_id').on(table.provider, table.status, table.id),
    index('idx_sync_runs_provider_id').on(table.provider, table.id),
  ]
);

export const fitnessExercises = sqliteTable(
  'fitness_exercises',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    normName: text('norm_name').notNull(),
    muscleGroup: text('muscle_group').notNull().default('other'),
    secondaryMusclesJson: text('secondary_muscles_json').notNull().default('[]'),
    primarySubgroupsJson: text('primary_subgroups_json').notNull().default('[]'),
    secondarySubgroupsJson: text('secondary_subgroups_json').notNull().default('[]'),
    equipment: text('equipment'),
    loadMode: text('load_mode').notNull().default('weight'),
    loadUnit: text('load_unit'),
    loadOptionsJson: text('load_options_json'),
    notes: text('notes'),
    archived: integer('archived').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_fitness_exercises_norm_name').on(table.normName),
    index('idx_fitness_exercises_group').on(table.muscleGroup, table.archived),
  ]
);

export const fitnessRoutines = sqliteTable('fitness_routines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  description: text('description'),
  color: text('color').notNull().default('#10b981'),
  sortOrder: integer('sort_order').notNull().default(0),
  archived: integer('archived').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const fitnessRoutineItems = sqliteTable(
  'fitness_routine_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    routineId: integer('routine_id')
      .notNull()
      .references(() => fitnessRoutines.id, { onDelete: 'cascade' }),
    exerciseId: integer('exercise_id')
      .notNull()
      .references(() => fitnessExercises.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    targetSets: integer('target_sets').notNull().default(3),
    targetRepsMin: integer('target_reps_min').notNull().default(8),
    targetRepsMax: integer('target_reps_max'),
    notes: text('notes'),
  },
  (table) => [index('idx_fitness_routine_items_routine').on(table.routineId, table.sortOrder)]
);

export const fitnessWorkouts = sqliteTable(
  'fitness_workouts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    routineId: integer('routine_id').references(() => fitnessRoutines.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    dateIso: text('date_iso').notNull(),
    startedAt: integer('started_at').notNull(),
    finishedAt: integer('finished_at'),
    durationMinutes: integer('duration_minutes').notNull().default(0),
    notes: text('notes'),
    perceivedDifficulty: text('perceived_difficulty'),
    preWorkout: integer('pre_workout').notNull().default(0),
    isDeload: integer('is_deload').notNull().default(0),
    source: text('source').notNull().default('manual'),
    externalId: text('external_id'),
    clientRequestId: text('client_request_id'),
    linkedSource: text('linked_source'),
    linkedExternalId: text('linked_external_id'),
    exerciseType: text('exercise_type'),
    caloriesKcal: integer('calories_kcal'),
    avgHrBpm: integer('avg_hr_bpm'),
    distanceMeters: real('distance_meters'),
    paceSecPerKm: integer('pace_sec_per_km'),
    elevationGainMeters: real('elevation_gain_meters'),
    steps: integer('steps'),
    activeZoneMinutes: integer('active_zone_minutes'),
    hasGps: integer('has_gps'),
    gpsImported: integer('gps_imported').notNull().default(0),
    routePlaceLabel: text('route_place_label'),
    deviceName: text('device_name'),
    maxHrBpm: integer('max_hr_bpm'),
    cadenceAvgSpm: integer('cadence_avg_spm'),
    hrZoneLightSec: integer('hr_zone_light_sec'),
    hrZoneModerateSec: integer('hr_zone_moderate_sec'),
    hrZoneVigorousSec: integer('hr_zone_vigorous_sec'),
    hrZonePeakSec: integer('hr_zone_peak_sec'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_fitness_workouts_date').on(table.dateIso, table.startedAt),
    index('idx_fitness_workouts_routine').on(table.routineId),
    uniqueIndex('idx_fitness_workouts_source_ext').on(table.source, table.externalId),
    uniqueIndex('idx_fitness_workouts_linked_ext').on(table.linkedSource, table.linkedExternalId),
    uniqueIndex('idx_fitness_workouts_client_req').on(table.clientRequestId),
  ]
);

export const fitnessWorkoutTelemetry = sqliteTable('fitness_workout_telemetry', {
  workoutId: integer('workout_id')
    .primaryKey()
    .references(() => fitnessWorkouts.id, { onDelete: 'cascade' }),
  externalId: text('external_id'),
  hasGpsTrack: integer('has_gps_track').notNull().default(0),
  gpsScopeMissing: integer('gps_scope_missing').notNull().default(0),
  placeLabel: text('place_label'),
  bboxJson: text('bbox_json'),
  summaryJson: text('summary_json').notNull().default('{}'),
  splitsJson: text('splits_json').notNull().default('[]'),
  seriesJson: text('series_json').notNull().default('[]'),
  fetchedAt: integer('fetched_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const fitnessWorkoutSets = sqliteTable(
  'fitness_workout_sets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    workoutId: integer('workout_id')
      .notNull()
      .references(() => fitnessWorkouts.id, { onDelete: 'cascade' }),
    exerciseId: integer('exercise_id')
      .notNull()
      .references(() => fitnessExercises.id, { onDelete: 'cascade' }),
    equipment: text('equipment'),
    setNumber: integer('set_number').notNull().default(1),
    setType: text('set_type').notNull().default('normal'),
    weightKg: real('weight_kg').notNull().default(0),
    loadLabel: text('load_label'),
    reps: real('reps').notNull().default(0),
    rir: real('rir'),
    isCompleted: integer('is_completed').notNull().default(1),
    isPr: integer('is_pr').notNull().default(0),
    completedAt: integer('completed_at'),
    blockNote: text('block_note'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_fitness_sets_workout').on(table.workoutId, table.id),
    index('idx_fitness_sets_exercise').on(table.exerciseId, table.workoutId),
    index('idx_fitness_sets_ex_equip').on(table.exerciseId, table.equipment, table.workoutId),
  ]
);

export const fitnessClimbingRoutes = sqliteTable(
  'fitness_climbing_routes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    workoutId: integer('workout_id')
      .notNull()
      .references(() => fitnessWorkouts.id, { onDelete: 'cascade' }),
    routeNumber: integer('route_number').notNull().default(1),
    colorsJson: text('colors_json').notNull().default('[]'),
    manualGrade: text('manual_grade'),
    gradeScore: real('grade_score').notNull().default(0),
    attempts: integer('attempts').notNull().default(1),
    isCompleted: integer('is_completed').notNull().default(1),
    isPr: integer('is_pr').notNull().default(0),
    completedAt: integer('completed_at'),
    notes: text('notes'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_fitness_climbing_routes_workout').on(table.workoutId, table.routeNumber, table.id),
  ]
);

export const bodyMetrics = sqliteTable(
  'body_metrics',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    dateIso: text('date_iso').notNull(),
    measuredAt: integer('measured_at').notNull(),
    source: text('source').notNull().default('manual'),
    weightKg: real('weight_kg'),
    bodyFatPct: real('body_fat_pct'),
    muscleMassKg: real('muscle_mass_kg'),
    waistCm: real('waist_cm'),
    chestCm: real('chest_cm'),
    hipCm: real('hip_cm'),
    armCm: real('arm_cm'),
    thighCm: real('thigh_cm'),
    notes: text('notes'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_body_metrics_date_source').on(table.dateIso, table.source),
  ]
);

export const healthDailyLogs = sqliteTable(
  'health_daily_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    dateIso: text('date_iso').notNull(),
    steps: integer('steps'),
    distanceMeters: real('distance_meters'),
    activeCaloriesKcal: integer('active_calories_kcal'),
    totalCaloriesKcal: integer('total_calories_kcal'),
    activeMinutes: integer('active_minutes'),
    sleepMinutes: integer('sleep_minutes'),
    sleepDeepMinutes: integer('sleep_deep_minutes'),
    sleepRemMinutes: integer('sleep_rem_minutes'),
    sleepLightMinutes: integer('sleep_light_minutes'),
    sleepAwakeMinutes: integer('sleep_awake_minutes'),
    sleepStartAt: text('sleep_start_at'),
    sleepEndAt: text('sleep_end_at'),
    sleepSessions: integer('sleep_sessions'),
    restingHrBpm: integer('resting_hr_bpm'),
    hrvMs: real('hrv_ms'),
    spo2AvgPct: real('spo2_avg_pct'),
    respiratoryRateBrpm: real('respiratory_rate_brpm'),
    skinTempDeviationC: real('skin_temp_deviation_c'),
    source: text('source').notNull().default('google_health'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [uniqueIndex('idx_health_daily_logs_date').on(table.dateIso)]
);

export const coachRuns = sqliteTable(
  'coach_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind').notNull().default('report'),
    edition: text('edition').notNull().default('final'),
    period: text('period').notNull(),
    rangeStart: text('range_start').notNull(),
    rangeEnd: text('range_end').notNull(),
    scope: text('scope').notNull().default('overview'),
    strategy: text('strategy').notNull(),
    model: text('model'),
    modelsJson: text('models_json').notNull(),
    status: text('status').notNull(),
    inputHash: text('input_hash'),
    inputJson: text('input_json'),
    outputJson: text('output_json'),
    stepsJson: text('steps_json'),
    traceJson: text('trace_json'),
    verificationJson: text('verification_json'),
    metricsJson: text('metrics_json'),
    isPrimary: integer('is_primary').notNull().default(1),
    rating: integer('rating'),
    ratingNote: text('rating_note'),
    externalText: text('external_text'),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_coach_runs_period_range_scope').on(table.period, table.rangeStart, table.scope),
    index('idx_coach_runs_status_primary_created').on(table.status, table.isPrimary, table.createdAt),
    index('idx_coach_runs_kind_scope_status').on(
      table.kind,
      table.scope,
      table.status,
      table.rangeStart,
      table.id
    ),
    uniqueIndex('idx_coach_runs_scope_key')
      .on(table.period, table.rangeStart, table.scope, table.strategy, table.isPrimary)
      .where(sql`${table.isPrimary} = 1`),
  ]
);

export const coachHypotheses = sqliteTable(
  'coach_hypotheses',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    text: text('text').notNull(),
    metricsJson: text('metrics_json').notNull(),
    status: text('status').notNull().default('open'),
    createdRunId: integer('created_run_id').notNull(),
    lastRunId: integer('last_run_id'),
    evidence: text('evidence'),
    title: text('title'),
    domain: text('domain'),
    ruleJson: text('rule_json'),
    evalJson: text('eval_json'),
    source: text('source').notNull().default('agent'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_coach_hypotheses_status').on(table.status)]
);

export const coachPlaybook = sqliteTable(
  'coach_playbook',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    slug: text('slug').notNull(),
    domain: text('domain').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    ruleJson: text('rule_json'),
    statsJson: text('stats_json'),
    recentEvalJson: text('recent_eval_json'),
    confidence: text('confidence').notNull().default('media'),
    status: text('status').notNull().default('active'),
    hypothesisId: integer('hypothesis_id'),
    driftNote: text('drift_note'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_coach_playbook_slug').on(table.slug),
    index('idx_coach_playbook_status').on(table.status),
  ]
);

export const coachEmbeddings = sqliteTable(
  'coach_embeddings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    docKey: text('doc_key').notNull(),
    docType: text('doc_type').notNull(),
    dateIso: text('date_iso').notNull(),
    title: text('title').notNull(),
    contentText: text('content_text').notNull(),
    metadataJson: text('metadata_json').notNull().default('{}'),
    embeddingBlob: blob('embedding_blob', { mode: 'buffer' }).notNull(),
    model: text('model').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_coach_embeddings_doc_key').on(table.docKey),
    index('idx_coach_embeddings_type_date').on(table.docType, table.dateIso),
  ]
);

export const coachChatThreads = sqliteTable('coach_chat_threads', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  contextPeriod: text('context_period'),
  contextRangeStart: text('context_range_start'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const coachChatMessages = sqliteTable(
  'coach_chat_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    threadId: integer('thread_id')
      .notNull()
      .references(() => coachChatThreads.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull(),
    toolCallsJson: text('tool_calls_json').notNull().default('[]'),
    evidenceRefsJson: text('evidence_refs_json').notNull().default('[]'),
    evidenceItemsJson: text('evidence_items_json'),
    model: text('model'),
    ms: integer('ms'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_coach_chat_messages_thread').on(table.threadId, table.id)]
);

export const musicWindowCache = sqliteTable(
  'music_window_cache',
  {
    cacheKey: text('cache_key').primaryKey(),
    kind: text('kind').notNull(),
    fromTs: integer('from_ts').notNull(),
    toTs: integer('to_ts').notNull(),
    payloadJson: text('payload_json').notNull(),
    fetchedAt: integer('fetched_at').notNull(),
  },
  (table) => [index('idx_music_window_cache_kind_fetched').on(table.kind, table.fetchedAt)]
);

export const annualWrappedSnapshots = sqliteTable('annual_wrapped_snapshots', {
  year: integer('year').primaryKey(),
  status: text('status').notNull().default('ready'),
  isPreview: integer('is_preview').notNull().default(0),
  payloadJson: text('payload_json').notNull(),
  narrativeJson: text('narrative_json'),
  localesCacheJson: text('locales_cache_json'),
  generatedAt: integer('generated_at').notNull(),
  notifiedAt: integer('notified_at'),
  updatedAt: integer('updated_at').notNull(),
});

export const dailyTagDefinitions = sqliteTable('daily_tag_definitions', {
  slug: text('slug').primaryKey(),
  label: text('label').notNull(),
  category: text('category').notNull().default('custom'),
  color: text('color').notNull().default('zinc'),
  isBuiltin: integer('is_builtin').notNull().default(0),
  archived: integer('archived').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(100),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const dailyCheckins = sqliteTable('daily_checkins', {
  dateIso: text('date_iso').primaryKey(),
  energyScore: integer('energy_score'),
  stressScore: integer('stress_score'),
  tagsJson: text('tags_json').notNull().default('[]'),
  discomfortsJson: text('discomforts_json').notNull().default('{}'),
  notes: text('notes'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const hevyExerciseTemplates = sqliteTable('hevy_exercise_templates', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  type: text('type').notNull(),
  primaryMuscleGroup: text('primary_muscle_group').notNull(),
  secondaryMusclesJson: text('secondary_muscles_json').notNull().default('[]'),
  equipment: text('equipment').notNull().default('other'),
  isCustom: integer('is_custom').notNull().default(0),
  thumbnailUrl: text('thumbnail_url'),
  updatedAt: integer('updated_at').notNull(),
});

export const hevyExerciseMappings = sqliteTable(
  'hevy_exercise_mappings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    exerciseId: integer('exercise_id')
      .notNull()
      .references(() => fitnessExercises.id, { onDelete: 'cascade' }),
    equipmentKey: text('equipment_key').notNull().default(''),
    hevyTemplateId: text('hevy_template_id').notNull(),
    mappingSource: text('mapping_source').notNull().default('manual'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_hevy_exercise_mappings_ex_eq').on(table.exerciseId, table.equipmentKey),
  ]
);

export const hevyWorkoutSyncs = sqliteTable(
  'hevy_workout_syncs',
  {
    workoutId: integer('workout_id')
      .primaryKey()
      .references(() => fitnessWorkouts.id, { onDelete: 'cascade' }),
    hevyWorkoutId: text('hevy_workout_id'),
    status: text('status').notNull(),
    unmappedJson: text('unmapped_json').notNull().default('[]'),
    lastError: text('last_error'),
    payloadHash: text('payload_hash'),
    obsessionTrackKey: text('obsession_track_key'),
    obsessionLabel: text('obsession_label'),
    syncedAt: integer('synced_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_hevy_workout_syncs_status').on(table.status)]
);

export const hevyRoutineSyncs = sqliteTable('hevy_routine_syncs', {
  routineId: integer('routine_id')
    .primaryKey()
    .references(() => fitnessRoutines.id, { onDelete: 'cascade' }),
  hevyRoutineId: text('hevy_routine_id').notNull(),
  hevyFolderId: integer('hevy_folder_id'),
  syncedAt: integer('synced_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const liveWorkoutState = sqliteTable('live_workout_state', {
  id: integer('id').primaryKey(),
  clientRequestId: text('client_request_id'),
  revision: integer('revision').notNull().default(0),
  draftJson: text('draft_json'),
  updatedAt: integer('updated_at').notNull(),
  updatedBy: text('updated_by').notNull().default('web'),
});
