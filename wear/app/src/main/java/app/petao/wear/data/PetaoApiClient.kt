package app.petao.wear.data

import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.FinishLiveWorkoutRequest
import app.petao.wear.model.LiveWorkoutStateResponse
import app.petao.wear.model.PutLiveWorkoutRequest
import app.petao.wear.model.RoutinesListResponse
import app.petao.wear.model.StartLiveWorkoutRequest
import app.petao.wear.model.WearPairRequest
import app.petao.wear.model.WearPairResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.Locale
import java.util.concurrent.TimeUnit

class PetaoApiException(val statusCode: Int, message: String) : Exception(message)

class PetaoApiClient {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .writeTimeout(6, TimeUnit.SECONDS)
        .build()

    private fun currentLocaleTag(): String =
        if (Locale.getDefault().language == "es") "es" else "en"

    private fun normalizeBaseUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            trimmed
        } else {
            "https://$trimmed"
        }
    }

    suspend fun redeemPairCode(baseUrl: String, code: String): Result<WearPairResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val url = "${normalizeBaseUrl(baseUrl)}/api/auth/wear-pair"
                val body = json.encodeToString(WearPairRequest(code = code)).toRequestBody(jsonMediaType)
                val req = Request.Builder()
                    .url(url)
                    .header("X-Petao-Locale", currentLocaleTag())
                    .post(body)
                    .build()
                client.newCall(req).execute().use { resp ->
                    val text = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw PetaoApiException(resp.code, extractError(text, resp.code))
                    }
                    json.decodeFromString<WearPairResponse>(text)
                }
            }
        }

    suspend fun getLiveWorkout(
        baseUrl: String,
        token: String,
        sinceRevision: Int?
    ): Result<LiveWorkoutStateResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val suffix = if (sinceRevision != null && sinceRevision >= 0) "?sinceRevision=$sinceRevision" else ""
            val url = "${normalizeBaseUrl(baseUrl)}/api/v1/live-workout$suffix"
            val req = Request.Builder()
                .url(url)
                .header("X-Petao-Token", token)
                .header("X-Petao-Locale", currentLocaleTag())
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw PetaoApiException(resp.code, extractError(text, resp.code))
                }
                json.decodeFromString<LiveWorkoutStateResponse>(text)
            }
        }
    }

    suspend fun putLiveWorkout(
        baseUrl: String,
        token: String,
        request: PutLiveWorkoutRequest
    ): Result<LiveWorkoutStateResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${normalizeBaseUrl(baseUrl)}/api/v1/live-workout"
            val body = json.encodeToString(request).toRequestBody(jsonMediaType)
            val req = Request.Builder()
                .url(url)
                .header("X-Petao-Token", token)
                .header("X-Petao-Locale", currentLocaleTag())
                .put(body)
                .build()
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw PetaoApiException(resp.code, extractError(text, resp.code))
                }
                json.decodeFromString<LiveWorkoutStateResponse>(text)
            }
        }
    }

    suspend fun startLiveWorkout(
        baseUrl: String,
        token: String,
        sessionKind: String,
        routineId: Int? = null
    ): Result<LiveWorkoutStateResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${normalizeBaseUrl(baseUrl)}/api/v1/live-workout/start"
            val body = json.encodeToString(
                StartLiveWorkoutRequest(sessionKind = sessionKind, routineId = routineId, source = "wear")
            ).toRequestBody(jsonMediaType)
            val req = Request.Builder()
                .url(url)
                .header("X-Petao-Token", token)
                .header("X-Petao-Locale", currentLocaleTag())
                .post(body)
                .build()
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw PetaoApiException(resp.code, extractError(text, resp.code))
                }
                json.decodeFromString<LiveWorkoutStateResponse>(text)
            }
        }
    }

    suspend fun finishLiveWorkout(
        baseUrl: String,
        token: String,
        draft: ActiveWorkoutDraft,
        perceivedDifficulty: String?
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "${normalizeBaseUrl(baseUrl)}/api/v1/live-workout/finish"
            val body = json.encodeToString(
                FinishLiveWorkoutRequest(
                    source = "wear",
                    perceivedDifficulty = perceivedDifficulty,
                    draft = draft
                )
            ).toRequestBody(jsonMediaType)
            val req = Request.Builder()
                .url(url)
                .header("X-Petao-Token", token)
                .header("X-Petao-Locale", currentLocaleTag())
                .post(body)
                .build()
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw PetaoApiException(resp.code, extractError(text, resp.code))
                }
            }
        }
    }

    suspend fun listRoutines(baseUrl: String, token: String): Result<RoutinesListResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val url = "${normalizeBaseUrl(baseUrl)}/api/v1/routines"
                val req = Request.Builder()
                    .url(url)
                    .header("X-Petao-Token", token)
                    .header("X-Petao-Locale", currentLocaleTag())
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    val text = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw PetaoApiException(resp.code, extractError(text, resp.code))
                    }
                    json.decodeFromString<RoutinesListResponse>(text)
                }
            }
        }

    internal fun extractError(body: String, code: Int): String {
        val fallback = if (currentLocaleTag() == "en") "HTTP error $code" else "Error HTTP $code"
        return try {
            val obj = json.parseToJsonElement(body).jsonObject
            obj["error"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
                ?: obj["message"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
                ?: fallback
        } catch (_: Exception) {
            fallback
        }
    }
}
