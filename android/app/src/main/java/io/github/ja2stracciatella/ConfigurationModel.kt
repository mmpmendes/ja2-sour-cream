package io.github.ja2stracciatella

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

enum class VanillaVersion(val value: String) {
    DUTCH("DUTCH"),
    ENGLISH("ENGLISH"),
    FRENCH("FRENCH"),
    GERMAN("GERMAN"),
    ITALIAN("ITALIAN"),
    POLISH("POLISH"),
    RUSSIAN("RUSSIAN"),
    RUSSIAN_GOLD("RUSSIAN_GOLD"),
    SIMPLIFIED_CHINESE("SIMPLIFIED_CHINESE");

    fun getLabel(context: Context): String = context.getString(when (this) {
        DUTCH -> R.string.version_dutch
        ENGLISH -> R.string.version_english
        FRENCH -> R.string.version_french
        GERMAN -> R.string.version_german
        ITALIAN -> R.string.version_italian
        POLISH -> R.string.version_polish
        RUSSIAN -> R.string.version_russian
        RUSSIAN_GOLD -> R.string.version_russian_gold
        SIMPLIFIED_CHINESE -> R.string.version_simplified_chinese
    })

    companion object {
        val DEFAULT = ENGLISH
    }
}

@Serializable(with = ResolutionSerializer::class)
class Resolution(
    val width: UInt,
    val height: UInt
) {
    companion object {
        val DEFAULT = Resolution(640u, 480u)
    }
}


object ResolutionSerializer : KSerializer<Resolution> {
    override val descriptor: SerialDescriptor =
        PrimitiveSerialDescriptor("Resolution", PrimitiveKind.STRING)

    override fun serialize(encoder: Encoder, value: Resolution) {
        val width = value.width.toString()
        val height = value.height.toString()
        encoder.encodeString("${width}x${height}")
    }

    override fun deserialize(decoder: Decoder): Resolution {
        val parts = decoder.decodeString().split("x")
        if (parts.size != 2) {
            throw SerializationException("must be in format 640x480")
        }
        val width: UInt
        val height: UInt
        try {
            width = parts[0].toUInt()
            height = parts[1].toUInt()
        } catch (e: NumberFormatException) {
            throw SerializationException("must be in format 640x480")
        }
        return Resolution(width, height)
    }
}

enum class ScalingQuality(val value: String) {
    LINEAR("LINEAR"),
    NEAR_PERFECT("NEAR_PERFECT"),
    PERFECT("PERFECT");

    fun getLabel(context: Context): String = context.getString(when (this) {
        LINEAR -> R.string.scaling_linear
        NEAR_PERFECT -> R.string.scaling_near_perfect
        PERFECT -> R.string.scaling_perfect
    })

    companion object {
        val DEFAULT = LINEAR
    }
}

class ConfigurationModel : ViewModel() {
    internal companion object {
        private val fileGate = AtomicBoolean(false)
        val fileWorkActive get() = fileGate.get()
    }

    // Activity recreation when changing locale must not reset unsaved launcher choices.
    internal var launcherConfigurationLoaded = false

    val importBusy = MutableLiveData(false)
    val importBytes = MutableLiveData(0L)
    val importError = MutableLiveData<Int?>()
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var cancel = AtomicBoolean()

    fun importGame(context: Context, tree: Uri) {
        if (importBusy.value == true || saveBusy.value == true || StracciatellaActivity.gameAlive ||
            !fileGate.compareAndSet(false, true)) return
        val selection = GameDataSelection(context.applicationContext)
        importBusy.value = true
        importBytes.value = 0
        importError.value = null
        val request = AtomicBoolean()
        cancel = request
        worker.execute {
            try {
                val path = selection.importTree(tree, request::get) { importBytes.postValue(it) }
                main.post { fileGate.set(false); setVanillaGameDir(path.absolutePath); importBusy.value = false }
            } catch (e: Exception) {
                val error = when (e) {
                    is ScopedGameImport.InvalidData -> R.string.import_game_invalid
                    is ScopedGameImport.TooLarge -> R.string.import_game_limit
                    is ScopedGameImport.NotEnoughSpace -> R.string.import_game_space
                    is ScopedGameImport.Cancelled -> null
                    is IOException, is SecurityException -> R.string.import_game_failed
                    else -> R.string.import_game_failed
                }
                main.post { fileGate.set(false); importError.value = error; importBusy.value = false }
            }
        }
    }

