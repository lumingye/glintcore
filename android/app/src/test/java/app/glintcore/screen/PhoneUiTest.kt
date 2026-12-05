package app.glintcore.screen

import android.net.Uri
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PhoneUiTest {
    @Test fun androidServesTheBundledUiAndOnlyItsOwnAssets() {
        Robolectric.buildActivity(MainActivity::class.java).create().use { controller ->
            val main = controller.get()
            val entry = PhoneUiAssets.serve(main.assets, Uri.parse(PhoneUiAssets.ENTRY), "GET")
            assertEquals(200, entry.statusCode)
            assertEquals("text/html", entry.mimeType)
            val html = entry.data.bufferedReader().use { it.readText() }
            assertTrue(html.contains("Content-Security-Policy"))
            val script = Regex("""src="\./(assets/[^"]+\.js)"""").find(html)!!.groupValues[1]
            val resource = PhoneUiAssets.serve(main.assets, Uri.parse("https://appassets.androidplatform.net/phone-ui/$script"), "GET")
            assertEquals(200, resource.statusCode)
            assertEquals("text/javascript", resource.mimeType)
            assertTrue(resource.data.use { it.read() } >= 0)
            for (url in listOf("https://elsewhere.example/phone-ui/index.html", "https://appassets.androidplatform.net/runtime/glint.js", "file:///android_asset/phone-ui/index.html"))
                assertEquals(404, PhoneUiAssets.serve(main.assets, Uri.parse(url), "GET").statusCode)
            assertEquals(404, PhoneUiAssets.serve(main.assets, Uri.parse(PhoneUiAssets.ENTRY), "POST").statusCode)
        }
    }

    @Test fun pairedSnapshotReadsRealStorageAndSettingsWriteThroughTheAndroidHandler() {
        Robolectric.buildActivity(MainActivity::class.java).create().use { controller ->
            val main = controller.get()
            val prefs = Store.prefs(main)
            prefs.edit().clear().commit()
            assertEquals("unpaired", main.snapshot().getString("mode"))
            prefs.edit().putString("core_token", "test-token-never-exported")
                .putString("cards", """[{"id":"sample","rev":2,"title":"卡片"}]""")
                .putString("hidden", """{"hidden":"已移除卡"}""").apply()
            File(CardSync.cardsRoot(main), "sample/2/index.html").apply {
                parentFile!!.mkdirs()
                writeText("<p>card body not for the settings screen</p>")
            }
            val frame = File(main.filesDir, "frames/1/cache.png")
            frame.parentFile!!.mkdirs()
            frame.writeBytes(ByteArray(1024))
            main.handle(JSONObject().put("type", "ready"))
            main.handle(JSONObject().put("type", "agentName").put("value", "小光"))
            main.handle(JSONObject().put("type", "setting").put("name", "chimeOnPush").put("value", false))
            val state = main.snapshot()
            assertEquals("empty_widgets", state.getString("mode"))
            assertEquals("小光", CardSync.agentName(main))
            assertFalse(Sound.chimeOn(main))
            assertEquals(1L, state.getLong("renderedCacheKb"))
            val cards = state.getJSONArray("cards")
            assertEquals("卡片", cards.getJSONObject(0).getString("name"))
            assertTrue(cards.getJSONObject(1).getBoolean("discarded"))
            assertFalse(state.toString().contains("test-token-never-exported"))
            assertFalse(state.toString().contains("card body not for the settings screen"))
        }
    }
}
