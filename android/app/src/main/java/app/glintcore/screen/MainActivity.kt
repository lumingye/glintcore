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
    private lateinit var web: WebView
    private var ready = false
    private var pairing = false
    private var syncing = false
    private var lastError: String? = null
    private val pendingRules = mutableSetOf<String>()
    private val preferences get() = Store.prefs(this)
    private val widgetManager get() = AppWidgetManager.getInstance(this)
    private val dark get() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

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
    }

    override fun onResume() {
        super.onResume()
        CardSync.armPeriodic(applicationContext)
        Sound.flushPending(this)
        publish()
        if (CardSync.token(this) != null) sync("打开 app", quiet = true)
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
            return
        }
        if (!ready) return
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
                message("助手称呼已更新")
            }
            "setting" -> setSetting(action.optString("name"), action.optBoolean("value"))
            "widget" -> changeWidget(action)
            "card" -> changeCard(action.optString("id"), action.optBoolean("discarded"))
            "rule" -> changeRule(action.optString("id"), action.optBoolean("enabled"))
            "calibrate" -> calibrate(action.optDouble("x"), action.optDouble("y"))
        }
    }

    private fun pair(rawUrl: String, code: String) {
        if (pairing) return
        val url = rawUrl.trim().trimEnd('/')
        val uri = runCatching { URI(url) }.getOrNull()
        if (uri?.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null || uri.query != null || uri.fragment != null) {
            message("填写有效的 HTTPS 服务器地址")
            return
        }
        if (!code.matches(Regex("[0-9]{6}"))) {
            message("输入 6 位配对码")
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
                message("服务器配对成功")
                sync("刚配对", quiet = true)
            } else message("没配上：$error")
            publish()
        }
    }

    private fun unpair() {
        try {
            CardSync.unpair(this)
        } catch (_: Exception) {
            message("无法保留待传编辑，未断开")
            return
        }
        lastError = null
        CardSync.redrawAll(this, "断开") { publish() }
        publish()
        message("已断开")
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
                if (!quiet && error == null) message(if (changed) "换了新卡片" else "已是最新")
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
            message("这张卡片已不可选")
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
        message("已更新小组件配置")
    }

    private fun changeCard(id: String, discarded: Boolean) {
        if (discarded) {
            val card = CardSync.cards(this).firstOrNull { it.id == id } ?: return
            CardSync.hide(this, card)
            message("已移入「不要的」")
        } else {
            if (!CardSync.hidden(this).has(id)) return
            CardSync.unhide(this, id)
            message("下次同步会重新下载这张卡")
        }
        publish()
        sync(if (discarded) "不要这张" else "恢复卡片", quiet = true)
    }

    private fun changeRule(id: String, enabled: Boolean) {
        val current = CardSync.ruleById(this, id) ?: return
        if (!pendingRules.add(id)) return
        CardSync.toggleRule(this, id, enabled) { error ->
            pendingRules.remove(id)
            if (error != null) message("没改成：$error")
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

    private fun openAlarmSettings() {
        if (Build.VERSION.SDK_INT < 31 || CardSync.exactAlarmsAllowed(this)) return
        runCatching {
            startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName")))
        }.onFailure { message("请在系统设置里允许 Glint 的准时闹钟") }
    }

    private fun calibrate(x: Double, y: Double) {
        if (!x.isFinite() || !y.isFinite()) {
            message("输入有效的宽度和高度系数")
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
            message("有缓存未清理")
            publish()
            return
        }
        preferences.edit().remove("attached_dir").apply()
        message("已清理画好的图（释放 ${Store.human(bytes)}）")
        publish()
        CardSync.redrawAll(this, "清理后重画", force = true) { publish() }
    }

    private fun redraw(reason: String = "手动重画") {
        if (widgetIds().isEmpty()) {
            message("桌面上还没有小组件")
            return
        }
        message("开始重画 ${widgetIds().size} 个")
        CardSync.redrawAll(this, reason, force = true) { publish() }
    }

    private fun widgetIds(): IntArray = widgetManager.getAppWidgetIds(ComponentName(this, ScreenWidget::class.java))
    private fun kb(bytes: Long) = ceil(bytes / 1024.0).toLong()
    private fun time(at: Long): String = if (at > 0) SimpleDateFormat("MM-dd HH:mm", Locale.US).format(Date(at)) else "—"

    private fun rulesJson(rules: List<JSONObject>): JSONArray = JSONArray().apply {
        for (rule in rules) {
            val agent = CardSync.agentName(this@MainActivity)
            val title = if (rule.optString("kind") == "change") {
                if (rule.optInt("slot") == 0) "改了卡里的东西告诉 $agent" else "换卡、改管法时告诉 $agent"
            }
            else rule.optString("time") + " · " + when (rule.optString("check")) {
                "study" -> "学习检查"
                "mistakes" -> "错题总结"
                else -> rule.optString("text").ifBlank { "提醒" }.take(14)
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
                .put("sizeKb", 0).put("updatedAt", "已从手机移除").put("revision", "—").put("discarded", true))
        val logs = JSONArray()
        Store.logTail(this, 40).lineSequence().filter { it.isNotBlank() }.toList().asReversed().forEach { line ->
            logs.put(JSONObject().put("time", line.take(14)).put("level", "INFO").put("message", line.drop(14).trim()))
        }
        val frames = Store.sizeOf(File(filesDir, "frames"))
        val diagnostics = JSONArray()
        for ((key, value) in listOf(
            "CLIENT" to Store.versionName(this),
            "SDK" to Build.VERSION.SDK_INT.toString(),
            "上次同步" to time(preferences.getLong("sync_at", 0)),
            "下次定时" to time(preferences.getLong("next_change_at", 0)),
            "没传回的点击" to "${CardSync.pendingCount(this)} 条",
            "没传回的编辑" to "${CardData.dirty(this).size} 张",
            "编辑同步" to (preferences.getString("data_sync_error", null) ?: "正常"),
            "渲染缓存" to Store.human(frames),
        )) diagnostics.put(JSONArray().put(key).put(value))
        return JSONObject().put("theme", if (dark) "dark" else "light").put("mode", mode)
            .put("serverUrl", CardSync.coreUrl(this)).put("paired", paired).put("pairing", pairing)
            .put("error", lastError ?: JSONObject.NULL).put("agentName", CardSync.agentName(this))
            .put("widgets", widgets).put("cards", cards).put("renderedCacheKb", kb(frames)).put("logs", logs)
            .put("chimeOnPush", Sound.chimeOn(this)).put("notifyBar", Notify.on(this) && Notify.allowed(this))
            .put("quietHours", Sound.nightQuiet(this)).put("exactAlarms", CardSync.exactAlarmsAllowed(this))
            .put("scaleX", preferences.getFloat("cal_kx", 1f).toDouble()).put("scaleY", preferences.getFloat("cal_ky", 1f).toDouble())
            .put("diagnostics", diagnostics)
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
        message("诊断复制好了")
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

    fun serve(assets: android.content.res.AssetManager, url: Uri, method: String): WebResourceResponse {
        val path = url.encodedPath.orEmpty()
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
