package app.petao.wear.model

import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

object WorkoutDomainLogic {

    val SET_TYPE_ORDER = listOf("normal", "warmup", "dropset", "failure")
    val RIR_CYCLE = listOf("", "0", "1", "2", "3", "4")
    val REST_ALERT_PRESETS = listOf(0, 60, 90, 120, 180, 240)

    private val dotFormat = DecimalFormat("0.##", DecimalFormatSymbols(Locale.US))

    fun isEnglishLocale(): Boolean = Locale.getDefault().language != "es"

    fun parseDecimal(raw: String): Double? {
        val cleaned = raw.replace(',', '.').trim()
        if (cleaned.isEmpty()) return null
        return cleaned.toDoubleOrNull()?.takeIf { it.isFinite() }
    }

    fun formatKg(value: Double): String {
        val rounded = round(value * 100.0) / 100.0
        return dotFormat.format(rounded)
    }

    fun formatReps(value: Double): String {
        val rounded = max(0.0, round(value * 2.0) / 2.0)
        return if (rounded % 1.0 == 0.0) {
            rounded.toInt().toString()
        } else {
            String.format(Locale.US, "%.1f", rounded)
        }
    }

    fun parseReps(raw: String): Double {
        val parsed = parseDecimal(raw) ?: 0.0
        return max(0.0, min(5000.0, round(parsed * 2.0) / 2.0))
    }

    fun hasHalfRep(raw: String): Boolean {
        val v = parseReps(raw)
        return v > 0.0 && v % 1.0 != 0.0
    }

    fun stepWeightInput(currentRaw: String, deltaKg: Double): String {
        val current = parseDecimal(currentRaw) ?: 0.0
        val next = max(0.0, min(2000.0, round((current + deltaKg) * 100.0) / 100.0))
        return formatKg(next)
    }

    fun stepRepsInput(currentRaw: String, deltaReps: Double): String {
        val current = parseReps(currentRaw)
        val next = max(0.0, min(5000.0, round((current + deltaReps) * 2.0) / 2.0))
        return formatReps(next)
    }

    fun toggleHalfRepInput(currentRaw: String): String {
        val current = parseReps(currentRaw)
        val next = if (current % 1.0 != 0.0) max(0.0, current - 0.5) else min(5000.0, current + 0.5)
        return formatReps(next)
    }

    fun nextSetType(current: String): String {
        val idx = SET_TYPE_ORDER.indexOf(current)
        return if (idx == -1) "normal" else SET_TYPE_ORDER[(idx + 1) % SET_TYPE_ORDER.size]
    }

    fun setTypeShort(setType: String, isEnglish: Boolean = false): String = when (setType) {
        "warmup" -> if (isEnglish) "W" else "C"
        "dropset" -> "D"
        "failure" -> "F"
        else -> ""
    }

    fun nextRir(current: String): String {
        val trimmed = current.trim()
        val idx = RIR_CYCLE.indexOf(trimmed)
        return if (idx == -1) "2" else RIR_CYCLE[(idx + 1) % RIR_CYCLE.size]
    }

    fun nextRestAlertPreset(currentSec: Int): Int {
        val idx = REST_ALERT_PRESETS.indexOf(currentSec)
        return if (idx == -1) 120 else REST_ALERT_PRESETS[(idx + 1) % REST_ALERT_PRESETS.size]
    }

    data class RestTimerDisplay(
        val text: String,
        val isOverdue: Boolean
    )

    fun formatDuration(totalSeconds: Long): String {
        val s = max(0L, totalSeconds)
        val m = s / 60L
        val rem = s % 60L
        return String.format(Locale.US, "%d:%02d", m, rem)
    }

    fun formatRestAlertPreset(restAlertSec: Int, isEnglish: Boolean = false): String {
        return if (restAlertSec > 0) {
            if (isEnglish) "Alert ${restAlertSec}s" else "Aviso ${restAlertSec}s"
        } else {
            if (isEnglish) "Alert Off" else "Aviso Off"
        }
    }

    fun formatRestTimerDisplay(elapsedSec: Long, restAlertSec: Int): RestTimerDisplay {
        val safeElapsed = max(0L, elapsedSec)
        return if (restAlertSec > 0) {
            val remaining = restAlertSec.toLong() - safeElapsed
            if (remaining > 0L) {
                RestTimerDisplay(text = formatDuration(remaining), isOverdue = false)
            } else {
                RestTimerDisplay(text = "+${formatDuration(-remaining)}", isOverdue = true)
            }
        } else {
            RestTimerDisplay(text = formatDuration(safeElapsed), isOverdue = false)
        }
    }

    fun effectiveStepperWeight(row: DraftSetRow, prevSet: ExercisePreviousSet?): String {
        return row.weightInput.ifBlank { prevSet?.let { formatKg(it.weightKg) } ?: "0" }
    }

