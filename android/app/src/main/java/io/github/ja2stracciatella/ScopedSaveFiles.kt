package io.github.ja2stracciatella

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

internal class ScopedSaveFiles(context: Context) {
    private val app = context.applicationContext
    private val directory = File(app.filesDir, ".ja2/SavedGames")
    private val resolver = app.contentResolver

    fun existing(): List<String> = directory.listFiles()
        ?.filter { it.isFile && validName(it.name) }
        ?.map { it.name }
        ?.sortedWith(String.CASE_INSENSITIVE_ORDER).orEmpty()

    fun importSave(uri: Uri) {
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
            ?.takeIf(::validName) ?: throw IOException("Select a .sav file")
        if (!directory.isDirectory && !directory.mkdirs()) throw IOException("Cannot create saves directory")
        if (existing().any { it.equals(name, ignoreCase = true) }) throw ExistingSave()
        val pending = File.createTempFile("save-import-", ".pending", directory)
        try {
            val input = resolver.openInputStream(uri) ?: throw IOException("Cannot read selected save")
            input.use { from -> pending.outputStream().use { to -> copy(from, to) } }
            if (existing().any { it.equals(name, ignoreCase = true) }) throw ExistingSave()
            if (!pending.renameTo(File(directory, name))) throw IOException("Cannot store selected save")
        } finally {
            pending.delete()
        }
    }

    fun export(name: String, uri: Uri) {
        if (!validName(name)) throw IOException("Invalid save name")
        val save = File(directory, name)
        if (!save.isFile || save.length() !in 1..MAX_BYTES) throw IOException("Invalid save file")
        save.inputStream().use { from ->
            val to = resolver.openOutputStream(uri, "wt") ?: throw IOException("Cannot write selected document")
            to.use { copy(from, it) }
        }
    }

    class ExistingSave : IOException("A save with this name already exists")

    private fun copy(input: InputStream, output: OutputStream) {
        val buffer = ByteArray(64 * 1024)
        var size = 0L
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            if (count == 0 || count > MAX_BYTES - size) throw IOException("Cannot copy this save")
            output.write(buffer, 0, count)
            size += count
        }
        if (size == 0L) throw IOException("The save is empty")
    }

    private companion object {
        const val MAX_BYTES = 128L * 1024 * 1024
        fun validName(name: String) = name.length in 5..180 && name.endsWith(".sav", ignoreCase = true) &&
            name.none { it == '/' || it == '\\' || it.code < 32 || it.code == 127 }
    }
}
