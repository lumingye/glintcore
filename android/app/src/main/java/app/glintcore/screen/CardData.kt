package app.glintcore.screen

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File

/**
 * 卡片自己的数据（用户的待办、用户的画…），按卡片 id 存在手机上，跟卡片版本无关。
 * 用户改的会传给 Core；Core 上更新的（比如AI往待办里加了一条）同步时拉下来。谁后改听谁的。
 * 卡片网页里读 glint.data；编辑页里 glint.save(数据) 保存。
 */
object CardData {
    private fun dir(ctx: Context) = File(ctx.filesDir, "carddata")
    private fun file(ctx: Context, cardId: String) = File(dir(ctx), "${Renderer.safe(cardId)}.json")

    /** {"data": ..., "at": 毫秒} */
    @Synchronized
    private fun read(ctx: Context, cardId: String): JSONObject? = try {
        file(ctx, cardId).takeIf { it.isFile }?.let { JSONObject(it.readText()) }
    } catch (e: Exception) {
        null
    }

    fun at(ctx: Context, cardId: String): Long = read(ctx, cardId)?.optLong("at", 0L) ?: 0L

    /** 塞进网页的那段 JSON 文本；没有就是 null。 */
    fun dataJson(ctx: Context, cardId: String): String {
        val o = read(ctx, cardId) ?: return "null"
        return text(o.opt("data"))
    }

    /** 任意 JSON 值 → 合法的 JSON 文本（字符串要带引号）。 */
    fun text(d: Any?): String = when (d) {
        null, JSONObject.NULL -> "null"
        is JSONObject, is JSONArray -> d.toString()
        is String -> JSONObject.quote(d)
        else -> d.toString()
    }

    fun data(ctx: Context, cardId: String): Any? = read(ctx, cardId)?.opt("data")?.takeIf { it != JSONObject.NULL }

    /** 存一份。fromServer=false 表示是用户在手机上改的，要传给 Core。 */
    @Synchronized
    fun set(ctx: Context, cardId: String, dataText: String, at: Long, fromServer: Boolean, version: Long? = null) {
        val value = JSONTokener(dataText).nextValue()
        // 数组也收：旧版卡片存过整份数组，服务器也收
        require(value is JSONObject || value is JSONArray) { "卡片数据必须是对象或数组" }
        val old = read(ctx, cardId)
        val stamp = if (fromServer) at else maxOf(at, (old?.optLong("at") ?: 0L) + 1)
        dir(ctx).mkdirs()
        val tmp = File(dir(ctx), ".${Renderer.safe(cardId)}.tmp")
        tmp.writeText(JSONObject().put("data", value).put("at", stamp).put("version", version ?: old?.optLong("version", 0) ?: 0)
            .put("mutationId", if (fromServer) "" else java.util.UUID.randomUUID().toString()).toString())
        replace(tmp, file(ctx, cardId))
        if (!fromServer) markDirty(ctx, cardId, true)
    }

    @Synchronized
    fun snapshot(ctx: Context, cardId: String): JSONObject? = read(ctx, cardId)

    @Synchronized
    fun applyServer(ctx: Context, cardId: String, dataText: String, at: Long, version: Long, expectedLocalAt: Long): Boolean {
        if (cardId in dirty(ctx) || at(ctx, cardId) != expectedLocalAt) return false
        set(ctx, cardId, dataText, at, fromServer = true, version = version)
        return true
    }

    /** 冲突时服务器那份更新：本机这份没再被改过才换成服务器的，并且不再算待传。 */
    @Synchronized
    fun takeServer(ctx: Context, cardId: String, dataText: String, at: Long, version: Long, expectedLocalAt: Long): Boolean {
        if (at(ctx, cardId) != expectedLocalAt) return false
        markDirty(ctx, cardId, false)
        set(ctx, cardId, dataText, at, fromServer = true, version = version)
        return true
    }

    @Synchronized
    fun acknowledge(ctx: Context, cardId: String, sentAt: Long, version: Long, serverAt: Long) {
        val current = read(ctx, cardId) ?: return
        current.put("version", version)
        val same = current.optLong("at") == sentAt
        if (same) current.put("at", serverAt)
        val tmp = File(dir(ctx), ".${Renderer.safe(cardId)}.tmp")
        tmp.writeText(current.toString())
        replace(tmp, file(ctx, cardId))
        if (same) markDirty(ctx, cardId, false)
    }

    fun delete(ctx: Context, cardId: String) {
        file(ctx, cardId).delete()
        markDirty(ctx, cardId, false)
    }

    private fun replace(tmp: File, target: File) {
        try {
            java.nio.file.Files.move(tmp.toPath(), target.toPath(), java.nio.file.StandardCopyOption.ATOMIC_MOVE, java.nio.file.StandardCopyOption.REPLACE_EXISTING)
        } catch (_: java.nio.file.AtomicMoveNotSupportedException) {
            java.nio.file.Files.move(tmp.toPath(), target.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING)
        }
    }

    // ---------- 还没传上去的 ----------

    fun dirty(ctx: Context): List<String> = try {
        val a = JSONArray(Store.prefs(ctx).getString("data_dirty", "[]"))
        (0 until a.length()).map { a.getString(it) }
    } catch (e: Exception) {
        emptyList()
    }

    @Synchronized
    fun markDirty(ctx: Context, cardId: String, on: Boolean) {
        val set = dirty(ctx).toMutableSet()
        if (on) set.add(cardId) else set.remove(cardId)
        Store.prefs(ctx).edit().putString("data_dirty", JSONArray(set.toList()).toString()).apply()
    }

    /** 打勾：把 data 里按路径（items.2.done）找到的那个开关取反。没有就当 false。 */
    @Synchronized
    fun toggle(ctx: Context, cardId: String, path: String) {
        val root: Any = data(ctx, cardId)?.let { JSONTokener(text(it)).nextValue() }?.takeIf { it is JSONObject || it is JSONArray } ?: JSONObject()
        val keys = path.split('.').filter { it.isNotEmpty() }
        if (keys.isEmpty()) return
        var cur: Any = root
        for (k in keys.dropLast(1)) {
            val c = cur
            val next: Any? = when (c) {
                is JSONObject -> c.opt(k) ?: JSONObject().also { c.put(k, it) }
                is JSONArray -> k.toIntOrNull()?.let { c.opt(it) }
                else -> null
            }
            cur = next ?: return
        }
        val last = keys.last()
        val c = cur
        when (c) {
            is JSONObject -> c.put(last, !c.optBoolean(last, false))
            is JSONArray -> last.toIntOrNull()?.let { if (it in 0 until c.length()) c.put(it, !c.optBoolean(it, false)) }
        }
        set(ctx, cardId, root.toString(), System.currentTimeMillis(), fromServer = false)
    }
}