    fun effectiveStepperReps(
        row: DraftSetRow,
        prevSet: ExercisePreviousSet?,
        defaultReps: Double?
    ): String {
        return row.repsInput.ifBlank {
            when {
                prevSet != null && prevSet.reps > 0.0 -> formatReps(prevSet.reps)
                defaultReps != null && defaultReps > 0.0 -> formatReps(defaultReps)
                else -> "8"
            }
        }
    }

    fun computeDefaultReps(minReps: Int, maxReps: Int?): Double {
        val min = max(1, minReps)
        return if (maxReps == null) {
            min.toDouble()
        } else {
            val maxVal = max(1, maxReps)
            // Usamos floor(x + 0.5) para igualar exactamente Math.round() de JS en empates .5
            max(1.0, floor((min + maxVal) / 2.0 + 0.5))
        }
    }

    fun copyableWeightForSet(
        sets: List<DraftSetRow>,
        setIndex: Int,
        prevSet: ExercisePreviousSet?,
        loadMode: String = "weight"
    ): Double? {
        if (loadMode !in setOf("weight", "assisted", "custom_number")) return null
        if (prevSet != null) return null
        val target = sets.getOrNull(setIndex) ?: return null
        if (target.weightInput.trim().isNotEmpty()) return null
        for (i in setIndex - 1 downTo 0) {
            val w = parseDecimal(sets[i].weightInput)
            if (w != null && (w > 0.0 || (loadMode == "assisted" && w >= 0.0))) return w
        }
        return null
    }

    fun completeSetWithAutoFill(
        row: DraftSetRow,
        nextCompleted: Boolean,
        loadMode: String,
        defaultLoadLabel: String?,
        copyableWeight: Double?,
        prevSet: ExercisePreviousSet?,
        defaultReps: Double?,
        nowSec: Long,
        nowMs: Long
    ): DraftSetRow {
        val supportsNumericWeight = loadMode in setOf("weight", "assisted", "custom_number")
        val autoWeight = if (nextCompleted && supportsNumericWeight && row.weightInput.trim().isEmpty()) {
            when {
                copyableWeight != null -> formatKg(copyableWeight)
                prevSet != null && (prevSet.weightKg > 0.0 || (loadMode == "assisted" && prevSet.weightKg >= 0.0)) ->
                    formatKg(prevSet.weightKg)
                else -> row.weightInput
            }
        } else {
            row.weightInput
        }
        val autoLabel = if (nextCompleted && loadMode == "options" && row.loadLabel == null) {
            defaultLoadLabel
        } else {
            row.loadLabel
        }
        val autoReps = if (nextCompleted && row.repsInput.trim().isEmpty()) {
            when {
                prevSet != null && prevSet.reps > 0.0 -> formatReps(prevSet.reps)
                defaultReps != null && defaultReps > 0.0 -> formatReps(defaultReps)
                else -> "8"
            }
        } else {
            row.repsInput
        }
        return row.copy(
            isCompleted = nextCompleted,
            completedAt = if (nextCompleted) nowSec else null,
            weightInput = autoWeight,
            loadLabel = autoLabel,
            repsInput = autoReps,
            dirtyByUser = true,
            updatedAtMs = nowMs
        )
    }

    fun findAnchorCompletedAt(draft: ActiveWorkoutDraft?): Long? {
        if (draft == null || !draft.recordItemTimestamps) return null
        return if (draft.sessionKind == "indoor_climbing") {
            draft.climbingRoutes
                .filter { it.isCompleted && (it.completedAt ?: 0L) > 0L }
                .maxOfOrNull { it.completedAt ?: 0L }
        } else {
            draft.blocks
                .flatMap { it.sets }
                .filter { it.isCompleted && (it.completedAt ?: 0L) > 0L }
                .maxOfOrNull { it.completedAt ?: 0L }
        }
    }

    fun countDirtyUncheckedSets(draft: ActiveWorkoutDraft): Int {
        val hasCompleted = draft.blocks.any { b -> b.sets.any { it.isCompleted && parseReps(it.repsInput) > 0.0 } }
        if (!hasCompleted) return 0
        var count = 0
        for (b in draft.blocks) {
            for (s in b.sets) {
                if (!s.isCompleted && s.dirtyByUser && parseReps(s.repsInput) > 0.0) {
                    count++
                }
            }
        }
        return count
    }

    fun climbingRoleForColor(plan: DraftClimbingPlan?, colorId: String, isEnglish: Boolean = false): String? {
        if (plan == null) return null
        return when {
            plan.projectColors.contains(colorId) -> if (isEnglish) "Proj." else "Proy."
            plan.workingColors.contains(colorId) -> if (isEnglish) "Block" else "Bloque"
            plan.warmupColors.contains(colorId) -> if (isEnglish) "Warm." else "Cal."
            else -> null
        }
    }

