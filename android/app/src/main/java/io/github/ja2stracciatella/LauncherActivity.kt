package io.github.ja2stracciatella

import android.content.Intent
import android.content.res.Configuration
import android.view.Gravity
import android.view.ViewGroup
import android.os.Bundle
import android.util.Log
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AlertDialog
import androidx.activity.result.contract.ActivityResultContracts
import android.text.InputType
import android.widget.EditText
import android.widget.LinearLayout
import androidx.lifecycle.ViewModelProvider
import com.google.android.material.tabs.TabLayoutMediator
import io.github.ja2stracciatella.databinding.ActivityLauncherBinding
import io.github.ja2stracciatella.ui.main.SectionsPagerAdapter
import kotlinx.serialization.SerializationException
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.IOException


class LauncherActivity : AppCompatActivity() {
    private lateinit var binding: ActivityLauncherBinding

    private val activityLogTag = "LauncherActivity"
    private val jsonFormat = Json {
        prettyPrint = true
        ignoreUnknownKeys = true
    }
    private val ja2JsonFilename = ".ja2/ja2.json"
    private lateinit var configurationModel: ConfigurationModel

    private val game = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        afterEngineExit()
    }

    private fun afterEngineExit(attempt: Int = 0) {
        window.decorView.postDelayed({
            if (!isDestroyed && !isFinishing) {
                if (!StracciatellaActivity.gameAlive) configurationModel.syncSaves(this)
                else if (attempt < 50) afterEngineExit(attempt + 1)
            }
        }, 200L)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        configurationModel = ViewModelProvider(this)[ConfigurationModel::class.java]
        binding = ActivityLauncherBinding.inflate(layoutInflater)
        val view = binding.root
        applyFieldHeader(resources.configuration)

        if (!configurationModel.launcherConfigurationLoaded) {
            loadJA2Json()
            configurationModel.restoreGameUiLanguage(this)
            configurationModel.launcherConfigurationLoaded = true
        }
        if (configurationModel.importBusy.value != true) {
            configurationModel.setVanillaGameDir(GameDataSelection(this).active()?.absolutePath)
        }

        setContentView(view)
        val sectionsPagerAdapter = SectionsPagerAdapter(this)
        binding.viewPager.adapter = sectionsPagerAdapter

        TabLayoutMediator(binding.tabs, binding.viewPager) { tab, position ->
            tab.text =
                getString(SectionsPagerAdapter.getTabTitle(position))
        }.attach()

        fun refreshPlayButton() {
            binding.fab.isEnabled = configurationModel.importBusy.value != true &&
                configurationModel.saveBusy.value != true
            binding.saveSync.isEnabled = binding.fab.isEnabled
        }
        configurationModel.importBusy.observe(this) { refreshPlayButton() }
        configurationModel.saveBusy.observe(this) { refreshPlayButton() }
        binding.fab.setOnClickListener {
            if (GameDataSelection(this).active() == null) startGame()
            else configurationModel.syncSaves(this) { if (!isDestroyed && !isFinishing) startGame() }
        }
        binding.saveSync.setOnClickListener { showSaveSync() }
        configurationModel.syncStatus.observe(this) { status ->
            if (status != null) binding.saveSync.contentDescription = getString(R.string.sync_title) + ": " + getString(status)
        }
    }

    // The launcher already handles orientation/screenSize without recreation.
    // Adapt the existing header in place, keeping tab, import and sync state intact.
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (::binding.isInitialized) applyFieldHeader(newConfig)
    }

    private fun applyFieldHeader(config: Configuration) {
        val compact = config.orientation == Configuration.ORIENTATION_LANDSCAPE && config.screenWidthDp >= 600
        fun dp(value: Int) = (value * resources.displayMetrics.density + 0.5f).toInt()
        binding.fieldHeader.orientation = if (compact) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        binding.fieldHeader.gravity = if (compact) Gravity.CENTER_VERTICAL else Gravity.START
        binding.fieldHeader.setPaddingRelative(dp(16), dp(if (compact) 4 else 10), dp(16), dp(if (compact) 4 else 8))
        binding.fieldTitleGroup.layoutParams = LinearLayout.LayoutParams(
            if (compact) 0 else ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            if (compact) 1f else 0f
        )
        binding.title.textSize = if (compact) 22f else 28f
        binding.fieldCodename.layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply {
            marginStart = dp(if (compact) 8 else 0)
            topMargin = dp(if (compact) 0 else 4)
        }
    }

    override fun onResume() {
        super.onResume()

        val exception = NativeExceptionContainer.getException()
        Log.i(activityLogTag, "Resuming LauncherActivity, previous exception: $exception")
        if (exception != null) {
            Toast.makeText(
                this,
                getString(R.string.game_run_error, exception),
                Toast.LENGTH_LONG
            ).show()
            NativeExceptionContainer.resetException()
        }
    }

    private fun showSaveSync() {
        val secrets = SaveSyncSecrets(this)
        val connected = secrets.connected()
        val message = configurationModel.syncStatus.value ?: if (connected) R.string.sync_on else R.string.sync_off
        val dialog = AlertDialog.Builder(this).setTitle(R.string.sync_title).setMessage(message)
            .setPositiveButton(R.string.sync_configure) { _, _ -> configureSaveSync() }
            .setNegativeButton(R.string.cancel_action, null)
        if (connected) dialog.setMessage(null).setTitle(getString(R.string.sync_title) + " · " + getString(message)).setItems(arrayOf(getString(R.string.sync_retry), getString(R.string.sync_disconnect))) { _, choice ->
            configurationModel.syncSaves(this, disconnect = choice == 1) {
                val status = configurationModel.syncStatus.value ?: R.string.sync_off
                if (!isDestroyed) Toast.makeText(this, status, Toast.LENGTH_LONG).show()
            }
        }
        dialog.show()
    }

    private fun configureSaveSync() {
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = (resources.displayMetrics.density * 20).toInt()
            setPadding(pad, 0, pad, 0)
        }
        val origin = EditText(this).apply {
            setHint(R.string.sync_server)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            isSaveEnabled = false
        }
        val token = EditText(this).apply {
            setHint(R.string.sync_token)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            isSaveEnabled = false
            if (android.os.Build.VERSION.SDK_INT >= 26) importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO
        }
        form.addView(origin)
        form.addView(token)
        val dialog = AlertDialog.Builder(this).setTitle(R.string.sync_title).setView(form)
            .setPositiveButton(R.string.sync_connect, null).setNegativeButton(R.string.cancel_action, null).create()
        dialog.show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val credentials = try {
                SyncCredentials.parse(origin.text.toString(), token.text.toString(), BuildConfig.DEBUG)
            } catch (_: Exception) {
                token.error = getString(R.string.sync_invalid)
                return@setOnClickListener
            }
            token.text.clear()
            origin.text.clear()
            dialog.dismiss()
            configurationModel.syncSaves(this, change = credentials) {
                val status = configurationModel.syncStatus.value ?: R.string.sync_off
                if (!isDestroyed) Toast.makeText(this, status, Toast.LENGTH_LONG).show()
            }
        }
    }

    fun getRecommendedResolution(): Resolution {
        val screenWidth =
            Integer.max(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels)
        val screenHeight =
            Integer.min(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels)
        val scalingX = screenWidth.toDouble() / Resolution.DEFAULT.width.toDouble()
        val scalingY = screenHeight.toDouble() / Resolution.DEFAULT.height.toDouble()
        val scaling = java.lang.Double.min(scalingX, scalingY)

        if (configurationModel.scalingQuality.value == ScalingQuality.PERFECT) {
            val scalingInt = scaling.toInt()
            val width =
                Resolution.DEFAULT.width + ((screenWidth - Resolution.DEFAULT.width.toInt() * scalingInt) / scalingInt).toUInt()
            val height =
                Resolution.DEFAULT.height + ((screenHeight - Resolution.DEFAULT.height.toInt() * scalingInt) / scalingInt).toUInt()
            return Resolution(width - (width % 2u), height - (height % 2u))
        }
        val width =
            Resolution.DEFAULT.width + ((screenWidth - Resolution.DEFAULT.width.toInt() * scaling) / scaling).toUInt()
        return Resolution(width - (width % 2u), Resolution.DEFAULT.height)
    }

    private fun startGame() {
        if (configurationModel.importBusy.value == true || configurationModel.saveBusy.value == true || StracciatellaActivity.gameAlive ||
            ConfigurationModel.fileWorkActive) return
        val selected = GameDataSelection(this).active()
        if (selected == null) {
            Toast.makeText(this, R.string.import_game_choose_first, Toast.LENGTH_LONG).show()
            return
        }
        try {
            configurationModel.setVanillaGameDir(selected.absolutePath)
            saveJA2Json()
            NativeExceptionContainer.resetException()
            StracciatellaActivity.setLaunching(true)
            try {
                game.launch(Intent(this, StracciatellaActivity::class.java))
            } catch (_: RuntimeException) {
                StracciatellaActivity.setLaunching(false)
                Toast.makeText(this, R.string.import_game_settings_failed, Toast.LENGTH_LONG).show()
            }
        } catch (_: IOException) {
            Toast.makeText(this, R.string.import_game_settings_failed, Toast.LENGTH_LONG).show()
        }
    }

    private val ja2JsonPath: String
        get() {
            return "${applicationContext.filesDir.absolutePath}/$ja2JsonFilename"
        }

    private fun loadJA2Json() {
        try {
            val text = File(ja2JsonPath).readText()
            val json: Ja2Json = jsonFormat.decodeFromString(text)

            configurationModel.gameUiLanguage.value = json.gameUiLanguage ?: GameUiLanguage.DEFAULT

            val preferences = getSharedPreferences("original-game", MODE_PRIVATE)
            if (json.saveGameDir != null) {
                // Leave existing external saves alone. They can be brought in one at a time.
                preferences.edit().putBoolean("legacy-saves", true).apply()
            }
            configurationModel.legacySaveNotice.value = preferences.getBoolean("legacy-saves", false)

            if (json.vanillaGameVersion != null) {
                configurationModel.setVanillaGameVersion(json.vanillaGameVersion)
            } else {
                configurationModel.setVanillaGameVersion(VanillaVersion.DEFAULT)
            }
            if (json.scalingQuality != null) {
                configurationModel.setScalingQuality(json.scalingQuality)
            } else {
                configurationModel.setScalingQuality(ScalingQuality.DEFAULT)
            }
            if (json.resolution != null) {
                configurationModel.setResolution(json.resolution)
            } else {
                configurationModel.setResolution(getRecommendedResolution())
            }
            if (json.debug != null) {
                configurationModel.setDebug(json.debug)
            } else {
                configurationModel.setDebug(false)
            }
        } catch (e: SerializationException) {
            Log.w(activityLogTag, "Could not decode ja2.json: ${e.message}")
            configurationModel.setVanillaGameVersion(VanillaVersion.ENGLISH)
            configurationModel.setScalingQuality(ScalingQuality.DEFAULT)
            configurationModel.setResolution(getRecommendedResolution())
        } catch (e: IOException) {
            Log.w(activityLogTag, "Could not read $ja2JsonPath: ${e.message}")
            configurationModel.setVanillaGameVersion(VanillaVersion.ENGLISH)
            configurationModel.setScalingQuality(ScalingQuality.DEFAULT)
            configurationModel.setResolution(getRecommendedResolution())
        }
    }

    private fun saveJA2Json() {
        val json = Ja2Json(
            configurationModel.vanillaGameDir.value,
            configurationModel.vanillaGameVersion.value,
            null, // Use the native engine's private SavedGames directory.
            configurationModel.resolution.value,
            configurationModel.scalingQuality.value,
            configurationModel.debug.value,
            configurationModel.gameUiLanguage.value ?: GameUiLanguage.DEFAULT
        )
        val parentDir = File(ja2JsonPath).parentFile
        if (parentDir?.exists() != true) {
            parentDir?.mkdirs()
        }
        val file = File(ja2JsonPath)
        val previous = if (file.exists()) {
            try {
                jsonFormat.parseToJsonElement(file.readText()) as? JsonObject ?: JsonObject(emptyMap())
            } catch (e: SerializationException) {
                Log.w(activityLogTag, "Could not preserve malformed ja2.json: ${e.message}")
                JsonObject(emptyMap())
            }
        } else JsonObject(emptyMap())
        file.writeText(jsonFormat.encodeToString(json.mergeInto(previous, jsonFormat)))
    }
}
