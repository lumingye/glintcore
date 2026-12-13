package app.glintcore.screen

import android.annotation.SuppressLint
import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.Window
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.net.URI
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.ceil

/** Hosts only bundled management UI. Core network and Launcher operations stay in Android. */
class MainActivity : Activity() {
    companion object {
        /** "music" opens the music page (from the music widget or the playback notification). */
        const val EXTRA_OPEN = "open"
    }

    private lateinit var web: WebView
    private var ready = false
    private var pairing = false
    private var syncing = false
    private var lastError: String? = null
    private val pendingRules = mutableSetOf<String>()
    private val preferences get() = Store.prefs(this)
    private val widgetManager get() = AppWidgetManager.getInstance(this)
    private val dark get() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(Lang.context(newBase))
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        updateSystemBars()
        web = WebView(this).apply {
            setBackgroundColor(window.statusBarColor)
            settings.javaScriptEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.setSupportMultipleWindows(false)
            settings.textZoom = 100
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                    PhoneUiAssets.serve(assets, request.url, request.method)
            }
            addJavascriptInterface(UiBridge(), "GlintPhone")
        }
        setContentView(web)
        web.loadUrl(PhoneUiAssets.ENTRY)
        pendingOpen = intent?.getStringExtra(EXTRA_OPEN)
        MusicBus.listen(musicChanged)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        pendingOpen = intent.getStringExtra(EXTRA_OPEN)
        if (ready) openPending()
    }

    private fun openPending() {
        val page = pendingOpen ?: return
        pendingOpen = null
        if (page == "music") web.evaluateJavascript("window.glintPhoneOpen?.('music')", null)
    }

    override fun onResume() {
        super.onResume()
        CardSync.armPeriodic(applicationContext)
        Sound.flushPending(this)
        publish()
        if (CardSync.token(this) != null) {
            sync("打开 app", quiet = true)
            checkMusic()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        publish()
    }

    @Deprecated("Android 10-compatible back handling")
    override fun onBackPressed() {
        if (!ready) {
            super.onBackPressed()
            return
        }
        web.evaluateJavascript("window.glintPhoneBack?.() === true") { handled ->
            if (handled != "true") super.onBackPressed()
        }
    }

    override fun onDestroy() {
        ready = false
        MusicBus.unlisten(musicChanged)
        musicFuture?.let { MediaController.releaseFuture(it) }
        musicFuture = null
        musicController = null
        web.removeJavascriptInterface("GlintPhone")
        web.destroy()
        super.onDestroy()
    }

    private fun updateSystemBars() {
        val canvas = if (dark) 0xff0c0c0b.toInt() else 0xfffcfcfa.toInt()
        window.statusBarColor = canvas
        window.navigationBarColor = canvas
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = if (dark) 0 else
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
    }

    private inner class UiBridge {
        @JavascriptInterface
        fun send(raw: String) {
            if (raw.length > 4096) return
            val action = runCatching { JSONObject(raw) }.getOrNull() ?: return
            runOnUiThread {
                if (isFinishing || isDestroyed || web.url != PhoneUiAssets.ENTRY) return@runOnUiThread
                handle(action)
            }
        }
    }

    internal fun handle(action: JSONObject) {
        val type = action.optString("type")
        if (type == "ready") {
            ready = true
            publish()
            openPending()
            return
        }
        if (!ready) return
        if (type == "lang") {
            setLanguage(action.optString("value"))
            return
        }
        if (type == "pair") {
            pair(action.optString("url"), action.optString("code"))
            return
        }
        if (pairing || CardSync.token(this) == null) return
        when (type) {
            "sync" -> sync("手动")
            "unpair" -> unpair()
            "redraw" -> redraw()
            "clearCache" -> clearFrames()
            "copyDiagnostics" -> copyDiagnostics()
            "exactAlarms" -> openAlarmSettings()
            "agentName" -> {
                CardSync.setAgentName(this, action.optString("value"))
                publish()
                message(Lang.s(this, R.string.m_agent_renamed))
            }
            "setting" -> setSetting(action.optString("name"), action.optBoolean("value"))
            "widget" -> changeWidget(action)
            "card" -> changeCard(action.optString("id"), action.optBoolean("discarded"))
            "rule" -> changeRule(action.optString("id"), action.optBoolean("enabled"))
            "calibrate" -> calibrate(action.optDouble("x"), action.optDouble("y"))
            else -> if (type.startsWith("music")) music(type, action)
        }
    }

    // ---- 音乐（服务器开了 GLINT_DLC=music 才有）----

    private var musicFuture: ListenableFuture<MediaController>? = null
    private var musicController: MediaController? = null
    private val musicTracks = HashMap<String, List<MusicTrack>>()
    private var pendingOpen: String? = null
    private val musicChanged: () -> Unit = { pushMusicState() }

    /** 换 Core / 断开后丢掉旧的控制器，下次用时重新连。 */
    private fun dropMusic() {
        musicFuture?.let { MediaController.releaseFuture(it) }
        musicFuture = null
        musicController = null
        pushMusicState()
    }

    private fun musicPush(o: JSONObject) {
        if (ready && !isFinishing && !isDestroyed)
            web.evaluateJavascript("window.glintMusicUpdate?.(" + JSONObject.quote(o.toString()) + ")", null)
    }

    /** Connects to the playback service (starting it if needed), then runs [block] on the main thread. */
    private fun withMusic(block: (MediaController) -> Unit) {
        musicController?.let {
            block(it)
            return
        }
        val f = musicFuture ?: MediaController.Builder(this, SessionToken(this, ComponentName(this, MusicService::class.java)))
            .buildAsync().also { musicFuture = it }
        f.addListener({
            if (isFinishing || isDestroyed) return@addListener
            val c = runCatching { f.get() }.getOrNull() ?: return@addListener
            if (musicController == null) {
                musicController = c
                c.addListener(object : Player.Listener {
                    override fun onEvents(player: Player, events: Player.Events) = pushMusicState()
                })
            }
            block(c)
            pushMusicState()
        }, mainExecutor)
    }

    /** Asks Core whether music is on. The music tab only shows when it is. */
    private fun checkMusic() {
        val app = applicationContext
        Thread {
            val r = runCatching { MusicApi.get(app, "/api/music/lists") }.getOrNull()
            val on = r?.ok == true
            runOnUiThread {
                if (preferences.getBoolean("music_on", false) != on) {
                    preferences.edit().putBoolean("music_on", on).apply()
                    publish()
                }
                if (on && r != null) musicPush(JSONObject().put("kind", "lists").put("lists", JSONObject(r.text).optJSONArray("lists") ?: JSONArray()))
            }
        }.start()
    }

    private fun musicFetch(path: String, done: (Net.Response?) -> Unit) {
        val app = applicationContext
        Thread {
            val r = runCatching { MusicApi.get(app, path) }.getOrNull()
            runOnUiThread { if (!isFinishing && !isDestroyed) done(r) }
        }.start()
    }

    /** Reads (GET) or partly updates (POST) the music switches on Core, then pushes the full answer to the page. */
    private fun musicPrefs(method: String, body: String?) {
        val app = applicationContext
        Thread {
            val r = runCatching { MusicApi.send(app, method, "/api/music/prefs", body) }.getOrNull()
            val prefs = if (r?.ok == true) runCatching { JSONObject(r.text) }.getOrNull() else null
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                val o = JSONObject().put("kind", "prefs")
                if (prefs != null) o.put("prefs", prefs) else o.put("error", r?.let { Net.errorOf(it) } ?: Lang.s(this, R.string.m_music_offline))
                musicPush(o)
                // 改没成：再读一次，让开关回到服务器真实的样子
                if (prefs == null && method == "POST") musicPrefs("GET", null)
            }
        }.start()
    }

    private fun music(type: String, a: JSONObject) {
        when (type) {
            "musicHello" -> {
                musicFetch("/api/music/lists") { r ->
                    musicPush(
                        if (r?.ok == true) JSONObject().put("kind", "lists").put("lists", JSONObject(r.text).optJSONArray("lists") ?: JSONArray())
                        else JSONObject().put("kind", "lists").put("lists", JSONArray()).put("error", r?.let { Net.errorOf(it) } ?: Lang.s(this, R.string.m_music_offline)),
                    )
                }
                if (MusicService.running) withMusic { } else pushMusicState()
            }
            "musicList" -> {
                val id = a.optString("id")
                musicFetch("/api/music/lists/" + MusicApi.enc(id)) { r ->
                    if (r?.ok == true) {
                        val o = JSONObject(r.text)
                        val arr = o.optJSONArray("tracks") ?: JSONArray()
                        musicTracks[id] = (0 until arr.length()).map { MusicTrack.from(arr.getJSONObject(it)) }
                        musicPush(JSONObject().put("kind", "list").put("list", o))
                    } else musicPush(JSONObject().put("kind", "list").put("id", id).put("error", r?.let { Net.errorOf(it) } ?: Lang.s(this, R.string.m_music_offline)))
                }
            }
            "musicPlay" -> {
                val id = a.optString("listId")
                val tracks = musicTracks[id] ?: return
                if (tracks.isEmpty()) return
                val shuffle = a.optBoolean("shuffle")
                val start = if (a.has("index")) a.optInt("index").coerceIn(0, tracks.size - 1) else if (shuffle) tracks.indices.random() else 0
                preferences.edit().putString("music_list_id", id).apply()
                MusicBus.error = null
                withMusic { c ->
                    c.shuffleModeEnabled = shuffle
                    c.repeatMode = Player.REPEAT_MODE_ALL
                    c.setMediaItems(tracks.map { it.copy(listId = id).mediaItem() }, start, 0L)
                    c.prepare()
                    c.play()
                }
            }
            "musicToggle" -> withMusic { it.glintToggle() } // 服务启动时已恢复队列，空的就是没有可放的
            "musicNext" -> withMusic { if (it.hasNextMediaItem()) it.seekToNextMediaItem() }
            "musicPrev" -> withMusic { it.seekToPrevious() }
            "musicSeek" -> withMusic { it.seekTo(a.optLong("ms").coerceAtLeast(0)) }
            "musicRepeat" -> withMusic { it.repeatMode = a.optInt("value").coerceIn(0, 2) }
            "musicShuffle" -> withMusic { it.shuffleModeEnabled = a.optBoolean("value") }
            // 开关在 Core 上，由 Core 执行；手机只负责读、改、清空，结果推回页面
            "musicPrefsGet" -> musicPrefs("GET", null)
            "musicPrefsSet" -> musicPrefs("POST", a.optJSONObject("prefs")?.toString() ?: return)
            "musicPlaysClear" -> {
                val app = applicationContext
                Thread {
                    val r = runCatching { MusicApi.send(app, "DELETE", "/api/music/plays") }.getOrNull()
                    runOnUiThread {
                        if (!isFinishing && !isDestroyed)
                            musicPush(JSONObject().put("kind", "prefs").apply { if (r?.ok == true) put("cleared", true) else put("error", r?.let { Net.errorOf(it) } ?: Lang.s(this@MainActivity, R.string.m_music_offline)) })
                    }
                }.start()
            }
            "musicLyric" -> {
                val id = a.optString("id")
                musicFetch("/api/music/lyric/" + MusicApi.enc(id)) { r ->
                    val o = if (r?.ok == true) JSONObject(r.text) else JSONObject()
                    musicPush(JSONObject().put("kind", "lyric").put("id", id).put("lrc", o.optString("lrc")).put("tlrc", o.optString("tlrc")))
                }
            }
        }
    }

    private fun pushMusicState() {
        val o = JSONObject().put("kind", "state")
        val err = MusicBus.error?.takeIf { System.currentTimeMillis() - MusicBus.errorAt < 8000 }
        o.put("error", err ?: JSONObject.NULL)
        val c = musicController
        val item = c?.currentMediaItem
        if (c == null || item == null) {
            o.put("track", JSONObject.NULL)
        } else {
            val t = MusicTrack.from(item)
            val dur = c.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: t.durationMs
            o.put("track", t.json()).put("positionMs", c.currentPosition).put("durationMs", dur)
                .put("at", System.currentTimeMillis()).put("playing", c.isPlaying)
                .put("buffering", c.playbackState == Player.STATE_BUFFERING && c.playWhenReady)
                .put("index", c.currentMediaItemIndex).put("count", c.mediaItemCount)
                .put("repeat", c.repeatMode).put("shuffle", c.shuffleModeEnabled)
                .put("listId", preferences.getString("music_list_id", "") ?: "")
        }
        musicPush(o)
    }

    private fun pair(rawUrl: String, code: String) {
        if (pairing) return
        val url = rawUrl.trim().trimEnd('/')
        val uri = runCatching { URI(url) }.getOrNull()
        if (uri?.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null || uri.query != null || uri.fragment != null) {
            message(Lang.s(this, R.string.m_bad_url))
            return
        }
        if (!code.matches(Regex("[0-9]{6}"))) {
            message(Lang.s(this, R.string.m_bad_code))
            return
        }
        pairing = true
        lastError = null
        publish()
        CardSync.pair(this, url, code) { error ->
            pairing = false
            lastError = error
            if (error == null) {
                CardSync.armPeriodic(applicationContext)
                dropMusic()
                message(Lang.s(this, R.string.m_paired))
                sync("刚配对", quiet = true)
            } else message(Lang.s(this, R.string.m_pair_failed, error))
            publish()
        }
    }

    private fun unpair() {
        try {
            CardSync.unpair(this)
        } catch (_: Exception) {
            message(Lang.s(this, R.string.m_unpair_blocked))
            return
        }
        lastError = null
        dropMusic()
        CardSync.redrawAll(this, "断开") { publish() }
        publish()
        message(Lang.s(this, R.string.m_unpaired))
    }

    private fun sync(reason: String, quiet: Boolean = false) {
        if (syncing || CardSync.token(this) == null) return
        val requestToken = CardSync.token(this)
        syncing = true
        publish()
        CardSync.sync(this, reason) { changed, error ->
            syncing = false
            if (requestToken == CardSync.token(this)) {
                lastError = error
                if (!quiet && error == null) message(Lang.s(this, if (changed) R.string.m_cards_updated else R.string.m_up_to_date))
            }
            publish()
        }
    }

    private fun changeWidget(action: JSONObject) {
        val id = action.optString("id").toIntOrNull()?.takeIf { it in widgetIds() } ?: return
        val requestedMode = when (action.optString("manager")) {
            "agent" -> "agent"
            "user" -> "user"
            "shared" -> "shared"
            else -> CardSync.mode(this, id)
        }
        val old = CardSync.content(this, id)
        val cardId = action.optString("cardId").takeIf { it.isNotBlank() }
        if (cardId != null && CardSync.activeCards(this).none { it.id == cardId }) {
            message(Lang.s(this, R.string.m_card_unavailable))
            publish()
            return
        }
        val changedMode = requestedMode != CardSync.mode(this, id)
        val changedCard = cardId != null && cardId != old.cardId
        if (!changedMode && !changedCard) return
        if (changedMode) CardSync.setMode(this, id, requestedMode)
        if (changedCard) {
            CardSync.setPick(this, id, cardId)
            if (requestedMode == "agent") CardSync.setMode(this, id, "shared", cardId)
        }
        publish()
        RenderQueue.enqueue(this, listOf(id), "换卡", false) {
            publish()
            sync("换卡", quiet = true)
        }
        message(Lang.s(this, R.string.m_widget_updated))
    }

    private fun changeCard(id: String, discarded: Boolean) {
        if (discarded) {
            val card = CardSync.cards(this).firstOrNull { it.id == id } ?: return
            CardSync.hide(this, card)
            message(Lang.s(this, R.string.m_card_discarded))
        } else {
            if (!CardSync.hidden(this).has(id)) return
            CardSync.unhide(this, id)
            message(Lang.s(this, R.string.m_card_restored))
        }
        publish()
        sync(if (discarded) "不要这张" else "恢复卡片", quiet = true)
    }

    private fun changeRule(id: String, enabled: Boolean) {
        val current = CardSync.ruleById(this, id) ?: return
        if (!pendingRules.add(id)) return
        CardSync.toggleRule(this, id, enabled) { error ->
            pendingRules.remove(id)
            if (error != null) message(Lang.s(this, R.string.m_rule_failed, error))
            else if (enabled && current.optBoolean("toUser")) askNotifications()
            publish()
        }
    }

    private fun askNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && !Notify.allowed(this))
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 7)
    }

    private fun setSetting(name: String, value: Boolean) {
        val key = when (name) {
            "chimeOnPush" -> "chime_on"
            "notifyBar" -> "notify_on"
            "quietHours" -> "chime_night_quiet"
            else -> return
        }
        preferences.edit().putBoolean(key, value).apply()
        publish()
        if (name == "notifyBar" && value) askNotifications()
    }

    private fun setLanguage(value: String) {
        if (!Lang.set(this, value)) return
        val app = applicationContext
        // The welcome card follows the language; redraw once the new locale has taken effect.
        web.postDelayed({ CardSync.redrawAll(app, "language", force = false) { } }, 600)
        // 12-13: no recreate() any more — that was the white flash. The manifest says this activity handles
        // locale changes itself (configChanges), so Android 13+ calls onConfigurationChanged instead of
        // rebuilding it, and the phone UI just swaps its words in place. Older versions read the choice
        // from preferences on every Lang.s(), so publishing again is enough.
        if (Build.VERSION.SDK_INT < 33) publish()
    }

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        if (ready) publish()
    }

    private fun openAlarmSettings() {
        if (Build.VERSION.SDK_INT < 31 || CardSync.exactAlarmsAllowed(this)) return
        runCatching {
            startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName")))
        }.onFailure { message(Lang.s(this, R.string.m_alarm_settings)) }
    }

    private fun calibrate(x: Double, y: Double) {
        if (!x.isFinite() || !y.isFinite()) {
            message(Lang.s(this, R.string.m_bad_scale))
            return
        }
        preferences.edit().putFloat("cal_kx", x.coerceIn(0.5, 2.0).toFloat())
            .putFloat("cal_ky", y.coerceIn(0.5, 2.0).toFloat()).apply()
        publish()
        redraw("尺寸校准")
    }

    private fun clearFrames() {
        val frames = File(filesDir, "frames")
        val bytes = Store.sizeOf(frames)
        if (!frames.deleteRecursively()) {
            message(Lang.s(this, R.string.m_cache_left))
            publish()
            return
        }
        preferences.edit().remove("attached_dir").apply()
        message(Lang.s(this, R.string.m_cache_cleared, Store.human(bytes)))
        publish()
        CardSync.redrawAll(this, "清理后重画", force = true) { publish() }
    }

    private fun redraw(reason: String = "手动重画") {
        if (widgetIds().isEmpty()) {
            message(Lang.s(this, R.string.m_no_widgets))
            return
        }
        message(Lang.plural(this, R.plurals.m_redraw_start, widgetIds().size, widgetIds().size))
        CardSync.redrawAll(this, reason, force = true) { publish() }
    }

    private fun widgetIds(): IntArray = widgetManager.getAppWidgetIds(ComponentName(this, ScreenWidget::class.java))
    private fun kb(bytes: Long) = ceil(bytes / 1024.0).toLong()
    private fun time(at: Long): String = if (at > 0) SimpleDateFormat("MM-dd HH:mm", Locale.US).format(Date(at)) else "—"

    private fun rulesJson(rules: List<JSONObject>): JSONArray = JSONArray().apply {
        for (rule in rules) {
            val agent = CardSync.agentName(this@MainActivity)
            val title = if (rule.optString("kind") == "change") {
                if (rule.optInt("slot") == 0) Lang.s(this@MainActivity, R.string.rule_change_card, agent) else Lang.s(this@MainActivity, R.string.rule_change_widget, agent)
            }
            else rule.optString("time") + " · " + when (rule.optString("check")) {
                "study" -> Lang.s(this@MainActivity, R.string.rule_study)
                "mistakes" -> Lang.s(this@MainActivity, R.string.rule_mistakes)
                else -> rule.optString("text").ifBlank { Lang.s(this@MainActivity, R.string.rule_reminder) }.take(14)
            }
            put(JSONObject().put("id", rule.optString("id")).put("label", title).put("enabled", rule.optBoolean("enabled")))
        }
    }

    internal fun snapshot(): JSONObject {
        val ids = widgetIds()
        val paired = CardSync.token(this) != null
        val mode = when {
            !paired -> "unpaired"
            syncing -> "syncing"
            lastError != null -> "offline"
            ids.isEmpty() -> "empty_widgets"
            else -> "connected"
        }
        val widgets = JSONArray()
        for (id in ids.sortedBy { CardSync.slot(this, it) }) {
            val slot = CardSync.slot(this, id)
            val current = CardSync.content(this, id)
            val sizes = Sizes.of(this, widgetManager, id)
            val manager = when (CardSync.mode(this, id)) {
                "user" -> "user"
                "shared" -> "shared"
                else -> "agent"
            }
            val frameTime = preferences.getString("dir_$id", null)?.let { File(it, "meta.json").lastModified() } ?: 0L
            widgets.put(JSONObject().put("id", id.toString()).put("number", slot)
                .put("size", "${sizes.w}×${sizes.h} dp").put("manager", manager)
                .put("cardId", current.cardId ?: JSONObject.NULL).put("lastUpdated", time(frameTime))
                .put("rules", rulesJson(CardSync.rules(this, slot)))
                .put("cardRules", rulesJson(CardSync.rulesForCard(this, current.cardId))))
        }
        val cards = JSONArray()
        val selectable = CardSync.activeCards(this).map { it.id }.toSet()
        for (card in CardSync.cards(this)) {
            cards.put(JSONObject().put("id", card.id).put("name", card.title.ifBlank { card.id })
                .put("sizeKb", kb(Store.sizeOf(File(CardSync.cardsRoot(this), card.id))))
                .put("updatedAt", time(card.updatedAt)).put("revision", "r${card.rev}")
                .put("discarded", false).put("selectable", card.id in selectable)
                .put("rules", rulesJson(CardSync.rulesForCard(this, card.id))))
        }
        val hidden = CardSync.hidden(this)
        for (id in hidden.keys())
            cards.put(JSONObject().put("id", id).put("name", hidden.optString(id).ifBlank { id })
                .put("sizeKb", 0).put("updatedAt", Lang.s(this, R.string.card_removed)).put("revision", "—").put("discarded", true))
        val logs = JSONArray()
        Store.logTail(this, 40).lineSequence().filter { it.isNotBlank() }.toList().asReversed().forEach { line ->
            logs.put(JSONObject().put("time", line.take(14)).put("level", "INFO").put("message", line.drop(14).trim()))
        }
        val frames = Store.sizeOf(File(filesDir, "frames"))
        val diagnostics = JSONArray()
        for ((key, value) in listOf(
            "CLIENT" to Store.versionName(this),
            "SDK" to Build.VERSION.SDK_INT.toString(),
            Lang.s(this, R.string.diag_last_sync) to time(preferences.getLong("sync_at", 0)),
            Lang.s(this, R.string.diag_next_timed) to time(preferences.getLong("next_change_at", 0)),
            Lang.s(this, R.string.diag_unsent_taps) to Lang.s(this, R.string.diag_count_taps, CardSync.pendingCount(this)),
            Lang.s(this, R.string.diag_unsent_edits) to Lang.s(this, R.string.diag_count_cards, CardData.dirty(this).size),
            Lang.s(this, R.string.diag_edit_sync) to (preferences.getString("data_sync_error", null) ?: Lang.s(this, R.string.diag_ok)),
            Lang.s(this, R.string.diag_render_cache) to Store.human(frames),
        )) diagnostics.put(JSONArray().put(key).put(value))
        return JSONObject().put("theme", if (dark) "dark" else "light").put("mode", mode)
            .put("serverUrl", CardSync.coreUrl(this)).put("paired", paired).put("pairing", pairing)
            .put("error", lastError ?: JSONObject.NULL).put("agentName", CardSync.agentName(this))
            .put("widgets", widgets).put("cards", cards).put("renderedCacheKb", kb(frames)).put("logs", logs)
            .put("chimeOnPush", Sound.chimeOn(this)).put("notifyBar", Notify.on(this) && Notify.allowed(this))
            .put("quietHours", Sound.nightQuiet(this)).put("exactAlarms", CardSync.exactAlarmsAllowed(this))
            .put("scaleX", preferences.getFloat("cal_kx", 1f).toDouble()).put("scaleY", preferences.getFloat("cal_ky", 1f).toDouble())
            .put("diagnostics", diagnostics).put("lang", Lang.code(this)).put("langChoice", Lang.choice(this))
            .put("music", paired && preferences.getBoolean("music_on", false))
    }

    private fun copyDiagnostics() {
        val details = buildString {
            appendLine("版本 ${Store.versionName(this@MainActivity)} · SDK ${Build.VERSION.SDK_INT} · density ${resources.displayMetrics.density}")
            appendLine("连接 ${CardSync.coreUrl(this@MainActivity)} · ${preferences.getString("core_name", "")}")
            appendLine("手机上的卡：${CardSync.cards(this@MainActivity).joinToString("、") { it.title.ifBlank { it.id } }}")
            appendLine("同步 ${time(preferences.getLong("sync_at", 0))} ${preferences.getString("sync_result", "")}")
            appendLine("下次定时 ${time(preferences.getLong("next_change_at", 0))}")
            appendLine("待传点击 ${CardSync.pendingCount(this@MainActivity)} · 待传编辑 ${CardData.dirty(this@MainActivity).size}")
            for (id in widgetIds()) {
                appendLine(preferences.getString("diag_$id", "#$id 还没画过"))
                appendLine("  当前 ${preferences.getString("state_$id", "—")} · 点击 ${preferences.getLong("tapms_$id", -1)}ms")
            }
            appendLine(preferences.getString("events", ""))
            appendLine(Store.logTail(this@MainActivity, 40))
        }
        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
            .setPrimaryClip(ClipData.newPlainText("glint-screen", details))
        message(Lang.s(this, R.string.m_diag_copied))
    }

    private fun publish() {
        if (ready && !isFinishing && !isDestroyed)
            web.evaluateJavascript("window.glintPhoneUpdate?.(" + JSONObject.quote(snapshot().toString()) + ")", null)
    }

    private fun message(text: String) {
        if (ready && !isFinishing && !isDestroyed)
            web.evaluateJavascript("window.glintPhoneMessage?.(" + JSONObject.quote(text) + ")", null)
    }
}

