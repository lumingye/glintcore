package app.glintcore.screen

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import android.view.View
import android.widget.RemoteViews
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.ShuffleOrder
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder

/*
 * 音乐：Glint 自己放歌。
 *
 * 手机这边不认识任何音乐平台：歌是 Core 给的 id（比如 "netease:123"），放之前问 Core
 * 「这首歌现在能放的地址」（/api/music/stream/<id>），拿到就放。凭证和取地址都在服务器上。
 * 服务器没开音乐（没有 GLINT_DLC=music）时，音乐页不出现，这里的代码也不会被叫到。
 *
 * 播放器页面（小播放条＋完整播放页、同步歌词、能拖的进度条）的样子参考了
 * gobly2333/Freq（MIT，Copyright (c) 2026 Cici and Sunnymilk）。完整许可证见仓库 THIRD_PARTY_NOTICES.md。
 */

object MusicApi {
    fun enc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    fun get(ctx: Context, path: String): Net.Response =
        Net.request(CardSync.coreUrl(ctx) + path, token = CardSync.token(ctx))

    /** POST / DELETE with the phone's own key (Core only lets the phone change the music switches). */
    fun send(ctx: Context, method: String, path: String, json: String? = null): Net.Response =
        Net.request(CardSync.coreUrl(ctx) + path, method, CardSync.token(ctx), json)

    /** Human words for why a song could not be played, in the app language. */
    fun reasonText(ctx: Context, reason: String?): String = when (reason) {
        "vip" -> Lang.s(ctx, R.string.m_music_vip)
        "login" -> Lang.s(ctx, R.string.m_music_login)
        else -> Lang.s(ctx, R.string.m_music_unavailable)
    }
}

/** One song as the phone keeps it. */
data class MusicTrack(
    val id: String, val title: String, val artist: String, val album: String, val cover: String, val durationMs: Long,
    /** Set on a song the AI slipped in ("下一首放这个"): who and the line they wrote. */
    val from: String = "", val note: String = "",
    /** 这首歌是从哪张歌单点出来放的（AI 塞的歌为空），播放记录靠它归到歌单。 */
    val listId: String = "",
) {
    fun json(): JSONObject = JSONObject().put("id", id).put("title", title).put("artist", artist)
        .put("album", album).put("cover", cover).put("durationMs", durationMs).put("from", from).put("note", note).put("listId", listId)

    fun mediaItem(): MediaItem = MediaItem.Builder()
        .setMediaId(id)
        .setUri(MusicService.uriFor(id))
        .setMediaMetadata(
            MediaMetadata.Builder().setTitle(title).setArtist(artist).setAlbumTitle(album)
                .apply { if (cover.isNotBlank()) setArtworkUri(Uri.parse("$cover?param=400y400")) }
                .setExtras(android.os.Bundle().apply {
                    putString("cover", cover)
                    putLong("durationMs", durationMs)
                    putString("from", from)
                    putString("note", note)
                    putString("listId", listId)
                })
                .build(),
        )
        .build()

    companion object {
        fun from(o: JSONObject) = MusicTrack(
            o.optString("id"), o.optString("title"), o.optString("artist"),
            o.optString("album"), o.optString("cover"), o.optLong("durationMs"),
            o.optString("from"), o.optString("note"), o.optString("listId"),
        )

        fun from(item: MediaItem): MusicTrack {
            val m = item.mediaMetadata
            return MusicTrack(
                item.mediaId, m.title?.toString().orEmpty(), m.artist?.toString().orEmpty(), m.albumTitle?.toString().orEmpty(),
                m.extras?.getString("cover").orEmpty(), m.extras?.getLong("durationMs") ?: 0L,
                m.extras?.getString("from").orEmpty(), m.extras?.getString("note").orEmpty(),
                m.extras?.getString("listId").orEmpty(),
            )
        }
    }
}

/** In-process note of the last playback problem, so the music page can say why a song was skipped. */
object MusicBus {
    @Volatile var error: String? = null
    @Volatile var errorAt = 0L
    private val listeners = mutableListOf<() -> Unit>()
    private val main = Handler(Looper.getMainLooper())

    fun listen(l: () -> Unit) = synchronized(listeners) { listeners += l }
    fun unlisten(l: () -> Unit) = synchronized(listeners) { listeners -= l }
    fun post(text: String?) {
        error = text
        errorAt = System.currentTimeMillis()
        val copy = synchronized(listeners) { listeners.toList() }
        main.post { copy.forEach { it() } }
    }
}