    fun formatClimbingRouteTitle(route: DraftClimbingRoute, isEnglish: Boolean = false): String {
        val colorNames = route.colors.mapNotNull { NaturalClimbLevels.BY_ID[it]?.colorName(isEnglish) }
        val grade = route.manualGradeInput.trim().uppercase()
        return when {
            colorNames.isNotEmpty() && grade.isNotEmpty() -> "${colorNames.joinToString("/")} · $grade"
            grade.isNotEmpty() -> grade
            colorNames.size == 1 -> {
                val def = NaturalClimbLevels.BY_ID[route.colors.first()]
                "${def?.colorName(isEnglish) ?: route.colors.first()} (${def?.gradeRange ?: ""})"
            }
            colorNames.isNotEmpty() -> colorNames.joinToString(" / ")
            else -> if (isEnglish) "No grade" else "Sin grado"
        }
    }

    fun mergeDrafts(server: ActiveWorkoutDraft?, local: ActiveWorkoutDraft?): ActiveWorkoutDraft? {
        if (local == null) return null
        if (server == null ||
            server.clientRequestId.isNullOrBlank() ||
            local.clientRequestId.isNullOrBlank() ||
            server.clientRequestId != local.clientRequestId ||
            server.sessionKind != local.sessionKind
        ) {
            return local
        }

        val deletedList = ((server.deletedItemUids ?: emptyList()) + (local.deletedItemUids ?: emptyList()))
            .filter { it.isNotEmpty() }
            .distinct()
            .takeLast(200)
        val deletedSet = deletedList.toSet()

        val srvMetaTs = server.metaUpdatedAtMs ?: 0L
        val locMetaTs = local.metaUpdatedAtMs ?: 0L
        val localMetaNewer = locMetaTs >= srvMetaTs
        val metaWinner = if (localMetaNewer) local else server

        val srvStructTs = server.structureUpdatedAtMs ?: server.metaUpdatedAtMs ?: 0L
        val locStructTs = local.structureUpdatedAtMs ?: local.metaUpdatedAtMs ?: 0L
        val localStructNewer = locStructTs >= srvStructTs

        fun isDeletedBlock(b: DraftExerciseBlock): Boolean = !b.uid.isNullOrEmpty() && b.uid in deletedSet
        val primaryBlocks = (if (localStructNewer) local.blocks else server.blocks).filterNot(::isDeletedBlock)
        val secondaryBlocks = (if (localStructNewer) server.blocks else local.blocks).filterNot(::isDeletedBlock)
        val usedSecondaryBlocks = mutableSetOf<Int>()
        val mergedBlocks = primaryBlocks.mapIndexed { idx, primBlock ->
            val matchIdx = if (!primBlock.uid.isNullOrEmpty()) {
                secondaryBlocks.indices.firstOrNull { si ->
                    si !in usedSecondaryBlocks && secondaryBlocks[si].uid == primBlock.uid
                } ?: secondaryBlocks.indices.firstOrNull { si ->
                    si !in usedSecondaryBlocks && secondaryBlocks[si].uid == null && secondaryBlocks[si].exerciseId == primBlock.exerciseId
                } ?: -1
            } else if (
                idx < secondaryBlocks.size &&
                idx !in usedSecondaryBlocks &&
                secondaryBlocks[idx].uid == null &&
                secondaryBlocks[idx].exerciseId == primBlock.exerciseId
            ) {
                idx
            } else {
                secondaryBlocks.indices.firstOrNull { si ->
                    si !in usedSecondaryBlocks && secondaryBlocks[si].uid == null && secondaryBlocks[si].exerciseId == primBlock.exerciseId
                } ?: secondaryBlocks.indices.firstOrNull { si ->
                    si !in usedSecondaryBlocks && secondaryBlocks[si].exerciseId == primBlock.exerciseId
                } ?: -1
            }
            if (matchIdx == -1) {
                primBlock.copy(sets = primBlock.sets.filterNot { it.uid in deletedSet })
            } else {
                usedSecondaryBlocks.add(matchIdx)
                val secBlock = secondaryBlocks[matchIdx]
                val srvBlock = if (localStructNewer) secBlock else primBlock
                val locBlock = if (localStructNewer) primBlock else secBlock
                val winner = if ((srvBlock.updatedAtMs ?: 0L) > (locBlock.updatedAtMs ?: 0L)) srvBlock else locBlock
                val loser = if (winner === srvBlock) locBlock else srvBlock
                val srvSetByUid = srvBlock.sets.filterNot { it.uid in deletedSet }.associateBy { it.uid }
                val seen = mutableSetOf<String>()
                val mergedSets = mutableListOf<DraftSetRow>()
                for (ls in locBlock.sets) {
                    if (ls.uid in deletedSet) continue
                    seen.add(ls.uid)
                    val ss = srvSetByUid[ls.uid]
                    mergedSets.add(if (ss != null && (ss.updatedAtMs ?: 0L) > (ls.updatedAtMs ?: 0L)) ss else ls)
                }
                for (ss in srvBlock.sets) {
                    if (ss.uid in deletedSet || ss.uid in seen) continue
                    mergedSets.add(ss)
                }
                winner.copy(
                    uid = winner.uid ?: loser.uid,
                    routineItemNotes = winner.routineItemNotes ?: loser.routineItemNotes,
                    blockNote = winner.blockNote ?: loser.blockNote,
                    suggestedTarget = winner.suggestedTarget ?: loser.suggestedTarget,
                    sets = mergedSets
                )
            }
        }.toMutableList()

        secondaryBlocks.forEachIndexed { idx, secBlock ->
            if (idx !in usedSecondaryBlocks && !isDeletedBlock(secBlock)) {
                val filtered = secBlock.sets.filterNot { it.uid in deletedSet }
                if (filtered.isNotEmpty()) {
                    mergedBlocks.add(secBlock.copy(sets = filtered))
                }
            }
        }

        val srvRoutesByUid = server.climbingRoutes.filterNot { it.uid in deletedSet }.associateBy { it.uid }
        val seenRoutes = mutableSetOf<String>()
        val mergedRoutes = mutableListOf<DraftClimbingRoute>()
        for (lr in local.climbingRoutes) {
            if (lr.uid in deletedSet) continue
            seenRoutes.add(lr.uid)
            val sr = srvRoutesByUid[lr.uid]
            mergedRoutes.add(if (sr != null && (sr.updatedAtMs ?: 0L) > (lr.updatedAtMs ?: 0L)) sr else lr)
        }
        for (sr in server.climbingRoutes) {
            if (sr.uid in deletedSet || sr.uid in seenRoutes) continue
            mergedRoutes.add(sr)
        }

        val validStartedAt = listOf(server.startedAt, local.startedAt).filter { it > 0L }
        val resolvedStartedAt = if (validStartedAt.isNotEmpty()) validStartedAt.min() else max(server.startedAt, local.startedAt)

        return metaWinner.copy(
            clientRequestId = local.clientRequestId,
            sessionKind = local.sessionKind,
            routineId = metaWinner.routineId ?: server.routineId ?: local.routineId,
            startedAt = resolvedStartedAt,
            climbingPlan = local.climbingPlan ?: server.climbingPlan,
            tacticalBriefing = local.tacticalBriefing ?: server.tacticalBriefing,
            restAlertSec = metaWinner.restAlertSec ?: local.restAlertSec ?: server.restAlertSec,
            blocks = mergedBlocks,
            climbingRoutes = mergedRoutes,
            deletedItemUids = deletedList.ifEmpty { null },
            metaUpdatedAtMs = max(srvMetaTs, locMetaTs).takeIf { it > 0L },
            structureUpdatedAtMs = max(srvStructTs, locStructTs).takeIf { it > 0L }
        )
    }

