package app.glintcore.screen

import android.annotation.TargetApi
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import java.io.File
import kotlin.math.roundToInt

data class WidgetSize(val w: Int, val h: Int, val raw: String)

object Sizes {
    /**
     * 竖屏时：宽取 minWidth，高取 maxHeight（安卓文档的约定），再乘用户的校准系数。
     * 比如某台手机实测：实际宽 ≈ 报的 ×1.059，实际高 ≈ 报的 ×0.969（两个尺寸同比例）。
     * 原始值全记进诊断。
     */
    fun of(ctx: Context, mgr: AppWidgetManager, id: Int): WidgetSize {
        val o = mgr.getAppWidgetOptions(id)
        val minW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
        val maxW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH)
        val minH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)
        val maxH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
        var raw = "min ${minW}×$minH max ${maxW}×$maxH"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            @Suppress("DEPRECATION")
            val sizes: ArrayList<SizeF>? = o.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES)
            if (!sizes.isNullOrEmpty()) {
                raw += " sizes=" + sizes.joinToString(",") { "${it.width.roundToInt()}×${it.height.roundToInt()}" }
            }
        }
        val p = Store.prefs(ctx)
        val kx = p.getFloat("cal_kx", 1f)
        val ky = p.getFloat("cal_ky", 1f)
        if (kx != 1f || ky != 1f) raw += " · 校准 宽×$kx 高×$ky"
        val w = ((if (minW > 0) minW else 160) * kx).roundToInt().coerceAtLeast(1)
        val h = ((if (maxH > 0) maxH else 160) * ky).roundToInt().coerceAtLeast(1)
        return WidgetSize(w, h, raw)
    }
}

/** 渲染排队：一次只画一个，按顺序来。只在主线程用。 */
object RenderQueue {
    private class Job(val ctx: Context, val ids: List<Int>, val reason: String, val force: Boolean, val done: () -> Unit) {
        val sessionToken = CardSync.token(ctx)
    }

    private val jobs = ArrayDeque<Job>()
    private var busy = false

    fun enqueue(ctx: Context, ids: List<Int>, reason: String, force: Boolean, done: () -> Unit) {
        jobs.addLast(Job(ctx.applicationContext, ids, reason, force, done))
        if (!busy) next()
    }

    private fun next() {
        val job = jobs.removeFirstOrNull()
        if (job == null) {
            busy = false
            return
        }
        busy = true
        runIds(job, 0)
    }

    private fun runIds(job: Job, i: Int) {
        if (i >= job.ids.size || CardSync.token(job.ctx) != job.sessionToken) {
            try {
                job.done()
            } catch (_: Throwable) {
            }
            next()
            return
        }
        Screen.renderAndPush(job.ctx, job.ids[i], job.reason, job.force) { runIds(job, i + 1) }
    }
}

object Screen {
    const val ACTION_TAP = "app.glintcore.screen.TAP"
    private const val EXTRA_ID = "id"
    private const val EXTRA_IDX = "idx"

    private const val IDX_NOOP = -2

    private val HS_IDS = intArrayOf(
        R.id.hs0, R.id.hs1, R.id.hs2, R.id.hs3,
        R.id.hs4, R.id.hs5, R.id.hs6, R.id.hs7,
        R.id.hs8, R.id.hs9, R.id.hs10, R.id.hs11,
    )

