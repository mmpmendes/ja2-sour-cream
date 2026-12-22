package io.github.ja2stracciatella

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import java.text.Normalizer
import java.security.MessageDigest
import java.util.Locale

private const val LIMIT = 8 * 1024 * 1024
private const val MIN = 432
private const val SLOTS = 128
private val digestPattern = Regex("[0-9a-f]{64}")
internal fun syncHash(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
internal fun syncName(name: String): String? {
    val n = Normalizer.normalize(name.lowercase(Locale.ROOT).replace('ς', 'σ'), Normalizer.Form.NFC)
    return n.takeIf { it.endsWith(".sav") && it.length > 4 && it.toByteArray().size <= 255 &&
        !it.startsWith('.') && it.none { c -> c.code < 32 || c.code == 127 || c in "/\\:*?\"<>|" } }
}

@Serializable internal data class SyncCredentials(val origin: String, val token: String) {
    override fun toString() = "SyncCredentials([redacted])"

    companion object {
        fun parse(origin: String, token: String, debug: Boolean): SyncCredentials {
            val uri = URI(origin.trim())
            require((uri.scheme == "https" || (debug && uri.scheme == "http" && uri.host == "127.0.0.1")) &&
                uri.host != null && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null &&
                uri.rawPath.isNullOrEmpty() && uri.port in -1..65535 && uri.port != 0)
            require(Regex("[A-Za-z0-9_-]{43}").matches(token.trim()))
            val port = if (uri.port == 443 && uri.scheme == "https" || uri.port == 80 && uri.scheme == "http") -1 else uri.port
            return SyncCredentials(URI(uri.scheme, null, uri.host.lowercase(Locale.ROOT), port, null, null, null).toString(), token.trim())
        }
    }
}

@Serializable internal data class SyncSave(val id: String, val name: String, val size: Int, val sha256: String, val revision: Long, val updatedUtc: String) {
    fun check(): SyncSave {
        require(Regex("[0-9a-f]{32}").matches(id) && syncName(name) != null && size in MIN..LIMIT &&
            digestPattern.matches(sha256) && revision > 0)
        return this
    }
}
@Serializable private data class SaveList(val saves: List<SyncSave>)
@Serializable private data class SaveResult(val save: SyncSave? = null)
internal class SyncConflict(val current: SyncSave?) : IOException()
internal interface SaveSyncApi {
    fun list(): List<SyncSave>
    fun read(save: SyncSave): ByteArray
    fun put(name: String, bytes: ByteArray, previous: SyncSave?): SyncSave
}
internal class HttpSaveSyncApi(private val credentials: SyncCredentials) : SaveSyncApi {
    private val json = Json { ignoreUnknownKeys = true }
    private val deadline = System.nanoTime() + 30_000_000_000L
    private fun <T> request(path: String, action: (HttpURLConnection) -> T): T {
        if (System.nanoTime() >= deadline) throw IOException()
        val c = URI(credentials.origin + path).toURL().openConnection(java.net.Proxy.NO_PROXY) as HttpURLConnection
        c.instanceFollowRedirects = false
        c.connectTimeout = 4000
        c.readTimeout = 5000
        c.useCaches = false
        c.setRequestProperty("Authorization", "Bearer " + credentials.token)
        return try { action(c) } finally { c.disconnect() }
    }
    private fun bounded(c: HttpURLConnection, max: Int, error: Boolean = false): ByteArray {
        val stream = if (error) c.errorStream ?: throw IOException() else c.inputStream
        return stream.use { input ->
            val start = System.nanoTime()
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(16384)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                if (out.size() + n > max || System.nanoTime() - start > 20_000_000_000L) throw IOException()
                out.write(buf, 0, n)
            }
            out.toByteArray()
        }
    }
    override fun list() = request("/api/saves") { c ->
        if (c.responseCode != 200) throw IOException()
        json.decodeFromString<SaveList>(bounded(c, 256 * 1024).decodeToString()).saves.also { saves ->
            require(saves.size <= SLOTS && saves.sumOf { it.size.toLong() } <= 256L * 1024 * 1024)
            saves.forEach { it.check() }
            require(saves.map { syncName(it.name) }.toSet().size == saves.size && saves.map { it.id }.toSet().size == saves.size)
        }
    }
    override fun read(save: SyncSave) = request("/api/saves/${save.id}?revision=${save.revision}") { c ->
        if (c.responseCode != 200 || c.getHeaderField("ETag") != "\"${save.revision}\"") throw IOException()
        bounded(c, save.size).also { require(it.size == save.size && syncHash(it) == save.sha256) }
    }
    override fun put(name: String, bytes: ByteArray, previous: SyncSave?) =
        request("/api/saves?name=" + URLEncoder.encode(name, "UTF-8")) { c ->
            require(syncName(name) == name && bytes.size in MIN..LIMIT)
            c.requestMethod = "PUT"
            c.doOutput = true
            c.setFixedLengthStreamingMode(bytes.size)
            c.setRequestProperty("Content-Type", "application/octet-stream")
            c.setRequestProperty("X-SourCream-Save-Sha256", syncHash(bytes))
            c.setRequestProperty("X-SourCream-Sync", "1")
            if (previous == null) c.setRequestProperty("If-None-Match", "*")
            else c.setRequestProperty("If-Match", "\"${previous.revision}\"")
            c.outputStream.use { it.write(bytes) }
            val code = c.responseCode
            if (code == 412) throw SyncConflict(json.decodeFromString<SaveResult>(bounded(c, 8192, true).decodeToString()).save?.check())
            if (code != 200 && code != 201) throw IOException()
            val result = json.decodeFromString<SaveResult>(bounded(c, 8192).decodeToString()).save?.check() ?: throw IOException()
            require(syncName(result.name) == name && result.size == bytes.size && result.sha256 == syncHash(bytes) &&
                (previous == null || result.id == previous.id && result.revision > previous.revision))
            result
        }
}

