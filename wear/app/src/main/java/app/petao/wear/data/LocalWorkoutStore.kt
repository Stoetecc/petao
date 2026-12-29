package app.petao.wear.data

import android.content.Context
import app.petao.wear.model.PersistedAppState
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File

class LocalWorkoutStore internal constructor(private val stateFile: File) {
    constructor(context: Context) : this(File(context.filesDir, STATE_FILE_NAME))

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val tmpFile = File(stateFile.parentFile, "${stateFile.name}.tmp")

    fun load(): PersistedAppState = synchronized(STORE_LOCK) {
        return try {
            if (!stateFile.exists()) return@synchronized PersistedAppState()
            val text = stateFile.readText(Charsets.UTF_8)
            json.decodeFromString<PersistedAppState>(text)
        } catch (_: Exception) {
            PersistedAppState()
        }
    }

    fun save(state: PersistedAppState) = synchronized(STORE_LOCK) {
        try {
            stateFile.parentFile?.mkdirs()
            val encoded = json.encodeToString(state)
            tmpFile.writeText(encoded, Charsets.UTF_8)
            if (!tmpFile.renameTo(stateFile)) {
                stateFile.writeText(encoded, Charsets.UTF_8)
                tmpFile.delete()
            }
        } catch (_: Exception) {
            // No bloquear la UI de gimnasio si hay un fallo puntual de disco
        }
    }

    companion object {
        private const val STATE_FILE_NAME = "petao_wear_state_v1.json"
        private val STORE_LOCK = Any()
    }
}
