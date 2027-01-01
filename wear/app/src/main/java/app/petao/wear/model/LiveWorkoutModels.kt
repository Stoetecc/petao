package app.petao.wear.model

import kotlinx.serialization.Serializable

@Serializable
data class DraftSetRow(
    val uid: String,
    val setType: String = "normal",
    val weightInput: String = "",
    val loadLabel: String? = null,
    val repsInput: String = "",
    val rirInput: String = "",
    val isCompleted: Boolean = false,
    val completedAt: Long? = null,
    val dirtyByUser: Boolean = false,
    val updatedAtMs: Long? = null
)

@Serializable
data class DraftSuggestedTarget(
    val recommendedWeightKg: Double? = null,
    val recommendedReps: Double? = null,
    val recommendedRir: Double? = null,
    val progressionAction: String = "hold",
    val rationale: String = "",
    val lastEquipment: String? = null
)

@Serializable
data class DraftExerciseBlock(
    val uid: String? = null,
    val exerciseId: Int,
    val equipment: String? = null,
    val targetHint: String? = null,
    val defaultReps: Double? = null,
    val routineItemNotes: String? = null,
    val blockNote: String? = null,
    val suggestedTarget: DraftSuggestedTarget? = null,
    val sets: List<DraftSetRow> = emptyList(),
    val updatedAtMs: Long? = null
)

@Serializable
data class DraftClimbingRoute(
    val uid: String,
    val colors: List<String> = emptyList(),
    val manualGradeInput: String = "",
    val attempts: Int = 1,
    val isCompleted: Boolean = true,
    val completedAt: Long? = null,
    val notes: String = "",
    val updatedAtMs: Long? = null
)

@Serializable
data class DraftClimbingPlan(
    val progressionAction: String = "hold",
    val recommendedMinRoutes: Int = 6,
    val recommendedMaxRoutes: Int = 12,
    val warmupColors: List<String> = emptyList(),
    val workingColors: List<String> = emptyList(),
    val projectColors: List<String> = emptyList(),
    val recommendedMaxAttempts: Int = 4,
    val climbingMusclesFreshnessPct: Double = 80.0,
    val targetSummary: String = "",
    val guidance: String = ""
)

@Serializable
data class DraftTacticalBriefingAdvice(
    val headline: String = "",
    val strategySummary: String = "",
    val warnings: List<String> = emptyList(),
    val adjustments: List<String> = emptyList()
)

@Serializable
data class DraftTacticalBriefing(
    val trafficLight: String = "green",
    val trafficReason: String = "",
    val llmAdvice: DraftTacticalBriefingAdvice? = null
)

@Serializable
data class ActiveWorkoutDraft(
    val clientRequestId: String? = null,
    val sessionKind: String = "strength",
    val editingWorkoutId: Int? = null,
    val routineId: Int? = null,
    val name: String = "",
    val dateIso: String = "",
    val startedAt: Long = 0L,
    val frozenFinishedAt: Long? = null,
    val frozenDurationMinutes: Int? = null,
    val manualDurationInput: String? = null,
    val notes: String = "",
    val perceivedDifficulty: String? = null,
    val alreadySyncedToHevy: Boolean = false,
    val preWorkout: Boolean = false,
    val isDeload: Boolean? = null,
    val recordItemTimestamps: Boolean = true,
    val restAlertSec: Int? = null,
    val blocks: List<DraftExerciseBlock> = emptyList(),
    val climbingRoutes: List<DraftClimbingRoute> = emptyList(),
    val climbingPlan: DraftClimbingPlan? = null,
    val tacticalBriefing: DraftTacticalBriefing? = null,
    val metaUpdatedAtMs: Long? = null,
    val structureUpdatedAtMs: Long? = null,
    val deletedItemUids: List<String>? = null
)

@Serializable
data class ExercisePreviousSet(
    val setNumber: Int = 1,
    val setType: String = "normal",
    val weightKg: Double = 0.0,
    val loadLabel: String? = null,
    val reps: Double = 0.0,
    val rir: Double? = null
)

@Serializable
data class ExercisePreviousMark(
    val workoutId: Int = 0,
    val workoutName: String = "",
    val dateIso: String = "",
    val sets: List<ExercisePreviousSet> = emptyList(),
    val lastBlockNote: String? = null
)

@Serializable
data class ExerciseEquipmentStats(
    val equipment: String,
    val workoutCount: Int = 0,
    val bestWeightKg: Double? = null,
    val best1RmKg: Double? = null,
    val previousSession: ExercisePreviousMark? = null
)

@Serializable
data class LiveExerciseLite(
    val id: Int,
    val name: String,
    val muscleGroup: String = "other",
    val equipment: String? = null,
    val loadMode: String = "weight",
    val loadUnit: String? = null,
    val loadOptions: List<String> = emptyList(),
    val notes: String? = null,
    val best1RmKg: Double? = null,
    val previousSession: ExercisePreviousMark? = null,
    val byEquipment: List<ExerciseEquipmentStats> = emptyList()
)

@Serializable
data class LiveWorkoutStateResponse(
    val revision: Int = 0,
    val updatedAt: Long = 0L,
    val updatedBy: String = "web",
    val unchanged: Boolean = false,
    val draft: ActiveWorkoutDraft? = null,
    val exercises: List<LiveExerciseLite> = emptyList()
)

@Serializable
data class PutLiveWorkoutRequest(
    val baseRevision: Int = 0,
    val source: String = "wear",
    val forceReplace: Boolean = false,
    val expectedClientRequestId: String? = null,
    val draft: ActiveWorkoutDraft? = null
)

@Serializable
data class StartLiveWorkoutRequest(
    val sessionKind: String = "strength",
    val routineId: Int? = null,
    val source: String = "wear"
)

