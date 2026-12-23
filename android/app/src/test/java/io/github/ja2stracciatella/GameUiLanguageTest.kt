package io.github.ja2stracciatella

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Test

class GameUiLanguageTest {
    private val format = Json { ignoreUnknownKeys = true }

    @Test fun serializesExactNativeIdentifiersAndDefaultsToOriginal() {
        val tags = listOf("original", "en", "pt-PT")
        assertEquals(tags, GameUiLanguage.entries.map { it.tag })
        for (language in GameUiLanguage.entries) {
            val encoded = format.encodeToString(Ja2Json.serializer(), Ja2Json(gameUiLanguage = language))
            assertEquals(language.tag, format.parseToJsonElement(encoded).jsonObject["ui_language"]!!.jsonPrimitive.content)
            assertEquals(language, format.decodeFromString(Ja2Json.serializer(), encoded).gameUiLanguage)
        }
        assertNull(format.decodeFromString(Ja2Json.serializer(), "{}").gameUiLanguage)
        assertEquals(GameUiLanguage.ORIGINAL, GameUiLanguage.DEFAULT)
    }

    @Test fun invalidLanguageDoesNotDiscardTheOtherConfiguration() {
        for (value in listOf("\"pt-BR\"", "\"xx\"", "false", "123", "{}", "[]")) {
            val text = """{"game_dir":"/some/data","resversion":"GERMAN","res":"800x600","debug":true,"ui_language":$value}"""
            val loaded = format.decodeFromString(Ja2Json.serializer(), text)
            assertEquals(GameUiLanguage.ORIGINAL, loaded.gameUiLanguage)
            assertEquals("/some/data", loaded.vanillaGameDir)
            assertEquals(VanillaVersion.GERMAN, loaded.vanillaGameVersion)
            assertEquals(800u, loaded.resolution!!.width)
            assertEquals(600u, loaded.resolution!!.height)
            assertEquals(true, loaded.debug)
        }
    }

    @Test fun preferenceRestorationDoesNotDependOnLauncherOrResourceLocale() {
        assertEquals(GameUiLanguage.PORTUGUESE_PORTUGAL, GameUiLanguage.preferred("pt-PT", GameUiLanguage.ENGLISH))
        assertEquals(GameUiLanguage.ORIGINAL, GameUiLanguage.preferred("original", GameUiLanguage.PORTUGUESE_PORTUGAL))
        assertEquals(GameUiLanguage.ENGLISH, GameUiLanguage.preferred("invalid", GameUiLanguage.ENGLISH))
        assertEquals(GameUiLanguage.ENGLISH, GameUiLanguage.preferred(null, GameUiLanguage.ENGLISH))
        assertEquals(GameUiLanguage.ORIGINAL, GameUiLanguage.preferred(null, null))
        for (version in VanillaVersion.entries) {
            assertEquals(version == VanillaVersion.ENGLISH, GameUiLanguage.supportsOverride(version))
        }
    }

    @Test fun savePreservesNonLauncherFieldsWhileUpdatingLocale() {
        val previous = format.parseToJsonElement(
            """{"game_dir":"/some/data","resversion":"GERMAN","res":"800x600","save_game_dir":"/old/external","scaling":"LINEAR","debug":true,"brightness":0.8,"fullscreen":true,"mods":["unrelated"],"custom_mod":{"values":[1,2]},"ui_language":"original"}"""
        ).jsonObject
        val parsed = format.decodeFromJsonElement(Ja2Json.serializer(), previous)
        val edited = parsed.copy(gameUiLanguage = GameUiLanguage.PORTUGUESE_PORTUGAL, saveGameDir = null)
        val merged = edited.mergeInto(previous, format)
        for (key in listOf("game_dir", "resversion", "res", "scaling", "debug", "brightness", "fullscreen", "mods", "custom_mod")) {
            assertEquals("Preserve $key", previous[key], merged[key])
        }
        assertEquals(JsonPrimitive("pt-PT"), merged["ui_language"])
        // Deliberate migration behavior remains intact: the old external save path is not reused.
        assertFalse("save_game_dir" in merged)
    }
}
