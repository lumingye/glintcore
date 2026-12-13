package app.glintcore.screen

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import kotlin.math.roundToInt

class RenderResult(
    val ok: Boolean,
    val states: List<StateFrame>,
    val error: String?,
    val totalMs: Long,
    val mode: String,
)

/** 把 https://screen.glint/… 的请求接到 app 自带的文件上，画的时候不联网。 */
object AssetServer {
    const val HOST = "screen.glint"
    const val SPIKE_URL = "https://screen.glint/spike/index.html"
    const val SPIKE_URL_EN = "https://screen.glint/spike/index.en.html"

    /** Welcome card for a language code from [Lang.code]: index.html is Chinese, the rest are index.<code>.html. */
    fun spikeUrl(code: String): String = when (code) {
        "zh" -> SPIKE_URL
        "en", "zh-Hant", "ja", "ko", "de", "fr", "es" -> "https://screen.glint/spike/index.$code.html"
        else -> SPIKE_URL_EN
    }

    private fun mime(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
        "html", "htm" -> "text/html"
        "js" -> "application/javascript"
        "css" -> "text/css"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "svg" -> "image/svg+xml"
        "ttf" -> "font/ttf"
        "otf" -> "font/otf"
        "woff" -> "font/woff"
        "woff2" -> "font/woff2"
        "json" -> "application/json"
        else -> "application/octet-stream"
    }

