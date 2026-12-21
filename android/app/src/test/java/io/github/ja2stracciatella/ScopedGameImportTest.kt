package io.github.ja2stracciatella

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.io.File

class ScopedGameImportTest {
    @get:Rule val folder = TemporaryFolder()

    private val payload = byteArrayOf(1, 2, 3)
    private val binary = ScopedGameImport.Entry("slf", "Binarydata.slf", false, 3)
    private val data = ScopedGameImport.Entry("data", "data", true)

    private fun source(
        root: List<ScopedGameImport.Entry> = listOf(data, ScopedGameImport.Entry("private", "unrelated.txt", false)),
        contents: List<ScopedGameImport.Entry> = listOf(binary),
        body: ByteArray = payload,
        opened: MutableList<String> = mutableListOf()
    ) = object : ScopedGameImport.Source {
        override fun children(key: String) = when (key) {
            "root" -> root
            "data" -> contents
            else -> emptyList()
        }
        override fun open(key: String): InputStream {
            opened.add(key)
            return ByteArrayInputStream(body)
        }
    }

    private fun importer(root: File) = ScopedGameImport(root)
    private inline fun <reified E : Exception> rejects(block: () -> Unit) {
        try {
            block()
            fail("Expected " + E::class.java.name)
        } catch (e: Exception) {
            assertTrue("Unexpected failure: $e", e is E)
        }
    }

    @Test fun onlyCopiesDataAndPublishesExactBytes() {
        val root = folder.newFolder()
        val opened = mutableListOf<String>()
        val written = mutableListOf<Long>()
        var active: String? = null
        val path = importer(root).copy(source(opened = opened), "root", { false }, { written.add(it) }) {
            assertTrue(File(root, "$it/Data/Binarydata.slf").isFile)
            active = it
        }
        assertEquals(path.name, active)
        assertArrayEquals(payload, File(path, "Data/Binarydata.slf").readBytes())
        assertEquals(listOf("slf"), opened)
        assertEquals(listOf(3L), written)
        assertArrayEquals(arrayOf(path.name), root.list())
    }

    @Test fun validatesFolderAmbiguityTraversalAndModifiedData() {
        val root = folder.newFolder()
        val badSources = listOf(
            source(root = emptyList()),
            source(root = listOf(data, data.copy(key = "again", name = "Data"))),
            source(contents = listOf(binary, binary.copy(key = "other", name = "binaryDATA.SLF"))),
            source(contents = listOf(binary, binary.copy(key = "other", name = "../outside"))),
            source(contents = listOf(binary, binary.copy(key = "other", name = "Ja2Set.dat.xml"))),
            source(contents = listOf(ScopedGameImport.Entry("root", "again", true))),
            source(contents = emptyList())
        )
        for (bad in badSources) rejects<ScopedGameImport.InvalidData> {
            importer(root).copy(bad, "root", { false }, {}) { fail("Unexpected publish") }
        }
        assertEquals(0, root.listFiles()!!.size)
    }

    @Test fun cancellationAndShortReadLeaveThePreviousCopyAlone() {
        val root = folder.newFolder()
        val old = importer(root).copy(source(), "root", { false }, {}) {}
        var cancel = false
        rejects<ScopedGameImport.Cancelled> {
            importer(root).copy(source(), "root", { cancel }, { cancel = true }) { fail("Unexpected publish") }
        }
        rejects<IOException> {
            importer(root).copy(source(body = byteArrayOf(1)), "root", { false }, {}) { fail("Unexpected publish") }
        }
        rejects<IOException> {
            importer(root).copy(source(), "root", { false }, {}) { throw IOException("Could not save pointer") }
        }
        assertArrayEquals(arrayOf(old.name), root.list())
        assertArrayEquals(payload, File(old, "Data/Binarydata.slf").readBytes())
    }

    @Test fun rejectsOversizedInputBeforeOpeningIt() {
        val root = folder.newFolder()
        val opened = mutableListOf<String>()
        rejects<ScopedGameImport.TooLarge> {
            importer(root).copy(source(contents = listOf(binary.copy(size = 9L shl 30)), opened = opened),
                "root", { false }, {}) { fail("Unexpected publish") }
        }
        assertTrue(opened.isEmpty())
    }
}
