package app.glintcore.screen

import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import java.io.File

/**
 * 卡片的编辑页：在桌面上弹出一个小窗（不进 app），里面是卡片自带的 edit.html，能打字、能画。
 * 页面里 glint.save(数据) 保存并关掉，glint.close() 直接关。
 */
class EditActivity : Activity() {
    private var cardId: String = ""
    private var widgetId: Int = -1
    private var web: WebView? = null
    private var sessionToken: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        sessionToken = CardSync.token(applicationContext)
        CardSync.afterTap(applicationContext)
        widgetId = intent.getIntExtra(EXTRA_ID, -1)
        val path = intent.getStringExtra(EXTRA_PATH).orEmpty()
        val openId = intent.getStringExtra(EXTRA_CARD)
        val c = CardSync.content(applicationContext, widgetId)
        // data-open：打开的是另一张卡的首页，不是这张卡里的编辑页
        val target = openId?.let { id -> CardSync.activeCards(applicationContext).firstOrNull { it.id == id } }
        if (openId != null && target == null) {
            Store.log(applicationContext, "#$widgetId 想打开卡 $openId，但它现在不在可显示的名单里")
            finish()
            return
        }
        if (target == null && (c.cardId == null || path.isBlank() || path.contains(".."))) {
            finish()
            return
        }
        cardId = target?.id ?: c.cardId!!
        val rev = target?.rev ?: c.rev
        if (target != null) CardSync.recordTap(applicationContext, c, "open:${target.id}", Store.prefs(applicationContext).getString("state_$widgetId", null) ?: "")
        val dm = resources.displayMetrics
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        window.setBackgroundDrawable(GradientDrawable().apply {
            cornerRadius = 22 * dm.density
            setColor(Color.TRANSPARENT)
        })

        val wv = WebView(this)
        web = wv
        wv.setBackgroundColor(Color.TRANSPARENT)
        val s = wv.settings
        s.javaScriptEnabled = true
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.textZoom = 100
        wv.addJavascriptInterface(Bridge(), "GlintEdit")
        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                AssetServer.serve(applicationContext, request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

            override fun onPageFinished(view: WebView, url: String?) {
                if (target != null) view.evaluateJavascript("window.glint&&glint.__live&&glint.__live()", null)
            }
        }
        setContentView(FrameLayout(this).apply {
            clipToOutline = true
            background = GradientDrawable().apply { cornerRadius = 22 * dm.density; setColor(Color.parseColor("#F6EFE3")) }
            addView(wv, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        })
        // 弹窗样式会按内容缩小，所以放好内容以后再定大小
        window.setLayout((dm.widthPixels * 0.94).toInt(), (dm.heightPixels * 0.72).toInt())
        if (target != null) {
            // 按弹窗的真实大小（dp）画，卡片据此用合适的档位
            val gw = (dm.widthPixels * 0.94 / dm.density).toInt()
            val gh = (dm.heightPixels * 0.72 / dm.density).toInt()
            wv.loadUrl("https://${AssetServer.HOST}/cards/$cardId/$rev/index.html?gw=$gw&gh=$gh")
            Store.log(applicationContext, "#$widgetId 弹窗打开卡 $cardId")
        } else {
            wv.loadUrl("https://${AssetServer.HOST}/cards/$cardId/$rev/$path")
            Store.log(applicationContext, "#$widgetId 打开编辑页 $path")
        }
    }

    override fun onDestroy() {
        web?.destroy()
        web = null
        super.onDestroy()
    }

    inner class Bridge {
        @JavascriptInterface
        fun save(json: String) {
            runOnUiThread {
                try {
                    val app = applicationContext
                    CardSync.withSession(app, sessionToken) { CardData.set(app, cardId, json, System.currentTimeMillis(), fromServer = false) }
                    val c = CardSync.content(app, widgetId)
                    CardSync.recordTap(app, c, "edit", Store.prefs(app).getString("state_$widgetId", null) ?: "")
                    Store.log(app, "编辑页保存：$cardId（${json.length} 字）")
                    CardSync.redrawCard(app, cardId)
                    CardSync.pushData(app)
                } catch (e: Exception) {
                    Store.log(applicationContext, "编辑页保存失败：${e.message}")
                }
                finish()
            }
        }

        @JavascriptInterface
        fun close() {
            runOnUiThread { finish() }
        }
    }

    companion object {
        private const val EXTRA_ID = "id"
        private const val EXTRA_PATH = "path"
        private const val EXTRA_CARD = "card"

        /** data-open：弹窗里整张打开另一张卡 */
        fun openCard(ctx: Context, widgetId: Int, idx: Int, cardId: String): PendingIntent {
            val i = Intent(ctx, EditActivity::class.java)
                .setData(Uri.parse("glint-screen://open/$widgetId/$idx"))
                .putExtra(EXTRA_ID, widgetId)
                .putExtra(EXTRA_CARD, cardId)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_HISTORY or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
            return PendingIntent.getActivity(
                ctx, 80_000 + widgetId * 16 + idx, i,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        fun intent(ctx: Context, widgetId: Int, idx: Int, path: String): PendingIntent {
            val i = Intent(ctx, EditActivity::class.java)
                .setData(Uri.parse("glint-screen://edit/$widgetId/$idx"))
                .putExtra(EXTRA_ID, widgetId)
                .putExtra(EXTRA_PATH, path)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_HISTORY or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
            return PendingIntent.getActivity(
                ctx, 70_000 + widgetId * 16 + idx, i,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
