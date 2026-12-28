package app.petao.wear.data

import android.content.Context
import app.petao.wear.model.PersistedAppState
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File

class LocalWorkoutStore(context: Context) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val stateFile = File(context.filesDir, "petao_wear_state_v1.json")
    private val tmpFile = File(context.filesDir, "petao_wear_state_v1.json.tmp")

    @Synchronized
    fun load(): PersistedAppState {
        return try {
            if (!stateFile.exists()) return PersistedAppState()
            val text = stateFile.readText(Charsets.UTF_8)
            json.decodeFromString<PersistedAppState>(text)
        } catch (_: Exception) {
            PersistedAppState()
        }
    }

    @Synchronized
    fun save(state: PersistedAppState) {
        try {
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
}
