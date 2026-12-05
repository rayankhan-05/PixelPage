package com.toolpage.app

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import kotlin.math.abs
import kotlin.math.max

class ScannerBenchmarkTest {

    data class Sample(
        val split: String,
        val file: String,
        val raw: String,
        val isNeg: Boolean,
        val cond: String,
        val gt: Array<FloatArray>?
    )

    private fun parseGt(s: String): Array<FloatArray>? {
        if (s == "none" || s.isBlank()) return null
        val vals = s.split(',').mapNotNull { it.toFloatOrNull() }
        if (vals.size != 8) return null
        return Array(4) { k -> floatArrayOf(vals[k * 2], vals[k * 2 + 1]) }
    }

    private fun readYuvRaw(file: File): Triple<Int, Int, Array<IntArray>> {
        DataInputStream(FileInputStream(file)).use { dis ->
            val dw = dis.readUnsignedShort()
            val dh = dis.readUnsignedShort()
            val n = dw * dh
            val yb = ByteArray(n); dis.readFully(yb)
            val ub = ByteArray(n); dis.readFully(ub)
            val vb = ByteArray(n); dis.readFully(vb)
            val gray = IntArray(n)
            val chroma = IntArray(n)
            val uArr = IntArray(n)
            val vArr = IntArray(n)
            for (i in 0 until n) {
                val y = yb[i].toInt() and 0xFF
                val u = ub[i].toInt() and 0xFF
                val v = vb[i].toInt() and 0xFF
                gray[i] = y
                uArr[i] = u
                vArr[i] = v
                chroma[i] = abs(u - 128) + abs(v - 128)
            }
            return Triple(dw, dh, arrayOf(gray, chroma, uArr, vArr))
        }
    }

    private fun polyArea(q: Array<FloatArray>?): Float {
        if (q == null || q.size < 4) return 0f
        var a = 0f
        for (k in 0..3) {
            val nk = (k + 1) % 4
            a += q[k][0] * q[nk][1] - q[nk][0] * q[k][1]
        }
        return abs(a) * 0.5f
    }

    private fun pointInPoly(px: Float, py: Float, q: Array<FloatArray>): Boolean {
        var inside = false
        var j = 3
        for (i in 0..3) {
            val xi = q[i][0]; val yi = q[i][1]
            val xj = q[j][0]; val yj = q[j][1]
            val intersect = ((yi > py) != (yj > py)) &&
                (px < (xj - xi) * (py - yi) / ((yj - yi) + 1e-7f) + xi)
            if (intersect) inside = !inside
            j = i
        }
        return inside
    }

    private fun polyIoU(a: Array<FloatArray>?, b: Array<FloatArray>?): Float {
        if (a == null || b == null) return 0f
        val g = 72
        var inter = 0
        var union = 0
        for (iy in 0 until g) {
            val py = (iy + 0.5f) / g
            for (ix in 0 until g) {
                val px = (ix + 0.5f) / g
                val ia = pointInPoly(px, py, a)
                val ib = pointInPoly(px, py, b)
                if (ia && ib) inter++
                if (ia || ib) union++
            }
        }
        return if (union == 0) 0f else inter.toFloat() / union.toFloat()
    }

    private fun cornerErrorPx(pred: Array<FloatArray>, gt: Array<FloatArray>, w: Int, h: Int): Float {
        var best = Float.MAX_VALUE
        for (shift in 0..3) {
            var s = 0f
            for (k in 0..3) {
                val p = pred[(k + shift) % 4]
                val g = gt[k]
                s += kotlin.math.hypot(((p[0] - g[0]) * w).toDouble(), ((p[1] - g[1]) * h).toDouble()).toFloat()
            }
            if (s < best) best = s
        }
        return best / 4f
    }