/** 一个播放键的逻辑，App 和桌面小组件共用。不看 isPlaying：缓冲中（网差）也要能点暂停。 */
fun Player.glintToggle() {
    if (playWhenReady && playbackState != Player.STATE_ENDED && playbackState != Player.STATE_IDLE) pause()
    else {
        if (playbackState == Player.STATE_IDLE) prepare()
        if (playbackState == Player.STATE_ENDED) seekToDefaultPosition(0)
        play()
    }
}

/**
 * 桌面小组件在 App 没开时也要能控制播放：用 MediaController 连上播放服务（服务没跑会被拉起），
 * 在主线程执行命令。控制器全进程只留一个，不随手释放，免得播放中途服务被拆掉。
 */
object MusicRemote {
    private val main = Handler(Looper.getMainLooper())
    private var future: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null

    /** 在主线程跑 [block]，不管成败最后调一次 [done]。 */
    fun run(ctx: Context, block: (MediaController) -> Unit, done: () -> Unit) {
        val app = ctx.applicationContext
        main.post {
            val c = controller
            if (c != null && c.isConnected) {
                runCatching { block(c) }
                done()
                return@post
            }
            val f = future ?: MediaController.Builder(app, SessionToken(app, ComponentName(app, MusicService::class.java)))
                .setListener(object : MediaController.Listener {
                    override fun onDisconnected(controller: MediaController) {
                        main.post { if (this@MusicRemote.controller === controller) { this@MusicRemote.controller = null; future = null } }
                    }
                })
                .buildAsync().also { future = it }
            f.addListener({
                val got = runCatching { f.get() }.getOrNull()
                if (got == null) {
                    if (future === f) future = null
                } else {
                    controller = got
                    runCatching { block(got) }
                }
                done()
            }, { main.post(it) })
        }
    }

    /** 换 Core / 断开时放手，下次重新连。 */
    fun release() {
        main.post {
            future?.let { MediaController.releaseFuture(it) }
            future = null
            controller = null
        }
    }
}

