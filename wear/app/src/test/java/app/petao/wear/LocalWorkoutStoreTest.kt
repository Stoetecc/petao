package app.petao.wear

import app.petao.wear.data.LocalWorkoutStore
import app.petao.wear.model.PersistedAppState
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class LocalWorkoutStoreTest {
    @Test
    fun savesReloadsRecoversFromCorruptJsonAndIsThreadSafe() {
        val dir = Files.createTempDirectory("petao-wear-store-").toFile()
        try {
            val file = File(dir, "state.json")
            val storeA = LocalWorkoutStore(file)
            val storeB = LocalWorkoutStore(file)

            storeA.save(PersistedAppState(serverUrl = "https://petao.local", apiToken = "tok_1", timeZone = "Atlantic/Canary", restAlertSec = 180))
            val loaded = storeB.load()
            assertEquals("https://petao.local", loaded.serverUrl)
            assertEquals("tok_1", loaded.apiToken)
            assertEquals("Atlantic/Canary", loaded.timeZone)
            assertEquals(180, loaded.restAlertSec)

            // Recovery from corrupted JSON
            file.writeText("{invalid-json")
            assertEquals(PersistedAppState(), storeA.load())

            // Concurrent writes/reads across two store instances sharing STORE_LOCK
            val pool = Executors.newFixedThreadPool(4)
            repeat(40) { i ->
                pool.submit {
                    val s = if (i % 2 == 0) storeA else storeB
                    s.save(PersistedAppState(serverUrl = "https://petao.local", restAlertSec = i))
                    s.load()
                }
            }
            pool.shutdown()
            pool.awaitTermination(5, TimeUnit.SECONDS)
            val finalLoaded = storeA.load()
            assertEquals("https://petao.local", finalLoaded.serverUrl)
        } finally {
            dir.deleteRecursively()
        }
    }
}