internal object PhoneUiAssets {
    private const val HOST = "appassets.androidplatform.net"
    private const val PREFIX = "/phone-ui/"
    const val ENTRY = "https://$HOST${PREFIX}index.html"
    private val filePath = Regex("[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*")

    /** Song covers for the music page, fetched by the app (the page itself may only load its own files). */
    private val covers = object : android.util.LruCache<String, Pair<String, ByteArray>>(6 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Pair<String, ByteArray>) = value.second.size
    }

    private fun cover(raw: String?): WebResourceResponse {
        val u = raw?.let { runCatching { Uri.parse(it) }.getOrNull() } ?: return blocked()
        // 只放行网易云的图片服务器，别的地址一律不取
        if (u.scheme != "https" || u.userInfo != null || !(u.host.orEmpty().endsWith(".music.126.net"))) return blocked()
        val hit = covers.get(raw) ?: runCatching {
            val r = Net.request(raw)
            val mime = r.headers["content-type"].orEmpty().substringBefore(';').trim()
            if (r.ok && mime.startsWith("image/")) (mime to r.body).also { covers.put(raw, it) } else null
        }.getOrNull() ?: return blocked()
        return WebResourceResponse(hit.first, null, 200, "OK", mapOf("Cache-Control" to "max-age=86400"), ByteArrayInputStream(hit.second))
    }

    fun serve(assets: android.content.res.AssetManager, url: Uri, method: String): WebResourceResponse {
        val path = url.encodedPath.orEmpty()
        if (method == "GET" && url.scheme == "https" && url.encodedAuthority == HOST && path == "/music-cover") return cover(url.getQueryParameter("u"))
        if (method != "GET" || url.scheme != "https" || url.encodedAuthority != HOST || !path.startsWith(PREFIX))
            return blocked()
        val relative = path.removePrefix(PREFIX)
        if (!filePath.matches(relative) || relative.split('/').any { it == ".." || it == "." }) return blocked()
        val mime = when (relative.substringAfterLast('.')) {
            "html" -> "text/html"
            "js" -> "text/javascript"
            "css" -> "text/css"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "svg" -> "image/svg+xml"
            else -> return blocked()
        }
        return try {
            val encoding = if (mime.startsWith("font/")) null else "UTF-8"
            val cache = if (relative == "index.html") "no-store" else "public, max-age=31536000, immutable"
            WebResourceResponse(mime, encoding, 200, "OK", mapOf("Cache-Control" to cache), assets.open("phone-ui/$relative"))
        } catch (_: java.io.IOException) {
            blocked()
        }
    }

    private fun blocked() = WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
        emptyMap(), ByteArrayInputStream(byteArrayOf()))
}
