package app.glintcore.screen

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.Executors

/** 当前要画的内容：服务器上的一张卡，或者没连上时 app 自带的欢迎卡。 */
data class Content(val key: String, val url: String, val cardId: String?, val rev: Int, val title: String)

/** 服务器上当前可显示的一张卡（已下载到手机）。 */
data class CardInfo(val id: String, val rev: Int, val title: String, val silent: Boolean = false,
    val showFrom: Long = 0L, val showUntil: Long = 0L, val priority: Int = 0, val updatedAt: Long = 0L,
    /** 卡里用到日期：每天零点重画一次 */
    val daily: Boolean = false) {
    fun eligible(now: Long) = (showFrom <= 0 || showFrom <= now) && (showUntil <= 0 || showUntil > now)
}

/**
 * 跟 Core 打交道：配对、拉卡片、下载、回传点击、定时闹钟。
 * 网络都在一个后台线程上排队，结果回主线程。
 * 服务器上「现在该显示」的卡全部下载；每个小组件可以单独选一张（默认自动 = 最靠前的那张）。
 */
object CardSync {
    const val ACTION_SYNC = "app.glintcore.screen.SYNC"
    const val ACTION_LOCAL_CHANGE = "app.glintcore.screen.LOCAL_CHANGE"
    const val DEFAULT_CORE = ""  // 没有默认服务器：第一次打开 app 时自己填
    private const val PERIOD_MS = 15 * 60 * 1000L

    private val io = Executors.newSingleThreadExecutor()
    // 点击回传单独一条线，不排在下载后面
    private val tapIo = Executors.newSingleThreadExecutor()
    // 一张卡的文件同时下几个：服务器在国外，一个一个排队太慢
    private val dl = Executors.newFixedThreadPool(4)
    private val main = Handler(Looper.getMainLooper())
    private val sessionLock = Any()
    private val eventLock = Any()
    private val tapSyncPending = java.util.concurrent.atomic.AtomicBoolean(false)

    fun <T> withSession(ctx: Context, expectedToken: String?, block: () -> T): T = synchronized(sessionLock) {
        check(token(ctx) == expectedToken) { "配对已改变，旧任务已取消" }
        block()
    }

    fun publishFrame(ctx: Context, widgetId: Int, contentKey: String?, block: () -> Boolean): Boolean = synchronized(sessionLock) {
        val c = content(ctx, widgetId)
        if (c.key != contentKey) false
        else block().also { if (it) Store.prefs(ctx).edit().putString("card_$widgetId", c.cardId).apply() }
    }

    /**
     * Like publishFrame, but also takes an older frame of the same card (same card, revision and
     * pairing; only its data or day moved on). Used for a tap while the new frame is still being drawn.
     */
    fun publishSameCard(ctx: Context, widgetId: Int, contentKey: String?, block: () -> Boolean): Boolean = synchronized(sessionLock) {
        val c = content(ctx, widgetId)
        if (contentKey == null || c.key.substringBefore('~') != contentKey.substringBefore('~')) false
        else block().also { if (it) Store.prefs(ctx).edit().putString("card_$widgetId", c.cardId).apply() }
    }

    private fun request(ctx: Context, expectedToken: String, path: String, method: String = "GET", body: String? = null): Net.Response {
        val base = withSession(ctx, expectedToken) { coreUrl(ctx) }
        // URL and credential are captured together; a later pairing can never receive old uploads.
        val response = Net.request(base + path, method, expectedToken, body)
        withSession(ctx, expectedToken) { }
        return response
    }

    fun coreUrl(ctx: Context): String =
        (Store.prefs(ctx).getString("core_url", null) ?: DEFAULT_CORE).trimEnd('/')

    fun token(ctx: Context): String? = Store.prefs(ctx).getString("core_token", null)

    private fun sessionKey(ctx: Context): String = java.security.MessageDigest.getInstance("SHA-256")
        .digest((token(ctx) ?: "unpaired").toByteArray()).take(8).joinToString("") { "%02x".format(it) }

    fun cardsRoot(ctx: Context) = File(ctx.filesDir, "cards")
    private fun cardDir(ctx: Context, id: String, rev: Int) = File(cardsRoot(ctx), "$id/$rev")
    private fun downloaded(ctx: Context, c: CardInfo) = File(cardDir(ctx, c.id, c.rev), "index.html").isFile

    /** 手机上已有的卡，按服务器给的顺序（最该显示的在前）。 */
    fun cards(ctx: Context): List<CardInfo> {
        val arr = try { JSONArray(Store.prefs(ctx).getString("cards", "[]")) } catch (e: Exception) { JSONArray() }
        return (0 until arr.length()).mapNotNull { i ->
            arr.optJSONObject(i)?.let { cardInfo(it) }
        }.filter { it.id.isNotBlank() && it.rev > 0 && downloaded(ctx, it) && !hidden(ctx).has(it.id) }
    }

    private fun cardInfo(o: JSONObject) = CardInfo(o.optString("id"), o.optInt("rev"), o.optString("title"), o.optBoolean("silent"),
        o.optLong("showFrom", 0), o.optLong("showUntil", 0), o.optInt("priority", 0), o.optLong("updatedAt", 0), o.optBoolean("daily"))

    fun activeCards(ctx: Context): List<CardInfo> = cards(ctx).filter { it.eligible(System.currentTimeMillis()) }
        .sortedWith(compareByDescending<CardInfo> { it.priority }.thenByDescending { it.updatedAt })

    // ---------- 用户在这台手机上不要的卡 ----------

