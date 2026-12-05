package app.glintcore.screen

import android.Manifest
import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Looper
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.concurrent.ExecutorService
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import java.io.File
import java.net.InetSocketAddress
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

// A real loopback HTTP server using only APIs available to the Android Kotlin compiler.
private class HttpExchange(private val socket: Socket, val requestURI: URI, bytes: ByteArray) {
    val requestBody = ByteArrayInputStream(bytes)
    val responseBody = ByteArrayOutputStream()
    private var code = 200
    fun sendResponseHeaders(status: Int, size: Long) { code = status }
    fun close() {
        val bytes = responseBody.toByteArray()
        socket.getOutputStream().use { out ->
            out.write("HTTP/1.1 $code OK\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
            out.write(bytes)
        }
        socket.close()
    }
}
private class LocalServer(executor: ExecutorService, handler: (HttpExchange) -> Unit) {
    private val socket = ServerSocket(0, 50, java.net.InetAddress.getByName("127.0.0.1"))
    val address = InetSocketAddress("127.0.0.1", socket.localPort)
    init {
        executor.execute {
            while (!socket.isClosed) {
                val client = try { socket.accept() } catch (_: java.net.SocketException) { break }
                executor.execute {
                    client.soTimeout = 10000
                    val input = client.getInputStream()
                    val header = ByteArrayOutputStream()
                    var end = ""
                    while (!end.endsWith("\r\n\r\n")) {
                        val b = input.read(); if (b < 0) break
                        header.write(b); end = (end + b.toChar()).takeLast(4)
                    }
                    val lines = header.toString("UTF-8").split("\r\n")
                    val size = lines.firstOrNull { it.startsWith("Content-Length:", true) }?.substringAfter(':')?.trim()?.toInt() ?: 0
                    handler(HttpExchange(client, URI(lines.first().split(' ')[1]), input.readNBytes(size)))
                }
            }
        }
    }
    fun stop(delay: Int) { socket.close() }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@LooperMode(LooperMode.Mode.PAUSED)
class ScreenReliabilityTest {
    private lateinit var ctx: Application
    private lateinit var server: LocalServer
    private val executor = Executors.newCachedThreadPool()
    private val paths = Collections.synchronizedList(mutableListOf<String>())
    private var responder: (HttpExchange) -> Unit = { reply(it, JSONObject()) }
    private val releases = mutableListOf<CountDownLatch>()

    @Before fun setup() {
        ctx = RuntimeEnvironment.getApplication()
        Store.prefs(ctx).edit().clear().commit()
        ctx.filesDir.listFiles()?.forEach { it.deleteRecursively() }
        server = LocalServer(executor) { e -> paths.add(e.requestURI.path); responder(e) }
        Store.prefs(ctx).edit().putString("core_url", "http://127.0.0.1:${server.address.port}")
            .putString("core_token", "token-a").putString("core_name", "screen-a").commit()
    }

    @After fun teardown() {
        releases.forEach { it.countDown() }
        shadowOf(Looper.getMainLooper()).idle()
        server.stop(0)
        executor.shutdownNow()
        executor.awaitTermination(2, TimeUnit.SECONDS)
    }

    private fun reply(e: HttpExchange, json: JSONObject) {
        val bytes = json.toString().toByteArray()
        e.sendResponseHeaders(200, bytes.size.toLong())
        e.responseBody.use { it.write(bytes) }
        e.close()
    }

    private fun await(check: () -> Boolean) {
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (!check() && System.nanoTime() < until) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(10)
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue("timed out waiting for product path", check())
    }

    private fun sync() {
        val done = AtomicBoolean(false)
        var error: String? = null
        CardSync.sync(ctx, "test") { _, err -> error = err; done.set(true) }
        await { done.get() }
        assertNull(error)
    }

    private fun savedCard(id: String, priority: Int = 0): JSONObject {
        File(CardSync.cardsRoot(ctx), "$id/1/index.html").apply { parentFile!!.mkdirs(); writeText("<p>$id</p>") }
        return JSONObject().put("id", id).put("rev", 1).put("priority", priority).put("title", id)
    }

