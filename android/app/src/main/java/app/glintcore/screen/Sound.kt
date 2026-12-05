package app.glintcore.screen

import android.app.NotificationManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import org.json.JSONArray
import java.io.File

/**
 * 卡片的声音。
 * - 出现时：卡片网页里写 <meta name="glint-sound" content="pop.mp3">，这张卡（这一版）第一次被换上桌面时响一次。
 * - 点按钮：按钮上写 data-sound="pop.mp3"。
 * 规矩：
 * - 走媒体音量；
 * - 出现音：手机静音、震动、勿扰时不响，这次就跳过；按钮音是用户自己点的，只看媒体音量；
 * - 屏幕关着时先记下来，等用户下次亮屏用手机（点小组件、开 app、亮屏时的同步）再补；超过 2 小时就不补了。
 */
object Sound {
    private const val PENDING_MAX_MS = 2 * 60 * 60 * 1000L
    private val main = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null

    /** 数据变了（~d…）不算新卡，不再响。 */
    private fun base(c: Content) = c.key.substringBefore('~')

    private fun cardDir(ctx: Context, c: Content) = File(CardSync.cardsRoot(ctx), "${c.cardId}/${c.rev}")

    private fun cardFile(ctx: Context, c: Content, path: String): File? {
        if (c.cardId == null) return null
        val dir = cardDir(ctx, c).canonicalFile
        val f = File(dir, path).canonicalFile
        return if (f.path.startsWith(dir.path + File.separator) && f.isFile) f else null
    }

    private val META = Regex("""<meta\s+name=["']glint-sound["']\s+content=["']([^"']+)["']""", RegexOption.IGNORE_CASE)

    /** 这张卡的出现音（没有就 null）。读一次记住。 */
    private fun appearPath(ctx: Context, c: Content): String? {
        if (c.cardId == null) return null
        val p = Store.prefs(ctx)
        val k = "appear_${base(c)}"
        p.getString(k, null)?.let { return it.ifBlank { null } }
        val html = try { File(cardDir(ctx, c), "index.html").readText() } catch (e: Exception) { return null }
        val found = META.find(html)?.groupValues?.get(1).orEmpty()
        p.edit().putString(k, found).apply()
        return found.ifBlank { null }
    }

    fun hasAppear(ctx: Context, c: Content): Boolean = appearPath(ctx, c) != null

    // ---------- 更新提示音：我放的东西换上桌面时叮一声 ----------

    fun chimeOn(ctx: Context) = Store.prefs(ctx).getBoolean("chime_on", true)
    fun nightQuiet(ctx: Context) = Store.prefs(ctx).getBoolean("chime_night_quiet", true)

    fun updateChime(ctx: Context) {
        if (!chimeOn(ctx)) return
        val hour = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)
        if (nightQuiet(ctx) && hour < 8) {
            Store.log(ctx, "更新提示音：夜里不响")
            return
        }
        quietReason(ctx)?.let {
            Store.log(ctx, "更新提示音跳过（$it）")
            return
        }
        play(ctx, null, "更新提示音")
    }

    private fun quietReason(ctx: Context): String? {
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (am.ringerMode != AudioManager.RINGER_MODE_NORMAL) return "手机静音/震动"
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL) return "勿扰模式"
        return null
    }

    private fun screenOn(ctx: Context) = (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive

    private fun played(ctx: Context): JSONArray =
        try { JSONArray(Store.prefs(ctx).getString("sound_played", "[]")) } catch (e: Exception) { JSONArray() }

    private fun markPlayed(ctx: Context, key: String) {
        val old = played(ctx)
        val arr = JSONArray()
        for (i in maxOf(0, old.length() - 49) until old.length()) arr.put(old.getString(i))
        arr.put(key)
        Store.prefs(ctx).edit().putString("sound_played", arr.toString()).apply()
    }

    private fun wasPlayed(ctx: Context, key: String): Boolean {
        val arr = played(ctx)
        return (0 until arr.length()).any { arr.optString(it) == key }
    }

    /** 某张卡刚被换上桌面。 */
    fun onShown(ctx: Context, c: Content) {
        val path = appearPath(ctx, c) ?: return
        if (wasPlayed(ctx, base(c))) return
        val p = Store.prefs(ctx)
        if (!screenOn(ctx)) {
            if (p.getString("sound_pending", null) != base(c)) {
                p.edit().putString("sound_pending", base(c)).putLong("sound_pending_at", System.currentTimeMillis()).apply()
                Store.log(ctx, "出现音先不响（屏幕关着）：${c.title}")
            }
            return
        }
        markPlayed(ctx, base(c))
        if (p.getString("sound_pending", null) == base(c)) p.edit().remove("sound_pending").apply()
        val quiet = quietReason(ctx)
        if (quiet != null) {
            Store.log(ctx, "出现音跳过（$quiet）：${c.title}")
            return
        }
        cardFile(ctx, c, path)?.let { play(ctx, it, "出现 ${c.title}") }
    }

    /** 亮屏用手机时补上屏幕关着时错过的那一声。 */
    fun flushPending(ctx: Context) {
        val p = Store.prefs(ctx)
        val key = p.getString("sound_pending", null) ?: return
        if (System.currentTimeMillis() - p.getLong("sound_pending_at", 0L) > PENDING_MAX_MS) {
            p.edit().remove("sound_pending").apply()
            return
        }
        if (!screenOn(ctx)) return
        val ids = AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, ScreenWidget::class.java))
        val c = ids.map { CardSync.content(ctx, it) }.firstOrNull { base(it) == key }
        p.edit().remove("sound_pending").apply()
        if (c != null) onShown(ctx, c)
    }

    /** 点了带 data-sound 的按钮：用户自己点的，跟媒体音量走，不看静音。 */
    fun tap(ctx: Context, c: Content, path: String) {
        cardFile(ctx, c, path)?.let { play(ctx, it, "按钮 $path") } ?: Store.log(ctx, "找不到声音文件 $path")
    }

    /** f 为 null 时放 app 自带的提示音。 */
    private fun play(ctx: Context, f: File?, why: String) {
        val app = ctx.applicationContext
        main.post {
            try {
                player?.release()
                player = MediaPlayer().apply {
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build(),
                    )
                    if (f != null) setDataSource(f.path)
                    else app.assets.openFd("sounds/chime.mp3").use { setDataSource(it.fileDescriptor, it.startOffset, it.length) }
                    setOnCompletionListener { it.release(); if (player === it) player = null }
                    setOnErrorListener { mp, _, _ -> mp.release(); if (player === mp) player = null; true }
                    prepare()
                    start()
                }
                Store.log(app, "响了：$why")
            } catch (e: Exception) {
                Store.log(app, "放声音失败（$why）：${e.message}")
            }
        }
    }
}