    fun renderAndPush(ctx: Context, id: Int, reason: String, force: Boolean, cb: () -> Unit) {
        val mgr = AppWidgetManager.getInstance(ctx)
        val size = Sizes.of(ctx, mgr, id)
        val content = CardSync.content(ctx, id)
        val sessionToken = CardSync.token(ctx)
        fun stillCurrent() = CardSync.token(ctx) == sessionToken && CardSync.content(ctx, id).key == content.key
        val dir = Store.frameDir(ctx, id, content.key, size.w, size.h)
        val ver = Store.renderVersion(ctx)
        val p = Store.prefs(ctx)
        // 这个小组件换了卡：从第一面开始
        // 换了卡才回到第一面；只是数据变了（~d…）不算
        if (p.getString("content_$id", null)?.substringBefore('~') != content.key.substringBefore('~')) p.edit().remove("state_$id").apply()

        val cached = Meta.load(dir)
        if (!force && cached != null && cached.version == ver && cached.states.isNotEmpty()) {
            push(ctx, mgr, id, cached, dir, null)
            Sound.onShown(ctx, content)
            Store.pruneWidget(ctx, id, dir)
            saveDiag(ctx, id, size, cached, null, "$reason（用已画好的）· ${content.key}")
            Store.log(ctx, "#$id $reason ${size.w}×${size.h} 用已画好的")
            cb()
            return
        }

        if (!p.getBoolean("pushed_$id", false)) showStatus(ctx, mgr, id, Lang.s(ctx, R.string.drawing))
        val density = ctx.resources.displayMetrics.density
        val firstAt = SystemClock.uptimeMillis()
        var early = false
        val onState: (StateFrame) -> Unit = { sf ->
            // 画的这一面要是已经不是用户最后点到的那一面（点击排在重画前面、画面在重画开始后才换），就别拿它盖掉用户的选择；
            // 最后那次完整 push 会按 state_$id 摆
            val saved = p.getString("state_$id", null)
            if (!early && stillCurrent() && (saved == null || saved == sf.name || !p.getBoolean("pushed_$id", false))) {
                early = true
                // 先把正在看的这一面换上。version = -1：这份不完整，下次不能当缓存用。
                val partial = Meta(size.w, size.h, density, -1, "detached-partial", System.currentTimeMillis(), 0, listOf(sf))
                partial.save(dir)
                push(ctx, mgr, id, partial, dir, sf.name)
                Sound.onShown(ctx, content)
                p.edit().putLong("firstms_$id", SystemClock.uptimeMillis() - firstAt).apply()
            }
        }
        Renderer(ctx).render(
            content.url, size.w, size.h, dir, null,
            first = p.getString("state_$id", null),
            onState = onState,
        ) { res ->
            if (!stillCurrent()) {
                // 画的时候这张卡又变了（比如服务器回话改了数据时间）：接着画最新的，别留一张过期的图等下次点击去撞
                // 连着变三次就先停，免得一直重画（会卡、费电）；下次同步或点击会再画
                val again = Regex("又变了").findAll(reason).count()
                Store.log(ctx, "#$id $reason 画完卡又变了（${content.key} → ${CardSync.content(ctx, id).key}）" + if (again >= 2) "，先不重画" else "，重画")
                if (again < 2 && CardSync.token(ctx) == sessionToken) RenderQueue.enqueue(ctx, listOf(id), "$reason（又变了）", false) {}
                cb(); return@render
            }
            if (res.ok) {
                val meta = Meta(
                    size.w, size.h, ctx.resources.displayMetrics.density, ver,
                    res.mode, System.currentTimeMillis(), res.totalMs, res.states,
                )
                meta.save(dir)
                push(ctx, mgr, id, meta, dir, null)
                Store.pruneWidget(ctx, id, dir)
                saveDiag(ctx, id, size, meta, res.error, "$reason · ${content.key}")
            } else {
                if (!p.getBoolean("pushed_$id", false)) showStatus(ctx, mgr, id, Lang.s(ctx, R.string.status_draw_failed))
                saveDiag(ctx, id, size, null, res.error, reason)
            }
            Store.log(ctx, "#$id $reason ${size.w}×${size.h} ok=${res.ok} ${res.totalMs}ms ${res.error ?: ""}")
            cb()
        }
    }

    /** 把某个状态的图贴到小组件上，并把按钮热区摆到对应位置。 */
    fun push(ctx: Context, mgr: AppWidgetManager, id: Int, meta: Meta, dir: File, wanted: String?): Boolean {
        return CardSync.publishFrame(ctx, id, dir.parentFile?.name) { pushCurrent(ctx, mgr, id, meta, dir, wanted) }
    }