    private fun empty(code: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private const val RUNTIME_TAG = "<script src=\"/runtime/glint.js\"></script>"
    private const val VIEWPORT_TAG = "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
    private val HEAD_RE = Regex("<head[^>]*>", RegexOption.IGNORE_CASE)
    private val VIEWPORT_RE = Regex("<meta[^>]+name\\s*=\\s*[\"']?viewport", RegexOption.IGNORE_CASE)

    /** 卡片不用自己写运行时和视口：缺什么补什么，插在 <head> 最前面。 */
    fun prepareHtml(html: String, dataJson: String? = null, wDp: Int? = null, hDp: Int? = null): String {
        val add = buildString {
            if (!VIEWPORT_RE.containsMatchIn(html)) append(VIEWPORT_TAG)
            // 卡片自己的数据：glint.data（运行时会保留它）；画的尺寸：glint.size、<html data-size>
            val size = if (wDp != null && hDp != null) sizeScript(wDp, hDp) else ""
            if (dataJson != null) {
                val sz = if (wDp != null && hDp != null) ",size:{w:$wDp,h:$hDp,tier:'${sizeTier(wDp, hDp)}'}" else ""
                append("<script>window.glint={data:${dataJson.replace("</", "<\\/")}$sz};$size</script>")
            } else if (size.isNotEmpty()) {
                append("<script>window.glint=window.glint||{};window.glint.size={w:$wDp,h:$hDp,tier:'${sizeTier(wDp!!, hDp!!)}'};$size</script>")
            }
            if (!html.contains("runtime/glint.js")) append(RUNTIME_TAG)
        }
        if (add.isEmpty()) return html
        val m = HEAD_RE.find(html) ?: return add + html
        return html.substring(0, m.range.last + 1) + add + html.substring(m.range.last + 1)
    }

    /** 尺寸档位：mini（约 1×1，宽高都 ≤100dp）、small（一条窄边 ≤100dp，或宽高都 ≤130dp）、normal。 */
    fun sizeTier(wDp: Int, hDp: Int): String = when {
        wDp <= 100 && hDp <= 100 -> "mini"
        minOf(wDp, hDp) <= 100 || (wDp <= 130 && hDp <= 130) -> "small"
        else -> "normal"
    }

    private fun sizeScript(wDp: Int, hDp: Int): String =
        "(function(){var d=document.documentElement;d.setAttribute('data-size','${sizeTier(wDp, hDp)}');" +
            "d.style.setProperty('--glint-w','${wDp}px');d.style.setProperty('--glint-h','${hDp}px');})();"

    private val headers = mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-cache")

    fun serve(ctx: Context, uri: Uri): WebResourceResponse {
        if (uri.host != HOST) return empty(403, "Offline render")
        val path = uri.path?.trimStart('/').orEmpty()
        if (path.isEmpty() || path.contains("..")) return empty(404, "Not Found")
        if (path.startsWith("cards/")) {
            return try {
                val root = File(ctx.filesDir, "cards").canonicalFile
                val f = File(ctx.filesDir, path).canonicalFile
                if (!f.path.startsWith(root.path + File.separator) || !f.isFile) return empty(404, "Not Found")
                if (f.name.endsWith(".html") || f.name.endsWith(".htm")) {
                    val cardId = path.split('/').getOrNull(1).orEmpty()
                    val html = prepareHtml(
                        f.readText(Charsets.UTF_8), CardData.dataJson(ctx, cardId),
                        uri.getQueryParameter("gw")?.toIntOrNull(), uri.getQueryParameter("gh")?.toIntOrNull(),
                    )
                    WebResourceResponse("text/html", "utf-8", 200, "OK", headers, ByteArrayInputStream(html.toByteArray(Charsets.UTF_8)))
                } else {
                    WebResourceResponse(mime(path), "utf-8", 200, "OK", headers, f.inputStream())
                }
            } catch (e: Exception) {
                empty(404, "Not Found")
            }
        }
        return try {
            val stream = ctx.assets.open(path)
            WebResourceResponse(mime(path), "utf-8", 200, "OK", headers, stream)
        } catch (e: Exception) {
            empty(404, "Not Found")
        }
    }
}

/**
 * 小画家：一个看不见的 WebView，按小组件的真实大小把网页每个状态各画一张图。
 * 必须在主线程调用。host 为 null 时不挂到任何窗口上（小组件用的就是这种）；
 * 给 host 时挂到那个界面里（诊断页对照用）。
 */
class Renderer(private val ctx: Context) {
    private val main = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private var host: ViewGroup? = null
    private var callback: ((RenderResult) -> Unit)? = null
    private val frames = mutableListOf<StateFrame>()
    private var states: List<String> = emptyList()
    private var finished = false
    private var t0 = 0L
    private var wPx = 1
    private var hPx = 1
    private lateinit var outDir: File
    private var pending: ((String, String) -> Unit)? = null
    private var pendingFrame: ((Int) -> Unit)? = null
    private var firstState: String? = null
    private var onState: ((StateFrame) -> Unit)? = null
    // 总超时：先给 30 秒载入网页；知道有几面以后改成 30 秒＋每面 10 秒，最多 3 分钟。
    // 到点了画好几面就用几面
    private val overall = Runnable {
        val n = frames.size
        finish(n > 0, if (n > 0) "超时，画了 $n/${states.size} 面" else "超时，一面都没画出来")
    }

    private val mode: String get() = if (host != null) "attached" else "detached"