    private fun evalSplit(splitName: String, dir: File, items: List<Sample>, predSink: ArrayList<String>): Pair<Int, Int> {
        var docTotal = 0
        var docDetAuto = 0
        var docPass80 = 0
        var docPass85 = 0
        var docPassMan80 = 0
        var negTotal = 0
        var negFpAuto = 0
        var negFpMan = 0
        val condTotal = linkedMapOf<String, Int>()
        val condPass80 = linkedMapOf<String, Int>()
        val condErrSum = linkedMapOf<String, Double>()
        val condIouSum = linkedMapOf<String, Double>()
        val timesMs = ArrayList<Double>(items.size)
        val autoIous = ArrayList<Double>(items.size)
        val autoErrs = ArrayList<Double>(items.size)

        for (item in items) {
            val rawFile = File(dir, item.raw)
            val (w, h, planes) = readYuvRaw(rawFile)

            val resAuto = ScannerEngine.detectQuadDetailedOnGray(
                g = planes[0], w = w, h = h, chromaDiff = planes[1],
                forLiveAutoCapture = true, uPlane = planes[2], vPlane = planes[3]
            )
            val resMan = ScannerEngine.detectQuadDetailedOnGray(
                g = planes[0], w = w, h = h, chromaDiff = planes[1],
                forLiveAutoCapture = false, uPlane = planes[2], vPlane = planes[3]
            )
            timesMs.add(resAuto.detectMs)

            val qAuto = if (resAuto.quad != null && resAuto.confidence >= 0.42f && polyArea(resAuto.quad) in 0.14f..0.995f) resAuto.quad else null
            val qMan = if (resMan.quad != null && resMan.confidence >= 0.25f && polyArea(resMan.quad) in 0.10f..0.995f) resMan.quad else null
            val qStr = qAuto?.joinToString(",") { "${"%.4f".format(it[0])},${"%.4f".format(it[1])}" } ?: "none"
            predSink.add("${item.split}\t${item.file}\t$qStr\t${"%.3f".format(resAuto.confidence)}\t${"%.2f".format(resAuto.detectMs)}")

            if (item.isNeg) {
                negTotal++
                if (qAuto != null) negFpAuto++
                if (qMan != null) negFpMan++
            } else if (item.gt != null) {
                docTotal++
                if (qAuto != null) docDetAuto++
                val iouA = polyIoU(qAuto, item.gt)
                val iouM = polyIoU(qMan, item.gt)
                val errA = if (qAuto != null) cornerErrorPx(qAuto, item.gt, w, h) else (max(w, h) * 0.5f)
                autoIous.add(iouA.toDouble())
                autoErrs.add(errA.toDouble())
                if (iouA >= 0.80f) docPass80++
                if (iouA >= 0.85f) docPass85++
                if (iouM >= 0.80f) docPassMan80++
                condTotal[item.cond] = (condTotal[item.cond] ?: 0) + 1
                if (iouA >= 0.80f) condPass80[item.cond] = (condPass80[item.cond] ?: 0) + 1
                condErrSum[item.cond] = (condErrSum[item.cond] ?: 0.0) + errA
                condIouSum[item.cond] = (condIouSum[item.cond] ?: 0.0) + iouA
            }
        }
        timesMs.sort()
        val avgMs = timesMs.average()
        val p95Ms = timesMs[(timesMs.size * 0.95).toInt().coerceIn(0, max(0, timesMs.size - 1))]
        println("=== GT REAL BENCHMARK [$splitName] (total=${items.size}, doc=$docTotal, neg=$negTotal) ===")
        println("Auto Detected any quad: $docDetAuto/$docTotal | IoU>=0.80: $docPass80/$docTotal (${(100.0 * docPass80 / max(1, docTotal)).toInt()}%) | IoU>=0.85: $docPass85/$docTotal (${(100.0 * docPass85 / max(1, docTotal)).toInt()}%)")
        println("Manual IoU>=0.80: $docPassMan80/$docTotal (${(100.0 * docPassMan80 / max(1, docTotal)).toInt()}%)")
        println("Mean IoU: ${"%.3f".format(autoIous.average())} | Mean Corner Error: ${"%.1f".format(autoErrs.average())}px")
        println("Neg False Pos: auto=$negFpAuto/$negTotal | manual=$negFpMan/$negTotal")
        println("Latency: avg=${"%.2f".format(avgMs)}ms p95=${"%.2f".format(p95Ms)}ms")
        for ((c, tot) in condTotal) {
            val p80 = condPass80[c] ?: 0
            val mIou = (condIouSum[c] ?: 0.0) / tot
            val mErr = (condErrSum[c] ?: 0.0) / tot
            println("  cond[$c] (n=$tot): IoU>=0.80=$p80/$tot (${(100.0 * p80 / tot).toInt()}%) meanIoU=${"%.3f".format(mIou)} cornerErr=${"%.1f".format(mErr)}px")
        }
        return docPass80 to docTotal
    }

    @Test
    fun benchmarkRealCameraFrames() {
        val benchRoot = File("C:/Users/rayan/.gemini/antigravity/brain/978bc00b-4f16-44c9-a6f8-bc66f5008ad8/scratch/r13_gt_bench")
        val manFile = File(benchRoot, "manifest_v2.tsv")
        if (!manFile.exists()) return
        val all = manFile.readLines().filter { it.isNotBlank() }.map { ln ->
            val p = ln.split('\t')
            Sample(p[0], p[1], p[2], p[3] == "1", p[4], parseGt(p[5]))
        }
        assertTrue("Expected >=150 real frames", all.size >= 150)
        val preds = ArrayList<String>(all.size)
        val (_, tuneTot) = evalSplit("TUNE", File(benchRoot, "tune"), all.filter { it.split == "tune" }, preds)
        val (_, testTot) = evalSplit("HELD_OUT_TEST", File(benchRoot, "test"), all.filter { it.split == "test" }, preds)
        File(benchRoot, "last_preds.tsv").writeText(preds.joinToString("\n"))
        assertTrue(tuneTot > 0 && testTot > 0)
    }
}