    private fun pushCurrent(ctx: Context, mgr: AppWidgetManager, id: Int, meta: Meta, dir: File, wanted: String?): Boolean {
        val p = Store.prefs(ctx)
        val st = meta.state(wanted ?: p.getString("state_$id", null)) ?: meta.states.firstOrNull() ?: return false
        // 可变：没有动画层时要把动画第一帧画回这张底图里（见 paintFirstFrame），省得再复制一张整图
        val opts = BitmapFactory.Options().apply { inMutable = true }
        val bmp = BitmapFactory.decodeFile(File(dir, "${Renderer.safe(st.name)}.png").path, opts) ?: return false

        val rv = RemoteViews(ctx.packageName, R.layout.widget)
        rv.setImageViewBitmap(R.id.frame, bmp)
        rv.setViewVisibility(R.id.status, View.GONE)
        val layered = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && placeAnim(ctx, rv, dir, meta, st, bmp)
        // 渲染时动画那一块在底图里是挖空的。动画层放不上去（Android 12 以下，或帧太大）就把第一帧补回底图，别让它空着
        if (!layered && st.anim != null && paintFirstFrame(dir, meta, st, bmp)) rv.setImageViewBitmap(R.id.frame, bmp)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            placeHotspots(ctx, rv, id, st.hotspots)
            // 空白处垫一个什么都不做的点击：有的桌面（用户的）点到没设点击的地方会直接打开 app
            rv.setOnClickPendingIntent(R.id.root, tapIntent(ctx, id, IDX_NOOP))
        } else {
            for (vid in HS_IDS) rv.setViewVisibility(vid, View.GONE)
            rv.setOnClickPendingIntent(R.id.root, tapIntent(ctx, id, -1))
        }
        mgr.updateAppWidget(id, rv)
        p.edit()
            .putString("state_$id", st.name)
            .putBoolean("pushed_$id", true)
            .putString("dir_$id", dir.path)
            .putString("content_$id", dir.parentFile?.name)
            .apply()
        return true
    }

    /**
     * 动画帧塞进 ViewFlipper。小组件一次能带的图片内存有上限（约 屏幕像素×4×1.5），
     * 放不下全部帧就隔帧取，间隔相应拉长，一圈的时长不变。
     */
    /** 把动画第一帧（<状态>.f0.png）画到底图的动画区域上。读不到就什么都不改，返回 false。 */
    private fun paintFirstFrame(dir: File, meta: Meta, st: StateFrame, base: android.graphics.Bitmap): Boolean {
        val a = st.anim ?: return false
        if (meta.w <= 0 || meta.h <= 0 || a.w <= 0f || a.h <= 0f || !base.isMutable) return false
        val f = try {
            BitmapFactory.decodeFile(File(dir, "${Renderer.safe(st.name)}.f0.png").path)
        } catch (_: Throwable) {
            null
        } ?: return false
        return try {
            val k = base.width.toFloat() / meta.w
            val dst = android.graphics.RectF(a.x * k, a.y * k, (a.x + a.w) * k, (a.y + a.h) * k)
            android.graphics.Canvas(base).drawBitmap(f, null, dst, android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG))
            true
        } catch (_: Throwable) {
            false
        } finally {
            f.recycle()
        }
    }

    /** 返回 true＝动画层已放上去；false＝没放（底图的挖空处要自己补）。 */
    @TargetApi(Build.VERSION_CODES.S)
    private fun placeAnim(ctx: Context, rv: RemoteViews, dir: File, meta: Meta, st: StateFrame, base: android.graphics.Bitmap): Boolean {
        val a = st.anim
        // 桌面会把新的界面套在旧的上面，只加不清的话，上一张卡的动画帧会混进来
        rv.removeAllViews(R.id.anim)
        fun off(): Boolean {
            rv.setViewVisibility(R.id.anim_x1, View.GONE)
            return false
        }
        if (a == null || meta.w <= 0 || meta.h <= 0 || a.w <= 0f || a.h <= 0f) return off()
        val dm = ctx.resources.displayMetrics
        // 桌面收小组件图片的上限约是「整屏 × 4 字节 × 1.5」。12-13：贴着上限塞，大卡换帧时桌面会卡几秒、
        // 闪出空白小卡（实测），所以只用七成，给桌面自己和下一次更新留地方。
        val budget = (dm.widthPixels.toLong() * dm.heightPixels * 4 * 3 / 2 - base.byteCount - 512 * 1024) * 7 / 10
        val first0 = BitmapFactory.decodeFile(File(dir, "${Renderer.safe(st.name)}.f0.png").path)
        if (first0 == null || budget <= 0) return off()
        val per0 = first0.byteCount.toLong().coerceAtLeast(1)
        // 帧太大、放不下 12 帧（或全部帧）：先等比缩小，边长最多缩到一半。
        // 以前是硬塞原尺寸再隔帧取，大卡只剩两三帧、三秒换一下，看着就是卡住了。
        val want = minOf(a.frames, 12)
        val scale = if (per0 * want > budget) Math.sqrt(budget.toDouble() / (per0 * want)).coerceIn(0.5, 1.0) else 1.0
        val per = (per0 * scale * scale).toLong().coerceAtLeast(1)
        val fit = (budget / per).toInt()
        if (fit < minOf(a.frames, 6)) {
            Store.log(ctx, "动画每帧太大（${Store.human(per0)}），只显示静态图")
            first0.recycle()
            return off()
        }
        val step = (a.frames + fit - 1) / fit
        fun sized(b: android.graphics.Bitmap): android.graphics.Bitmap {
            if (scale >= 0.999) return b
            val s = android.graphics.Bitmap.createScaledBitmap(
                b, (b.width * scale).roundToInt().coerceAtLeast(1), (b.height * scale).roundToInt().coerceAtLeast(1), true)
            if (s !== b) b.recycle()
            return s
        }
        var n = 0
        var k = 0
        while (k < a.frames) {
            val raw = if (k == 0) first0 else BitmapFactory.decodeFile(File(dir, "${Renderer.safe(st.name)}.f$k.png").path)
            if (raw == null) break
            val child = RemoteViews(ctx.packageName, R.layout.anim_frame)
            child.setImageViewBitmap(R.id.anim_img, sized(raw))
            rv.addView(R.id.anim, child)
            n++
            k += step
        }
        // 按比例摆（见 widget.xml）：外两层取 [fx, fx+fw]，内两层取 [fy, fy+fh]
        val fx = (a.x / meta.w).coerceIn(0f, 0.999f)
        val fw = (a.w / meta.w).coerceIn(0.001f, 1f - fx)
        val fy = (a.y / meta.h).coerceIn(0f, 0.999f)
        val fh = (a.h / meta.h).coerceIn(0.001f, 1f - fy)
        rv.setFloat(R.id.anim_x1, "setWeightSum", 1f / (fx + fw))
        rv.setFloat(R.id.anim_x2, "setWeightSum", (fx + fw) / fw)
        rv.setFloat(R.id.anim_y1, "setWeightSum", 1f / (fy + fh))
        rv.setFloat(R.id.anim_y2, "setWeightSum", (fy + fh) / fh)
        rv.setViewVisibility(R.id.anim_x1, View.VISIBLE)
        rv.setInt(R.id.anim, "setFlipInterval", (a.ms * step / a.frames).toInt().coerceAtLeast(40))
        if (step > 1 || scale < 0.999) Store.log(ctx, "动画 ${a.frames} 帧：隔 $step 帧取，共 $n 帧，缩到 ${(scale * 100).roundToInt()}%")
        return true
    }

    @TargetApi(Build.VERSION_CODES.S)
    private fun placeHotspots(ctx: Context, rv: RemoteViews, id: Int, hs: List<Hotspot>) {
        val dip = TypedValue.COMPLEX_UNIT_DIP
        for (i in HS_IDS.indices) {
            val vid = HS_IDS[i]
            val h = hs.getOrNull(i)
            if (h == null) {
                rv.setViewVisibility(vid, View.GONE)
                continue
            }
            rv.setViewVisibility(vid, View.VISIBLE)
            rv.setViewLayoutMargin(vid, RemoteViews.MARGIN_LEFT, h.x, dip)
            rv.setViewLayoutMargin(vid, RemoteViews.MARGIN_TOP, h.y, dip)
            rv.setViewLayoutWidth(vid, h.w, dip)
            rv.setViewLayoutHeight(vid, h.h, dip)
            rv.setOnClickPendingIntent(vid, when {
                h.href != null -> LinkActivity.intent(ctx, id, i, h.href)
                h.edit != null -> EditActivity.intent(ctx, id, i, h.edit)
                h.open != null -> EditActivity.openCard(ctx, id, i, h.open)
                else -> tapIntent(ctx, id, i)
            })
        }
    }

    fun handleTap(ctx: Context, intent: Intent) {
        val t0 = SystemClock.elapsedRealtime()
        val id = intent.getIntExtra(EXTRA_ID, -1)
        val idx = intent.getIntExtra(EXTRA_IDX, -1)
        if (id < 0 || idx == IDX_NOOP) return
        val p = Store.prefs(ctx)
        val dir = p.getString("dir_$id", null)?.let { File(it) }
        val meta = dir?.let { Meta.load(it) }
        if (dir == null || meta == null) {
            Store.log(ctx, "#$id 点了但还没画好，先画")
            RenderQueue.enqueue(ctx, listOf(id), "tap-nometa", false) {}
            return
        }
        val drawn = dir.parentFile?.name
        var stale = false
        if (drawn != CardSync.content(ctx, id).key) {
            RenderQueue.enqueue(ctx, listOf(id), "tap-stale-frame", false) { }
            // 换了别的卡才不响应；同一张卡只是数据变了或换了一天，按钮还在原处，这一下照样算，先用旧图翻
            if (drawn?.substringBefore('~') != CardSync.content(ctx, id).key.substringBefore('~')) return
            stale = true
        }
        val cur = meta.state(p.getString("state_$id", null)) ?: meta.states.first()
        val h = if (idx >= 0) cur.hotspots.getOrNull(idx) else cur.hotspots.firstOrNull { it.goto != null }
        if (h == null) {
            Store.log(ctx, "#$id 点了第 $idx 个，但这一面没有这个按钮")
            return
        }
        Store.addEvent(ctx, "#$id ${cur.name} 点了 ${h.action}")
        val target = h.goto
        if (target != null && meta.state(target) != null) {
            // 以前这里旧图会被 publishFrame 悄悄拒掉，日志却照写「→ 下一面」，看起来就是点了不动（12-13 每日小知识）
            val mgr = AppWidgetManager.getInstance(ctx)
            val ok = if (stale) CardSync.publishSameCard(ctx, id, drawn) { pushCurrent(ctx, mgr, id, meta, dir, target) }
            else push(ctx, mgr, id, meta, dir, target)
            if (!ok) Store.log(ctx, "#$id 点 ${h.action}：画面没换上（${if (stale) "旧图" else "图对不上"}），等重画")
        }
        val ms = SystemClock.elapsedRealtime() - t0
        p.edit().putLong("tapms_$id", ms).apply()
        Store.log(ctx, "#$id 点 ${h.action} → ${target ?: "-"} 处理 ${ms}ms")
        // 换完画面再记账、回传，不拖慢翻页
        val tapped = CardSync.content(ctx, id)
        if (h.toggle != null && tapped.cardId != null) {
            CardData.toggle(ctx, tapped.cardId, h.toggle)
            CardSync.redrawCard(ctx, tapped.cardId)
            CardSync.pushData(ctx)
        }
        CardSync.recordTap(ctx, tapped, h.action, cur.name)
        h.card?.let { CardSync.showCard(ctx, id, it) }
        h.sound?.let { Sound.tap(ctx, tapped, it) }
        Sound.flushPending(ctx)
    }

    private fun tapIntent(ctx: Context, id: Int, idx: Int): PendingIntent {
        val i = Intent(ctx, ScreenWidget::class.java)
            .setAction(ACTION_TAP)
            .setData(Uri.parse("glint-screen://tap/$id/$idx"))
            // 点击走前台广播队伍，系统忙时不被别的广播挤到后面
            .addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
            .putExtra(EXTRA_ID, id)
            .putExtra(EXTRA_IDX, idx)
        return PendingIntent.getBroadcast(
            ctx, id * 16 + idx + 1, i,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun showStatus(ctx: Context, mgr: AppWidgetManager, id: Int, text: String) {
        val rv = RemoteViews(ctx.packageName, R.layout.widget)
        rv.setTextViewText(R.id.status, text)
        rv.setViewVisibility(R.id.status, View.VISIBLE)
        for (vid in HS_IDS) rv.setViewVisibility(vid, View.GONE)
        val open = Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        rv.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE))
        mgr.updateAppWidget(id, rv)
    }

    private fun saveDiag(ctx: Context, id: Int, size: WidgetSize, meta: Meta?, err: String?, reason: String) {
        val sb = StringBuilder()
        sb.append("#$id ${Store.now()} 原因：$reason\n")
        sb.append("  系统给的尺寸：${size.raw}\n")
        sb.append("  用的尺寸：${size.w}×${size.h} dp，密度 ${ctx.resources.displayMetrics.density}\n")
        if (meta != null) {
            sb.append("  模式 ${meta.mode} · 一共 ${meta.totalMs}ms · 第一面换上用了 ${Store.prefs(ctx).getLong("firstms_$id", -1)}ms\n")
            for (s in meta.states) {
                sb.append("  ${s.name} ${s.ms}ms 按钮${s.hotspots.size}个")
                if (s.blank) sb.append(" [疑似空白]")
                if (s.timedOut) sb.append(" [等超时]")
                sb.append("\n")
            }
        }
        if (err != null) sb.append("  错误：$err\n")
        Store.prefs(ctx).edit().putString("diag_$id", sb.toString().trimEnd()).apply()
    }
}