    @Test fun modeChangesKeepTheVisibleCardUntilANewAssignment() {
        val cards = JSONArray().put(savedCard("earth")).put(savedCard("jelly", 100))
        Store.prefs(ctx).edit().putString("cards", cards.toString()).putInt("slot_101", 3)
            .putString("mode_101", "user").putString("pick_101", "earth")
            .putString("assign", "{\"3\":\"jelly\"}").putString("assign_at", "{\"3\":10}").commit()
        assertEquals("earth", CardSync.content(ctx, 101).cardId)
        CardSync.setMode(ctx, 101, "shared")
        assertEquals("earth", CardSync.content(ctx, 101).cardId)
        CardSync.setMode(ctx, 101, "agent")
        assertEquals("earth", CardSync.content(ctx, 101).cardId)
        Store.prefs(ctx).edit().putString("assign_at", JSONObject().put("3", System.currentTimeMillis() + 1).toString()).commit()
        assertEquals("jelly", CardSync.content(ctx, 101).cardId)
    }

    @Test fun oldResponsesAndAcksCannotReplaceOrClearANewerEdit() {
        CardData.set(ctx, "todo", "{\"text\":\"first\"}", 100, true, 1)
        CardData.set(ctx, "todo", "{\"text\":\"second\"}", 200, false)
        assertFalse(CardData.applyServer(ctx, "todo", "{\"text\":\"old server\"}", 300, 2, 100))
        val sent = CardData.snapshot(ctx, "todo")!!
        CardData.set(ctx, "todo", "{\"text\":\"third\"}", 200, false)
        CardData.acknowledge(ctx, "todo", sent.getLong("at"), 2, 250)
        assertEquals("third", (CardData.data(ctx, "todo") as JSONObject).getString("text"))
        assertTrue("todo" in CardData.dirty(ctx))
        assertEquals(2L, CardData.snapshot(ctx, "todo")!!.getLong("version"))
    }

    @Test fun anEditSavedDuringTheHttpDownloadSurvives() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1).also { releases.add(it) }
        responder = { e ->
            when (e.requestURI.path) {
                "/api/screen/current" -> reply(e, JSONObject().put("cards", JSONArray()).put("dataAt", JSONObject().put("todo", 200)))
                "/api/screen/data/todo" -> {
                    entered.countDown(); release.await(5, TimeUnit.SECONDS)
                    reply(e, JSONObject().put("data", JSONObject().put("text", "old server")).put("at", 200).put("version", 1))
                }
                else -> reply(e, JSONObject())
            }
        }
        val done = AtomicBoolean(false)
        CardSync.sync(ctx, "download-race") { _, _ -> done.set(true) }
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        CardData.set(ctx, "todo", "{\"text\":\"local during request\"}", 300, false)
        release.countDown(); await { done.get() }
        assertEquals("local during request", (CardData.data(ctx, "todo") as JSONObject).getString("text"))
        assertTrue("todo" in CardData.dirty(ctx))
    }

    @Test fun anOldPairingFrameCannotPublishEvenWithTheSameCardIdAndRevision() {
        Store.prefs(ctx).edit().putString("cards", JSONArray().put(savedCard("same")).toString()).putInt("slot_101", 3).commit()
        val oldKey = CardSync.content(ctx, 101).key
        assertTrue(CardSync.publishFrame(ctx, 101, oldKey) { true })
        Store.prefs(ctx).edit().putString("core_token", "token-b").commit()
        var published = false
        assertFalse(CardSync.publishFrame(ctx, 101, oldKey) { published = true; true })
        assertFalse(published)
        assertNotEquals(oldKey, CardSync.content(ctx, 101).key)
    }

    @Test fun offlineEventsUseAcknowledgedBatchesAndKeepAConcurrentTap() {
        val events = JSONArray()
        for (i in 0 until 300) events.put(JSONObject().put("eventKey", "e$i").put("cardId", "a").put("action", "tap"))
        Store.prefs(ctx).edit().putString("pending_events", events.toString()).commit()
        val sizes = mutableListOf<Int>()
        responder = { e ->
            val arr = JSONObject(e.requestBody.bufferedReader().readText()).getJSONArray("events")
            sizes.add(arr.length())
            if (sizes.size == 1) CardSync.recordTap(ctx, Content("card-a-1", "", "a", 1, "a"), "new", "front")
            reply(e, JSONObject().put("received", arr.length()).put("acknowledgedEventKeys", JSONArray().also { ack ->
                for (i in 0 until arr.length()) ack.put(arr.getJSONObject(i).getString("eventKey"))
            }))
        }
        val method = CardSync::class.java.getDeclaredMethod("flushEventsBlocking", Context::class.java, String::class.java).apply { isAccessible = true }
        method.invoke(CardSync, ctx, "token-a")
        assertEquals(listOf(200, 101), sizes)
        assertEquals(0, CardSync.pendingCount(ctx))
    }

