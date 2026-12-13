package app.glintcore.screen

import android.app.LocaleManager
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.LocaleList


import java.util.Locale

/**
 * App language: follow the system (default), or pick one of [CHOICES].
 * Default resources (res/values) are English; Chinese lives in res/values-zh (Simplified) and
 * res/values-b+zh+Hant / -zh-rTW / -zh-rHK (Traditional), plus ja, ko, de, fr, es.
 * A Chinese system therefore still gets Chinese; any language we don't have gets English.
 * Android 13+ keeps the choice in the system per-app language setting (LocaleManager);
 * older versions keep it in preferences and wrap the Context.
 */
object Lang {
    const val SYSTEM = "system"
    /** The languages the app ships, in the order the settings list shows them. BCP 47 tags. */
    val CHOICES = listOf("en", "zh-Hans", "zh-Hant", "ja", "ko", "de", "fr", "es")
    private const val KEY = "lang_choice"

    /** Older builds stored "zh" / "en"; "zh" means Simplified Chinese. */
    private fun norm(v: String?): String? = when (v) {
        null -> null
        "zh" -> "zh-Hans"
        else -> v.takeIf { it in CHOICES }
    }

    /** Which of [CHOICES] a locale is, or null if we don't ship it. */
    private fun tagOf(l: Locale): String? {
        if (l.language == "zh") {
            val hant = l.script == "Hant" || (l.script.isEmpty() && l.country in setOf("TW", "HK", "MO"))
            return if (hant) "zh-Hant" else "zh-Hans"
        }
        return l.language.takeIf { it in CHOICES }
    }

    private fun locale(tag: String): Locale = when (tag) {
        "zh-Hans" -> Locale.SIMPLIFIED_CHINESE
        "zh-Hant" -> Locale.TRADITIONAL_CHINESE
        else -> Locale.forLanguageTag(tag)
    }

    /** "system" or one of [CHOICES]. */
    fun choice(ctx: Context): String {
        if (Build.VERSION.SDK_INT >= 33) {
            val list = ctx.getSystemService(LocaleManager::class.java).applicationLocales
            if (list.isEmpty()) return SYSTEM
            return tagOf(list.get(0)) ?: SYSTEM
        }
        return norm(Store.prefs(ctx).getString(KEY, null)) ?: SYSTEM
    }

    /** A Context whose resources follow the chosen language. Cheap; call it wherever text is produced. */
    fun context(ctx: Context): Context {
        if (Build.VERSION.SDK_INT >= 33) return ctx // the system already applies the per-app locale
        val c = choice(ctx)
        if (c == SYSTEM) {
            // An activity keeps the locale it was attached with, so after switching back to "follow system" it would
            // still show the old language. Put the system locales back (keeping the rest of its configuration).
            val sys = android.content.res.Resources.getSystem().configuration.locales
            if (ctx.resources.configuration.locales == sys) return ctx
            val config = Configuration(ctx.resources.configuration)
            config.setLocales(sys)
            return ctx.createConfigurationContext(config)
        }
        val l = locale(c)
        val config = Configuration(ctx.resources.configuration)
        config.setLocale(l)
        config.setLocales(LocaleList(l))
        return ctx.createConfigurationContext(config)
    }

    fun s(ctx: Context, id: Int, vararg args: Any): String = context(ctx).getString(id, *args)

    fun plural(ctx: Context, id: Int, count: Int, vararg args: Any): String =
        context(ctx).resources.getQuantityString(id, count, *args)

    /** What the language actually resolves to right now ("en", "zh", "zh-Hant", "ja", …); also sent to the phone UI. */
    fun code(ctx: Context): String = s(ctx, R.string.lang_code)

    /** Accepts "system", one of [CHOICES], or the old "zh" / "en". Returns false if nothing changed. */
    fun set(ctx: Context, choice: String): Boolean {
        val c = norm(choice) ?: SYSTEM
        if (c == choice(ctx)) return false
        if (Build.VERSION.SDK_INT >= 33) {
            ctx.getSystemService(LocaleManager::class.java).applicationLocales =
                if (c == SYSTEM) LocaleList.getEmptyLocaleList() else LocaleList(locale(c))
        } else {
            Store.prefs(ctx).edit().putString(KEY, c).apply()
        }
        return true
    }
}