    inner class Bridge {
        @JavascriptInterface
        fun ready(state: String, json: String) {
            main.post { pending?.invoke(state, json) }
        }

        @JavascriptInterface
        fun frame(k: Int) {
            main.post { pendingFrame?.invoke(k) }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    /**
     * first：先画这一面（通常是正在显示的那面），画好一面就通过 onState 交出去，
     * 不用等全部画完再换图。
     */
    fun render(
        url: String,
        wDp: Int,
        hDp: Int,
        outDir: File,
        host: ViewGroup?,
        first: String? = null,
        onState: ((StateFrame) -> Unit)? = null,
        done: (RenderResult) -> Unit,
    ) {
        this.outDir = outDir
        this.host = host
        this.callback = done
        this.firstState = first
        this.onState = onState
        t0 = SystemClock.uptimeMillis()
        try {
            outDir.mkdirs()
            outDir.listFiles()?.forEach { if (it.name.endsWith(".png")) it.delete() }
            val density = ctx.resources.displayMetrics.density
            wPx = (wDp * density).roundToInt().coerceAtLeast(1)
            hPx = (hDp * density).roundToInt().coerceAtLeast(1)

            val wv = WebView(ctx)
            webView = wv
            wv.setBackgroundColor(Color.TRANSPARENT)
            wv.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
            wv.isVerticalScrollBarEnabled = false
            wv.isHorizontalScrollBarEnabled = false
            val s = wv.settings
            s.javaScriptEnabled = true
            s.textZoom = 100
            s.allowFileAccess = false
            s.allowContentAccess = false
            s.useWideViewPort = true
            s.loadWithOverviewMode = false
            wv.addJavascriptInterface(Bridge(), "GlintNative")
            wv.webViewClient = object : WebViewClient() {
                private var started = false

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                    AssetServer.serve(ctx, request.url)

                override fun onPageFinished(view: WebView, url: String) {
                    if (started || finished) return
                    started = true
                    view.evaluateJavascript("(window.glint && JSON.stringify(glint.states || [])) || '[]'") { raw ->
                        val all = parseStates(raw)
                        val f = firstState
                        states = if (f != null && f in all) listOf(f) + all.filter { it != f } else all
                        main.removeCallbacks(overall)
                        main.postDelayed(overall, minOf(180_000L, 30_000L + states.size * 15_000L))
                        renderState(0)
                    }
                }
            }

            if (host != null) {
                host.addView(wv, ViewGroup.LayoutParams(wPx, hPx))
            } else {
                layoutDetached()
            }
            main.postDelayed(overall, 30_000)
            // 把真实大小（dp）跟在地址后面，卡片根上据此带 data-size（mini / small / normal）
            wv.loadUrl(url + (if (url.contains('?')) "&" else "?") + "gw=$wDp&gh=$hDp")
        } catch (e: Throwable) {
            finish(false, "开画失败：${e.javaClass.simpleName} ${e.message}")
        }
    }

    private fun layoutDetached() {
        val wv = webView ?: return
        wv.measure(
            View.MeasureSpec.makeMeasureSpec(wPx, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(hPx, View.MeasureSpec.EXACTLY),
        )
        wv.layout(0, 0, wPx, hPx)
    }

    private fun parseStates(raw: String?): List<String> = try {
        val v = JSONTokener(raw ?: "null").nextValue()
        val arr = when (v) {
            is String -> JSONArray(v)
            is JSONArray -> v
            else -> JSONArray()
        }
        val list = (0 until arr.length()).map { arr.optString(it) }.filter { it.isNotBlank() }.distinct().take(24)
        list.ifEmpty { listOf("default") }
    } catch (e: Exception) {
        listOf("default")
    }

    private fun renderState(i: Int) {
        if (finished) return
        if (i >= states.size) {
            finish(true, null)
            return
        }
        val name = states[i]
        val start = SystemClock.uptimeMillis()
        var got = false
        val timeout = Runnable {
            if (!got) {
                got = true
                pending = null
                capture(i, name, "{}", start, true)
            }
        }
        pending = { s, json ->
            if (s == name && !got) {
                got = true
                pending = null
                main.removeCallbacks(timeout)
                main.postDelayed({ capture(i, name, json, start, false) }, 60)
            }
        }
        main.postDelayed(timeout, 3000)
        webView?.evaluateJavascript("window.glint && glint.__render(${JSONObject.quote(name)})", null)
    }

    private fun capture(i: Int, name: String, json: String, start: Long, timedOut: Boolean) {
        if (finished) return
        val wv = webView ?: return
        try {
            if (host == null) layoutDetached()
            val bmp = Bitmap.createBitmap(wPx, hPx, Bitmap.Config.ARGB_8888)
            wv.draw(Canvas(bmp))
            val blank = isBlank(bmp)
            FileOutputStream(File(outDir, "${safe(name)}.png")).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
            bmp.recycle()
            val hs = try {
                Hotspot.listFromJson(JSONObject(json).optJSONArray("hotspots"))
            } catch (e: Exception) {
                emptyList()
            }
            val anim = try {
                AnimInfo.fromJson(JSONObject(json).optJSONObject("anim"))
            } catch (e: Exception) {
                null
            }
            val finishState: (AnimInfo?) -> Unit = { a ->
                val frame = StateFrame(name, SystemClock.uptimeMillis() - start, blank, timedOut, hs, a)
                frames.add(frame)
                try {
                    onState?.invoke(frame)
                } catch (_: Throwable) {
                }
                renderState(i + 1)
            }
            if (anim == null) finishState(null) else captureAnim(name, anim, finishState)
        } catch (e: Throwable) {
            finish(false, "画 $name 出错：${e.javaClass.simpleName} ${e.message}")
        }
    }

    /** 一帧一帧画动画那一块，只存那一块的小图。某帧超时就用已经画好的那些。 */
    private fun captureAnim(name: String, a: AnimInfo, done: (AnimInfo?) -> Unit) {
        val density = ctx.resources.displayMetrics.density
        val x = (a.x * density).roundToInt().coerceIn(0, wPx - 1)
        val y = (a.y * density).roundToInt().coerceIn(0, hPx - 1)
        val w = (a.w * density).roundToInt().coerceIn(1, wPx - x)
        val h = (a.h * density).roundToInt().coerceIn(1, hPx - y)
        var got = 0
        fun end() {
            pendingFrame = null
            webView?.evaluateJavascript("window.glint && glint.__animEnd && glint.__animEnd()", null)
            done(if (got >= 1) a.copy(frames = got) else null)
        }
        fun next(k: Int) {
            if (finished) return
            if (k >= a.frames) {
                end()
                return
            }
            var answered = false
            val timeout = Runnable { if (!answered) { answered = true; end() } }
            pendingFrame = { kk ->
                if (kk == k && !answered) {
                    answered = true
                    main.removeCallbacks(timeout)
                    try {
                        if (host == null) layoutDetached()
                        val full = Bitmap.createBitmap(wPx, hPx, Bitmap.Config.ARGB_8888)
                        webView?.draw(Canvas(full))
                        val part = Bitmap.createBitmap(full, x, y, w, h)
                        FileOutputStream(File(outDir, "${safe(name)}.f$k.png")).use { part.compress(Bitmap.CompressFormat.PNG, 100, it) }
                        if (part !== full) part.recycle()
                        full.recycle()
                        got = k + 1
                        next(k + 1)
                    } catch (e: Throwable) {
                        end()
                    }
                }
            }
            main.postDelayed(timeout, 1500)
            webView?.evaluateJavascript("window.glint && glint.__frame($k)", null)
        }
        next(0)
    }

    private fun isBlank(b: Bitmap): Boolean {
        val first = b.getPixel(b.width / 2, b.height / 2)
        for (yi in 1..7) for (xi in 1..7) {
            val x = (b.width - 1) * xi / 8
            val y = (b.height - 1) * yi / 8
            if (b.getPixel(x, y) != first) return false
        }
        return true
    }

    private fun finish(ok: Boolean, err: String?) {
        if (finished) return
        finished = true
        main.removeCallbacks(overall)
        pending = null
        val wv = webView
        webView = null
        try {
            if (wv != null) {
                host?.removeView(wv)
                wv.stopLoading()
                wv.destroy()
            }
        } catch (_: Throwable) {
        }
        val cb = callback
        callback = null
        cb?.invoke(RenderResult(ok && frames.isNotEmpty(), frames.toList(), err, SystemClock.uptimeMillis() - t0, mode))
    }

    companion object {
        fun safe(name: String): String = name.replace(Regex("[^A-Za-z0-9_-]"), "_")
    }
}
