package io.github.ja2stracciatella

import android.content.Context
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive

/** Same stable string identifiers as the engine's UiLanguage enum. */
@Serializable(with = GameUiLanguageSerializer::class)
enum class GameUiLanguage(val tag: String) {
    ORIGINAL("original"),
    ENGLISH("en"),
    PORTUGUESE_PORTUGAL("pt-PT");

    fun getLabel(context: Context): String = context.getString(when (this) {
        ORIGINAL -> R.string.game_ui_language_original
        ENGLISH -> R.string.language_english
        PORTUGUESE_PORTUGAL -> R.string.language_portuguese
    })

    companion object {
        val DEFAULT = ORIGINAL

        fun fromTag(tag: String?): GameUiLanguage? = entries.firstOrNull { it.tag == tag }

        // Mirrors DefaultContentManager's fallback for editions with another font mapping.
        fun supportsOverride(version: VanillaVersion): Boolean = version == VanillaVersion.ENGLISH

        fun preferred(storedTag: String?, configured: GameUiLanguage?): GameUiLanguage =
            fromTag(storedTag) ?: configured ?: DEFAULT
    }
}

object GameUiLanguageSerializer : KSerializer<GameUiLanguage> {
    override val descriptor: SerialDescriptor =
        PrimitiveSerialDescriptor("GameUiLanguage", PrimitiveKind.STRING)

    override fun serialize(encoder: Encoder, value: GameUiLanguage) = encoder.encodeString(value.tag)

    override fun deserialize(decoder: Decoder): GameUiLanguage {
        val tag = if (decoder is JsonDecoder) {
            (decoder.decodeJsonElement() as? JsonPrimitive)?.takeIf { it.isString }?.content
        } else {
            decoder.decodeString()
        }
        // An unsupported or malformed future value must not discard the rest of ja2.json.
        return GameUiLanguage.fromTag(tag) ?: GameUiLanguage.DEFAULT
    }
}
