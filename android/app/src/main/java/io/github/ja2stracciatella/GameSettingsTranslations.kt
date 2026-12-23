package io.github.ja2stracciatella

import android.content.Context
import android.util.Log
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** Presentation-only translations by schema JSON pointer; unknown keys keep their source text. */
internal class GameSettingsTranslations(private val translations: JsonObject) {
    fun title(path: List<String>, fallback: String): String =
        translated(path, "title") ?: fallback

    fun description(path: List<String>, fallback: String?): String? =
        translated(path, "description") ?: fallback

    private fun translated(path: List<String>, field: String): String? {
        val pointer = path.joinToString("") { "/" + it.replace("~", "~0").replace("/", "~1") }
        val record = translations[pointer] as? JsonObject ?: return null
        return (record[field] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
    }

    companion object {
        fun load(context: Context): GameSettingsTranslations {
            val catalog = try {
                context.resources.openRawResource(R.raw.game_settings_translations).bufferedReader().use {
                    Json.parseToJsonElement(it.readText()) as JsonObject
                }
            } catch (e: Exception) {
                Log.w("GameSettingsTranslations", "Could not read the translation catalog", e)
                JsonObject(emptyMap())
            }
            return GameSettingsTranslations(catalog)
        }
    }
}
