package io.github.ja2stracciatella

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

class PrivateSaveSyncTest {
    @get:Rule val folder = TemporaryFolder()
    private class Service : SaveSyncApi {
        val records = mutableMapOf<String, Pair<SyncSave, ByteArray>>()
        var unavailable = false
        var corrupt = false
        override fun list(): List<SyncSave> {
            if (unavailable) throw IOException()
            return records.values.map { it.first }
        }
        override fun read(save: SyncSave): ByteArray = records.getValue(syncName(save.name)!!).second.let {
            if (corrupt) it.clone().apply { this[0] = 99 } else it
        }
        override fun put(name: String, bytes: ByteArray, previous: SyncSave?): SyncSave {
            val current = records[name]?.first
            if (current != previous) throw SyncConflict(current)
            return SyncSave(current?.id ?: records.size.toString(16).padStart(32, '0'), name, bytes.size, syncHash(bytes),
                (current?.revision ?: 0) + 1, "2026-12-22T00:00:00.000Z").also { records[name] = it to bytes }
        }
    }
    private fun save(seed: Int) = ByteArray(640) { (it + seed).toByte() }
    @Test fun validatesOriginAndCanonicalFilename() {
        val token = "A".repeat(43)
        assertEquals("https://example.test", SyncCredentials.parse("https://EXAMPLE.test:443", token, false).origin)
        assertEquals("http://127.0.0.1:8000", SyncCredentials.parse("http://127.0.0.1:8000", token, true).origin)
        for (invalid in listOf("https://example.test/", "https://example.test?a=b", "https://x@example.test",
            "http://127.0.0.1:8000", "http://example.test", "https://example.test#x")) {
            assertTrue(runCatching { SyncCredentials.parse(invalid, token, false) }.isFailure)
        }
        assertEquals("éσ.sav", syncName("E\u0301ς.SAV"))
        assertNull(syncName("../foo.sav"))
    }
    @Test fun uploadThenPullNewerSameSlotKeepLocalOnOfflineAndIntegrityFailure() {
        val dir = folder.newFolder()
        val local = File(dir, "Omerta.SAV").apply { writeBytes(save(1)) }
        val server = Service()
        val state = File(folder.root, "state")
        val core = PrivateSaveSync(dir, state, server)
        assertEquals(0, core.run())
        val first = server.records.getValue("omerta.sav").first
        server.put("omerta.sav", save(2), first)
        assertEquals(0, core.run())
        assertArrayEquals(save(2), local.readBytes())
        server.unavailable = true
        assertTrue(runCatching { core.run() }.isFailure)
        assertArrayEquals(save(2), local.readBytes())
        server.unavailable = false
        server.put("omerta.sav", save(3), server.records.getValue("omerta.sav").first)
        server.corrupt = true
        assertTrue(runCatching { core.run() }.isFailure)
        assertArrayEquals(save(2), local.readBytes())
    }
    @Test fun preservesOriginalServerCasingAndUsesSameCanonicalSlot() {
        val dir = folder.newFolder()
        val remote = Service()
        val metadata = SyncSave("a".repeat(32), "CacheQA.SAV", 640, syncHash(save(4)), 1, "2026-12-22T00:00:00Z")
        remote.records["cacheqa.sav"] = metadata.check() to save(4)
        val sync = PrivateSaveSync(dir, File(folder.root, "state"), remote)
        assertEquals(0, sync.run())
        assertArrayEquals(save(4), File(dir, "CacheQA.SAV").readBytes())
        assertEquals(0, sync.run())
        assertEquals(1, dir.listFiles()!!.size)
    }
    @Test fun bothChangedKeepAliasAndPullCanonicalNoDeletes() {
        val dir = folder.newFolder()
        val local = File(dir, "omerta.sav").apply { writeBytes(save(1)) }
        val server = Service()
        val core = PrivateSaveSync(dir, File(folder.root, "state"), server)
        core.run()
        server.put("omerta.sav", save(3), server.records.getValue("omerta.sav").first)
        local.writeBytes(save(2))
        assertEquals(1, core.run())
        assertArrayEquals(save(3), local.readBytes())
        val alias = dir.listFiles()!!.single { it.name.startsWith("[conflict") }
        assertArrayEquals(save(2), alias.readBytes())
        assertArrayEquals(save(2), server.records.getValue(alias.name).second)
        local.delete()
        assertEquals(0, core.run())
        assertArrayEquals(save(3), local.readBytes())
        assertTrue(server.records.containsKey("omerta.sav"))
    }
}
