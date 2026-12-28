package app.petao.wear

import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.DraftClimbingRoute
import app.petao.wear.model.DraftExerciseBlock
import app.petao.wear.model.DraftSetRow
import app.petao.wear.model.WorkoutDomainLogic
import org.junit.Assert.assertEquals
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
}