    @Test fun scheduledCardsDownloadAheadThenSwitchAndExpireOffline() {
        val now = System.currentTimeMillis()
        responder = { e ->
            if (e.requestURI.path.endsWith("/current")) {
                val base = JSONObject().put("id", "base").put("rev", 1).put("files", JSONArray().put("index.html"))
                val future = JSONObject().put("id", "future").put("rev", 1).put("priority", 100)
                    .put("showFrom", now + 2000).put("showUntil", now + 4000).put("files", JSONArray().put("index.html"))
                reply(e, JSONObject().put("cards", JSONArray().put(base)).put("upcoming", JSONArray().put(future)).put("nextChangeAt", now + 2000))
            } else if (e.requestURI.path.contains("/files/")) {
                val bytes = "<p>cached</p>".toByteArray()
                e.sendResponseHeaders(200, bytes.size.toLong()); e.responseBody.use { it.write(bytes) }; e.close()
            } else reply(e, JSONObject())
        }
        sync()
        assertEquals(2, CardSync.cards(ctx).size)
        assertTrue(File(CardSync.cardsRoot(ctx), "future/1/index.html").isFile)
        Store.prefs(ctx).edit().putInt("slot_101", 3).commit()
        assertEquals("base", CardSync.content(ctx, 101).cardId)
        val before = paths.size
        Thread.sleep(2200)
        CardSync.applyLocalSchedule(ctx) { }
        assertEquals("future", CardSync.content(ctx, 101).cardId)
        Thread.sleep(2200)
        CardSync.applyLocalSchedule(ctx) { }
        assertEquals("base", CardSync.content(ctx, 101).cardId)
        assertEquals(before, paths.size)
    }

    @Test fun blankWidgetTapSyncsEvenJustAfterTheLastSync() {
        responder = { e -> reply(e, if (e.requestURI.path.endsWith("/current")) JSONObject().put("cards", JSONArray()) else JSONObject()) }
        Store.prefs(ctx).edit().putLong("sync_at", System.currentTimeMillis()).commit()
        ctx.sendBroadcast(Intent(ctx, ScreenWidget::class.java).setAction(Screen.ACTION_TAP).putExtra("id", 101).putExtra("idx", -2))
        await { paths.contains("/api/screen/current") && Store.prefs(ctx).getString("sync_result", null) != null }
    }

    @Test fun oldPairingResponsesCannotWriteIntoNewPairingAndEditsAreArchived() {
        CardData.set(ctx, "todo", "{\"text\":\"A private edit\"}", 100, false)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1).also { releases.add(it) }
        responder = { e ->
            entered.countDown(); release.await(5, TimeUnit.SECONDS)
            reply(e, JSONObject().put("at", 101).put("version", 1))
        }
        CardSync.pushData(ctx)
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        CardSync.unpair(ctx)
        Store.prefs(ctx).edit().putString("core_token", "token-b").putString("core_name", "screen-b").commit()
        release.countDown()
        await { Store.logTail(ctx, 20).contains("配对已改变") }
        assertNull(CardData.data(ctx, "todo"))
        assertEquals(0, CardSync.pendingCount(ctx))
        assertTrue(CardData.dirty(ctx).isEmpty())
        val archives = File(ctx.filesDir, "unpaired").listFiles()!!
        assertEquals(1, archives.size)
        assertTrue(File(archives[0], "carddata/todo.json").readText().contains("A private edit"))
        assertEquals(listOf("/api/screen/data"), paths.toList())
    }

    @Test fun deniedReminderPermissionDoesNotAckAndGrantingItDelivers() {
        val reminders = JSONArray().put(JSONObject().put("id", 7).put("text", "学习时间"))
        responder = { e -> reply(e, if (e.requestURI.path.endsWith("/current")) JSONObject().put("cards", JSONArray()).put("reminders", reminders) else JSONObject()) }
        shadowOf(ctx).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        sync()
        assertFalse(paths.contains("/api/screen/reminders/ack"))
        shadowOf(ctx).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        sync()
        assertEquals(1, paths.count { it == "/api/screen/reminders/ack" })
    }
}
