package io.github.ja2stracciatella

import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.ViewModelProvider
import com.google.android.material.tabs.TabLayoutMediator
import io.github.ja2stracciatella.databinding.ActivityLauncherBinding
import io.github.ja2stracciatella.ui.main.SectionsPagerAdapter
import kotlinx.serialization.SerializationException
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException


class LauncherActivity : AppCompatActivity() {
    private lateinit var binding: ActivityLauncherBinding

    private val activityLogTag = "LauncherActivity"
    private val jsonFormat = Json {
        prettyPrint = true
    }
    private val ja2JsonFilename = ".ja2/ja2.json"
    private lateinit var configurationModel: ConfigurationModel

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        configurationModel = ViewModelProvider(this)[ConfigurationModel::class.java]
        binding = ActivityLauncherBinding.inflate(layoutInflater)
        val view = binding.root

        loadJA2Json()
        if (configurationModel.importBusy.value != true) {
            configurationModel.setVanillaGameDir(GameDataSelection(this).active()?.absolutePath)
        }

        setContentView(view)
        val sectionsPagerAdapter = SectionsPagerAdapter(this)
        binding.viewPager.adapter = sectionsPagerAdapter

        TabLayoutMediator(binding.tabs, binding.viewPager) { tab, position ->
            tab.text =
                applicationContext.resources.getString(SectionsPagerAdapter.getTabTitle(position))
        }.attach()

        fun refreshPlayButton() {
            binding.fab.isEnabled = configurationModel.importBusy.value != true &&
                configurationModel.saveBusy.value != true
        }
        configurationModel.importBusy.observe(this) { refreshPlayButton() }
        configurationModel.saveBusy.observe(this) { refreshPlayButton() }
        binding.fab.setOnClickListener {
            startGame()
        }
    }

    override fun onResume() {
        super.onResume()

        val exception = NativeExceptionContainer.getException()
        Log.i(activityLogTag, "Resuming LauncherActivity, previous exception: $exception")
        if (exception != null) {
            Toast.makeText(
                this,
                "A exception occurred when running the game: $exception",
                Toast.LENGTH_LONG
            ).show()
            NativeExceptionContainer.resetException()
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
        if (configurationModel.importBusy.value == true || configurationModel.saveBusy.value == true) return
        val selected = GameDataSelection(this).active()
        if (selected == null) {
            Toast.makeText(this, R.string.import_game_choose_first, Toast.LENGTH_LONG).show()
            return
        }
        try {
            configurationModel.setVanillaGameDir(selected.absolutePath)
            saveJA2Json()
            NativeExceptionContainer.resetException()
            startActivity(Intent(this, StracciatellaActivity::class.java))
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
            configurationModel.debug.value
        )
        val parentDir = File(ja2JsonPath).parentFile
        if (parentDir?.exists() != true) {
            parentDir?.mkdirs()
        }
        File(ja2JsonPath).writeText(jsonFormat.encodeToString(json))
    }
}