@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class MusicService : MediaSessionService() {
    companion object {
        const val SCHEME = "glintmusic"
        private const val QUEUE = "music_queue"
        private const val PLAYS = "music_plays"
        private const val NEXT_SEEN = "music_next_seen"
        private val playsLock = Any()

        /** 每次换 Core / 断开加一；服务创建时记下一份，不一致就不再写盘（免得把旧队列写回来）。 */
        private val wipeGen = AtomicInteger()
        @Volatile private var instance: MusicService? = null

        /** 这个 Core 的短标记（地址＋令牌的哈希），播放记录按它归属。 */
        fun coreKey(url: String, token: String?): String = java.security.MessageDigest.getInstance("SHA-256")
            .digest("$url\n${token.orEmpty()}".toByteArray()).take(8).joinToString("") { "%02x".format(it) }

        /** 换 Core / 断开：让播放服务停下并清空（可从任意线程调）。 */
        fun stopFor(ctx: Context) {
            val app = ctx.applicationContext
            wipeGen.incrementAndGet()
            Handler(Looper.getMainLooper()).post {
                MusicRemote.release()
                instance?.wipe()
                MusicWidget.clear(app)
                app.stopService(Intent(app, MusicService::class.java))
            }
        }

        fun uriFor(trackId: String): Uri = Uri.Builder().scheme(SCHEME).authority("t").appendPath(trackId).build()

        @Volatile var running = false
            private set

        /** The saved queue (also what the widget shows when nothing is playing). */
        fun savedQueue(ctx: Context): JSONObject? =
            Store.prefs(ctx).getString(QUEUE, null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    }

    private var session: MediaSession? = null
    private lateinit var player: ExoPlayer
    private val main = Handler(Looper.getMainLooper())
    private val urls = HashMap<String, Pair<String, Long>>()
    private var fails = 0
    private var gen = wipeGen.get()
    @Volatile private var polling = false

    // 放过的歌：记下这首实际放了多久，换歌时记一笔（放完 / 跳过），攒着传给 Core
    private var curItem: MediaItem? = null
    private var curPlayedMs = 0L
    private var playingSince = 0L

    private fun addPlayed() {
        if (playingSince > 0) {
            val t = SystemClock.elapsedRealtime()
            curPlayedMs += t - playingSince
            playingSince = t
        }
    }

    private fun recordPlay(item: MediaItem?, outcome: String) {
        item ?: return
        if (curPlayedMs < 3_000) return // 点错、一划而过的不算
        if (gen != wipeGen.get()) return // 刚换过 Core，旧的不记
        val t = MusicTrack.from(item)
        val o = JSONObject().put("pid", java.util.UUID.randomUUID().toString()).put("at", System.currentTimeMillis())
            .put("track", t.json().apply { remove("listId") }).put("playedMs", curPlayedMs).put("outcome", outcome)
            .put("listId", t.listId)
            .put("core", coreKey(CardSync.coreUrl(this), CardSync.token(this)))
        synchronized(playsLock) {
            val arr = runCatching { JSONArray(Store.prefs(this).getString(PLAYS, "[]")) }.getOrDefault(JSONArray())
            arr.put(o)
            while (arr.length() > 200) arr.remove(0)
            Store.prefs(this).edit().putString(PLAYS, arr.toString()).apply()
        }
        flushPlays()
    }

    /** Sends what was played to Core (100 a time, up to 3 times); keeps it if Core is not reachable, and tries again later. */
    private fun flushPlays() {
        val app = applicationContext
        // 地址和令牌只取一次：发的内容、发去哪、用谁的令牌必须是同一个 Core
        val url = CardSync.coreUrl(app)
        val token = CardSync.token(app) ?: return
        val key = coreKey(url, token)
        Thread {
            for (round in 0 until 3) {
                val batch = synchronized(playsLock) {
                    val arr = runCatching { JSONArray(Store.prefs(app).getString(PLAYS, "[]")) }.getOrDefault(JSONArray())
                    (0 until arr.length()).map { arr.getJSONObject(it) }.filter { it.optString("core") == key }.take(100)
                }
                if (batch.isEmpty()) return@Thread
                val body = JSONObject().put("items", JSONArray(batch)).toString()
                val r = runCatching { Net.request("$url/api/music/plays", "POST", token, body) }.getOrNull()
                if (r == null || r.code !in 200..299) return@Thread
                val sent = batch.map { it.optString("pid") }.toSet()
                // 新服务器回 ids（它收下或早就有的）；老服务器没有就当整批收了
                val acked = runCatching { JSONObject(r.text).optJSONArray("ids") }.getOrNull()
                    ?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } ?: sent
                val sameCore = coreKey(CardSync.coreUrl(app), CardSync.token(app)) == key
                synchronized(playsLock) {
                    val now = runCatching { JSONArray(Store.prefs(app).getString(PLAYS, "[]")) }.getOrDefault(JSONArray())
                    val left = JSONArray()
                    for (i in 0 until now.length()) now.getJSONObject(i).let {
                        val foreign = it.optString("core") != key
                        // 别的 Core 的记录不再发；只在当前仍是这个 Core 时才清掉，免得误删刚换上的新 Core 的
                        if (!(it.optString("pid") in acked && !foreign) && !(foreign && sameCore)) left.put(it)
                    }
                    Store.prefs(app).edit().putString(PLAYS, left.toString()).apply()
                }
                if (sent.none { it in acked }) return@Thread // 没收下任何一条，别原样再发
            }
        }.start()
    }

    private val tick = object : Runnable {
        override fun run() {
            if (!player.isPlaying) return
            val screenOn = getSystemService(PowerManager::class.java)?.isInteractive != false
            if (screenOn) MusicWidget.progress(this@MusicService, player.currentPosition, player.duration)
            main.postDelayed(this, 1000)
        }
    }

    // 放歌时每 30 秒问一次 Core：AI 有没有塞「下一首」。没在放就不问。
    private val poll = object : Runnable {
        override fun run() {
            if (!player.isPlaying) return
            pollNext()
            flushPlays()
            main.postDelayed(this, 30_000)
        }
    }

    private fun pollNext() {
        if (polling) return
        polling = true
        val app = applicationContext
        Thread {
            val r = runCatching { MusicApi.get(app, "/api/music/next") }.getOrNull()
            val arr = if (r != null && r.ok) runCatching { JSONObject(r.text).optJSONArray("items") }.getOrNull() else null
            if (arr == null || arr.length() == 0) {
                polling = false
                return@Thread
            }
            val items = (0 until arr.length()).map { arr.getJSONObject(it) }
            main.post { insertNext(items) }
        }.start()
    }

    private fun seenNext(): List<String> =
        runCatching { JSONArray(Store.prefs(this).getString(NEXT_SEEN, "[]")) }.getOrDefault(JSONArray()).let { a -> (0 until a.length()).map { a.getString(it) } }

    /** Puts the songs right after the current one (also in shuffle), quietly, then tells Core they arrived. */
    private fun insertNext(items: List<JSONObject>) {
        if (player.mediaItemCount == 0 || gen != wipeGen.get()) { // 先不取走，等开始放歌再插
            polling = false
            return
        }
        val ids = JSONArray()
        val inserted = ArrayList<Int>()
        val seen = seenNext().toMutableList()
        var at = player.currentMediaItemIndex + 1
        for (o in items) {
            val id = o.getString("id")
            ids.put(id) // 已经插过的（上次确认丢了）也要再确认，但不再插第二遍
            if (id in seen) continue
            val t = MusicTrack.from(o.getJSONObject("track")).copy(from = o.optString("from"), note = o.optString("note"), listId = "")
            player.addMediaItem(at, t.mediaItem())
            inserted += at
            at++
            seen += id
        }
        if (inserted.isNotEmpty() && player.shuffleModeEnabled) playNextInShuffle(inserted)
        saveQueue()
        // 先把「已收」记到盘上，再确认；确认丢了下次重发也不会重复插
        if (gen == wipeGen.get())
            Store.prefs(this).edit().putString(NEXT_SEEN, JSONArray(seen.takeLast(200)).toString()).apply()
        if (inserted.isNotEmpty()) Store.log(this, "音乐：插了 ${inserted.size} 首到下一首")
        val app = applicationContext
        val body = JSONObject().put("ids", ids).toString()
        Thread {
            runCatching { Net.request(CardSync.coreUrl(app) + "/api/music/next/ack", "POST", CardSync.token(app), body) }
            polling = false
        }.start()
    }

    /** In shuffle mode new songs would land somewhere random; move them to right after the current one. */
    private fun playNextInShuffle(inserted: List<Int>) {
        val tl = player.currentTimeline
        if (tl.isEmpty) return
        val order = ArrayList<Int>()
        var i = tl.getFirstWindowIndex(true)
        while (i != C.INDEX_UNSET && order.size < tl.windowCount) {
            order += i
            i = tl.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, true)
        }
        order.removeAll(inserted.toSet())
        val pos = order.indexOf(player.currentMediaItemIndex).let { if (it < 0) 0 else it + 1 }
        order.addAll(pos, inserted)
        if (order.size == tl.windowCount && order.toSet().size == order.size)
            player.setShuffleOrder(ShuffleOrder.DefaultShuffleOrder(order.toIntArray(), System.nanoTime()))
    }

    /** Asks Core for a playable address. Runs on the player's loading thread, so it may block. */
    private fun resolve(trackId: String): Uri {
        synchronized(urls) {
            urls[trackId]?.let { (u, until) -> if (System.currentTimeMillis() < until) return Uri.parse(u) }
        }
        val r = try {
            MusicApi.get(this, "/api/music/stream/" + MusicApi.enc(trackId))
        } catch (e: Exception) {
            throw IOException("network: ${e.message}")
        }
        if (!r.ok) {
            val reason = runCatching { JSONObject(r.text).optString("reason") }.getOrNull()
            MusicBus.post(MusicApi.reasonText(this, reason))
            throw IOException("stream ${r.code} ${reason.orEmpty()}")
        }
        val o = JSONObject(r.text)
        val url = o.getString("url")
        if (!url.startsWith("https://")) throw IOException("not https")
        synchronized(urls) { urls[trackId] = url to o.optLong("expiresAt", System.currentTimeMillis() + 600_000) }
        return Uri.parse(url)
    }

    override fun onCreate() {
        super.onCreate()
        running = true
        instance = this
        val http = DefaultHttpDataSource.Factory()
            .setUserAgent("Mozilla/5.0 (Linux; Android) GlintCore")
            .setAllowCrossProtocolRedirects(false)
            .setConnectTimeoutMs(10_000)
            .setReadTimeoutMs(20_000)
        val resolving = ResolvingDataSource.Factory(http) { spec ->
            if (spec.uri.scheme == SCHEME) spec.withUri(resolve(spec.uri.lastPathSegment.orEmpty())) else spec
        }
        player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(resolving))
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                addPlayed()
                playingSince = if (isPlaying) SystemClock.elapsedRealtime() else 0L
                if (isPlaying) {
                    fails = 0
                    main.removeCallbacks(tick)
                    main.post(tick)
                    main.removeCallbacks(poll)
                    main.post(poll)
                } else saveQueue()
                MusicWidget.render(this@MusicService, now())
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                addPlayed()
                val auto = reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO || reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT
                recordPlay(curItem, if (auto) "done" else "skip")
                curItem = mediaItem
                curPlayedMs = 0L
                playingSince = if (player.isPlaying) SystemClock.elapsedRealtime() else 0L
                saveQueue()
                MusicWidget.render(this@MusicService, now())
                MusicWidget.loadCover(this@MusicService, mediaItem?.let { MusicTrack.from(it).cover })
            }

            // 小组件的播放/暂停图标看「想不想放」，所以这两个变化也要刷新
            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                MusicWidget.render(this@MusicService, now())
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                MusicWidget.render(this@MusicService, now())
            }

            override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
                MusicWidget.render(this@MusicService, now())
            }

            override fun onPlayerError(error: PlaybackException) {
                if (MusicBus.error == null || System.currentTimeMillis() - MusicBus.errorAt > 3000)
                    MusicBus.post(Lang.s(this@MusicService, R.string.m_music_unavailable))
                Store.log(this@MusicService, "音乐：放不了 ${player.currentMediaItem?.mediaId} ${error.errorCodeName}")
                // 跳过放不了的歌，连着三首都不行就停下，别一直空转
                fails++
                if (fails < 3 && player.hasNextMediaItem()) {
                    player.seekToNextMediaItem() // playWhenReady 不变：想放才会接着放
                    player.prepare()
                }
            }
        })
        session = MediaSession.Builder(this, player)
            .setCallback(object : MediaSession.Callback {
                // 控制端传过来的歌只有 id；在这里补上「去 Core 要地址」的 uri
                override fun onAddMediaItems(
                    mediaSession: MediaSession,
                    controller: MediaSession.ControllerInfo,
                    mediaItems: MutableList<MediaItem>,
                ): ListenableFuture<MutableList<MediaItem>> =
                    Futures.immediateFuture(mediaItems.map { it.buildUpon().setUri(uriFor(it.mediaId)).build() }.toMutableList())
            })
            .setSessionActivity(openMusicPage(this, 7))
            .build()
        session?.let { addSession(it) } // 不管谁先连上来，都让 Media3 认这个会话（通知、前台服务靠它）
        restoreQueue() // 冷启动后先把上次的队列放回去（不 prepare，真要放时才取地址）
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    /** 服务刚起来时播放器是空的；把存下的队列放回去，让后来连上的控制器（含桌面小组件）能直接接着放。 */
    private fun restoreQueue() {
        if (player.mediaItemCount > 0) return
        val q = savedQueue(this) ?: return
        val arr = q.optJSONArray("items") ?: return
        val lid = q.optString("listId")
        val items = (0 until arr.length()).map {
            MusicTrack.from(arr.getJSONObject(it)).let { t -> if (t.listId.isEmpty() && t.from.isEmpty()) t.copy(listId = lid) else t }.mediaItem()
        }
        if (items.isEmpty()) return
        player.setMediaItems(items, q.optInt("index").coerceIn(0, items.size - 1), q.optLong("positionMs"))
        player.repeatMode = q.optInt("repeat", Player.REPEAT_MODE_ALL)
        player.shuffleModeEnabled = q.optBoolean("shuffle")
    }

    /** 换 Core / 断开时：停掉、清空，之后也不把旧队列写回去。 */
    private fun wipe() {
        curItem = null
        curPlayedMs = 0L
        playingSince = 0L
        player.stop()
        player.clearMediaItems()
        synchronized(urls) { urls.clear() }
        gen = wipeGen.get()
        stopSelf()
    }

    private fun saveQueue() {
        if (player.mediaItemCount == 0 || gen != wipeGen.get()) return
        val arr = JSONArray()
        for (i in 0 until minOf(player.mediaItemCount, 1000)) arr.put(MusicTrack.from(player.getMediaItemAt(i)).json())
        val lid = player.currentMediaItem?.let { MusicTrack.from(it).listId }.orEmpty().ifEmpty { savedQueue(this)?.optString("listId").orEmpty() }
        Store.prefs(this).edit().putString(
            QUEUE,
            JSONObject().put("items", arr).put("index", player.currentMediaItemIndex).put("positionMs", player.currentPosition)
                .put("repeat", player.repeatMode).put("shuffle", player.shuffleModeEnabled)
                .put("listId", lid).toString(),
        ).apply()
    }

    private fun now(): MusicWidget.Now? {
        val item = player.currentMediaItem ?: return null
        val t = MusicTrack.from(item)
        val dur = player.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: t.durationMs
        return MusicWidget.Now(t.title, t.artist, player.currentPosition, dur, player.isPlaying,
            wantPlay = player.playWhenReady && (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING))
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!player.playWhenReady || player.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        main.removeCallbacks(tick)
        main.removeCallbacks(poll)
        addPlayed()
        recordPlay(curItem, "stop")
        saveQueue()
        session?.release()
        session = null
        player.release()
        running = false
        if (instance === this) instance = null
        MusicWidget.render(this, null)
        super.onDestroy()
    }
}