    /** id → 标题。不下载、不显示；恢复后下次同步再取。 */
    fun hidden(ctx: Context): JSONObject =
        try { JSONObject(Store.prefs(ctx).getString("hidden", "{}")) } catch (e: Exception) { JSONObject() }

    fun hide(ctx: Context, c: CardInfo) {
        val h = hidden(ctx).put(c.id, c.title.ifBlank { c.id })
        Store.prefs(ctx).edit().putString("hidden", h.toString()).apply()
        File(cardsRoot(ctx), c.id).deleteRecursively()
        Store.log(ctx, "不要这张：${c.title.ifBlank { c.id }}")
        redrawAll(ctx, "删卡", force = false)
    }

    fun unhide(ctx: Context, id: String) {
        val h = hidden(ctx)
        h.remove(id)
        Store.prefs(ctx).edit().putString("hidden", h.toString()).apply()
    }

    /** 用户自己给这个小组件选的卡。 */
    fun pick(ctx: Context, widgetId: Int): String? = Store.prefs(ctx).getString("pick_$widgetId", null)

    fun setPick(ctx: Context, widgetId: Int, cardId: String?) {
        val e = Store.prefs(ctx).edit()
        if (cardId == null) e.remove("pick_$widgetId") else e.putString("pick_$widgetId", cardId)
        e.remove("hold_$widgetId").remove("hold_at_$widgetId").remove("hold_assign_$widgetId")
        e.putLong("pick_at_$widgetId", System.currentTimeMillis()).apply()
    }

    /** 谁管这个小组件：agent（默认）、user、shared（谁后改听谁的）。 */
    val MODES = listOf("agent", "user", "shared")
    /** 用户给 AI 起的名字，显示在各处（最多 10 个字，默认「AI」）。 */
    fun agentName(ctx: Context): String = Store.prefs(ctx).getString("agent_name", null)?.trim()?.take(10)?.ifBlank { null } ?: "AI"

    fun setAgentName(ctx: Context, name: String) {
        Store.prefs(ctx).edit().putString("agent_name", name.trim().take(10)).apply()
    }

    fun modeName(ctx: Context, m: String) = when (m) { "user" -> "我管"; "shared" -> "一起管"; else -> "${agentName(ctx)} 管" }


    fun mode(ctx: Context, widgetId: Int): String =
        Store.prefs(ctx).getString("mode_$widgetId", null)?.takeIf { it in MODES } ?: "agent"

    fun setMode(ctx: Context, widgetId: Int, m: String, preserveCardId: String? = null) {
        require(m in MODES)
        val current = preserveCardId ?: content(ctx, widgetId).cardId
        val p = Store.prefs(ctx)
        p.edit().putString("mode_$widgetId", m).putString("hold_$widgetId", current)
            .putLong("hold_at_$widgetId", System.currentTimeMillis())
            .putLong("hold_assign_$widgetId", assignmentsAt(ctx).optLong(slot(ctx, widgetId).toString(), 0L))
            .putString("pick_$widgetId", current).putLong("pick_at_$widgetId", System.currentTimeMillis()).apply()
    }

    // ---------- 小组件编号 ----------

