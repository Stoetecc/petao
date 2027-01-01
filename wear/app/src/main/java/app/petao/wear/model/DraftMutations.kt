package app.petao.wear.model

import kotlin.math.roundToInt

object DraftMutations {
    fun buildOfflineStrengthDraft(
        routine: RoutineSummary,
        clientRequestId: String,
        dateIso: String,
        startedAtSec: Long,
        restAlertSec: Int,
        nowMs: Long,
        makeSetUid: () -> String,
        makeBlockUid: () -> String = { "blk_${java.util.UUID.randomUUID().toString().replace("-", "").take(10)}" },
        exerciseFallbackPrefix: String = "Ejercicio"
    ): Pair<ActiveWorkoutDraft, List<LiveExerciseLite>> {
        val blocks = routine.items.map { item ->
            val defaultReps = WorkoutDomainLogic.computeDefaultReps(item.targetRepsMin, item.targetRepsMax)
            val defaultLabel = if (item.loadMode == "options") item.loadOptions.firstOrNull() else null
            DraftExerciseBlock(
                uid = makeBlockUid(),
                exerciseId = item.exerciseId,
                equipment = item.equipment,
                targetHint = if (item.targetRepsMax != null) {
                    "${item.targetSets}×${item.targetRepsMin}-${item.targetRepsMax}"
                } else {
                    "${item.targetSets}×${item.targetRepsMin}"
                },
                defaultReps = defaultReps,
                routineItemNotes = item.notes,
                blockNote = "",
                sets = List(item.targetSets.coerceAtLeast(1)) {
                    DraftSetRow(
                        uid = makeSetUid(),
                        loadLabel = defaultLabel,
                        repsInput = WorkoutDomainLogic.formatReps(defaultReps),
                        updatedAtMs = nowMs
                    )
                },
                updatedAtMs = nowMs
            )
        }
        val offlineExercises = routine.items.map { item ->
            LiveExerciseLite(
                id = item.exerciseId,
                name = item.exerciseName.ifBlank { "$exerciseFallbackPrefix #${item.exerciseId}" },
                equipment = item.equipment,
                loadMode = item.loadMode,
                loadUnit = item.loadUnit,
                loadOptions = item.loadOptions,
                previousSession = item.previousSession
            )
        }
        val offlineDraft = ActiveWorkoutDraft(
            clientRequestId = clientRequestId,
            sessionKind = "strength",
            routineId = routine.id,
            name = routine.name,
            dateIso = dateIso,
            startedAt = startedAtSec,
            restAlertSec = restAlertSec,
            blocks = blocks,
            metaUpdatedAtMs = nowMs,
            structureUpdatedAtMs = nowMs
        )
        return offlineDraft to offlineExercises
    }

    fun buildOfflineClimbingDraft(
        clientRequestId: String,
        dateIso: String,
        startedAtSec: Long,
        restAlertSec: Int,
        nowMs: Long,
        defaultName: String = "Escalada indoor"
    ): ActiveWorkoutDraft {
        return ActiveWorkoutDraft(
            clientRequestId = clientRequestId,
            sessionKind = "indoor_climbing",
            name = defaultName,
            dateIso = dateIso,
            startedAt = startedAtSec,
            restAlertSec = restAlertSec,
            metaUpdatedAtMs = nowMs
        )
    }

    fun selectBlockEquipment(
        draft: ActiveWorkoutDraft,
        blockIndex: Int,
        equipment: String,
        nowMs: Long
    ): ActiveWorkoutDraft {
        val updatedBlocks = draft.blocks.mapIndexed { idx, block ->
            if (idx != blockIndex) block
            else block.copy(equipment = equipment, updatedAtMs = nowMs)
        }
        return draft.copy(blocks = updatedBlocks)
    }

