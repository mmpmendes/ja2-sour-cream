package io.github.ja2stracciatella

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class SaveSyncSecrets(context: Context) {
    private val dir = context.noBackupFilesDir
    private val blob = File(dir, "save-sync-credentials.enc")

    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    fun read(): SyncCredentials? {
        if (!blob.exists()) return null
        val bytes = blob.readBytes()
        require(bytes.size in 29..4096)
        val key = store().getKey(ALIAS, null) as SecretKey
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        return Json.decodeFromString<SyncCredentials>(cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString()).let {
            SyncCredentials.parse(it.origin, it.token, BuildConfig.DEBUG)
        }
    }
    fun write(credentials: SyncCredentials) {
        val key = store().getKey(ALIAS, null) as SecretKey? ?: KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore"
        ).apply {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
        }.generateKey()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        require(cipher.iv.size == 12)
        syncAtomic(blob, cipher.iv + cipher.doFinal(Json.encodeToString(credentials).toByteArray()))
    }
    fun connected() = blob.exists()
    fun disconnect() {
        if (blob.exists() && !blob.delete()) error("Cannot disconnect")
        store().deleteEntry(ALIAS)
    }
    fun state(credentials: SyncCredentials) = File(dir, "save-sync-" + syncHash(
        (credentials.origin + "\u0000" + credentials.token).toByteArray()
    ) + ".json")

    private companion object { const val ALIAS = "sourcream-save-sync-v1" }
}
