package app.petao.wear

import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.DraftExerciseBlock
import app.petao.wear.model.DraftSetRow
import app.petao.wear.model.EquipmentLabels
import app.petao.wear.model.LiveWorkoutStateResponse
import app.petao.wear.model.PersistedAppState
import app.petao.wear.model.PutLiveWorkoutRequest
import app.petao.wear.model.RoutinesListResponse
import app.petao.wear.model.WearPairResponse
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveWorkoutSerializationTest {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    @Test
    fun putRequestIncludesExpectedClientRequestIdAndFrozenDuration() {
        val draft = ActiveWorkoutDraft(
            clientRequestId = "wk_ser_1234",
            sessionKind = "strength",
            name = "Torso",
            dateIso = "2026-12-29",
            startedAt = 1766990000L,
            frozenFinishedAt = 1766993600L,
            frozenDurationMinutes = 60,
            blocks = listOf(
                DraftExerciseBlock(
                    exerciseId = 5,
                    sets = listOf(DraftSetRow(uid = "s1", weightInput = "60", repsInput = "8"))
                )
            )
        )
        val req = PutLiveWorkoutRequest(
            baseRevision = 4,
            source = "wear",
            forceReplace = true,
            expectedClientRequestId = "wk_ser_1234",
            draft = null
        )
        val encodedReq = json.encodeToString(req)
        assertTrue(encodedReq.contains("\"expectedClientRequestId\":\"wk_ser_1234\""))
        val decodedDraft = json.decodeFromString<ActiveWorkoutDraft>(json.encodeToString(draft))
        assertEquals(60, decodedDraft.frozenDurationMinutes)
        assertEquals(1766993600L, decodedDraft.frozenFinishedAt)
    }

    @Test
    fun parsesServerResponsesWithUnknownFieldsAndTimeZone() {
        val pairJson = """{"ok":true,"token":"tok_abc","appVersion":"1.4.1","timeZone":"Atlantic/Canary","extra":1}"""
        val pair = json.decodeFromString<WearPairResponse>(pairJson)
        assertTrue(pair.ok)
        assertEquals("Atlantic/Canary", pair.timeZone)

        val stateJson = """{"revision":9,"updatedAt":1766990100,"updatedBy":"web","unchanged":true,"draft":null,"futureField":"x"}"""
        val state = json.decodeFromString<LiveWorkoutStateResponse>(stateJson)
        assertEquals(9, state.revision)
        assertTrue(state.unchanged)
        assertNull(state.draft)

        val routinesJson = """
            {"items":[{"id":1,"name":"Full","items":[{"id":10,"exerciseId":2,"exerciseName":"Dominadas","loadMode":"bodyweight","previousSession":{"workoutId":99,"sets":[{"setNumber":1,"weightKg":0,"reps":8}]}}]}]}
        """.trimIndent()
        val routines = json.decodeFromString<RoutinesListResponse>(routinesJson)
        assertEquals(1, routines.items.size)
        assertEquals(8.0, routines.items[0].items[0].previousSession?.sets?.get(0)?.reps ?: 0.0, 0.001)

        val persisted = json.decodeFromString<PersistedAppState>("""{"serverUrl":"https://petao.local"}""")
        assertEquals("Europe/Madrid", persisted.timeZone)
        assertTrue(EquipmentLabels.ORDER.any { it.first == "cardio" })
    }
}