    fun updateSet(
        draft: ActiveWorkoutDraft,
        blockIndex: Int,
        setIndex: Int,
        nowMs: Long,
        transform: (DraftSetRow) -> DraftSetRow
    ): ActiveWorkoutDraft {
        val blocks = draft.blocks.mapIndexed { bi, b ->
            if (bi != blockIndex) b
            else {
                val sets = b.sets.mapIndexed { si, s ->
                    if (si != setIndex) s else transform(s).copy(dirtyByUser = true, updatedAtMs = nowMs)
                }
                b.copy(sets = sets)
            }
        }
        return draft.copy(blocks = blocks)
    }

    fun addSetToBlock(
        draft: ActiveWorkoutDraft,
        blockIndex: Int,
        exercisesById: Map<Int, LiveExerciseLite>,
        newSetUid: String,
        nowMs: Long
    ): Pair<ActiveWorkoutDraft, Int> {
        var newIndex = 0
        val blocks = draft.blocks.mapIndexed { bi, b ->
            if (bi != blockIndex) b
            else {
                val ex = exercisesById[b.exerciseId]
                val defaultLabel = if (ex?.loadMode == "options") ex.loadOptions.firstOrNull() else null
                val newSet = DraftSetRow(
                    uid = newSetUid,
                    loadLabel = defaultLabel,
                    updatedAtMs = nowMs
                )
                newIndex = b.sets.size
                b.copy(sets = b.sets + newSet)
            }
        }
        return draft.copy(blocks = blocks) to newIndex
    }

    fun addClimbingRoute(
        draft: ActiveWorkoutDraft,
        routeUid: String,
        colorId: String?,
        manualGrade: String,
        completed: Boolean,
        nowSec: Long,
        nowMs: Long
    ): ActiveWorkoutDraft {
        val route = DraftClimbingRoute(
            uid = routeUid,
            colors = if (colorId != null) listOf(colorId) else emptyList(),
            manualGradeInput = manualGrade,
            attempts = 1,
            isCompleted = completed,
            completedAt = if (completed) nowSec else null,
            notes = "",
            updatedAtMs = nowMs
        )
        return draft.copy(climbingRoutes = draft.climbingRoutes + route)
    }

    fun preloadClimbingWarmups(
        draft: ActiveWorkoutDraft,
        warmupColors: List<String>,
        nowMs: Long,
        warmupNote: String = "Calentamiento",
        makeRouteUid: () -> String
    ): ActiveWorkoutDraft {
        val warmups = warmupColors.map { colorId ->
            DraftClimbingRoute(
                uid = makeRouteUid(),
                colors = listOf(colorId),
                attempts = 1,
                isCompleted = false,
                notes = warmupNote,
                updatedAtMs = nowMs
            )
        }
        return draft.copy(climbingRoutes = draft.climbingRoutes + warmups)
    }

    fun updateClimbingRoute(
        draft: ActiveWorkoutDraft,
        routeUid: String,
        nowMs: Long,
        transform: (DraftClimbingRoute) -> DraftClimbingRoute
    ): ActiveWorkoutDraft {
        return draft.copy(
            climbingRoutes = draft.climbingRoutes.map { r ->
                if (r.uid != routeUid) r else transform(r).copy(updatedAtMs = nowMs)
            }
        )
    }

    fun duplicateClimbingRoute(
        draft: ActiveWorkoutDraft,
        routeUid: String,
        newRouteUid: String,
        nowSec: Long,
        nowMs: Long
    ): ActiveWorkoutDraft {
        val src = draft.climbingRoutes.firstOrNull { it.uid == routeUid } ?: return draft
        val copy = src.copy(
            uid = newRouteUid,
            completedAt = if (src.isCompleted) nowSec else null,
            updatedAtMs = nowMs
        )
        return draft.copy(climbingRoutes = draft.climbingRoutes + copy)
    }

    fun deleteClimbingRoute(
        draft: ActiveWorkoutDraft,
        routeUid: String
    ): ActiveWorkoutDraft {
        val deleted = ((draft.deletedItemUids ?: emptyList()) + routeUid).distinct().takeLast(200)
        return draft.copy(
            climbingRoutes = draft.climbingRoutes.filterNot { it.uid == routeUid },
            deletedItemUids = deleted
        )
    }

