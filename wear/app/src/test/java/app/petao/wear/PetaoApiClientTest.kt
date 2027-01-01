package app.petao.wear

import app.petao.wear.data.PetaoApiClient
import app.petao.wear.data.PetaoApiException
import app.petao.wear.model.PutLiveWorkoutRequest
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Locale
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

class PetaoApiClientTest {
    private val api = PetaoApiClient()

    @Test
    fun extractsEscapedErrorMessagesDirectly() {
        assertEquals(
            "PIN inválido para \"reloj\"",
            api.extractError("""{"error":"PIN inválido para \"reloj\""}""", 400)
        )
        val previousLocale = Locale.getDefault()
        try {
            Locale.setDefault(Locale("es", "ES"))
            assertEquals("Error HTTP 500", api.extractError("<html>500</html>", 500))

            Locale.setDefault(Locale.US)
            assertEquals("HTTP error 500", api.extractError("<html>500</html>", 500))
        } finally {
            Locale.setDefault(previousLocale)
        }
    }

    @Test
    fun sendsTokenAndSinceRevisionOverHttpAndMapsApiException() = runBlocking {
        val seenRequestLine = AtomicReference("")
        val seenToken = AtomicReference("")
        val server = ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"))
        val baseUrl = "http://127.0.0.1:${server.localPort}"

        val worker = thread(isDaemon = true) {
            repeat(3) {
                server.accept().use { socket ->
                    val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.UTF_8))
                    val requestLine = reader.readLine().orEmpty()
                    seenRequestLine.set(requestLine)
                    var contentLength = 0
                    while (true) {
                        val header = reader.readLine() ?: break
                        if (header.isEmpty()) break
                        if (header.startsWith("X-Petao-Token:", ignoreCase = true)) {
                            seenToken.set(header.substringAfter(":").trim())
                        }
                        if (header.startsWith("Content-Length:", ignoreCase = true)) {
                            contentLength = header.substringAfter(":").trim().toIntOrNull() ?: 0
                        }
                    }
                    if (contentLength > 0) {
                        val buf = CharArray(contentLength)
                        reader.read(buf, 0, contentLength)
                    }

                    val (status, body) = when {
                        requestLine.startsWith("GET /api/v1/live-workout") ->
                            "200 OK" to """{"revision":3,"updatedAt":100,"updatedBy":"wear","unchanged":false,"draft":null,"exercises":[]}"""
                        requestLine.startsWith("PUT /api/v1/live-workout") ->
                            "200 OK" to """{"revision":4,"updatedAt":101,"updatedBy":"wear","unchanged":false,"draft":null,"exercises":[]}"""
                        else ->
                            "400 Bad Request" to """{"error":"PIN inválido para \"reloj\""}"""
                    }
                    val bodyBytes = body.toByteArray(Charsets.UTF_8)
                    val out = socket.getOutputStream()
                    val head = "HTTP/1.1 $status\r\nContent-Type: application/json\r\nContent-Length: ${bodyBytes.size}\r\nConnection: close\r\n\r\n"
                    out.write(head.toByteArray(Charsets.UTF_8))
                    out.write(bodyBytes)
                    out.flush()
                }
            }
        }

        try {
            val ok = api.getLiveWorkout(baseUrl, "tok_secret", 2)
            assertTrue(ok.isSuccess)
            assertEquals("tok_secret", seenToken.get())
            assertTrue(seenRequestLine.get().contains("sinceRevision=2"))
            assertEquals(3, ok.getOrThrow().revision)

            val putOk = api.putLiveWorkout(
                baseUrl,
                "tok_secret",
                PutLiveWorkoutRequest(
                    baseRevision = 3,
                    source = "wear",
                    forceReplace = true,
                    expectedClientRequestId = "wk_12345678",
                    draft = null
                )
            )
            assertTrue(putOk.isSuccess)
            assertEquals(4, putOk.getOrThrow().revision)

            val err = api.redeemPairCode(baseUrl, "000000").exceptionOrNull() as PetaoApiException
            assertEquals(400, err.statusCode)
            assertEquals("PIN inválido para \"reloj\"", err.message)
        } finally {
            worker.join(2000)
            server.close()
        }
    }
}
