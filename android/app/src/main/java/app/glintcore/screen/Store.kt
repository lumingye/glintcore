package app.glintcore.screen

import android.content.Context
import android.content.SharedPreferences
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object Store {
    fun prefs(ctx: Context): SharedPreferences =
        ctx.getSharedPreferences("screen", Context.MODE_PRIVATE)

    @Suppress("DEPRECATION")
    /**
     * 画好的图认哪个版本：画图方法的版本，不是 app 版本。改同步、改界面装新版不用重画。
     * 改了 Renderer 或截图方式就把 RENDER_VERSION 加一；卡片运行时 glint.js 改了会自动算进去。
     */
    private const val RENDER_VERSION = 1L
    @Volatile private var renderVer: Long? = null
    fun renderVersion(ctx: Context): Long = renderVer ?: run {
        val crc = java.util.zip.CRC32()
        try { ctx.assets.open("runtime/glint.js").use { crc.update(it.readBytes()) } } catch (_: Exception) {}
        (RENDER_VERSION * 1_000_000L + crc.value % 1_000_000L).also { renderVer = it }
    }

    fun appVersion(ctx: Context): Long = try {
        ctx.packageManager.getPackageInfo(ctx.packageName, 0).longVersionCode
    } catch (e: Exception) {
        0L
    }

    @Suppress("DEPRECATION")
    fun versionName(ctx: Context): String = try {
        ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "?"
    } catch (e: Exception) {
        "?"
    }

    fun widgetDir(ctx: Context, id: Int) = File(ctx.filesDir, "frames/$id")

    /** 画好的图按「小组件 / 哪张卡 / 尺寸」分开存，换卡或换尺寸互不干扰。 */
    fun frameDir(ctx: Context, id: Int, contentKey: String, w: Int, h: Int) =
        File(widgetDir(ctx, id), "$contentKey/${w}x$h")

    fun now(): String = SimpleDateFormat("MM-dd HH:mm:ss", Locale.US).format(Date())

    fun log(ctx: Context, msg: String) {
        try {
            val f = File(ctx.filesDir, "diag.log")
            f.appendText("${now()} $msg\n")
            if (f.length() > 64_000) f.writeText(f.readText().takeLast(32_000))
        } catch (_: Exception) {
        }
    }

    fun logTail(ctx: Context, lines: Int): String = try {
        val f = File(ctx.filesDir, "diag.log")
        if (!f.isFile) "" else f.readLines().takeLast(lines).joinToString("\n")
    } catch (e: Exception) {
        ""
    }

    fun addEvent(ctx: Context, text: String) {
        val p = prefs(ctx)
        val old = p.getString("events", "") ?: ""
        p.edit().putString("events", (old + "${now()} $text\n").takeLast(4000)).apply()
    }

    fun sizeOf(f: File): Long = if (f.isFile) f.length() else f.listFiles()?.sumOf { sizeOf(it) } ?: 0L

    fun human(b: Long): String =
        if (b < 1024 * 1024) "${(b + 512) / 1024}KB" else String.format(Locale.US, "%.1fMB", b / 1048576.0)

    /** 只留这个小组件正在用的那份图（这张卡、这个尺寸），切走的卡和旧尺寸都删掉。 */
    fun pruneWidget(ctx: Context, id: Int, keep: File) {
        val card = keep.parentFile?.name ?: return
        widgetDir(ctx, id).listFiles()?.forEach { c ->
            if (c.name != card) c.deleteRecursively()
            else c.listFiles()?.forEach { s -> if (s.name != keep.name) s.deleteRecursively() }
        }
    }

    fun clearLogs(ctx: Context) {
        File(ctx.filesDir, "diag.log").delete()
        prefs(ctx).edit().putString("events", "").apply()
    }
}
