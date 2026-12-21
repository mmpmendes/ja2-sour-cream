package io.github.ja2stracciatella

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.Locale
import java.util.UUID

/** Copies only the selected installation's Data directory, never executable or save files. */
internal class ScopedGameImport(private val root: File) {
    internal data class Entry(
        val key: String, val name: String, val directory: Boolean, val size: Long? = null
    )

    internal interface Source {
        fun children(key: String): List<Entry>
        fun open(key: String): InputStream
    }

    class InvalidData : IOException("Select the original JA2 installation folder containing Data")
    class TooLarge : IOException("The selected game data exceeds the import limit")
    class NotEnoughSpace : IOException("Not enough space to make a private game copy")
    class Cancelled : IOException("Import cancelled")

    /** Publish only after copying and validation complete. Preserve the active import on error. */
    fun copy(
        source: Source,
        tree: String,
        cancelled: () -> Boolean,
        progress: (Long) -> Unit,
        commit: (String) -> Unit
    ): File {
        fun checkCancelled() { if (cancelled()) throw Cancelled() }
        val candidates = source.children(tree)
            .filter { it.directory && it.name.equals("Data", ignoreCase = true) }
        val data = candidates.singleOrNull() ?: throw InvalidData()
        val entries = mutableListOf<Pair<String, Entry>>()
        val visited = mutableSetOf(tree, data.key)
        var estimatedBytes = 0L
        fun plan(directory: String, path: String, depth: Int) {
            checkCancelled()
            if (depth > MAX_DEPTH) throw TooLarge()
            val names = mutableSetOf<String>()
            for (entry in source.children(directory)) {
                checkCancelled()
                if (entries.size >= MAX_ENTRIES) throw TooLarge()
                val name = entry.name
                if (name.isBlank() || name.length > 255 || name == "." || name == ".." ||
                    name.any { it == '/' || it == '\\' || it.code < 32 || it.code == 127 } ||
                    !names.add(name.lowercase(Locale.ROOT)) || !visited.add(entry.key)) {
                    throw InvalidData()
                }
                val relative = "$path/$name"
                entries += relative to entry
                if (entry.directory) plan(entry.key, relative, depth + 1)
                else {
                    val size = entry.size?.takeIf { it >= 0 } ?: 0L
                    if (size > MAX_BYTES - estimatedBytes) throw TooLarge()
                    estimatedBytes += size
                }
            }
        }
        plan(data.key, "Data", 0)
        if (entries.any { (path, entry) -> !entry.directory &&
                path.equals("Data/Ja2Set.dat.xml", ignoreCase = true) }) throw InvalidData()
        val archive = entries.firstOrNull { (path, entry) ->
            !entry.directory && path.equals("Data/Binarydata.slf", ignoreCase = true)
        }?.first ?: throw InvalidData()
        if (!root.isDirectory && !root.mkdirs()) throw IOException("Cannot create private import folder")
        if (root.usableSpace < estimatedBytes + RESERVED_BYTES) throw NotEnoughSpace()

        val id = UUID.randomUUID().toString()
        val stage = File(root, "stage-$id")
        val version = File(root, "game-$id")
        if (!stage.mkdir()) throw IOException("Cannot stage game files")
        try {
            if (!File(stage, "Data").mkdir()) throw IOException("Cannot stage Data directory")
            var written = 0L
            var nextSpaceCheck = 0L
            val buffer = ByteArray(128 * 1024)
            for ((path, entry) in entries) {
                checkCancelled()
                val target = File(stage, path)
                if (entry.directory) {
                    if (!target.mkdir()) throw IOException("Cannot create Data subdirectory")
                } else {
                    var fileBytes = 0L
                    source.open(entry.key).use { input ->
                        target.outputStream().use { output ->
                            while (true) {
                                checkCancelled()
                                val count = input.read(buffer)
                                if (count < 0) break
                                if (count == 0) throw IOException("Empty read from document provider")
                                if (count > MAX_BYTES - written) throw TooLarge()
                                if (written >= nextSpaceCheck) {
                                    if (root.usableSpace < RESERVED_BYTES + SPACE_CHECK_INTERVAL) throw NotEnoughSpace()
                                    nextSpaceCheck = written + SPACE_CHECK_INTERVAL
                                }
                                output.write(buffer, 0, count)
                                written += count
                                fileBytes += count
                            }
                        }
                    }
                    val expected = entry.size
                    if (expected != null && expected >= 0 && fileBytes != expected) {
                        throw IOException("A game file changed during import")
                    }
                    progress(written)
                }
            }
            if (File(stage, archive).length() == 0L) throw InvalidData()
            checkCancelled()
            if (!stage.renameTo(version)) throw IOException("Cannot finalize imported game data")
            try {
                commit(version.name)
            } catch (e: Exception) {
                version.deleteRecursively()
                throw e
            }
            return version
        } finally {
            stage.deleteRecursively()
        }
    }

    companion object {
        const val MAX_ENTRIES = 4096
        private const val MAX_DEPTH = 24
        private const val MAX_BYTES = 8L * 1024 * 1024 * 1024
        private const val SPACE_CHECK_INTERVAL = 8L * 1024 * 1024
        private const val RESERVED_BYTES = 32L * 1024 * 1024
    }
}