@Serializable
data class FinishLiveWorkoutRequest(
    val source: String = "wear",
    val perceivedDifficulty: String? = null,
    val draft: ActiveWorkoutDraft? = null
)

@Serializable
data class RoutineItemSummary(
    val id: Int = 0,
    val exerciseId: Int,
    val exerciseName: String = "",
    val equipment: String? = null,
    val loadMode: String = "weight",
    val loadUnit: String? = null,
    val loadOptions: List<String> = emptyList(),
    val targetSets: Int = 3,
    val targetRepsMin: Int = 8,
    val targetRepsMax: Int? = null,
    val notes: String? = null,
    val previousSession: ExercisePreviousMark? = null
)

@Serializable
data class RoutineSummary(
    val id: Int,
    val name: String,
    val color: String = "#10b981",
    val items: List<RoutineItemSummary> = emptyList(),
    val lastPerformedDateIso: String? = null
)

@Serializable
data class RoutinesListResponse(
    val items: List<RoutineSummary> = emptyList()
)

@Serializable
data class WearPairRequest(
    val code: String
)

@Serializable
data class WearPairResponse(
    val ok: Boolean = false,
    val token: String = "",
    val appVersion: String = "",
    val timeZone: String = "Europe/Madrid"
)

@Serializable
data class PendingFinishItem(
    val id: String,
    val draft: ActiveWorkoutDraft,
    val perceivedDifficulty: String? = null,
    val queuedAtSec: Long
)

@Serializable
data class PersistedAppState(
    val serverUrl: String = "",
    val apiToken: String = "",
    val timeZone: String = "Europe/Madrid",
    val restAlertSec: Int = 120,
    val baseRevision: Int = 0,
    val localDraft: ActiveWorkoutDraft? = null,
    val cachedExercises: List<LiveExerciseLite> = emptyList(),
    val cachedRoutines: List<RoutineSummary> = emptyList(),
    val dirtyPendingSync: Boolean = false,
    val forceReplacePending: Boolean = false,
    val pendingClearClientRequestId: String? = null,
    val pendingFinishQueue: List<PendingFinishItem> = emptyList()
)

data class ClimbingLevelDef(
    val id: String,
    val colorEs: String,
    val levelEs: String,
    val gradeRange: String,
    val hex: Long,
    val colorEn: String = colorEs,
    val levelEn: String = levelEs
) {
    fun colorName(isEnglish: Boolean): String = if (isEnglish) colorEn else colorEs
    fun levelName(isEnglish: Boolean): String = if (isEnglish) levelEn else levelEs
}

object NaturalClimbLevels {
    val ALL: List<ClimbingLevelDef> = listOf(
        ClimbingLevelDef("blue", "Azul", "Start", "IV-V", 0xFF0EA5E9, "Blue", "Start"),
        ClimbingLevelDef("green", "Verde", "Inic.", "V-6A", 0xFF10B981, "Green", "Beg."),
        ClimbingLevelDef("orange", "Naranja", "Básico", "V+-6A+", 0xFFF97316, "Orange", "Basic"),
        ClimbingLevelDef("yellow", "Amarillo", "Medio", "6A+-6B+", 0xFFEAB308, "Yellow", "Interm."),
        ClimbingLevelDef("purple", "Morado", "Avanz.", "6B-6C+", 0xFFA855F7, "Purple", "Adv."),
        ClimbingLevelDef("red", "Rojo", "Perf.", "6C-7A+", 0xFFEF4444, "Red", "Perf."),
        ClimbingLevelDef("black", "Negro", "Comp.", "7A+↑", 0xFF3F3F46, "Black", "Comp.")
    )

    val BY_ID: Map<String, ClimbingLevelDef> = ALL.associateBy { it.id }

    val MANUAL_GRADES: List<String> = listOf(
        "IV", "IV+", "V", "V+",
        "6A", "6A+", "6B", "6B+", "6C", "6C+",
        "7A", "7A+", "7B", "7B+", "7C", "7C+",
        "V0", "V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8", "V9", "V10"
    )
}

object EquipmentLabels {
    val ORDER: List<Pair<String, String>> = listOf(
        "barbell" to "Barra",
        "dumbbell" to "Mancuerna",
        "machine" to "Máquina",
        "cable" to "Polea",
        "bodyweight" to "Corporal",
        "kettlebell" to "Kettlebell",
        "band" to "Banda",
        "cardio" to "Cardio",
        "other" to "Otro"
    )

    val ORDER_EN: List<Pair<String, String>> = listOf(
        "barbell" to "Barbell",
        "dumbbell" to "Dumbbell",
        "machine" to "Machine",
        "cable" to "Cable",
        "bodyweight" to "Bodyweight",
        "kettlebell" to "Kettlebell",
        "band" to "Band",
        "cardio" to "Cardio",
        "other" to "Other"
    )

    fun order(isEnglish: Boolean): List<Pair<String, String>> = if (isEnglish) ORDER_EN else ORDER

    fun labelFor(equipment: String?, isEnglish: Boolean = false): String {
        if (equipment == null) return ""
        return order(isEnglish).firstOrNull { it.first == equipment }?.second ?: equipment
    }
}

object PerceivedDifficultyOptions {
    val ORDER: List<Pair<String, String>> = listOf(
        "easy" to "Fácil",
        "just_right" to "En su punto",
        "hard" to "Duro",
        "max_effort" to "Al límite"
    )

    val ORDER_EN: List<Pair<String, String>> = listOf(
        "easy" to "Easy",
        "just_right" to "Just right",
        "hard" to "Hard",
        "max_effort" to "Max effort"
    )

    fun order(isEnglish: Boolean): List<Pair<String, String>> = if (isEnglish) ORDER_EN else ORDER
}