    fun toggleSetCompletionAndFindNext(
        draft: ActiveWorkoutDraft,
        blockIndex: Int,
        setIndex: Int,
        cachedExercises: List<LiveExerciseLite>,
        nowSec: Long,
        nowMs: Long
    ): Pair<ActiveWorkoutDraft, Int?>? {
        val block = draft.blocks.getOrNull(blockIndex) ?: return null
        val row = block.sets.getOrNull(setIndex) ?: return null
        val ex = cachedExercises.firstOrNull { it.id == block.exerciseId }
        val loadMode = ex?.loadMode ?: "weight"
        val defaultLabel = if (loadMode == "options") ex?.loadOptions?.firstOrNull() else null
        val activeEquip = block.equipment ?: ex?.equipment
        val prevSession = activeEquip?.let { eq -> ex?.byEquipment?.firstOrNull { it.equipment == eq }?.previousSession }
            ?: ex?.previousSession
        val prevSet = prevSession?.sets?.getOrNull(setIndex)
        val copyable = if (loadMode in listOf("weight", "assisted", "custom_number")) {
            WorkoutDomainLogic.copyableWeightForSet(block.sets, setIndex, prevSet, loadMode)
        } else null

        val nextDone = !row.isCompleted
        val updatedDraft = updateSet(draft, blockIndex, setIndex, nowMs) { current ->
            WorkoutDomainLogic.completeSetWithAutoFill(
                row = current,
                nextCompleted = nextDone,
                loadMode = loadMode,
                defaultLoadLabel = defaultLabel,
                copyableWeight = copyable,
                prevSet = prevSet,
                defaultReps = block.defaultReps,
                nowSec = nowSec,
                nowMs = nowMs
            )
        }
        val nextPendingIdx = if (nextDone) {
            block.sets.indices.firstOrNull { idx -> idx > setIndex && !block.sets[idx].isCompleted }
        } else null
        return updatedDraft to nextPendingIdx
    }

    fun validateDraftForFinish(draft: ActiveWorkoutDraft, isEnglish: Boolean = false): String? {
        if (draft.sessionKind == "indoor_climbing") {
            if (draft.climbingRoutes.isEmpty()) {
                return if (isEnglish) "Add at least one route before saving" else "Añade al menos una vía antes de guardar"
            }
        } else {
            val hasValidSet = draft.blocks.any { b ->
                b.sets.any { WorkoutDomainLogic.parseReps(it.repsInput) > 0.0 || it.isCompleted }
            }
            if (!hasValidSet) {
                return if (isEnglish) "Add at least one valid set before saving" else "Añade al menos una serie válida antes de guardar"
            }
        }
        return null
    }

    fun finalizeDraftForSubmission(
        rawDraft: ActiveWorkoutDraft,
        perceivedDifficulty: String?,
        includeDirtyUnchecked: Boolean,
        nowSec: Long
    ): ActiveWorkoutDraft {
        val frozenDuration = (((nowSec - rawDraft.startedAt) / 60.0).roundToInt()).coerceIn(1, 1440)
        val stampedDraft = rawDraft.copy(
            frozenFinishedAt = nowSec,
            frozenDurationMinutes = frozenDuration
        )
        return if (includeDirtyUnchecked) {
            stampedDraft.copy(
                perceivedDifficulty = perceivedDifficulty,
                blocks = stampedDraft.blocks.map { b ->
                    b.copy(sets = b.sets.map { s ->
                        if (!s.isCompleted && s.dirtyByUser && WorkoutDomainLogic.parseReps(s.repsInput) > 0.0) {
                            s.copy(isCompleted = true, completedAt = s.completedAt ?: nowSec)
                        } else s
                    })
                }
            )
        } else {
            stampedDraft.copy(perceivedDifficulty = perceivedDifficulty)
        }
    }
}