    fun formatTileSubtitle(draft: ActiveWorkoutDraft?, firstRoutineName: String?, isEnglish: Boolean = false): String {
        if (draft == null) {
            return if (!firstRoutineName.isNullOrBlank()) {
                firstRoutineName
            } else {
                if (isEnglish) "Ready to train" else "Listo para entrenar"
            }
        }
        return if (draft.sessionKind == "indoor_climbing") {
            val done = draft.climbingRoutes.count { it.isCompleted }
            if (isEnglish) "$done/${draft.climbingRoutes.size} routes" else "$done/${draft.climbingRoutes.size} vías"
        } else {
            val done = draft.blocks.sumOf { b -> b.sets.count { it.isCompleted } }
            val total = draft.blocks.sumOf { it.sets.size }
            if (isEnglish) "$done/$total sets" else "$done/$total series"
        }
    }

    fun formatSetShortSummary(set: DraftSetRow, loadMode: String, loadUnit: String?): String {
        val reps = parseReps(set.repsInput)
        val repsText = formatReps(reps)
        return when (loadMode) {
            "bodyweight" -> "${repsText}r"
            "options" -> "${set.loadLabel ?: "—"}×$repsText"
            "assisted" -> {
                val w = parseDecimal(set.weightInput) ?: 0.0
                if (abs(w) < 1e-6) "0×$repsText" else "-${formatKg(w)}×$repsText"
            }
            "custom_number" -> {
                val w = parseDecimal(set.weightInput) ?: 0.0
                if (w > 0.0) "${formatKg(w)}${if (!loadUnit.isNullOrBlank()) " $loadUnit" else ""}×$repsText" else "${repsText}r"
            }
            else -> {
                val w = parseDecimal(set.weightInput) ?: 0.0
                "${formatKg(w)}×$repsText"
            }
        }
    }
}
