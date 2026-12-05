package app.glintcore.screen

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Bundle

class ScreenWidget : AppWidgetProvider() {

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        when (intent.action) {
            Screen.ACTION_TAP -> {
                // 本地翻面、打勾做完就交差。以前等同步回来才 finish，系统要等这一下交差才送下一下点击，
                // 网慢时每下多等一两秒、连点越叠越久。同步在后台自己跑
                Screen.handleTap(app, intent)
                CardSync.afterTap(app)
                return
            }
            CardSync.ACTION_LOCAL_CHANGE -> {
                val pr = goAsync()
                CardSync.applyLocalSchedule(app) { pr.finish() }
                CardSync.sync(app, "定时补充同步") { _, _ -> }
                return
            }
            CardSync.ACTION_SYNC -> {
                val pr = goAsync()
                CardSync.sync(app, "定时") { _, _ -> pr.finish() }
                return
            }
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                CardSync.armPeriodic(app)
                CardSync.applyLocalSchedule(app) { }
                val pr = goAsync()
                CardSync.sync(app, "开机/更新") { _, _ -> pr.finish() }
                return
            }
        }
        super.onReceive(context, intent)
    }

    override fun onEnabled(context: Context) {
        CardSync.armPeriodic(context.applicationContext)
    }

    override fun onDisabled(context: Context) {
        CardSync.disarm(context.applicationContext)
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val app = context.applicationContext
        CardSync.armPeriodic(app)
        val pr = goAsync()
        RenderQueue.enqueue(app, appWidgetIds.toList(), "update", false) { pr.finish() }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        val pr = goAsync()
        RenderQueue.enqueue(context, listOf(appWidgetId), "resize", false) { pr.finish() }
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        val e = Store.prefs(context).edit()
        for (id in appWidgetIds) {
            Store.widgetDir(context, id).deleteRecursively()
            e.remove("state_$id").remove("pushed_$id").remove("dir_$id").remove("diag_$id").remove("tapms_$id").remove("pick_$id").remove("content_$id").remove("card_$id").remove("slot_$id").remove("mode_$id").remove("pick_at_$id").remove("hold_$id").remove("hold_at_$id").remove("hold_assign_$id")
        }
        e.apply()
    }
}
