package com.toolpage.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenshotEngineTest {

    @Test
    fun dedupeCands_suppressesOverlappingTileFragmentsWithoutDroppingAdjacentColumns() {
        val cands = listOf(
            // Pass 0 clean full line
            ScreenshotEngine.OcrCand("Rayan Khan G K", 120f, 500f, 400f, 36f, 0.0, 0.92, 180.0, "", 0),
            // Overlapping clipped Pass 1 tile fragment on same vertical band
            ScreenshotEngine.OcrCand("Rayan Khan", 122f, 501f, 220f, 35f, 0.0, 0.90, 185.0, "", 1),
            // Adjacent column number on the same row (must NOT be suppressed)
            ScreenshotEngine.OcrCand("122", 20f, 500f, 70f, 36f, 0.0, 0.95, 190.0, "", 0),
            // Next row tightly below (gap 6px, must NOT be suppressed)
            ScreenshotEngine.OcrCand("Shaik Sameer", 120f, 542f, 310f, 36f, 0.0, 0.94, 182.0, "", 0)
        )
        val out = ScreenshotEngine.dedupeCands(cands, 0.48f, 1600)
        assertEquals(3, out.size)
        assertEquals(listOf("122", "Rayan Khan G K", "Shaik Sameer"), out.map { it.text })
    }

    @Test
    fun hasVerticalGridBetween_detectsDividerAndIgnoresPlainSpaces() {
        val gw = 100
        val gh = 60
        val white = IntArray(gw * gh) { 255 }
        assertFalse(ScreenshotEngine.hasVerticalGridBetween(white, gw, gh, 30, 50, 12, 46))

        val withDivider = IntArray(gw * gh) { 255 }
        for (y in 0 until gh) {
            withDivider[y * gw + 40] = 20
        }
        assertTrue(ScreenshotEngine.hasVerticalGridBetween(withDivider, gw, gh, 30, 50, 12, 46))
    }
}
