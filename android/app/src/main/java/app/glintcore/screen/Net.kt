package app.glintcore.screen

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** 很小的 HTTP 帮手。只在后台线程用。 */
object Net {
    class Response(val code: Int, val body: ByteArray, val headers: Map<String, String>) {
        val text: String get() = String(body, Charsets.UTF_8)
        val ok: Boolean get() = code in 200..299
    }

    fun request(url: String, method: String = "GET", token: String? = null, json: String? = null): Response {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = 10_000
            c.readTimeout = 20_000
            c.instanceFollowRedirects = false
            c.setRequestProperty("Accept", "*/*")
            if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
            if (json != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                c.outputStream.use { it.write(json.toByteArray(Charsets.UTF_8)) }
            }
            val code = c.responseCode
            val stream = if (code in 200..399) c.inputStream else c.errorStream
            val out = ByteArrayOutputStream()
            stream?.use { s ->
                val buf = ByteArray(16 * 1024)
                var total = 0
                while (true) {
                    val n = s.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > 12 * 1024 * 1024) throw IllegalStateException("响应太大")
                    out.write(buf, 0, n)
                }
            }
            val headers = mutableMapOf<String, String>()
            for ((k, v) in c.headerFields) if (k != null && v != null && v.isNotEmpty()) headers[k.lowercase()] = v[0]
            return Response(code, out.toByteArray(), headers)
        } finally {
            c.disconnect()
        }
    }

    /** 服务器的错误信息一般是 {"error": "..."}，取出来给人看。 */
    fun errorOf(r: Response): String = try {
        org.json.JSONObject(r.text).optString("error").ifBlank { "HTTP ${r.code}" }
    } catch (e: Exception) {
        "HTTP ${r.code}"
    }
}