    private fun widgetIds(ctx: Context): IntArray =
        AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, ScreenWidget::class.java))

    /** 每个小组件一个小编号（1、2、3…），AI按编号指定放哪张卡。删掉的编号会被新放的小组件重新用。 */
    @Synchronized
    fun slot(ctx: Context, widgetId: Int): Int {
        val p = Store.prefs(ctx)
        val have = p.getInt("slot_$widgetId", 0)
        if (have > 0) return have
        val used = widgetIds(ctx).filter { it != widgetId }.map { p.getInt("slot_$it", 0) }.toSet()
        var n = 1
        while (n in used) n++
        p.edit().putInt("slot_$widgetId", n).apply()
        return n
    }

    /** AI指定的：编号 → 卡片 id；以及指定的时间。 */
    private fun assignments(ctx: Context): JSONObject =
        try { JSONObject(Store.prefs(ctx).getString("assign", "{}")) } catch (e: Exception) { JSONObject() }

    private fun assignmentsAt(ctx: Context): JSONObject =
        try { JSONObject(Store.prefs(ctx).getString("assign_at", "{}")) } catch (e: Exception) { JSONObject() }

    fun content(ctx: Context, widgetId: Int): Content {
        val list = activeCards(ctx)
        val want = if (widgetId < 0) null else {
            val s = slot(ctx, widgetId).toString()
            val assigned = assignments(ctx).optString(s, "").ifBlank { null }
            val picked = pick(ctx, widgetId)
            val p = Store.prefs(ctx)
            val hold = p.getString("hold_$widgetId", null)
            val holdAt = p.getLong("hold_at_$widgetId", 0L)
            val freshAssignment = assignmentsAt(ctx).optLong(s, 0L) > p.getLong("hold_assign_$widgetId", 0L)
            val newlyDue = list.any { it.showFrom > holdAt && holdAt > 0 }
            if (hold != null && list.any { it.id == hold } && (mode(ctx, widgetId) == "user" || (!freshAssignment && !newlyDue))) hold
            else when (mode(ctx, widgetId)) {
                "user" -> picked
                "shared" -> when {
                    assigned == null -> picked
                    picked == null -> assigned
                    list.any { it.id == assigned && it.showFrom > p.getLong("pick_at_$widgetId", 0L) } -> assigned
                    assignmentsAt(ctx).optLong(s, 0L) > Store.prefs(ctx).getLong("pick_at_$widgetId", 0L) -> assigned
                    else -> picked
                }
                else -> assigned
            }
        }
        // 想要的卡还没到点（或者暂时不在名单里）：先留着这个小组件上一次画出来的那张，别跳去排第一的卡
        // 从旧版本升上来还没记过 card_ 的，从上次画好的那份（content_ 是 card-<卡>-<版本>~…）里认出卡名
        val last = if (widgetId < 0) null else Store.prefs(ctx).let { p ->
            p.getString("card_$widgetId", null) ?: p.getString("content_$widgetId", null)
                ?.substringBefore('~')?.takeIf { it.startsWith("card-") }?.removePrefix("card-")?.substringBeforeLast('-', "")?.ifBlank { null }
        }
        // 只有指定了卡（want 不空）才留上一张；没指定的自动小组件照优先级走，新到点的高优先级卡要能上来
        val c = list.firstOrNull { it.id == want } ?: (if (want != null) list.firstOrNull { it.id == last } else null) ?: list.firstOrNull()
        if (c != null) {
            // 卡片数据变了（~d<时间>）就是另一份图，要重画
            val dataAt = CardData.at(ctx, c.id)
            // 按日期换内容的卡：换了一天（~t<日期>）也是另一份图
            val key = "card-${c.id}-${c.rev}~a${sessionKey(ctx)}" + (if (dataAt > 0) "~d$dataAt" else "") + (if (c.daily) "~t${today()}" else "")
            return Content(key, "https://${AssetServer.HOST}/cards/${c.id}/${c.rev}/index.html", c.id, c.rev, c.title)
        }
        return Content("welcome-${Store.appVersion(ctx)}-${Lang.code(ctx)}", AssetServer.spikeUrl(Lang.code(ctx)), null, 0, "欢迎卡")
    }

    // ---------- 配对 ----------

    fun pair(ctx: Context, url: String, code: String, done: (String?) -> Unit) {
        val app = ctx.applicationContext
        val previousToken = token(app)
        io.execute {
            val err = try {
                val base = url.trim().trimEnd('/')
                require(base.startsWith("https://")) { Lang.s(app, R.string.err_https) }
                val body = JSONObject().put("code", code.trim()).put("device", "phone").toString()
                val r = Net.request("$base/api/screen/pair", "POST", null, body)
                if (!r.ok) {
                    Net.errorOf(r)
                } else {
                    val o = JSONObject(r.text)
                    withSession(app, previousToken) {
                    archiveSession(app)
                    Store.prefs(app).edit()
                        .putString("core_url", base)
                        .putString("core_token", o.getString("token"))
                        .putString("core_name", o.optString("name"))
                        .apply()
                    }
                    Store.log(app, "配对成功：${o.optString("name")}")
                    null
                }
            } catch (e: Exception) {
                "${e.javaClass.simpleName}: ${e.message}"
            }
            main.post { done(err) }
        }
    }

    fun unpair(ctx: Context) {
        synchronized(sessionLock) { archiveSession(ctx) }
        disarm(ctx)
    }

    private fun archiveSession(ctx: Context) {
        val p = Store.prefs(ctx)
        if (token(ctx) != null || File(ctx.filesDir, "carddata").exists() || pendingCount(ctx) > 0) {
            val archive = File(ctx.filesDir, "unpaired/${System.currentTimeMillis()}-${UUID.randomUUID()}").apply { mkdirs() }
            File(archive, "pending.json").writeText(JSONObject().put("events", p.getString("pending_events", "[]"))
                .put("dirty", p.getString("data_dirty", "[]")).put("server", coreUrl(ctx)).put("device", p.getString("core_name", "")).toString())
            val data = File(ctx.filesDir, "carddata")
            if (data.exists()) check(data.renameTo(File(archive, "carddata"))) { "无法保留旧配对的编辑，未断开" }
        }
        val e = p.edit()
        val exact = setOf("core_token", "core_name", "cards", "assign", "assign_at", "rules", "hidden", "data_dirty", "pending_events", "sync_at", "next_change_at", "rule_change_at", "data_sync_error",
            "music_queue", "music_list_id", "music_tell", "music_plays", "music_next_seen")
        val prefixes = listOf("pick_", "pick_at_", "mode_", "hold_", "hold_at_", "hold_assign_", "content_", "dir_", "state_", "pushed_", "sound_", "shown_", "card_")
        for (key in p.all.keys) if (key in exact || prefixes.any { key.startsWith(it) }) e.remove(key)
        e.apply()
        cardsRoot(ctx).deleteRecursively()
        File(ctx.filesDir, "frames").deleteRecursively()
        MusicService.stopFor(ctx) // 播放服务也停掉并清空，旧 Core 的歌不带到新 Core
    }

    // ---------- 同步 ----------

    /** 拉一次。changed=true 表示卡片有变化（已经安排重画）。 */
    fun sync(ctx: Context, reason: String, done: (changed: Boolean, error: String?) -> Unit) {
        val app = ctx.applicationContext
        val token = token(app)
        if (token == null) {
            done(false, Lang.s(app, R.string.err_not_connected))
            return
        }
        io.execute {
            if (token(app) != token) { main.post { done(false, Lang.s(app, R.string.err_pair_changed)) }; return@execute }
            var changed = false
            var loud: String? = null
            var dataError: String? = null
            val before = shown(app)
            val revsBefore = cards(app).associate { it.id to it.rev }
            val assignBefore = assignments(app).toString()
            val err = try {
                flushEventsBlocking(app, token)
                try {
                    reportWidgetsBlocking(app, token)
                } catch (e: Exception) {
                    Store.log(app, "报告小组件失败：${e.message}")
                }
                try {
                    pushDataBlocking(app, token)
                } catch (e: Exception) {
                    Store.log(app, "上传卡片数据失败：${e.message}")
                    dataError = Lang.s(app, R.string.err_edits_kept_why, e.message ?: "")
                }
                changed = pullBlocking(app, token)
                if (changed) loud = isLoud(app, before, shown(app), revsBefore, JSONObject(assignBefore))
                dataError
            } catch (e: Exception) {
                "${e.javaClass.simpleName}: ${e.message}"
            }
            if (token(app) != token) { main.post { done(false, Lang.s(app, R.string.err_pair_changed)) }; return@execute }
            withSession(app, token) { Store.prefs(app).edit()
                .putLong("sync_at", System.currentTimeMillis())
                .putString("sync_result", err ?: if (changed) "卡片有变化" else "没变化")
                .apply() }
            Store.log(app, "同步（$reason）：${err ?: if (changed) "卡片有变化" else "没变化"}")
            main.post {
                if (token(app) != token) { done(false, Lang.s(app, R.string.err_pair_changed)); return@post }
                // 有变化就等重画完再报告，闹钟叫醒时进程才不会画到一半被收走。
                // 不强制重画：没变的卡直接用已画好的图。
                if (changed) {
                    redrawAll(app, "卡片更新", force = false) {
                        val current = synchronized(sessionLock) {
                        if (token(app) != token) false else {
                        loud?.let {
                            Sound.updateChime(app)
                            Notify.updated(app, it)
                        }
                        true
                        } }
                        done(current, if (current) err else Lang.s(app, R.string.err_pair_changed))
                    }
                } else done(false, err)
                Sound.flushPending(app)
            }
        }
    }

    private fun pullBlocking(ctx: Context, token: String): Boolean {
        val base = coreUrl(ctx)
        val r = request(ctx, token, "/api/screen/current")
        if (r.code == 401) throw IllegalStateException(Lang.s(ctx, R.string.err_key_invalid))
        if (!r.ok) throw IllegalStateException(Lang.s(ctx, R.string.err_fetch_cards, Net.errorOf(r)))
        val o = JSONObject(r.text)
        withSession(ctx, token) { o.optJSONArray("rules")?.let { Store.prefs(ctx).edit().putString("rules", it.toString()).apply() } }
        handleReminders(ctx, base, token, o.optJSONArray("reminders"))
        val arr = o.optJSONArray("cards") ?: JSONArray()
        val upcoming = o.optJSONArray("upcoming") ?: JSONArray()
        for (i in 0 until upcoming.length()) arr.put(upcoming.getJSONObject(i))
        val assignNow = (o.optJSONObject("assignments") ?: JSONObject()).toString()
        val assignAtNow = (o.optJSONObject("assignmentsAt") ?: JSONObject()).toString()
        val assignChanged = assignNow != assignments(ctx).toString() || assignAtNow != assignmentsAt(ctx).toString()
        val dataChanged = pullDataBlocking(ctx, base, token, o.optJSONObject("dataAt"))
        if (assignChanged) withSession(ctx, token) { Store.prefs(ctx).edit().putString("assign", assignNow).putString("assign_at", assignAtNow).apply() }

        val before = cards(ctx).map { "${it.id}/${it.rev}" }
        val now = mutableListOf<CardInfo>()
        var firstError: String? = null
        for (i in 0 until arr.length()) {
            val c = arr.getJSONObject(i)
            val info = cardInfo(c)
            if (hidden(ctx).has(info.id)) continue
            try {
                if (!downloaded(ctx, info)) download(ctx, base, token, info, c.optJSONArray("files"))
                now.add(info)
            } catch (e: Exception) {
                // 一张下不来不影响别的；旧版本还在就先用旧的
                firstError = firstError ?: "${info.title.ifBlank { info.id }}：${e.message}"
                cards(ctx).firstOrNull { it.id == info.id }?.let { now.add(it) }
            }
        }
        val list = JSONArray()
        for (c in now) list.put(JSONObject().put("id", c.id).put("rev", c.rev).put("title", c.title).put("silent", c.silent)
            .put("showFrom", c.showFrom).put("showUntil", c.showUntil).put("priority", c.priority).put("updatedAt", c.updatedAt).put("daily", c.daily))
        withSession(ctx, token) {
            Store.prefs(ctx).edit().putString("cards", list.toString()).apply()
            cleanup(ctx, now)
            Store.prefs(ctx).edit().putLong("rule_change_at", if (o.isNull("nextChangeAt")) 0L else o.optLong("nextChangeAt", 0L)).apply()
            armNextLocalChange(ctx)
        }
        if (firstError != null) Store.log(ctx, "有卡片没下载成功：$firstError")
        return assignChanged || dataChanged || now.map { "${it.id}/${it.rev}" } != before
    }

    /** 告诉 Core 桌面上有哪些小组件（编号、大小、谁管、正在显示哪张、停在哪一面）和用户不要了哪些卡。不报别的。 */
    private fun reportWidgetsBlocking(ctx: Context, token: String) {
        val mgr = AppWidgetManager.getInstance(ctx)
        val p = Store.prefs(ctx)
        val list = JSONArray()
        for (id in widgetIds(ctx)) {
            val size = Sizes.of(ctx, mgr, id)
            val c = content(ctx, id)
            list.put(
                JSONObject()
                    .put("slot", slot(ctx, id))
                    .put("w", size.w)
                    .put("h", size.h)
                    .put("mode", mode(ctx, id))
                    .put("cardId", c.cardId ?: JSONObject.NULL)
                    .put("state", p.getString("state_$id", null) ?: JSONObject.NULL),
            )
        }
        val r = request(ctx, token, "/api/screen/widgets", "POST", JSONObject().put("widgets", list).put("hidden", JSONArray(hidden(ctx).keys().asSequence().toList())).toString())
        if (!r.ok) throw IllegalStateException(Net.errorOf(r))
    }

    private fun download(ctx: Context, base: String, token: String, info: CardInfo, filesArr: JSONArray?) {
        val files = filesArr ?: JSONArray().put("index.html")
        val root = withSession(ctx, token) { cardsRoot(ctx) }
        val tmp = File(root, "${info.id}/.tmp-${info.rev}-${UUID.randomUUID()}")
        tmp.deleteRecursively()
        tmp.mkdirs()
        val paths = (0 until files.length()).map { files.getString(it) }
        for (path in paths) if (path.contains("..") || path.startsWith("/")) throw IllegalStateException("奇怪的文件路径 $path")
        val jobs = paths.map { path ->
            dl.submit<Unit> {
                val enc = path.split('/').joinToString("/") { URLEncoder.encode(it, "UTF-8").replace("+", "%20") }
                val f = request(ctx, token, "/api/screen/cards/${URLEncoder.encode(info.id, "UTF-8")}/files/$enc")
                if (!f.ok) throw IllegalStateException("下载 $path 失败：${Net.errorOf(f)}")
                val gotRev = f.headers["x-glint-card-rev"]?.toIntOrNull()
                if (gotRev != null && gotRev != info.rev) throw IllegalStateException("卡片刚好在更新，下次再取")
                withSession(ctx, token) {
                val out = File(tmp, path)
                out.parentFile?.mkdirs()
                out.writeBytes(f.body)
                }
            }
        }
        try {
            for (j in jobs) j.get()
        } catch (e: java.util.concurrent.ExecutionException) {
            jobs.forEach { it.cancel(true) }
            throw (e.cause as? Exception) ?: e
        }
        withSession(ctx, token) {
        val dest = File(root, "${info.id}/${info.rev}")
        dest.deleteRecursively()
        dest.parentFile?.mkdirs()
        if (!tmp.renameTo(dest)) throw IllegalStateException("存卡片失败")
        }
    }

    /** 只留当前这些卡；不再用的卡和它们的画都删掉。 */
    private fun cleanup(ctx: Context, keep: List<CardInfo>) {
        val keepIds = keep.associate { it.id to it.rev.toString() }
        cardsRoot(ctx).listFiles()?.forEach { dir ->
            val rev = keepIds[dir.name]
            if (rev == null) dir.deleteRecursively()
            else dir.listFiles()?.forEach { r -> if (r.name != rev) r.deleteRecursively() }
        }
        val keepKeys = keep.map { "card-${it.id}-${it.rev}" }.toSet()
        File(ctx.filesDir, "frames").listFiles()?.forEach { w ->
            w.listFiles()?.forEach { c ->
                if (c.isDirectory && c.name.substringBefore('~') !in keepKeys && !c.name.startsWith("welcome-")) c.deleteRecursively()
            }
        }
    }

    /** Core 上比手机新的卡片数据（AI改的）拉下来。用户手机上还没传上去的改动不被盖掉。 */
    private fun pullDataBlocking(ctx: Context, base: String, token: String, dataAt: JSONObject?): Boolean {
        if (dataAt == null) return false
        var changed = false
        for (id in dataAt.keys()) {
            val serverAt = dataAt.optLong(id, 0L)
            val localAt = CardData.at(ctx, id)
            if (serverAt <= localAt || id in CardData.dirty(ctx)) continue
            // 一张卡出错只跳过它，不打断后面的卡
            try {
                val r = request(ctx, token, "/api/screen/data/${URLEncoder.encode(id, "UTF-8")}")
                if (!r.ok) continue
                val o = JSONObject(r.text)
                val d = o.opt("data") ?: JSONObject.NULL
                val applied = withSession(ctx, token) { CardData.applyServer(ctx, id, CardData.text(d), o.optLong("at", serverAt), o.optLong("version", 0), localAt) }
                Store.log(ctx, "拉到新的卡片数据：$id")
                changed = changed || applied
            } catch (e: IllegalStateException) {
                throw e // 配对变了之类，整轮停下
            } catch (e: Exception) {
                Store.log(ctx, "卡片数据没拉下来，先跳过：$id ${e.message}")
            }
        }
        return changed
    }

    /** 用户在手机上改的卡片数据传给 Core。 */
    fun pushData(ctx: Context) {
        val app = ctx.applicationContext
        val token = token(app) ?: return
        tapIo.execute {
            try {
                pushDataBlocking(app, token)
                withSession(app, token) { Store.prefs(app).edit().remove("data_sync_error").apply() }
            } catch (e: Exception) {
                Store.log(app, "上传卡片数据失败：${e.message}")
                if (token(app) == token) withSession(app, token) { Store.prefs(app).edit().putString("data_sync_error", Lang.s(app, R.string.err_edits_kept)).apply() }
            }
        }
    }

    // 上传各用各的锁。以前用的是整个 CardSync 的锁（@Synchronized），上传等网络时攥着它，
    // 主线程上查小组件编号（slot，也是这把锁）就跟着干等，点什么都没反应
    private val pushLock = Any()
    private val flushLock = Any()

    private fun pushDataBlocking(ctx: Context, token: String): Unit = synchronized(pushLock) { pushDataBlockingLocked(ctx, token) }

    private fun pushDataBlockingLocked(ctx: Context, token: String) {
        // 一张卡出错不挡别的卡；最后再把第一个错误报出去
        var firstError: Exception? = null
        for (id in CardData.dirty(ctx)) {
            try {
                pushOneData(ctx, token, id)
            } catch (e: Exception) {
                Store.log(ctx, "卡片数据没传上去：$id ${e.message}")
                if (firstError == null) firstError = e
            }
        }
        firstError?.let { throw it }
    }

    private fun pushOneData(ctx: Context, token: String, id: String) {
        val snapshot = withSession(ctx, token) { CardData.snapshot(ctx, id) } ?: return
        val at = snapshot.optLong("at")
        fun send(version: Long): Net.Response {
            val body = JSONObject().put("cardId", id).put("data", snapshot.get("data")).put("at", at).put("expectedVersion", version).put("mutationId", snapshot.optString("mutationId"))
            return request(ctx, token, "/api/screen/data", "POST", body.toString())
        }
        var r = send(snapshot.optLong("version", 0))
        if (r.code == 409) {
            // 版本冲突（AI 在这期间也写过）：拉服务器那份，按「谁后改听谁的」决定。被盖掉的那份服务器历史里留着。
            val g = request(ctx, token, "/api/screen/data/${URLEncoder.encode(id, "UTF-8")}")
            if (!g.ok) throw IllegalStateException(Net.errorOf(g))
            val o = JSONObject(g.text)
            val serverVersion = o.optLong("version", 0)
            val serverAt = o.optLong("at", 0)
            if (at > serverAt) {
                Store.log(ctx, "卡片数据冲突：$id 本机较新，覆盖服务器第 $serverVersion 版")
                r = send(serverVersion)
            } else {
                val d = o.opt("data") ?: JSONObject.NULL
                val took = withSession(ctx, token) { CardData.takeServer(ctx, id, CardData.text(d), serverAt, serverVersion, at) }
                Store.log(ctx, "卡片数据冲突：$id 服务器较新，用服务器的" + if (took) "" else "（本机又改了，下次再传）")
                return
            }
        }
        if (!r.ok) throw IllegalStateException(Net.errorOf(r))
        val reply = JSONObject(r.text)
        if (reply.optBoolean("stale")) throw IllegalStateException(Lang.s(ctx, R.string.err_server_newer))
        withSession(ctx, token) { CardData.acknowledge(ctx, id, at, reply.optLong("version", snapshot.optLong("version")), reply.optLong("at", at)) }
    }

    // ---------- 绑定小组件的规则、到点的提醒 ----------

    /** 这个编号的小组件上绑着的规则（改动告诉 AI、每天几点的提醒）。 */
    fun rules(ctx: Context, slot: Int): List<JSONObject> = try {
        val a = JSONArray(Store.prefs(ctx).getString("rules", "[]"))
        (0 until a.length()).map { a.getJSONObject(it) }.filter { it.optInt("slot") == slot }
    } catch (e: Exception) {
        emptyList()
    }

    /** 绑在这张卡上的规则（服务器上 slot=0）：跟着卡走，不管放在几号。 */
    /** 按编号找一条提醒，不管它绑在哪个小组件、哪张卡上（弹窗里新选的卡还没换上，也要能改它的开关）。 */
    fun ruleById(ctx: Context, id: String): JSONObject? = try {
        val a = JSONArray(Store.prefs(ctx).getString("rules", "[]"))
        (0 until a.length()).map { a.getJSONObject(it) }.firstOrNull { it.optString("id") == id }
    } catch (e: Exception) {
        null
    }

    fun rulesForCard(ctx: Context, cardId: String?): List<JSONObject> = if (cardId == null) emptyList() else try {
        val a = JSONArray(Store.prefs(ctx).getString("rules", "[]"))
        (0 until a.length()).map { a.getJSONObject(it) }.filter { it.optInt("slot") == 0 && it.optString("cardId") == cardId }
    } catch (e: Exception) {
        emptyList()
    }

    fun toggleRule(ctx: Context, id: String, on: Boolean, done: (String?) -> Unit) {
        val app = ctx.applicationContext
        val token = token(app) ?: return done(Lang.s(app, R.string.err_not_paired))
        tapIo.execute {
            val err = try {
                val r = request(app, token, "/api/screen/rules/toggle", "POST", JSONObject().put("id", id).put("enabled", on).toString())
                if (!r.ok) throw IllegalStateException(Net.errorOf(r))
                withSession(app, token) {
                val a = JSONArray(Store.prefs(app).getString("rules", "[]"))
                for (i in 0 until a.length()) a.getJSONObject(i).takeIf { it.optString("id") == id }?.put("enabled", on)
                Store.prefs(app).edit().putString("rules", a.toString()).apply()
                }
                null
            } catch (e: Exception) {
                e.message ?: Lang.s(app, R.string.err_failed)
            }
            Handler(Looper.getMainLooper()).post { done(err) }
        }
    }

    private fun handleReminders(ctx: Context, base: String, token: String, arr: JSONArray?) {
        if (arr == null || arr.length() == 0) return
        val ids = JSONArray()
        for (i in 0 until arr.length()) {
            val r = arr.getJSONObject(i)
            withSession(ctx, token) { if (Notify.reminder(ctx, r.optInt("id"), r.optString("text"))) ids.put(r.optInt("id")) }
        }
        try {
            if (ids.length() > 0) request(ctx, token, "/api/screen/reminders/ack", "POST", JSONObject().put("ids", ids).toString())
        } catch (e: Exception) {
            Store.log(ctx, "提醒回执没发出去：${e.message}")
        }
    }

    /** 每个小组件现在显示的是什么（卡片＋版本＋数据版本）。 */
    private fun shown(ctx: Context): Map<Int, String> = widgetIds(ctx).associateWith { content(ctx, it).key }

    /**
     * 同步换上的东西要不要叮一声：有小组件换了内容，而且那张卡没标「静悄悄」。
     * 换了新卡而那张卡自带出现音的，让它自己响，不叠一声。用户自己点的、自己改的，在同步前就已经算进去了，不会叮。
     */
    private fun isLoud(
        ctx: Context, before: Map<Int, String>, after: Map<Int, String>,
        revsBefore: Map<String, Int>, assignBefore: JSONObject,
    ): String? {
        val cards = cards(ctx).associateBy { it.id }
        val assignNow = assignments(ctx)
        for ((id, key) in after) {
            val old = before[id]
            if (old == key) continue
            val c = content(ctx, id)
            val info = c.cardId?.let { cards[it] } ?: continue
            if (info.silent) continue
            val newCard = old?.substringBefore('~') != key.substringBefore('~')
            if (newCard) {
                // 只有AI真的放了什么才算：这张卡是新的或出了新版，或者AI刚把它指定给这个小组件。
                // 卡片名单挤来挤去、退回别的卡，不算
                val s = slot(ctx, id).toString()
                val fresh = revsBefore[info.id] != info.rev
                val assigned = assignNow.optString(s) == info.id && assignBefore.optString(s) != info.id
                if (!fresh && !assigned) continue
                if (Sound.hasAppear(ctx, c)) continue
            }
            return info.title.ifBlank { info.id }
        }
        return null
    }

    /** 正在显示这张卡的小组件都重画（数据变了）。 */
    fun redrawCard(ctx: Context, cardId: String) {
        val ids = widgetIds(ctx).filter { content(ctx, it).cardId == cardId }
        if (ids.isNotEmpty()) RenderQueue.enqueue(ctx, ids, "数据更新", false) {}
    }

    /**
     * 卡片里的 data-card：这个小组件临时换成指定的一张卡（要在可显示的名单里）。
     * 走「留着」那一档：不改谁管；之后助手新指定了卡、或有新到点的卡，照旧会换掉它。
     */
    fun showCard(ctx: Context, widgetId: Int, cardId: String) {
        if (activeCards(ctx).none { it.id == cardId }) {
            Store.log(ctx, "#$widgetId 想换到卡 $cardId，但它现在不在可显示的名单里")
            return
        }
        if (content(ctx, widgetId).cardId == cardId) return
        Store.prefs(ctx).edit()
            .putString("hold_$widgetId", cardId)
            .putLong("hold_at_$widgetId", System.currentTimeMillis())
            .putLong("hold_assign_$widgetId", assignmentsAt(ctx).optLong(slot(ctx, widgetId).toString(), 0L))
            .apply()
        RenderQueue.enqueue(ctx, listOf(widgetId), "换到卡 $cardId", false) {}
    }

    fun redrawAll(ctx: Context, reason: String, force: Boolean = true, done: () -> Unit = {}) {
        val ids = AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, ScreenWidget::class.java))
        if (ids.isEmpty()) {
            done()
            return
        }
        RenderQueue.enqueue(ctx, ids.toList(), reason, force, done)
    }

    // ---------- 点击回传 ----------

    fun recordTap(ctx: Context, content: Content, action: String, state: String): Unit = synchronized(sessionLock) { synchronized(eventLock) {
        val cardId = content.cardId ?: return@synchronized // 欢迎卡的点击不回传
        val p = Store.prefs(ctx)
        val arr = try { JSONArray(p.getString("pending_events", "[]")) } catch (e: Exception) { JSONArray() }
        arr.put(
            JSONObject()
                .put("eventKey", UUID.randomUUID().toString())
                .put("cardId", cardId)
                .put("rev", content.rev)
                .put("action", action)
                .put("state", state)
                .put("at", System.currentTimeMillis()),
        )
        p.edit().putString("pending_events", arr.toString()).apply()
    } }

    fun pendingCount(ctx: Context): Int =
        try { JSONArray(Store.prefs(ctx).getString("pending_events", "[]")).length() } catch (e: Exception) { 0 }

    /** 本地反馈完成后立即同步；连续点击合并一个取卡任务。 */
    fun afterTap(ctx: Context, done: () -> Unit = {}) {
        val app = ctx.applicationContext
        val token = token(app) ?: return done()
        if (tapSyncPending.compareAndSet(false, true)) sync(app, "点击") { _, _ -> tapSyncPending.set(false); done() }
        else done()
        tapIo.execute {
            try {
                flushEventsBlocking(app, token)
            } catch (e: Exception) {
                Store.log(app, "回传点击失败：${e.message}")
            }
        }
    }

    private fun flushEventsBlocking(ctx: Context, token: String): Unit = synchronized(flushLock) { flushEventsBlockingLocked(ctx, token) }

    private fun flushEventsBlockingLocked(ctx: Context, token: String) {
        val p = Store.prefs(ctx)
        val arr = try { JSONArray(p.getString("pending_events", "[]")) } catch (e: Exception) { JSONArray() }
        if (arr.length() == 0) return
        val batch = JSONArray()
        for (i in 0 until minOf(200, arr.length())) batch.put(arr.getJSONObject(i))
        val body = JSONObject().put("device", p.getString("core_name", "phone")).put("events", batch).toString()
        val r = request(ctx, token, "/api/screen/events", "POST", body)
        if (!r.ok) throw IllegalStateException("回传点击：${Net.errorOf(r)}")
        // 只删掉已经发出去的那些（发的时候可能又点了新的）
        val reply = JSONObject(r.text)
        val ack = reply.optJSONArray("acknowledgedEventKeys")
        val sent = if (ack != null) (0 until ack.length()).map { ack.getString(it) }.toSet()
            else if (reply.optInt("received", -1) == batch.length()) (0 until batch.length()).map { batch.getJSONObject(it).optString("eventKey") }.toSet()
            else emptySet()
        withSession(ctx, token) { synchronized(eventLock) {
            val now = try { JSONArray(p.getString("pending_events", "[]")) } catch (e: Exception) { JSONArray() }
            val keep = JSONArray()
            for (i in 0 until now.length()) {
                val e = now.getJSONObject(i)
                if (e.optString("eventKey") !in sent) keep.put(e)
            }
            p.edit().putString("pending_events", keep.toString()).apply()
        } }
        if (arr.length() > batch.length() && sent.isNotEmpty()) flushEventsBlocking(ctx, token)
    }

    // ---------- 闹钟 ----------

    private fun syncIntent(ctx: Context, requestCode: Int): PendingIntent {
        val i = Intent(ctx, ScreenWidget::class.java).setAction(if (requestCode == 2) ACTION_LOCAL_CHANGE else ACTION_SYNC)
        return PendingIntent.getBroadcast(ctx, 9000 + requestCode, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** 每 15 分钟左右醒一次（系统可能会推迟，省电模式下更久）。 */
    fun armPeriodic(ctx: Context) {
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.setInexactRepeating(
            AlarmManager.ELAPSED_REALTIME,
            SystemClock.elapsedRealtime() + PERIOD_MS,
            PERIOD_MS,
            syncIntent(ctx, 1),
        )
    }

    fun disarm(ctx: Context) {
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(syncIntent(ctx, 1))
        am.cancel(syncIntent(ctx, 2))
    }

    /** 定时卡片：到点附近再醒一次（省电模式下也醒）。 */
    private fun scheduleNextChange(ctx: Context, at: Long) {
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = syncIntent(ctx, 2)
        Store.prefs(ctx).edit().putLong("next_change_at", at).apply()
        if (at <= 0L) {
            am.cancel(pi)
            return
        }
        val whenAt = maxOf(at, System.currentTimeMillis() + 100)
        if (exactAlarmsAllowed(ctx)) {
            try {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, whenAt, pi)
                return
            } catch (_: SecurityException) { /* permission may have changed after the check */ }
        }
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, whenAt, pi)
        Store.log(ctx, "未允许准时闹钟，系统可能推迟定时卡；可在设置里开启")
    }

    fun exactAlarmsAllowed(ctx: Context) = Build.VERSION.SDK_INT < 31 || (ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager).canScheduleExactAlarms()

    private fun today(): String = java.text.SimpleDateFormat("yyyyMMdd", java.util.Locale.US).format(java.util.Date())

    /** 手机时区的下一个零点（多等两秒，免得差一点还是昨天）。 */
    private fun nextMidnight(now: Long): Long = java.util.Calendar.getInstance().apply {
        timeInMillis = now
        add(java.util.Calendar.DAY_OF_YEAR, 1)
        set(java.util.Calendar.HOUR_OF_DAY, 0); set(java.util.Calendar.MINUTE, 0); set(java.util.Calendar.SECOND, 2); set(java.util.Calendar.MILLISECOND, 0)
    }.timeInMillis

    fun armNextLocalChange(ctx: Context) {
        val now = System.currentTimeMillis()
        val all = cards(ctx)
        val boundaries = all.flatMap { listOf(it.showFrom, it.showUntil) }.filter { it > now } +
            listOfNotNull(if (all.any { it.daily }) nextMidnight(now) else null)
        val rule = Store.prefs(ctx).getLong("rule_change_at", 0L).takeIf { it > now }
        scheduleNextChange(ctx, (boundaries + listOfNotNull(rule)).minOrNull() ?: 0L)
    }

    fun applyLocalSchedule(ctx: Context, done: () -> Unit) {
        // Render from downloaded files first. Networking is independent of this local transition.
        val p = Store.prefs(ctx)
        val before = widgetIds(ctx).associateWith { p.getString("content_$it", null)?.substringBefore('~') }
        val now = System.currentTimeMillis()
        redrawAll(ctx, "定时卡本地切换", force = false) {
            armNextLocalChange(ctx)
            // 到点刚出现的卡（不是静悄悄的）：跟同步拿到新卡一样，叮一声、通知栏说一句
            val byId = cards(ctx).associateBy { it.id }
            val arrived = widgetIds(ctx).map { content(ctx, it) }
                .filter { it.key.substringBefore('~') !in before.values }
                .firstOrNull { c -> c.cardId?.let { byId[it] }?.let { !it.silent && it.showFrom in (now - 15 * 60_000L)..(now + 60_000L) } == true }
            if (arrived != null) {
                // 卡自带出现音的让它自己响，不叠一声
                if (!Sound.hasAppear(ctx, arrived)) Sound.updateChime(ctx)
                Notify.updated(ctx, arrived.title.ifBlank { arrived.cardId ?: "" })
            }
            done()
        }
    }
}
