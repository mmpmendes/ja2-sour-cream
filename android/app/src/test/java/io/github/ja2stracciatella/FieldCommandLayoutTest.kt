package io.github.ja2stracciatella

import org.junit.Assert.*
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.math.pow

class FieldCommandLayoutTest {
    private val repo = generateSequence(File(requireNotNull(System.getProperty("user.dir"))).absoluteFile) { it.parentFile }
        .first { File(it, "android/app/src/main/res/layout/activity_launcher.xml").isFile }
    private val resources = File(repo, "android/app/src/main/res")
    private fun elements(path: String): List<Element> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(resources, path))
        val elements = doc.getElementsByTagName("*")
        return (0 until elements.length).map { elements.item(it) as Element }
    }

    @Test fun launcherActionsAreOutsideWeightedScrollableContent() {
        val nodes = elements("layout/activity_launcher.xml")
        val pager = nodes.single { it.getAttribute("android:id") == "@+id/view_pager" }
        val play = nodes.single { it.getAttribute("android:id") == "@+id/fab" }
        val sync = nodes.single { it.getAttribute("android:id") == "@+id/save_sync" }
        assertEquals("0dp", pager.getAttribute("android:layout_height"))
        assertEquals("1", pager.getAttribute("android:layout_weight"))
        assertEquals("@string/field_play", play.getAttribute("android:text"))
        assertEquals("48dp", play.getAttribute("android:minHeight"))
        assertEquals("48dp", sync.getAttribute("android:minHeight"))
        assertSame(play.parentNode, sync.parentNode)
        assertSame(pager.parentNode, play.parentNode.parentNode)
        assertEquals("@string/launcher_codename", nodes.single { it.getAttribute("android:id") == "@+id/fieldCodename" }.getAttribute("android:text"))
    }

    @Test fun fieldColorsHaveReadableTextContrast() {
        val colors = elements("values/colors.xml").filter { it.tagName == "color" }.associate { it.getAttribute("name") to it.textContent }
        fun luminance(value: String): Double {
            val components = listOf(1, 3, 5).map { i -> value.substring(i, i + 2).toInt(16) / 255.0 }
                .map { if (it <= 0.04045) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4) }
            return components.zip(listOf(0.2126, 0.7152, 0.0722)) { c, w -> c * w }.sum()
        }
        for ((foreground, background) in listOf(
            "field_ink" to "field_panel", "field_muted" to "field_panel", "field_amber" to "field_panel",
            "field_ink" to "field_button_fill", "field_ground" to "field_primary", "field_amber" to "field_ground"
        )) {
            val a = luminance(colors.getValue(foreground)); val b = luminance(colors.getValue(background))
            val contrast = (maxOf(a, b) + 0.05) / (minOf(a, b) + 0.05)
            assertTrue("$foreground on $background contrast $contrast", contrast >= 4.5)
        }
    }
}
