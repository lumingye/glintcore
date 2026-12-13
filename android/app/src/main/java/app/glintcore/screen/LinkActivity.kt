package app.glintcore.screen

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import java.io.File

/**
 * 卡片里的链接：小组件直接拉起这个看不见的页面，它记一笔点击，再交给浏览器打开，自己马上关掉。
 * （从广播里没法直接开网页，安卓不让后台开界面。）
 */
class LinkActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val url = intent.getStringExtra(EXTRA_URL).orEmpty()
        val id = intent.getIntExtra(EXTRA_ID, -1)
        val idx = intent.getIntExtra(EXTRA_IDX, -1)
        try {
            recordTap(id, idx, url)
        } catch (_: Throwable) {
        }
        if (url.startsWith("https://") || url.startsWith("http://")) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: ActivityNotFoundException) {
                Toast.makeText(this, Lang.s(this, R.string.toast_no_app), Toast.LENGTH_SHORT).show()
            }
        }
        finish()
    }

    private fun recordTap(id: Int, idx: Int, url: String) {
        val ctx = applicationContext
        val p = Store.prefs(ctx)
        val dir = p.getString("dir_$id", null)?.let { File(it) } ?: return
        val meta = Meta.load(dir) ?: return
        val cur = meta.state(p.getString("state_$id", null)) ?: meta.states.firstOrNull() ?: return
        val h = cur.hotspots.getOrNull(idx)
        val action = h?.action ?: "link"
        Store.addEvent(ctx, "#$id ${cur.name} 打开链接 $action")
        Store.log(ctx, "#$id 打开链接 $action → $url")
        CardSync.recordTap(ctx, CardSync.content(ctx, id), action, cur.name)
        CardSync.afterTap(ctx)
    }

    companion object {
        private const val EXTRA_URL = "url"
        private const val EXTRA_ID = "id"
        private const val EXTRA_IDX = "idx"

        fun intent(ctx: Context, widgetId: Int, idx: Int, url: String): PendingIntent {
            val i = Intent(ctx, LinkActivity::class.java)
                .setData(Uri.parse("glint-screen://link/$widgetId/$idx"))
                .putExtra(EXTRA_URL, url)
                .putExtra(EXTRA_ID, widgetId)
                .putExtra(EXTRA_IDX, idx)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_HISTORY or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
            return PendingIntent.getActivity(
                ctx, 50_000 + widgetId * 16 + idx, i,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