fun openMusicPage(ctx: Context, code: Int): PendingIntent = PendingIntent.getActivity(
    ctx, code,
    Intent(ctx, MainActivity::class.java).putExtra(MainActivity.EXTRA_OPEN, "music")
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
)

/** A small "now playing" widget: cover, title, a clock that runs by itself, a progress bar, three buttons. */
class MusicWidget : AppWidgetProvider() {
    data class Now(val title: String, val artist: String, val positionMs: Long, val durationMs: Long, val playing: Boolean,
                   val at: Long = SystemClock.elapsedRealtime(),
                   /** 想放（含缓冲中）：图标按这个显示暂停；时钟仍按 [playing] 走。 */
                   val wantPlay: Boolean = playing) {
        /** Where playback is now, counting the time since this was taken. */
        fun position(): Long = if (playing) positionMs + (SystemClock.elapsedRealtime() - at) else positionMs
    }

    /** 按钮发的是广播：App 没在前台也能收到，再用 MediaController 去操作播放服务。 */
    override fun onReceive(context: Context, intent: Intent) {
        val act = intent.action
        if (act != ACT_TOGGLE && act != ACT_NEXT && act != ACT_PREV) {
            super.onReceive(context, intent)
            return
        }
        val pending = goAsync()
        val finished = AtomicBoolean(false)
        val finish = { if (finished.compareAndSet(false, true)) pending.finish() }
        Handler(Looper.getMainLooper()).postDelayed(finish, 8_000) // 连不上就别一直占着广播
        MusicRemote.run(context, { p ->
            when (act) {
                ACT_TOGGLE -> p.glintToggle()
                ACT_NEXT -> if (p.hasNextMediaItem()) p.seekToNextMediaItem()
                ACT_PREV -> p.seekToPrevious()
            }
        }, finish)
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        render(context, null)
    }

