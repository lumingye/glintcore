package app.glintcore.screen

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

/**
 * 通知栏提醒：AI放的东西换上桌面时，通知栏出一条（没有声音，声音归更新提示音管）。
 * 用户在 app 里开关，默认关；第一次打开时才向系统要通知权限。标了 silent 的卡不提醒。
 */
object Notify {
    private const val CHANNEL = "card-updates"
    private const val ID = 4317

    fun on(ctx: Context) = Store.prefs(ctx).getBoolean("notify_on", false)

    fun allowed(ctx: Context) = Build.VERSION.SDK_INT < 33 ||
        ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** 绑定在小组件上的按时提醒（开关在小组件设置里，跟「更新提醒」那个总开关无关）。 */
    fun reminder(ctx: Context, id: Int, text: String): Boolean {
        if (!allowed(ctx) || text.isBlank()) {
            Store.log(ctx, "提醒没发（没有通知权限）：$text")
            return false
        }
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (!nm.areNotificationsEnabled()) return false
        if (nm.getNotificationChannel("reminders") == null) {
            nm.createNotificationChannel(NotificationChannel("reminders", "按时提醒", NotificationManager.IMPORTANCE_DEFAULT))
        }
        if (nm.getNotificationChannel("reminders")?.importance == NotificationManager.IMPORTANCE_NONE) return false
        val open = PendingIntent.getActivity(
            ctx, 1, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val n = Notification.Builder(ctx, "reminders")
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(text)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try {
            nm.notify(10_000 + id % 100_000, n)
            Store.log(ctx, "提醒：$text")
            return true
        } catch (e: SecurityException) {
            Store.log(ctx, "发提醒失败：没有权限")
            return false
        }
    }

    fun updated(ctx: Context, title: String) {
        if (!on(ctx) || !allowed(ctx)) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, "卡片更新", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    setSound(null, null)
                    description = "${CardSync.agentName(ctx)} 放的东西换上桌面时提醒一下"
                },
            )
        }
        val open = PendingIntent.getActivity(
            ctx, 0, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val n = Notification.Builder(ctx, CHANNEL)
            .setSmallIcon(android.R.drawable.star_on)
            .setContentTitle("${CardSync.agentName(ctx)} 放了新东西")
            .setContentText(title)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try {
            nm.notify(ID, n)
        } catch (e: SecurityException) {
            Store.log(ctx, "发通知失败：没有权限")
        }
    }
}
