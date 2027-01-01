package app.petao.wear

import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.DraftClimbingRoute
import app.petao.wear.model.DraftExerciseBlock
import app.petao.wear.model.DraftMutations
import app.petao.wear.model.DraftSetRow
import app.petao.wear.model.ExercisePreviousSet
import app.petao.wear.model.RoutineItemSummary
import app.petao.wear.model.RoutineSummary
import app.petao.wear.model.WorkoutDomainLogic
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkoutDomainLogicTest {

    @Test
    fun stepWeightAndRepsWorkAndClamp() {
        assertEquals("82.5", WorkoutDomainLogic.stepWeightInput("80", 2.5))
        assertEquals("82.5", WorkoutDomainLogic.stepWeightInput("80,0", 2.5))
        assertEquals("0", WorkoutDomainLogic.stepWeightInput("1", -2.5))
        assertEquals("90", WorkoutDomainLogic.stepWeightInput("80", 10.0))

        assertEquals("8.5", WorkoutDomainLogic.toggleHalfRepInput("8"))
        assertEquals("8", WorkoutDomainLogic.toggleHalfRepInput("8.5"))
        assertEquals("9", WorkoutDomainLogic.stepRepsInput("8", 1.0))
        assertEquals("0", WorkoutDomainLogic.stepRepsInput("0", -1.0))
    }

    @Test
    fun completeSetAutoFillsEmptyWeightAndReps() {
        val row = DraftSetRow(uid = "s2", weightInput = "", repsInput = "")
        val done = WorkoutDomainLogic.completeSetWithAutoFill(
            row = row,
            nextCompleted = true,
            loadMode = "weight",
            defaultLoadLabel = null,
            copyableWeight = 62.5,
            prevSet = null,
            defaultReps = 10.0,
            nowSec = 1766690000L,
            nowMs = 1766690000000L
        )
        assertTrue(done.isCompleted)
        assertEquals("62.5", done.weightInput)
        assertEquals("10", done.repsInput)
        assertEquals(1766690000L, done.completedAt)
    }

    @Test
    fun mergeDraftsCombinesConcurrentStrengthAndClimbingMutations() {
        val base = ActiveWorkoutDraft(
            clientRequestId = "wk_12345678",
            sessionKind = "strength",
            name = "Empuje",
            startedAt = 100L,
            blocks = listOf(
                DraftExerciseBlock(
                    exerciseId = 1,
                    equipment = "barbell",
                    blockNote = "",
                    updatedAtMs = 100L,
                    sets = listOf(
                        DraftSetRow(uid = "s1", weightInput = "70", repsInput = "8", updatedAtMs = 100L),
                        DraftSetRow(uid = "s2", weightInput = "70", repsInput = "8", updatedAtMs = 100L)
                    )
                )
            )
        )
        val server = base.copy(
            blocks = listOf(
                base.blocks.first().copy(
                    blockNote = "Agarre cerrado",
                    updatedAtMs = 500L,
                    sets = listOf(
                        base.blocks.first().sets[0],
                        base.blocks.first().sets[1].copy(weightInput = "75", updatedAtMs = 400L)
                    )
                )
            )
        )
        val local = base.copy(
            blocks = listOf(
                base.blocks.first().copy(
                    updatedAtMs = 200L,
                    sets = listOf(
                        base.blocks.first().sets[0].copy(isCompleted = true, weightInput = "80", updatedAtMs = 600L),
                        base.blocks.first().sets[1]
                    )
                )
            )
        )

        val merged = WorkoutDomainLogic.mergeDrafts(server, local)!!
        assertEquals("Agarre cerrado", merged.blocks.first().blockNote)
        assertEquals("80", merged.blocks.first().sets[0].weightInput)
        assertTrue(merged.blocks.first().sets[0].isCompleted)
        assertEquals("75", merged.blocks.first().sets[1].weightInput)

        // Climbing deletion
        val cServer = ActiveWorkoutDraft(
            clientRequestId = "wk_climb_1",
            sessionKind = "indoor_climbing",
            startedAt = 100L,
            climbingRoutes = listOf(
                DraftClimbingRoute(uid = "r1", colors = listOf("blue"), updatedAtMs = 100L),
                DraftClimbingRoute(uid = "r2", colors = listOf("yellow"), updatedAtMs = 200L)
            )
        )
        val cLocal = cServer.copy(
            climbingRoutes = listOf(cServer.climbingRoutes[1]),
            deletedItemUids = listOf("r1")
        )
        val cMerged = WorkoutDomainLogic.mergeDrafts(cServer, cLocal)!!
        assertEquals(listOf("r2"), cMerged.climbingRoutes.map { it.uid })
        assertNull(WorkoutDomainLogic.mergeDrafts(cServer, null))
    }

    @Test
    fun restAlertPresetCyclesFromDefault120() {
        assertEquals(180, WorkoutDomainLogic.nextRestAlertPreset(120))
        assertEquals(240, WorkoutDomainLogic.nextRestAlertPreset(180))
        assertEquals(0, WorkoutDomainLogic.nextRestAlertPreset(240))
        assertEquals(60, WorkoutDomainLogic.nextRestAlertPreset(0))
        assertEquals(90, WorkoutDomainLogic.nextRestAlertPreset(60))
        assertEquals(120, WorkoutDomainLogic.nextRestAlertPreset(90))
    }

    @Test
    fun mergeDraftsSyncsRestAlertSecAndFormatsTileSubtitle() {
        val server = ActiveWorkoutDraft(
            clientRequestId = "wk_rest_1",
            sessionKind = "strength",
            startedAt = 100L,
            restAlertSec = 90,
            metaUpdatedAtMs = 1000L,
            blocks = listOf(
                DraftExerciseBlock(
                    exerciseId = 1,
                    sets = listOf(
                        DraftSetRow(uid = "s1", isCompleted = true),
                        DraftSetRow(uid = "s2", isCompleted = false)
                    )
                )
            )
        )
        val localOlder = server.copy(restAlertSec = 180, metaUpdatedAtMs = 500L)
        assertEquals(90, WorkoutDomainLogic.mergeDrafts(server, localOlder)?.restAlertSec)

        val localNewer = server.copy(restAlertSec = 120, metaUpdatedAtMs = 2000L)
        assertEquals(120, WorkoutDomainLogic.mergeDrafts(server, localNewer)?.restAlertSec)

        assertEquals("1/2 series", WorkoutDomainLogic.formatTileSubtitle(server, "Torso"))
        assertEquals("Torso", WorkoutDomainLogic.formatTileSubtitle(null, "Torso"))
        assertEquals("Listo para entrenar", WorkoutDomainLogic.formatTileSubtitle(null, null))
    }

    @Test
    fun mergeDraftsDoesNotDuplicateBlocksWithSameExerciseIdAndGuardsStartedAt() {
        val server = ActiveWorkoutDraft(
            clientRequestId = "wk_dup_1",
            sessionKind = "strength",
            routineId = 7,
            name = "Torso",
            dateIso = "2026-12-26",
            startedAt = 1700000100L,
            blocks = listOf(
                DraftExerciseBlock(
                    exerciseId = 10,
                    sets = listOf(DraftSetRow(uid = "a1", isCompleted = true, updatedAtMs = 100L))
                ),
                DraftExerciseBlock(
                    exerciseId = 10,
                    sets = listOf(DraftSetRow(uid = "b1", isCompleted = false, updatedAtMs = 100L))
                )
            )
        )
        val local = server.copy(
            routineId = null,
            startedAt = 0L,
            blocks = listOf(
                DraftExerciseBlock(
                    exerciseId = 10,
                    sets = listOf(DraftSetRow(uid = "a1", isCompleted = true, updatedAtMs = 200L))
                ),
                DraftExerciseBlock(
                    exerciseId = 10,
                    sets = listOf(DraftSetRow(uid = "b1", isCompleted = true, updatedAtMs = 200L))
                )
            )
        )
        val merged = WorkoutDomainLogic.mergeDrafts(server, local)!!
        assertEquals(2, merged.blocks.size)
        assertEquals(7, merged.routineId)
        assertEquals(1700000100L, merged.startedAt)
        assertTrue(merged.blocks[1].sets[0].isCompleted)
    }

    @Test
    fun effectiveStepperAndAssistedZeroKgAndDefaultRepsWork() {
        val blankRow = DraftSetRow(uid = "s1", weightInput = "", repsInput = "")
        val prev = ExercisePreviousSet(weightKg = 80.0, reps = 10.0)
        assertEquals("80", WorkoutDomainLogic.effectiveStepperWeight(blankRow, prev))
        assertEquals("10", WorkoutDomainLogic.effectiveStepperReps(blankRow, prev, 8.0))
        assertEquals("82.5", WorkoutDomainLogic.stepWeightInput(WorkoutDomainLogic.effectiveStepperWeight(blankRow, prev), 2.5))
        assertEquals("11", WorkoutDomainLogic.stepRepsInput(WorkoutDomainLogic.effectiveStepperReps(blankRow, prev, 8.0), 1.0))

        // Bodyweight must not auto-fill numeric weight
        val bwCompleted = WorkoutDomainLogic.completeSetWithAutoFill(
            row = blankRow,
            nextCompleted = true,
            loadMode = "bodyweight",
            defaultLoadLabel = null,
            copyableWeight = 50.0,
            prevSet = ExercisePreviousSet(weightKg = 50.0, reps = 12.0),
            defaultReps = 10.0,
            nowSec = 100L,
            nowMs = 1000L
        )
        assertEquals("", bwCompleted.weightInput)
        assertEquals("12", bwCompleted.repsInput)

        // Assisted 0 kg is valid and preserved
        val assistedZero = WorkoutDomainLogic.completeSetWithAutoFill(
            row = blankRow,
            nextCompleted = true,
            loadMode = "assisted",
            defaultLoadLabel = null,
            copyableWeight = null,
            prevSet = ExercisePreviousSet(weightKg = 0.0, reps = 8.0),
            defaultReps = 8.0,
            nowSec = 100L,
            nowMs = 1000L
        )
        assertEquals("0", assistedZero.weightInput)

        // Default reps rounds cleanly (8-9 -> 9, matching TS)
        assertEquals(9.0, WorkoutDomainLogic.computeDefaultReps(8, 9), 0.001)
        assertEquals(listOf(0, 60, 90, 120, 180, 240), WorkoutDomainLogic.REST_ALERT_PRESETS)
    }

    @Test
    fun mergeDraftsRespectsBlockUidStructureTimestampAndTombstones() {
        val blk1 = DraftExerciseBlock(
            uid = "blk_1",
            exerciseId = 10,
            equipment = "barbell",
            blockNote = "Nota 1",
            updatedAtMs = 100L,
            sets = listOf(DraftSetRow(uid = "s1", weightInput = "60", repsInput = "8", updatedAtMs = 100L))
        )
        val blk2 = DraftExerciseBlock(
            uid = "blk_2",
            exerciseId = 10,
            equipment = "dumbbell",
            blockNote = "Nota 2",
            updatedAtMs = 100L,
            sets = listOf(DraftSetRow(uid = "s2", weightInput = "20", repsInput = "10", updatedAtMs = 100L))
        )

        // 1) 2 bloques del mismo exerciseId con distinto uid + structureUpdatedAtMs independiente de metaUpdatedAtMs
        val server = ActiveWorkoutDraft(
            clientRequestId = "wk_uid_1",
            sessionKind = "strength",
            name = "Viejo",
            startedAt = 100L,
            metaUpdatedAtMs = 1000L,
            structureUpdatedAtMs = 3000L,
            blocks = listOf(blk2, blk1)
        )
        val local = ActiveWorkoutDraft(
            clientRequestId = "wk_uid_1",
            sessionKind = "strength",
            name = "Nuevo",
            startedAt = 100L,
            metaUpdatedAtMs = 5000L,
            structureUpdatedAtMs = 1500L,
            blocks = listOf(
                blk1.copy(sets = listOf(blk1.sets[0].copy(isCompleted = true, updatedAtMs = 4000L))),
                blk2.copy(blockNote = "Nota 2 editada", updatedAtMs = 4000L)
            )
        )
        val merged = WorkoutDomainLogic.mergeDrafts(server, local)!!
        assertEquals("Nuevo", merged.name)
        assertEquals(5000L, merged.metaUpdatedAtMs)
        assertEquals(3000L, merged.structureUpdatedAtMs)
        assertEquals(listOf("blk_2", "blk_1"), merged.blocks.map { it.uid })
        assertEquals("Nota 2 editada", merged.blocks[0].blockNote)
        assertEquals(listOf("s2"), merged.blocks[0].sets.map { it.uid })
        assertTrue(merged.blocks[1].sets[0].isCompleted)

        // 2) Tombstone de bloque impide resurrección aunque el otro lado añada serie concurrente
        val srvWithDeleted = server.copy(
            blocks = listOf(blk1),
            deletedItemUids = listOf("blk_2"),
            structureUpdatedAtMs = 6000L
        )
        val locWithNewSetInDeleted = local.copy(
            blocks = listOf(
                blk1,
                blk2.copy(sets = blk2.sets + DraftSetRow(uid = "s3", weightInput = "22", repsInput = "8", isCompleted = true, updatedAtMs = 7000L))
            ),
            structureUpdatedAtMs = 1000L
        )
        val mergedDeleted = WorkoutDomainLogic.mergeDrafts(srvWithDeleted, locWithNewSetInDeleted)!!
        assertEquals(listOf("blk_1"), mergedDeleted.blocks.map { it.uid })

        // 3) DraftMutations asigna block.uid y structureUpdatedAtMs
        val routine = RoutineSummary(
            id = 1,
            name = "Torso",
            items = listOf(RoutineItemSummary(id = 1, exerciseId = 10, targetSets = 2, targetRepsMin = 8))
        )
        val (offlineDraft, _) = DraftMutations.buildOfflineStrengthDraft(
            routine = routine,
            clientRequestId = "wk_off_1",
            dateIso = "2026-12-30",
            startedAtSec = 1000L,
            restAlertSec = 120,
            nowMs = 9000L,
            makeSetUid = { "set_x" },
            makeBlockUid = { "blk_off_1" }
        )
        assertEquals("blk_off_1", offlineDraft.blocks.first().uid)
        assertEquals(9000L, offlineDraft.structureUpdatedAtMs)
    }

    @Test
    fun formatRestTimerDisplayAndPresetWork() {
        val countdown = WorkoutDomainLogic.formatRestTimerDisplay(elapsedSec = 30L, restAlertSec = 90)
        assertEquals("1:00", countdown.text)
        assertFalse(countdown.isOverdue)

        val exactExpiry = WorkoutDomainLogic.formatRestTimerDisplay(elapsedSec = 90L, restAlertSec = 90)
        assertEquals("+0:00", exactExpiry.text)
        assertTrue(exactExpiry.isOverdue)

        val overdue = WorkoutDomainLogic.formatRestTimerDisplay(elapsedSec = 105L, restAlertSec = 90)
        assertEquals("+0:15", overdue.text)
        assertTrue(overdue.isOverdue)

        val alertOff = WorkoutDomainLogic.formatRestTimerDisplay(elapsedSec = 75L, restAlertSec = 0)
        assertEquals("1:15", alertOff.text)
        assertFalse(alertOff.isOverdue)

        val negativeElapsed = WorkoutDomainLogic.formatRestTimerDisplay(elapsedSec = -5L, restAlertSec = 60)
        assertEquals("1:00", negativeElapsed.text)
        assertFalse(negativeElapsed.isOverdue)

        assertEquals("Aviso 90s", WorkoutDomainLogic.formatRestAlertPreset(90))
        assertEquals("Aviso 120s", WorkoutDomainLogic.formatRestAlertPreset(120))
        assertEquals("Aviso Off", WorkoutDomainLogic.formatRestAlertPreset(0))
        assertEquals("Aviso Off", WorkoutDomainLogic.formatRestAlertPreset(-10))
    }

    @Test
    fun resolveParentScreenMapsSubscreensAndLeavesRootsNull() {
        assertEquals(WearScreen.StrengthOverview, resolveParentScreen(WearScreen.StrengthSet(0, 1), "strength"))
        assertEquals(WearScreen.StrengthOverview, resolveParentScreen(WearScreen.EquipmentPicker(0), "strength"))
        assertEquals(WearScreen.ClimbingSession, resolveParentScreen(WearScreen.ClimbingRouteDetail("r1"), "indoor_climbing"))
        assertEquals(WearScreen.ClimbingSession, resolveParentScreen(WearScreen.ManualGradePicker, "indoor_climbing"))
        assertEquals(WearScreen.StrengthOverview, resolveParentScreen(WearScreen.Finish, "strength"))
        assertEquals(WearScreen.ClimbingSession, resolveParentScreen(WearScreen.Finish, "indoor_climbing"))
        assertEquals(WearScreen.StrengthOverview, resolveParentScreen(WearScreen.Finish, null))

        assertNull(resolveParentScreen(WearScreen.Pairing, null))
        assertNull(resolveParentScreen(WearScreen.Home, null))
        assertNull(resolveParentScreen(WearScreen.StrengthOverview, "strength"))
        assertNull(resolveParentScreen(WearScreen.ClimbingSession, "indoor_climbing"))
    }

    @Test
    fun englishLocalizationHelpersMatchSpanishParity() {
        assertEquals("W", WorkoutDomainLogic.setTypeShort("warmup", isEnglish = true))
        assertEquals("C", WorkoutDomainLogic.setTypeShort("warmup", isEnglish = false))
        assertEquals("Alert 90s", WorkoutDomainLogic.formatRestAlertPreset(90, isEnglish = true))
        assertEquals("Alert Off", WorkoutDomainLogic.formatRestAlertPreset(0, isEnglish = true))

        val plan = app.petao.wear.model.DraftClimbingPlan(
            warmupColors = listOf("blue"),
            workingColors = listOf("green"),
            projectColors = listOf("red")
        )
        assertEquals("Warm.", WorkoutDomainLogic.climbingRoleForColor(plan, "blue", isEnglish = true))
        assertEquals("Block", WorkoutDomainLogic.climbingRoleForColor(plan, "green", isEnglish = true))
        assertEquals("Proj.", WorkoutDomainLogic.climbingRoleForColor(plan, "red", isEnglish = true))

        val route = DraftClimbingRoute(uid = "r1", colors = listOf("yellow"))
        assertEquals("Yellow (6A+-6B+)", WorkoutDomainLogic.formatClimbingRouteTitle(route, isEnglish = true))
        assertEquals("No grade", WorkoutDomainLogic.formatClimbingRouteTitle(DraftClimbingRoute(uid = "r2"), isEnglish = true))

        val climbDraft = ActiveWorkoutDraft(
            clientRequestId = "wk_c_en",
            sessionKind = "indoor_climbing",
            climbingRoutes = listOf(route.copy(isCompleted = true), DraftClimbingRoute(uid = "r2", isCompleted = false))
        )
        assertEquals("1/2 routes", WorkoutDomainLogic.formatTileSubtitle(climbDraft, null, isEnglish = true))
        assertEquals("Ready to train", WorkoutDomainLogic.formatTileSubtitle(null, null, isEnglish = true))

        assertEquals("Barbell", app.petao.wear.model.EquipmentLabels.labelFor("barbell", isEnglish = true))
        assertEquals(
            app.petao.wear.model.EquipmentLabels.ORDER.map { it.first },
            app.petao.wear.model.EquipmentLabels.ORDER_EN.map { it.first }
        )
        assertEquals(
            app.petao.wear.model.PerceivedDifficultyOptions.ORDER.map { it.first },
            app.petao.wear.model.PerceivedDifficultyOptions.ORDER_EN.map { it.first }
        )
    }
}
