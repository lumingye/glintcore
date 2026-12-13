package app.glintcore.screen

import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** 一个能点的地方，坐标单位是 dp（= 网页里的 CSS px），相对小组件左上角。 */
data class Hotspot(
    val action: String,
    val goto: String?,
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val href: String? = null,
    val sound: String? = null,
    val edit: String? = null,
    val toggle: String? = null,
    /** data-card：点一下把这个小组件换成指定的卡 */
    val card: String? = null,
    /** data-open：点一下在弹窗里整张打开指定的卡 */
    val open: String? = null,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("action", action)
        .put("goto", goto ?: JSONObject.NULL)
        .put("href", href ?: JSONObject.NULL)
        .put("sound", sound ?: JSONObject.NULL)
        .put("edit", edit ?: JSONObject.NULL)
        .put("toggle", toggle ?: JSONObject.NULL)
        .put("card", card ?: JSONObject.NULL)
        .put("open", open ?: JSONObject.NULL)
        .put("x", x.toDouble())
        .put("y", y.toDouble())
        .put("w", w.toDouble())
        .put("h", h.toDouble())

    companion object {
        fun fromJson(o: JSONObject) = Hotspot(
            action = o.optString("action", ""),
            goto = if (o.isNull("goto")) null else o.optString("goto").takeIf { it.isNotBlank() },
            x = o.optDouble("x", 0.0).toFloat(),
            y = o.optDouble("y", 0.0).toFloat(),
            w = o.optDouble("w", 0.0).toFloat(),
            h = o.optDouble("h", 0.0).toFloat(),
            edit = if (o.isNull("edit")) null else o.optString("edit").takeIf { it.isNotBlank() && !it.contains("..") && !it.startsWith("/") },
            toggle = if (o.isNull("toggle")) null else o.optString("toggle").takeIf { it.isNotBlank() },
            card = if (o.isNull("card")) null else o.optString("card").takeIf { it.isNotBlank() && it.length <= 64 },
            open = if (o.isNull("open")) null else o.optString("open").takeIf { it.isNotBlank() && it.length <= 64 && !it.contains("/") && !it.contains("..") },
            sound = if (o.isNull("sound")) null else o.optString("sound").takeIf { it.isNotBlank() && !it.contains("..") },
            href = if (o.isNull("href")) null else o.optString("href").takeIf { it.startsWith("http://") || it.startsWith("https://") },
        )

        fun listFromJson(arr: JSONArray?): List<Hotspot> {
            if (arr == null) return emptyList()
            return (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let(::fromJson) }
        }
    }
}

/** 一个状态画出来的结果。 */
/** 动画那一块：位置大小（dp）、帧数、一圈多长。帧图是 <状态>.f<k>.png。 */
data class AnimInfo(val x: Float, val y: Float, val w: Float, val h: Float, val frames: Int, val ms: Double) {
    fun toJson(): JSONObject = JSONObject().put("x", x.toDouble()).put("y", y.toDouble())
        .put("w", w.toDouble()).put("h", h.toDouble()).put("frames", frames).put("ms", ms)

    companion object {
        fun fromJson(o: JSONObject?): AnimInfo? = o?.let {
            AnimInfo(
                it.optDouble("x").toFloat(), it.optDouble("y").toFloat(),
                it.optDouble("w").toFloat(), it.optDouble("h").toFloat(),
                it.optInt("frames"), it.optDouble("ms", 1000.0),
            ).takeIf { a -> a.frames > 0 && a.w > 0 && a.h > 0 }
        }
    }
}

data class StateFrame(
    val name: String,
    val ms: Long,
    val blank: Boolean,
    val timedOut: Boolean,
    val hotspots: List<Hotspot>,
    val anim: AnimInfo? = null,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("anim", anim?.toJson() ?: JSONObject.NULL)
        .put("name", name)
        .put("ms", ms)
        .put("blank", blank)
        .put("timedOut", timedOut)
        .put("hotspots", JSONArray().also { a -> hotspots.forEach { a.put(it.toJson()) } })

    companion object {
        fun fromJson(o: JSONObject) = StateFrame(
            name = o.optString("name", "default"),
            ms = o.optLong("ms", 0),
            blank = o.optBoolean("blank", false),
            timedOut = o.optBoolean("timedOut", false),
            hotspots = Hotspot.listFromJson(o.optJSONArray("hotspots")),
            anim = AnimInfo.fromJson(o.optJSONObject("anim")),
        )
    }
}

/** 某个小组件在某个尺寸下画好的一整套（每个状态一张图 + 按钮位置）。存在 meta.json。 */
class Meta(
    val w: Int,
    val h: Int,
    val density: Float,
    val version: Long,
    val mode: String,
    val renderedAt: Long,
    val totalMs: Long,
    val states: List<StateFrame>,
) {
    fun state(name: String?): StateFrame? = states.firstOrNull { it.name == name }

    fun save(dir: File) {
        dir.mkdirs()
        val o = JSONObject()
            .put("w", w).put("h", h).put("density", density.toDouble())
            .put("version", version).put("mode", mode)
            .put("renderedAt", renderedAt).put("totalMs", totalMs)
            .put("states", JSONArray().also { a -> states.forEach { a.put(it.toJson()) } })
        File(dir, "meta.json").writeText(o.toString())
    }

    companion object {
        fun load(dir: File): Meta? = try {
            val f = File(dir, "meta.json")
            if (!f.isFile) null else {
                val o = JSONObject(f.readText())
                val arr = o.optJSONArray("states") ?: JSONArray()
                Meta(
                    w = o.optInt("w"), h = o.optInt("h"),
                    density = o.optDouble("density", 1.0).toFloat(),
                    version = o.optLong("version"), mode = o.optString("mode"),
                    renderedAt = o.optLong("renderedAt"), totalMs = o.optLong("totalMs"),
                    states = (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let(StateFrame::fromJson) },
                )
            }
        } catch (e: Exception) {
            null
        }
    }
}
