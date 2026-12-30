package app.petao.wear

import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.FinishLiveWorkoutRequest
import app.petao.wear.model.LiveWorkoutStateResponse
import app.petao.wear.model.PutLiveWorkoutRequest
import app.petao.wear.model.RoutinesListResponse
import app.petao.wear.model.WearPairResponse
import app.petao.wear.model.WorkoutDomainLogic
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@Serializable
private data class GoldenHttpResponses(
    val wearPair: WearPairResponse,
    val routines: RoutinesListResponse,
    val startStrength: LiveWorkoutStateResponse,
    val conflictPut: LiveWorkoutStateResponse,
    val unchangedPoll: LiveWorkoutStateResponse,
    val startClimbing: LiveWorkoutStateResponse
)

@Serializable
private data class GoldenMergeVector(
    val id: String,
    val server: ActiveWorkoutDraft? = null,
    val local: ActiveWorkoutDraft? = null,
    val expected: ActiveWorkoutDraft? = null
)

@Serializable
private data class GoldenPureVector(
    val id: String,
    val fn: String,
    val inputStr: String? = null,
    val delta: Double? = null,
    val minReps: Int? = null,
    val maxReps: Int? = null,
    val expected: JsonPrimitive
)

@Serializable
private data class GoldenContractBundle(
    val schemaVersion: Int,
    val httpResponses: GoldenHttpResponses,
    val mergeVectors: List<GoldenMergeVector>,
    val pureVectors: List<GoldenPureVector>
)

class CrossStackContractTest {

    // Misma configuración exacta que PetaoApiClient
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private fun loadGoldenBundle(): GoldenContractBundle {
        val stream = javaClass.classLoader?.getResourceAsStream("golden-live-workout-contract.json")
        assertNotNull("No se encontró golden-live-workout-contract.json en resources", stream)
        val raw = stream!!.bufferedReader(Charsets.UTF_8).use { it.readText() }
        return json.decodeFromString<GoldenContractBundle>(raw)
    }

    @Test
    fun deserializesAllRealBackendHttpResponsesAndValidatesRoundTrip() {
        val bundle = loadGoldenBundle()
        assertEquals(1, bundle.schemaVersion)

        val http = bundle.httpResponses
        assertTrue(http.wearPair.ok)
        assertEquals("<WEAR_TOKEN>", http.wearPair.token)
        assertEquals("Europe/Madrid", http.wearPair.timeZone)

        // Rutinas con los 5 loadMode y previousSession + lastBlockNote
        assertEquals(1, http.routines.items.size)
        val routine = http.routines.items.first()
        assertEquals(
            setOf("weight", "assisted", "bodyweight", "options", "custom_number"),
            routine.items.map { it.loadMode }.toSet()
        )
        assertEquals("Hombros estables", routine.items.first().previousSession?.lastBlockNote)
        val assistedItem = routine.items.first { it.loadMode == "assisted" }
        assertEquals(0.0, assistedItem.previousSession?.sets?.first()?.weightKg ?: -1.0, 1e-6)

        // Sesión de fuerza iniciada y merge concurrente
        val strengthDraft = http.startStrength.draft
        assertNotNull(strengthDraft)
        assertEquals("strength", strengthDraft!!.sessionKind)
        assertEquals(5, strengthDraft.blocks.size)
        assertEquals(5, http.startStrength.exercises.size)
        assertEquals("Pausa 1s", strengthDraft.blocks.first().routineItemNotes)

        val conflictDraft = http.conflictPut.draft
        assertNotNull(conflictDraft)
        assertEquals("Nota web concurrente", conflictDraft!!.blocks.first().blockNote)
        assertTrue(conflictDraft.blocks.first().sets[0].isCompleted)
        assertEquals("82.5", conflictDraft.blocks.first().sets[1].weightInput)

        // Poll unchanged: true
        assertTrue(http.unchangedPoll.unchanged)
        assertNull(http.unchangedPoll.draft)

        // Escalada indoor con climbingPlan y tacticalBriefing
        val climbDraft = http.startClimbing.draft
        assertNotNull(climbDraft)
        assertEquals("indoor_climbing", climbDraft!!.sessionKind)
        assertNotNull(climbDraft.tacticalBriefing)

        // Round-trip de PutLiveWorkoutRequest y FinishLiveWorkoutRequest desde Kotlin
        val putReq = PutLiveWorkoutRequest(
            baseRevision = http.conflictPut.revision,
            source = "wear",
            forceReplace = false,
            expectedClientRequestId = null,
            draft = conflictDraft
        )
        val putEncoded = json.encodeToString(putReq)
        val putDecoded = json.decodeFromString<PutLiveWorkoutRequest>(putEncoded)
        assertEquals(putReq, putDecoded)

        val finishWithDraft = FinishLiveWorkoutRequest(
            source = "wear",
            perceivedDifficulty = "hard",
            draft = climbDraft
        )
        assertEquals(
            finishWithDraft,
            json.decodeFromString<FinishLiveWorkoutRequest>(json.encodeToString(finishWithDraft))
        )

        val finishNullDraft = FinishLiveWorkoutRequest(
            source = "wear",
            perceivedDifficulty = null,
            draft = null
        )
        val finishNullJson = json.encodeToString(finishNullDraft)
        assertTrue("encodeDefaults debe incluir draft:null", finishNullJson.contains("\"draft\":null"))
        assertEquals(finishNullDraft, json.decodeFromString<FinishLiveWorkoutRequest>(finishNullJson))
    }

    @Test
    fun matchesTypeScriptOnAll35DifferentialVectors() {
        val bundle = loadGoldenBundle()
        assertEquals(20, bundle.mergeVectors.size)
        assertEquals(15, bundle.pureVectors.size)

        for (vec in bundle.mergeVectors) {
            val actual = WorkoutDomainLogic.mergeDrafts(vec.server, vec.local)
            assertEquals("Divergencia en vector de merge ${vec.id}", vec.expected, actual)
        }

        for (vec in bundle.pureVectors) {
            when (vec.fn) {
                "stepWeightInput" -> {
                    val actual = WorkoutDomainLogic.stepWeightInput(vec.inputStr!!, vec.delta!!)
                    assertEquals("Divergencia en ${vec.id}", vec.expected.content, actual)
                }
                "stepRepsInput" -> {
                    val actual = WorkoutDomainLogic.stepRepsInput(vec.inputStr!!, vec.delta!!)
                    assertEquals("Divergencia en ${vec.id}", vec.expected.content, actual)
                }
                "toggleHalfRepInput" -> {
                    val actual = WorkoutDomainLogic.toggleHalfRepInput(vec.inputStr!!)
                    assertEquals("Divergencia en ${vec.id}", vec.expected.content, actual)
                }
                "computeDefaultReps" -> {
                    val actual = WorkoutDomainLogic.computeDefaultReps(vec.minReps!!, vec.maxReps)
                    assertEquals("Divergencia en ${vec.id}", vec.expected.double, actual, 1e-6)
                }
                else -> throw IllegalArgumentException("Función desconocida: ${vec.fn}")
            }
        }
    }
}
