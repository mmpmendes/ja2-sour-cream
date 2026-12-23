package io.github.ja2stracciatella

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

@Serializable
data class Ja2Json(
    @SerialName("game_dir")
    val vanillaGameDir: String? = null,
    @SerialName("resversion")
    val vanillaGameVersion: VanillaVersion? = null,
    @SerialName("save_game_dir")
    val saveGameDir: String? = null,
    @SerialName("res")
    val resolution: Resolution? = null,
    @SerialName("scaling")
    val scalingQuality: ScalingQuality? = null,
    @SerialName("debug")
    val debug: Boolean? = null,
    @SerialName("ui_language")
    val gameUiLanguage: GameUiLanguage? = null
) {
    /** Preserve unrelated engine/mod configuration fields on launcher updates. */
    fun mergeInto(previous: JsonObject, format: Json): JsonObject {
        val launcherFields = setOf("game_dir", "resversion", "save_game_dir", "res", "scaling", "debug", "ui_language")
        val edited = format.encodeToJsonElement(serializer(), this).jsonObject
        // Intentionally omit null launcher-owned fields (including the old external save path).
        return JsonObject(previous.filterKeys { it !in launcherFields } + edited)
    }
}