    companion object {
        const val ACT_TOGGLE = "app.glintcore.music.TOGGLE"
        const val ACT_NEXT = "app.glintcore.music.NEXT"
        const val ACT_PREV = "app.glintcore.music.PREV"

        @Volatile private var cover: Bitmap? = null
        @Volatile private var coverUrl: String? = null
        @Volatile private var last: Now? = null

        private fun ids(ctx: Context): IntArray =
            AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, MusicWidget::class.java))

        private fun fmt(ms: Long): String {
            val s = (ms / 1000).coerceAtLeast(0)
            return "%d:%02d".format(s / 60, s % 60)
        }

        private fun button(ctx: Context, action: String, code: Int): PendingIntent =
            PendingIntent.getBroadcast(ctx, code, Intent(ctx, MusicWidget::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE)

        /** 换 Core / 断开：忘掉上一首，回到空白样子。 */
        fun clear(ctx: Context) {
            last = null
            cover = null
            coverUrl = null
            render(ctx, null)
        }

        fun render(ctx: Context, now: Now?) {
            val ids = ids(ctx)
            if (ids.isEmpty()) return
            // 播放器没在跑时，显示上次放到哪（按播放键接着放）
            val shown = now ?: (if (MusicService.running) last else null) ?: MusicService.savedQueue(ctx)?.let { q ->
                val arr = q.optJSONArray("items")
                val i = q.optInt("index")
                if (arr == null || i !in 0 until arr.length()) null
                else MusicTrack.from(arr.getJSONObject(i)).let { Now(it.title, it.artist, q.optLong("positionMs"), it.durationMs, false) }
            }
            last = shown
            val rv = RemoteViews(ctx.packageName, R.layout.music_widget)
            val l = Lang.context(ctx)
            if (shown == null) {
                rv.setTextViewText(R.id.m_title, l.getString(R.string.music_idle))
                rv.setTextViewText(R.id.m_artist, l.getString(R.string.music_idle_hint))
                rv.setViewVisibility(R.id.m_controls, View.GONE)
                rv.setViewVisibility(R.id.m_progress_row, View.GONE)
                rv.setImageViewResource(R.id.m_cover, R.drawable.music_cover_empty)
            } else {
                rv.setTextViewText(R.id.m_title, shown.title)
                rv.setTextViewText(R.id.m_artist, shown.artist)
                rv.setViewVisibility(R.id.m_controls, View.VISIBLE)
                rv.setViewVisibility(R.id.m_progress_row, View.VISIBLE)
                val c = cover
                if (c != null) rv.setImageViewBitmap(R.id.m_cover, c) else rv.setImageViewResource(R.id.m_cover, R.drawable.music_cover_empty)
                rv.setImageViewResource(R.id.m_play, if (shown.wantPlay) R.drawable.music_ic_pause else R.drawable.music_ic_play)
                // 时间自己走：只在开始、暂停、跳转时设一次，不用一直刷新
                val pos = shown.position()
                rv.setChronometer(R.id.m_time, SystemClock.elapsedRealtime() - pos, null, shown.playing)
                rv.setTextViewText(R.id.m_total, fmt(shown.durationMs))
                val max = (shown.durationMs / 1000).toInt().coerceAtLeast(1)
                rv.setProgressBar(R.id.m_bar, max, (pos / 1000).toInt().coerceIn(0, max), false)
                rv.setOnClickPendingIntent(R.id.m_play, button(ctx, ACT_TOGGLE, 1))
                rv.setOnClickPendingIntent(R.id.m_next, button(ctx, ACT_NEXT, 2))
                rv.setOnClickPendingIntent(R.id.m_prev, button(ctx, ACT_PREV, 3))
            }
            rv.setOnClickPendingIntent(R.id.m_root, openMusicPage(ctx, 8))
            AppWidgetManager.getInstance(ctx).updateAppWidget(ids, rv)
        }

        /** Moves only the progress bar (the clock runs by itself). Called once a second while playing and the screen is on. */
        fun progress(ctx: Context, positionMs: Long, durationMs: Long) {
            val ids = ids(ctx)
            if (ids.isEmpty() || durationMs <= 0) return
            val rv = RemoteViews(ctx.packageName, R.layout.music_widget)
            val max = (durationMs / 1000).toInt().coerceAtLeast(1)
            rv.setProgressBar(R.id.m_bar, max, (positionMs / 1000).toInt().coerceIn(0, max), false)
            AppWidgetManager.getInstance(ctx).partiallyUpdateAppWidget(ids, rv)
        }

        /** Rounds the cover's corners in the picture itself (a home-screen widget cannot clip an image). */
        private fun rounded(src: Bitmap): Bitmap {
            val n = minOf(src.width, src.height)
            val out = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
            val c = android.graphics.Canvas(out)
            val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG or android.graphics.Paint.FILTER_BITMAP_FLAG)
            paint.shader = android.graphics.BitmapShader(src, android.graphics.Shader.TileMode.CLAMP, android.graphics.Shader.TileMode.CLAMP).apply {
                setLocalMatrix(android.graphics.Matrix().apply { setTranslate(-(src.width - n) / 2f, -(src.height - n) / 2f) })
            }
            val r = n * 14f / 54f // 和 54dp 封面上的 14dp 圆角一样
            c.drawRoundRect(android.graphics.RectF(0f, 0f, n.toFloat(), n.toFloat()), r, r, paint)
            return out
        }

        /** Fetches a small cover for the widget in the background, then redraws. */
        fun loadCover(ctx: Context, url: String?) {
            if (url.isNullOrBlank()) {
                cover = null
                coverUrl = null
                return
            }
            if (url == coverUrl && cover != null) return
            coverUrl = url
            val app = ctx.applicationContext
            Thread {
                val bmp = runCatching {
                    val r = Net.request("$url?param=200y200")
                    if (r.ok) BitmapFactory.decodeByteArray(r.body, 0, r.body.size)?.let(::rounded) else null
                }.getOrNull()
                if (coverUrl == url) {
                    cover = bmp
                    Handler(Looper.getMainLooper()).post { render(app, last) }
                }
            }.start()
        }
    }
}
