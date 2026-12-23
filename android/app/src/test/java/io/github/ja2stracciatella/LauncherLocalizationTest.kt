package io.github.ja2stracciatella

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

class LauncherLocalizationTest {
    private val repo = generateSequence(File(requireNotNull(System.getProperty("user.dir"))).absoluteFile) { it.parentFile }
        .first { File(it, "rust/stracciatella/src/schemas/yaml/game.schema.yaml").isFile }
    private val resources = File(repo, "android/app/src/main/res")
    private val portuguese = Json.parseToJsonElement(File(resources,
        "raw-pt-rPT/game_settings_translations.json").readText()).jsonObject

    private fun strings(path: String): Map<String, String> {
        val document = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(resources, path))
        val elements = document.getElementsByTagName("string")
        return (0 until elements.length).associate {
            val element = elements.item(it) as Element
            element.getAttribute("name") to element.textContent
        }
    }

    @Test fun allLauncherStringsHavePortugueseAndMatchingPlaceholders() {
        val english = strings("values/strings.xml")
        val pt = strings("values-pt-rPT/strings.xml")
        assertEquals(english.keys, pt.keys)
        val placeholder = Regex("""%\d+\$[a-z]""")
        for ((key, text) in english) {
            assertFalse("Empty PT-PT resource: $key", pt.getValue(key).isBlank())
            assertEquals("Placeholder mismatch: $key", placeholder.findAll(text).map { it.value }.toList().sorted(),
                placeholder.findAll(pt.getValue(key)).map { it.value }.toList().sorted())
        }
    }

    @Test fun schemaCatalogCoversTitlesAndDescriptions() {
        // game.schema.yaml properties are at two spaces for section/root settings,
        // six for settings nested under a section. Compare keys (not array order).
        val rootProperty = Regex("""^ {2}([a-z][a-z0-9_]*):$""")
        val nestedProperty = Regex("""^ {6}([a-z][a-z0-9_]*):$""")
        val descriptionLine = Regex("""^ {4}(?: {4})?description:.*$""")
        val expected = mutableMapOf<String, Boolean>()
        var root = ""
        var current = ""
        for (line in File(repo, "rust/stracciatella/src/schemas/yaml/game.schema.yaml").readLines()) {
            val top = rootProperty.matchEntire(line)
            val nested = nestedProperty.matchEntire(line)
            if (top != null) {
                root = "/" + top.groupValues[1]
                current = root
                expected[current] = false
            } else if (nested != null) {
                current = root + "/" + nested.groupValues[1]
                expected[current] = false
            } else if (descriptionLine.matches(line)) {
                if (current.isNotEmpty()) expected[current] = true
            }
        }
        assertEquals(expected.keys, portuguese.keys)
        for ((key, hasDescription) in expected) {
            val record = portuguese.getValue(key).jsonObject
            assertFalse("Empty title: $key", (record["title"] as JsonPrimitive).content.isBlank())
            assertEquals("Description coverage: $key", hasDescription, "description" in record)
            if (hasDescription) {
                assertFalse("Empty description: $key", (record["description"] as JsonPrimitive).content.isBlank())
            }
        }
    }

    @Test fun localizedPresentationDoesNotRequireKnownSchemaKeys() {
        val translations = GameSettingsTranslations(portuguese)
        assertEquals("Definições da inteligência artificial", translations.title(listOf("ai"), "AI Settings"))
        assertEquals("Limiar de probabilidade de acerto na cabeça",
            translations.title(listOf("ai", "threshold_cth_head"), "Threshold chance-to-hit head"))
        assertEquals("New option", translations.title(listOf("unknown"), "New option"))
        assertEquals("New explanation", translations.description(listOf("unknown"), "New explanation"))
        assertNull(translations.description(listOf("unknown"), null))
        val english = GameSettingsTranslations(JsonObject(emptyMap()))
        assertEquals("AI Settings", english.title(listOf("ai"), "AI Settings"))
    }

    @Test fun localizedDecimalInputRemainsJsonNumber() {
        val setting = GameSetting(listOf("decimal"), "Decimal", null, GameSettingType.DECIMAL,
            JsonPrimitive(1.0), 0.25, 4.0, null)
        assertEquals("0,25 – 4", setting.rangeText(','))
        assertEquals("0.25 – 4", setting.rangeText())
        assertEquals("1,15", setting.displayLauncherValue(JsonPrimitive(1.15), ','))
        assertEquals(JsonPrimitive(1.15), setting.parseLauncherInput("1,15", ','))
        assertEquals(JsonPrimitive(1.15), setting.parseLauncherInput("1.15", '.'))
        assertEquals(JsonPrimitive(1.15), setting.parseLauncherInput("1.15", ','))
        assertNull(setting.parseLauncherInput("1.1,5", ','))
        assertNull(setting.parseLauncherInput("10,0", ','))
        assertNull(setting.parseLauncherInput("1,15", '.'))
    }
}