    val saveBusy = MutableLiveData(false)
    val saveMessage = MutableLiveData<Int?>()
    val legacySaveNotice = MutableLiveData(false)
    // The Activity's ViewModel survives recreation during the native picker.
    var exportSaveName: String? = null

    fun transferSave(context: Context, uri: Uri, exportName: String? = null) {
        if (saveBusy.value == true || importBusy.value == true || StracciatellaActivity.gameAlive ||
            !fileGate.compareAndSet(false, true)) return
        val files = ScopedSaveFiles(context.applicationContext)
        saveBusy.value = true
        saveMessage.value = null
        worker.execute {
            val result = try {
                if (exportName == null) {
                    files.importSave(uri)
                    R.string.scoped_save_imported
                } else {
                    files.export(exportName, uri)
                    R.string.scoped_save_exported
                }
            } catch (_: ScopedSaveFiles.ExistingSave) {
                R.string.scoped_save_already_exists
            } catch (_: Exception) {
                R.string.scoped_save_failed
            }
            main.post { fileGate.set(false); saveMessage.value = result; saveBusy.value = false }
        }
    }

    val syncStatus = MutableLiveData<Int?>()
    internal fun syncSaves(context: Context, change: SyncCredentials? = null, disconnect: Boolean = false, done: () -> Unit = {}) {
        if (saveBusy.value == true || importBusy.value == true || StracciatellaActivity.gameAlive) return
        val app = context.applicationContext
        val secrets = SaveSyncSecrets(app)
        if (!disconnect && change == null && !secrets.connected()) { done(); return }
        if (!fileGate.compareAndSet(false, true)) return
        saveBusy.value = true
        syncStatus.value = R.string.sync_working
        worker.execute {
            val result = try {
                if (disconnect) {
                    secrets.disconnect()
                    R.string.sync_off
                } else {
                    if (change != null) secrets.write(change)
                    val credentials = secrets.read() ?: error("No configuration")
                    val conflicts = PrivateSaveSync(java.io.File(app.filesDir, ".ja2/SavedGames"),
                        secrets.state(credentials), HttpSaveSyncApi(credentials)).run()
                    if (conflicts == 0) R.string.sync_ok else R.string.sync_conflict
                }
            } catch (_: Exception) { R.string.sync_failed }
            main.post { fileGate.set(false); syncStatus.value = result; saveBusy.value = false; done() }
        }
    }

    fun cancelImport() { cancel.set(true) }

    override fun onCleared() {
        cancel.set(true)
        worker.shutdown()
        super.onCleared()
    }

    val vanillaGameDir = MutableLiveData<String?>()
    val vanillaGameVersion = MutableLiveData(VanillaVersion.DEFAULT)
    val gameUiLanguage = MutableLiveData(GameUiLanguage.DEFAULT)

    // The launcher remembers the choice even if the player changes it before importing Data.
    // The native config is updated only when launching the game.
    fun restoreGameUiLanguage(context: Context) {
        val stored = context.getSharedPreferences("game-interface", Context.MODE_PRIVATE)
            .getString("language", null)
        gameUiLanguage.value = GameUiLanguage.preferred(stored, gameUiLanguage.value)
    }

    fun selectGameUiLanguage(context: Context, language: GameUiLanguage) {
        if (gameUiLanguage.value == language) return
        gameUiLanguage.value = language
        context.getSharedPreferences("game-interface", Context.MODE_PRIVATE)
            .edit().putString("language", language.tag).apply()
    }
    val saveGameDir = MutableLiveData<String?>()
    val resolution = MutableLiveData(Resolution.DEFAULT)
    val scalingQuality = MutableLiveData(ScalingQuality.DEFAULT)
    val debug = MutableLiveData(false)

    fun setVanillaGameDir(vanillaGameDirSet: String?) {
        vanillaGameDir.value = vanillaGameDirSet
    }

    fun setVanillaGameVersion(version: VanillaVersion) {
        vanillaGameVersion.value = version
    }

    fun setSaveGameDir(saveGameDirSet: String?) {
        saveGameDir.value = saveGameDirSet
    }

    fun setResolution(res: Resolution) {
        resolution.value = res
    }

    fun setScalingQuality(quality: ScalingQuality) {
        scalingQuality.value = quality
    }

    fun setDebug(enabled: Boolean) {
        debug.value = enabled
    }
}