internal fun syncAtomic(target: File, bytes: ByteArray) {
    val dir = target.parentFile ?: throw IOException()
    if (!dir.isDirectory && !dir.mkdirs()) throw IOException()
    val temporary = File.createTempFile(".sync-", ".tmp", dir)
    try {
        FileOutputStream(temporary).use { it.write(bytes); it.fd.sync() }
        if (!temporary.renameTo(target)) throw IOException()
    } finally { temporary.delete() }
}

internal class PrivateSaveSync(private val folder: File, private val state: File, private val api: SaveSyncApi) {
    fun run(): Int {
        val known = if (state.exists()) Json.decodeFromString<Map<String, SyncSave>>(state.readText()).toMutableMap() else mutableMapOf()
        val remote = api.list().associateBy { syncName(it.name)!! }.toMutableMap()
        val local = folder.listFiles().orEmpty().filter { it.isFile && syncName(it.name) != null }.groupBy { syncName(it.name)!! }.toMutableMap()
        fun record(s: SyncSave) {
            known[syncName(s.name)!!] = s
            syncAtomic(state, Json.encodeToString(known).toByteArray())
        }
        fun getSafe(s: SyncSave): ByteArray = api.read(s).also { require(it.size == s.size && syncHash(it) == s.sha256) }
        fun install(target: File, save: SyncSave) {
            syncAtomic(target, getSafe(save))
            if (Regex("""\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|\+00:00)""").matches(save.updatedUtc)) {
                val parser = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT).apply {
                    isLenient = false
                    timeZone = java.util.TimeZone.getTimeZone("UTC")
                }
                val time = parser.parse(save.updatedUtc.take(19), java.text.ParsePosition(0))?.time
                if (time != null && time > 0) target.setLastModified(time)
            }
        }
        var conflicts = 0
        for (name in (local.keys + remote.keys).toList().sorted()) {
            val records = local[name].orEmpty()
            if (records.size > 1) { conflicts++; continue }
            val target = records.singleOrNull()
            var server = remote[name]
            val previous = known[name]
            if (target == null) {
                if (server != null) {
                    install(File(folder, server.name), server)
                    record(server)
                }
                continue // A missing local copy never deletes the server copy.
            }
            if (target.length() !in MIN.toLong()..LIMIT.toLong()) { conflicts++; continue }
            val bytes = target.readBytes()
            val hash = syncHash(bytes)
            if (server == null) {
                try { record(api.put(name, bytes, null)); continue } catch (e: SyncConflict) {
                    server = e.current
                    if (server == null || syncName(server.name) != name) { conflicts++; continue }
                }
            }
            if (server.sha256 == hash) { record(server); continue }
            if (previous != null && previous.id == server.id && previous.revision < server.revision && previous.sha256 == hash) {
                install(target, server)
                record(server)
                continue
            }
            if (previous != null && previous.id == server.id && previous.revision == server.revision && previous.sha256 == server.sha256) {
                try { record(api.put(name, bytes, server)); continue } catch (e: SyncConflict) {
                    server = e.current
                    if (server == null || syncName(server.name) != name) { conflicts++; continue }
                    if (server.sha256 == hash) { record(server); continue }
                }
            }
            // Preserve a byte-verified alias locally and remotely before pulling this exact server revision.
            conflicts++
            val alias = syncName("[conflict ${hash.take(24)}].sav")!!
            if (alias == name) continue
            val existingAliases = local[alias].orEmpty()
            if (existingAliases.size > 1 || existingAliases.any { it.length() != bytes.size.toLong() || syncHash(it.readBytes()) != hash }) continue
            val aliasFile = existingAliases.singleOrNull() ?: File(folder, alias)
            if (!aliasFile.exists()) {
                syncAtomic(aliasFile, bytes)
                val originalTime = target.lastModified()
                if (originalTime > 0) aliasFile.setLastModified(originalTime)
            }
            local[alias] = listOf(aliasFile)
            val aliasRemote = remote[alias] ?: try { api.put(alias, bytes, null) } catch (e: SyncConflict) { e.current }
            if (aliasRemote == null || syncName(aliasRemote.name) != alias || aliasRemote.sha256 != hash || aliasRemote.size != bytes.size) continue
            remote[alias] = aliasRemote
            record(aliasRemote)
            install(target, server)
            record(server)
        }
        return conflicts
    }
}
