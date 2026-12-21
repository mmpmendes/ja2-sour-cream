package io.github.ja2stracciatella

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.util.AtomicFile
import java.io.File
import java.io.IOException
import java.io.InputStream

internal class GameDataSelection(context: Context) {
    private val app = context.applicationContext
    private val root = File(app.noBackupFilesDir, "original-game")
    private val pointer = AtomicFile(File(root, "active"))
    private fun activeVersion(): String? = try {
        pointer.readFully().toString(Charsets.UTF_8).takeIf { VERSION.matches(it) }
    } catch (_: IOException) {
        null
    }

    fun active(): File? {
        val version = activeVersion() ?: return null
        return File(root, version).takeIf { File(it, "Data").isDirectory }
    }

    fun importTree(tree: Uri, cancelled: () -> Boolean, progress: (Long) -> Unit): File {
        if (tree.scheme != ContentResolver.SCHEME_CONTENT || !DocumentsContract.isTreeUri(tree)) {
            throw ScopedGameImport.InvalidData()
        }
        val source = DocumentsTreeSource(app.contentResolver, tree)
        // Recover abandoned stages after a killed process. Reclaim old copies only
        // after the new active pointer has been verified.
        root.listFiles()?.filter { STAGE.matches(it.name) }?.forEach { it.deleteRecursively() }
        return ScopedGameImport(root).copy(
            source, DocumentsContract.getTreeDocumentId(tree), cancelled, progress
        ) { version ->
            val stream = pointer.startWrite()
            try {
                stream.write(version.toByteArray(Charsets.UTF_8))
                pointer.finishWrite(stream)
            } catch (e: Exception) {
                pointer.failWrite(stream)
                throw e
            }
            if (activeVersion() != version) throw IOException("Cannot save the selected game folder")
        }.also { selected ->
            root.listFiles()?.filter { it.name != selected.name && VERSION.matches(it.name) }
                ?.forEach { it.deleteRecursively() }
        }
    }

    private companion object {
        val VERSION = Regex("game-[0-9a-f-]{36}")
        val STAGE = Regex("stage-[0-9a-f-]{36}")
    }
}

private class DocumentsTreeSource(
    private val resolver: ContentResolver,
    private val tree: Uri
) : ScopedGameImport.Source {
    override fun children(key: String): List<ScopedGameImport.Entry> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, key)
        val result = mutableListOf<ScopedGameImport.Entry>()
        resolver.query(
            uri,
            arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE),
            null, null, null
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                if (result.size >= ScopedGameImport.MAX_ENTRIES) throw ScopedGameImport.TooLarge()
                val id = cursor.getString(0) ?: throw ScopedGameImport.InvalidData()
                val name = cursor.getString(1) ?: throw ScopedGameImport.InvalidData()
                result += ScopedGameImport.Entry(
                    id, name, cursor.getString(2) == Document.MIME_TYPE_DIR,
                    if (cursor.isNull(3)) null else cursor.getLong(3)
                )
            }
        } ?: throw IOException("Cannot list the selected document folder")
        return result
    }

    override fun open(key: String): InputStream {
        val uri = DocumentsContract.buildDocumentUriUsingTree(tree, key)
        return resolver.openInputStream(uri) ?: throw IOException("Cannot read a selected document")
    }
}
