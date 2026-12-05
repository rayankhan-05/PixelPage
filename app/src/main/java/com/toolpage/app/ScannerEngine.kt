package com.toolpage.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.util.Base64
import androidx.exifinterface.media.ExifInterface
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * High-performance native document scanner CV & PDF composition engine.
 * Runs exclusively off the main thread using Kotlin Coroutines.
 */
object ScannerEngine {

    data class QuadResult(
        val quad: Array<FloatArray>?,
        val detectMs: Double,
        val reused: Boolean,
        val confidence: Float = 0f,
        val sharpness: Float = 0f,
        val meanLuma: Float = 128f,
        val clipRatio: Float = 0f
    )

    private data class CandidateQuad(
        val quad: Array<FloatArray>,
        val score: Double,
        val confidence: Float
    )

    /**
     * Velocity-adaptive One-Euro corner filter + short sliding window stability estimator.
     * Eliminates stationary micro-jitter while keeping fast camera motion responsive.
     */
    class CornerTracker {
        private var prevRaw: Array<FloatArray>? = null
        private var filtered: Array<FloatArray>? = null
        private var deriv: Array<FloatArray>? = null
        private var lastTimeNs: Long = 0L
        private val history = ArrayDeque<Array<FloatArray>>(8)
        private var holdStartMs: Long = 0L

        @Volatile var currentQuad: Array<FloatArray>? = null
            private set
        @Volatile var lastSpeedNormPerSec: Float = 0f
            private set
        @Volatile var windowJitter: Float = 1f
            private set

        fun reset() {
            prevRaw = null
            filtered = null
            deriv = null
            lastTimeNs = 0L
            history.clear()
            holdStartMs = 0L
            currentQuad = null
            lastSpeedNormPerSec = 0f
            windowJitter = 1f
        }

        private fun alpha(cutoffHz: Float, dt: Float): Float {
            val tau = 1f / (2f * Math.PI.toFloat() * max(0.05f, cutoffHz))
            return (1f / (1f + tau / max(0.004f, dt))).coerceIn(0.08f, 0.96f)
        }

        fun update(rawQuad: Array<FloatArray>?, confident: Boolean, nowMs: Long, nowNs: Long): Array<FloatArray>? {
            if (!confident || rawQuad == null) {
                if (currentQuad != null && holdStartMs > 0L && nowMs - holdStartMs <= 340L) {
                    return currentQuad
                }
                if (nowMs - holdStartMs > 340L) {
                    reset()
                }
                return null
            }

            holdStartMs = nowMs
            val cur = filtered
            if (cur == null || lastTimeNs == 0L) {
                val init = Array(4) { i -> rawQuad[i].clone() }
                filtered = init
                prevRaw = Array(4) { i -> rawQuad[i].clone() }
                deriv = Array(4) { floatArrayOf(0f, 0f) }
                lastTimeNs = nowNs
                history.clear()
                history.addLast(Array(4) { i -> rawQuad[i].clone() })
                currentQuad = Array(4) { i -> init[i].clone() }
                lastSpeedNormPerSec = 0f
                windowJitter = 0f
                return currentQuad
            }

            // Nearest-corner cyclic match in case of slight orientation rotation near 45 deg
            var bestShift = 0
            var bestCost = Float.MAX_VALUE
            for (sh in 0..3) {
                var c = 0f
                for (k in 0..3) {
                    val rk = rawQuad[(k + sh) % 4]
                    c += abs(rk[0] - cur[k][0]) + abs(rk[1] - cur[k][1])
                }
                if (c < bestCost) {
                    bestCost = c
                    bestShift = sh
                }
            }
            val aligned = Array(4) { k -> rawQuad[(k + bestShift) % 4] }

            val dt = ((nowNs - lastTimeNs) / 1_000_000_000f).coerceIn(0.01f, 0.25f)
            lastTimeNs = nowNs

            val dArr = deriv!!
            val pRaw = prevRaw!!
            var maxDelta = 0f
            for (k in 0..3) {
                val d = hypot((aligned[k][0] - cur[k][0]).toDouble(), (aligned[k][1] - cur[k][1]).toDouble()).toFloat()
                maxDelta = max(maxDelta, d)
            }

            // Deadband suppresses sub-pixel quantization buzz when phone is resting on a stand/hand
            val deadband = 0.0022f
            val aDeriv = alpha(1.5f, dt)
            var peakSpeed = 0f
            for (k in 0..3) {
                for (c in 0..1) {
                    val rawVal = aligned[k][c]
                    val dx = (rawVal - pRaw[k][c]) / dt
                    dArr[k][c] = dArr[k][c] + aDeriv * (dx - dArr[k][c])
                    pRaw[k][c] = rawVal
                    val speed = abs(dArr[k][c])
                    peakSpeed = max(peakSpeed, speed)
                    val cutoff = 1.6f + 18.0f * speed
                    val ax = if (maxDelta < deadband) 0.10f else alpha(cutoff, dt)
                    cur[k][c] = cur[k][c] + ax * (rawVal - cur[k][c])
                }
            }
            lastSpeedNormPerSec = peakSpeed

            if (history.size >= 6) history.removeFirst()
            history.addLast(Array(4) { k -> cur[k].clone() })

            // Compute max corner spread across the recent window
            var jitter = 0f
            if (history.size >= 2) {
                for (k in 0..3) {
                    var minX = 1f; var maxX = 0f; var minY = 1f; var maxY = 0f
                    for (hq in history) {
                        minX = min(minX, hq[k][0]); maxX = max(maxX, hq[k][0])
                        minY = min(minY, hq[k][1]); maxY = max(maxY, hq[k][1])
                    }
                    jitter = max(jitter, hypot((maxX - minX).toDouble(), (maxY - minY).toDouble()).toFloat())
                }
            } else {
                jitter = 1f
            }
            windowJitter = jitter
            currentQuad = Array(4) { k -> cur[k].clone() }
            return currentQuad
        }
    }

    fun isFullQuad(q: Array<FloatArray>?): Boolean {
        if (q == null || q.size < 4) return true
        return abs(q[0][0]) < 0.028f && abs(q[0][1]) < 0.028f &&
            abs(q[1][0] - 1f) < 0.028f && abs(q[1][1]) < 0.028f &&
            abs(q[2][0] - 1f) < 0.028f && abs(q[2][1] - 1f) < 0.028f &&
            abs(q[3][0]) < 0.028f && abs(q[3][1] - 1f) < 0.028f
    }

    /**
     * Extracts 32-sample luma signature and downsampled Y + chroma buffers directly from CameraX YUV_420_888 planes.
     * Rotates samples cleanly to match UI preview orientation without allocating any Bitmap.
     */
    fun detectQuadFromYUV(
        yBuffer: ByteBuffer,
        uBuffer: ByteBuffer?,
        vBuffer: ByteBuffer?,
        width: Int,
        height: Int,
        yRowStride: Int,
        uvRowStride: Int,
        uvPixelStride: Int,
        rotationDeg: Int,
        prevSig: ByteArray?,
        prevQuad: Array<FloatArray>?
    ): Pair<QuadResult, ByteArray> {
        val t0 = System.nanoTime()
        val targetMax = 216
        val rot90 = (rotationDeg % 180) != 0
        val outW = if (rot90) max(24, (targetMax.toFloat() * height / width).roundToInt().coerceAtMost(targetMax))
        else max(24, min(targetMax, (targetMax.toFloat() * width / max(width, height)).roundToInt()))
        val outH = if (rot90) max(24, min(targetMax, (targetMax.toFloat() * width / max(width, height)).roundToInt()))
        else max(24, (targetMax.toFloat() * height / width).roundToInt().coerceAtMost(targetMax))

        val dw = max(24, outW)
        val dh = max(24, outH)
        val n = dw * dh
        val gray = IntArray(n)
        val chroma = if (uBuffer != null && vBuffer != null) IntArray(n) else null
        val uPlane = if (uBuffer != null) IntArray(n) else null
        val vPlane = if (vBuffer != null) IntArray(n) else null
        val sig = ByteArray(32)

        val yCap = yBuffer.limit()
        val uCap = uBuffer?.limit() ?: 0
        val vCap = vBuffer?.limit() ?: 0
        val rotNorm = (rotationDeg % 360 + 360) % 360
        var diffSum = 0
        var sigIdx = 0
        val sigStride = max(1, n / 32)
        var clipCount = 0

        for (dy in 0 until dh) {
            val v = dy.toFloat() / dh
            for (dx in 0 until dw) {
                val u = dx.toFloat() / dw
                val (sx, sy) = when (rotNorm) {
                    90 -> Pair((v * (width - 1)).toInt(), ((1f - u) * (height - 1)).toInt())
                    180 -> Pair(((1f - u) * (width - 1)).toInt(), ((1f - v) * (height - 1)).toInt())
                    270 -> Pair(((1f - v) * (width - 1)).toInt(), (u * (height - 1)).toInt())
                    else -> Pair((u * (width - 1)).toInt(), (v * (height - 1)).toInt())
                }
                val off = sy * yRowStride + sx
                val luma = if (off in 0 until yCap) (yBuffer.get(off).toInt() and 0xFF) else 128
                if (luma >= 251) clipCount++
                val idx = dy * dw + dx
                gray[idx] = luma
                if (chroma != null && uPlane != null && vPlane != null) {
                    val uvOff = (sy shr 1) * uvRowStride + (sx shr 1) * uvPixelStride
                    val uu = if (uvOff in 0 until uCap) (uBuffer!!.get(uvOff).toInt() and 0xFF) else 128
                    val vv = if (uvOff in 0 until vCap) (vBuffer!!.get(uvOff).toInt() and 0xFF) else 128
                    uPlane[idx] = uu
                    vPlane[idx] = vv
                    chroma[idx] = ((abs(uu - 128) + abs(vv - 128)) * 3) ushr 1
                }
                if (idx % sigStride == 0 && sigIdx < 32) {
                    sig[sigIdx] = luma.toByte()
                    if (prevSig != null && sigIdx < prevSig.size) {
                        diffSum += abs((luma and 0xFF) - (prevSig[sigIdx].toInt() and 0xFF))
                    }
                    sigIdx++
                }
            }
        }
        val clipRatio = clipCount.toFloat() / max(1, n)

        if (prevSig != null && prevSig.size == 32 && prevQuad != null && diffSum < 12) {
            val metrics = computeFrameMetrics(gray, dw, dh)
            val ms = (System.nanoTime() - t0) / 1_000_000.0
            return QuadResult(prevQuad, ms, true, 0.86f, metrics.first, metrics.second, clipRatio) to sig
        }

        val detected = detectQuadDetailedOnGray(gray, dw, dh, chroma, forLiveAutoCapture = true, uPlane = uPlane, vPlane = vPlane)
        val ms = (System.nanoTime() - t0) / 1_000_000.0
        return QuadResult(
            quad = detected.quad,
            detectMs = ms,
            reused = false,
            confidence = detected.confidence,
            sharpness = detected.sharpness,
            meanLuma = detected.meanLuma,
            clipRatio = clipRatio
        ) to sig
    }

    fun detectQuadFromYPlane(
        yBuffer: ByteBuffer,
        width: Int,
        height: Int,
        rowStride: Int,
        rotationDeg: Int,
        prevSig: ByteArray?,
        prevQuad: Array<FloatArray>?
    ): Pair<QuadResult, ByteArray> = detectQuadFromYUV(
        yBuffer = yBuffer,
        uBuffer = null,
        vBuffer = null,
        width = width,
        height = height,
        yRowStride = rowStride,
        uvRowStride = 0,
        uvPixelStride = 0,
        rotationDeg = rotationDeg,
        prevSig = prevSig,
        prevQuad = prevQuad
    )

    fun detectQuadFromBitmap(bmp: Bitmap): QuadResult = detectQuadFromBitmap(bmp, false)

    fun detectQuadFromBitmap(bmp: Bitmap, strictOnly: Boolean): QuadResult {
        val t0 = System.nanoTime()
        val s = min(1f, 260f / max(bmp.width, bmp.height))
        val w = max(24, (bmp.width * s).roundToInt())
        val h = max(24, (bmp.height * s).roundToInt())
        val scaled = Bitmap.createScaledBitmap(bmp, w, h, true)
        val px = IntArray(w * h)
        scaled.getPixels(px, 0, w, 0, 0, w, h)
        if (scaled !== bmp) scaled.recycle()
        val gray = IntArray(px.size)
        val chroma = IntArray(px.size)
        val uPlane = IntArray(px.size)
        val vPlane = IntArray(px.size)
        var clipCnt = 0
        for (i in px.indices) {
            val c = px[i]
            val r = (c ushr 16) and 0xFF
            val gC = (c ushr 8) and 0xFF
            val bC = c and 0xFF
            val yv = (r * 77 + gC * 150 + bC * 29) ushr 8
            gray[i] = yv
            if (yv >= 251) clipCnt++
            chroma[i] = max(r, max(gC, bC)) - min(r, min(gC, bC))
            uPlane[i] = ((-43 * r - 85 * gC + 128 * bC) shr 8) + 128
            vPlane[i] = ((128 * r - 107 * gC - 21 * bC) shr 8) + 128
        }
        val res = detectQuadDetailedOnGray(gray, w, h, chroma, strictOnly, uPlane, vPlane)
        val coarseQuad = res.quad
        val refinedQuad = if (coarseQuad != null && max(bmp.width, bmp.height) >= 420) {
            refineQuadOnHighResBitmap(bmp, coarseQuad) ?: coarseQuad
        } else {
            coarseQuad
        }
        val ms = (System.nanoTime() - t0) / 1_000_000.0
        return res.copy(
            quad = refinedQuad,
            detectMs = ms,
            clipRatio = clipCnt.toFloat() / max(1, px.size)
        )
    }

    /**
     * Sub-pixel coarse-to-fine corner refinement directly on the high-resolution decoded bitmap.
     * Samples 24 normal edge stations along each segment of the coarse quad using combined
     * luminance + chromatic contrast and fits IRLS lines to find sharp page intersections.
     */
    fun refineQuadOnHighResBitmap(bmp: Bitmap, coarseQuad: Array<FloatArray>): Array<FloatArray>? {
        val w = bmp.width
        val h = bmp.height
        if (w < 200 || h < 200 || coarseQuad.size < 4 || isFullQuad(coarseQuad)) return null

        val sw = min(960, w)
        val sh = max(120, (h * (sw.toFloat() / w)).roundToInt())
        val work = if (w == sw && h == sh) bmp else Bitmap.createScaledBitmap(bmp, sw, sh, true)
        val px = IntArray(sw * sh)
        work.getPixels(px, 0, sw, 0, 0, sw, sh)
        if (work !== bmp) work.recycle()

        val minDim = min(sw, sh).toDouble()
        val searchR = max(10, (minDim * 0.036).roundToInt())
        val lines = Array<DoubleArray?>(4) { null }
        val coarsePx = Array(4) { i ->
            floatArrayOf(coarseQuad[i][0] * sw, coarseQuad[i][1] * sh)
        }

        fun lumAt(ix: Int, iy: Int): Int {
            val c = px[iy.coerceIn(0, sh - 1) * sw + ix.coerceIn(0, sw - 1)]
            return (((c ushr 16) and 0xFF) * 77 + ((c ushr 8) and 0xFF) * 150 + (c and 0xFF) * 29) ushr 8
        }

        fun colorGradAlongNormal(cx: Double, cy: Double, nx: Double, ny: Double): Double {
            val ax = (cx + nx * 2.0).roundToInt().coerceIn(0, sw - 1)
            val ay = (cy + ny * 2.0).roundToInt().coerceIn(0, sh - 1)
            val bx = (cx - nx * 2.0).roundToInt().coerceIn(0, sw - 1)
            val by = (cy - ny * 2.0).roundToInt().coerceIn(0, sh - 1)
            val ca = px[ay * sw + ax]
            val cb = px[by * sw + bx]
            val dr = abs(((ca ushr 16) and 0xFF) - ((cb ushr 16) and 0xFF))
            val dg = abs(((ca ushr 8) and 0xFF) - ((cb ushr 8) and 0xFF))
            val db = abs((ca and 0xFF) - (cb and 0xFF))
            val dl = abs(lumAt(ax, ay) - lumAt(bx, by))
            return dl * 1.15 + (dr + dg + db) * 0.35
        }

        for (e in 0..3) {
            val pA = coarsePx[e]
            val pB = coarsePx[(e + 1) % 4]
            val dx = (pB[0] - pA[0]).toDouble()
            val dy = (pB[1] - pA[1]).toDouble()
            val len = hypot(dx, dy)
            if (len < 24.0) return null
            val nx = -dy / len
            val ny = dx / len

            val edgeSamplesX = ArrayList<Double>(24)
            val edgeSamplesY = ArrayList<Double>(24)
            val edgeWeights = ArrayList<Double>(24)
            val stations = 24
            for (s in 2 until stations - 1) {
                val t = s.toDouble() / stations
                val bx = pA[0] + dx * t
                val by = pA[1] + dy * t
                var bestOff = 0
                var bestG = -1.0
                for (d in -searchR..searchR) {
                    val sx = bx + nx * d
                    val sy = by + ny * d
                    if (sx < 3.0 || sx >= sw - 3.0 || sy < 3.0 || sy >= sh - 3.0) continue
                    val g = colorGradAlongNormal(sx, sy, nx, ny)
                    // Slight center bias prevents snapping onto interior text lines
                    val centerPrior = 1.0 - (abs(d).toDouble() / (searchR * 1.85)) * 0.28
                    val score = g * centerPrior
                    if (score > bestG) {
                        bestG = score
                        bestOff = d
                    }
                }
                if (bestG >= 14.0) {
                    edgeSamplesX.add(bx + nx * bestOff)
                    edgeSamplesY.add(by + ny * bestOff)
                    edgeWeights.add(bestG)
                }
            }

            if (edgeSamplesX.size < 8) {
                lines[e] = doubleArrayOf(nx, ny, -(nx * pA[0] + ny * pA[1]))
                continue
            }

            // Iterative Reweighted Least Squares (Huber) so outliers never pull the edge
            val weights = DoubleArray(edgeSamplesX.size) { edgeWeights[it] }
            var la = nx
            var lb = ny
            var lc = -(nx * pA[0] + ny * pA[1])
            repeat(5) {
                var swSum = 0.0; var sx = 0.0; var sy = 0.0
                var sxx = 0.0; var syy = 0.0; var sxy = 0.0
                for (i in edgeSamplesX.indices) {
                    val wi = weights[i]
                    val pxv = edgeSamplesX[i]
                    val pyv = edgeSamplesY[i]
                    swSum += wi
                    sx += wi * pxv
                    sy += wi * pyv
                    sxx += wi * pxv * pxv
                    syy += wi * pyv * pyv
                    sxy += wi * pxv * pyv
                }
                if (swSum <= 0.0) return@repeat
                val mx = sx / swSum
                val my = sy / swSum
                val cxx = sxx / swSum - mx * mx
                val cyy = syy / swSum - my * my
                val cxy = sxy / swSum - mx * my
                val theta = 0.5 * atan2(2.0 * cxy, cxx - cyy)
                val ux = kotlin.math.cos(theta)
                val uy = kotlin.math.sin(theta)
                la = -uy
                lb = ux
                lc = uy * mx - ux * my

                val norm = max(1e-6, hypot(la, lb))
                la /= norm; lb /= norm; lc /= norm
                for (i in edgeSamplesX.indices) {
                    val dist = abs(la * edgeSamplesX[i] + lb * edgeSamplesY[i] + lc)
                    val huber = if (dist <= 3.5) 1.0 else (3.5 / dist).coerceAtLeast(0.05)
                    weights[i] = edgeWeights[i] * huber
                }
            }
            lines[e] = doubleArrayOf(la, lb, lc)
        }

        val out = Array(4) { floatArrayOf(0f, 0f) }
        val maxJump = minDim * 0.075
        for (i in 0..3) {
            val l1 = lines[(i + 3) % 4] ?: return null
            val l2 = lines[i] ?: return null
            val det = l1[0] * l2[1] - l2[0] * l1[1]
            if (abs(det) < 1e-4) return null
            val ix = ((l1[1] * l2[2] - l2[1] * l1[2]) / det).toFloat()
            val iy = ((l2[0] * l1[2] - l1[0] * l2[2]) / det).toFloat()
            if (hypot((ix - coarsePx[i][0]).toDouble(), (iy - coarsePx[i][1]).toDouble()) > maxJump) {
                return null
            }
            out[i][0] = (ix / sw).coerceIn(0f, 1f)
            out[i][1] = (iy / sh).coerceIn(0f, 1f)
        }

        // Validate refined geometry (convex, valid angles, valid aspect)
        val ordered = orderQuadClockwise(out)
        var sign = 0
        for (i in 0..3) {
            val pPrev = ordered[(i + 3) % 4]
            val p0 = ordered[i]
            val p1 = ordered[(i + 1) % 4]
            val p2 = ordered[(i + 2) % 4]
            val z = (p1[0] - p0[0]).toDouble() * (p2[1] - p1[1]) - (p1[1] - p0[1]).toDouble() * (p2[0] - p1[0])
            if (z < 0) sign-- else if (z > 0) sign++
            val v1x = (pPrev[0] - p0[0]).toDouble(); val v1y = (pPrev[1] - p0[1]).toDouble()
            val v2x = (p1[0] - p0[0]).toDouble(); val v2y = (p1[1] - p0[1]).toDouble()
            val den = max(1e-6, hypot(v1x, v1y) * hypot(v2x, v2y))
            val deg = Math.toDegrees(acos(((v1x * v2x + v1y * v2y) / den).coerceIn(-1.0, 1.0)))
            if (deg < 48.0 || deg > 132.0) return null
        }
        return if (abs(sign) == 4) ordered else null
    }

    data class CapturedValidation(
        val quad: Array<FloatArray>,
        val confidence: Float,
        val sharpness: Float,
        val suggestedRot: Int,
        val thumbDataUrl: String,
        val thumbBitmap: Bitmap?,
        val detectMs: Double,
        val unreliable: Boolean = false
    )

    /**
     * High-resolution captured image validator:
     * Decodes a bounded bitmap once, runs multi-channel closed-paper detection + edge refinement,
     * validates reliably against preview quad on high-res pixels, and falls back to full image when unreliable.
     */
    fun validateCapturedImageHighRes(
        file: File,
        livePreviewQuad: Array<FloatArray>?,
        fromAuto: Boolean
    ): CapturedValidation? {
        val t0 = System.nanoTime()
        val hiBmp = decodeBoundedBitmap(file, 1600) ?: return null
        return try {
            val det = detectQuadFromBitmap(hiBmp, strictOnly = fromAuto)
            val validLive = fromAuto && livePreviewQuad != null && !isFullQuad(livePreviewQuad)
            val refinedFromLive = if (validLive) refineQuadOnHighResBitmap(hiBmp, livePreviewQuad!!) else null

            val reliableHi = det.quad != null && det.confidence >= 0.44f
            val reliableRefined = refinedFromLive != null
            val reliable = reliableHi || reliableRefined || (validLive && det.confidence >= 0.36f)
            val q = when {
                reliableHi -> det.quad!!
                reliableRefined -> refinedFromLive!!
                validLive && det.confidence >= 0.36f -> Array(4) { i -> livePreviewQuad!![i].clone() }
                else -> arrayOf(floatArrayOf(0f, 0f), floatArrayOf(1f, 0f), floatArrayOf(1f, 1f), floatArrayOf(0f, 1f))
            }

            val suggestedRot = estimateOrientationDeg(hiBmp)
            val thumbUrl = makeThumbnailDataUrl(hiBmp)
            val thH = max(120, (120f * hiBmp.height / max(1, hiBmp.width)).roundToInt())
            val thumbBmp = Bitmap.createScaledBitmap(hiBmp, 120, thH, true)
            val ms = (System.nanoTime() - t0) / 1_000_000.0
            CapturedValidation(
                quad = q,
                confidence = det.confidence,
                sharpness = det.sharpness,
                suggestedRot = suggestedRot,
                thumbDataUrl = thumbUrl,
                thumbBitmap = thumbBmp,
                detectMs = ms,
                unreliable = !reliable
            )
        } finally {
            hiBmp.recycle()
        }
    }

    /**
     * Computes (laplacianSharpness, meanLuma) over the inner frame ROI in ~0.2ms.
     */
    private fun computeFrameMetrics(g: IntArray, w: Int, h: Int): Pair<Float, Float> {
        val x0 = max(2, w / 6)
        val x1 = min(w - 2, (w * 5) / 6)
        val y0 = max(2, h / 6)
        val y1 = min(h - 2, (h * 5) / 6)
        var lumaSum = 0L
        var lapAbsSum = 0L
        var lapSqSum = 0L
        var cnt = 0L
        var y = y0
        while (y < y1) {
            val row = y * w
            var x = x0
            while (x < x1) {
                val i = row + x
                val v = g[i]
                lumaSum += v
                val lap = 4 * v - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]
                val al = abs(lap)
                lapAbsSum += al
                lapSqSum += lap.toLong() * lap.toLong()
                cnt++
                x += 2
            }
            y += 2
        }
        if (cnt <= 0L) return 25f to 128f
        val mean = lumaSum.toFloat() / cnt
        val meanAbs = lapAbsSum.toDouble() / cnt
        val variance = (lapSqSum.toDouble() / cnt) - (meanAbs * meanAbs)
        val sharpness = (sqrt(max(0.0, variance)) * 0.55 + meanAbs * 0.45).toFloat()
        return sharpness to mean
    }

    /**
     * Public multi-channel CV document corner & confidence detector on grayscale luma buffer.
     * Combines Gaussian blur, Sobel edge support, integral-image local adaptive threshold,
     * dual-polarity Otsu, convex hull reduction to 4 corners, and straight-edge TLS intersection.
     */
    data class DebugFrameInfo(
        val bestSource: String = "none",
        val candidateCount: Int = 0,
        val confidence: Float = 0f,
        val sharpness: Float = 0f,
        val meanLuma: Float = 0f,
        val areaFrac: Float = 0f
    )

    @Volatile
    var lastDebugInfo: DebugFrameInfo = DebugFrameInfo()

    fun detectQuadDetailedOnGray(g: IntArray, w: Int, h: Int): QuadResult {
        return detectQuadDetailedOnGray(g, w, h, null, false, null, null)
    }

    fun detectQuadDetailedOnGray(
        g: IntArray,
        w: Int,
        h: Int,
        chromaDiff: IntArray?,
        forLiveAutoCapture: Boolean = false,
        uPlane: IntArray? = null,
        vPlane: IntArray? = null
    ): QuadResult {
        val t0 = System.nanoTime()
        val n = w * h
        if (w < 16 || h < 16 || g.size < n) return QuadResult(null, 0.0, false, 0f, 0f, 128f)

        val (sharpness, meanLuma) = computeFrameMetrics(g, w, h)

        // Pre-gate blank / covered-lens / flat uniform frames BEFORE CLAHE amplifies sensor noise
        var minL = 255
        var maxL = 0
        var lumaIdx = 0
        while (lumaIdx < n) {
            val lv = g[lumaIdx]
            if (lv < minL) minL = lv
            if (lv > maxL) maxL = lv
            lumaIdx += 2
        }
        val lumaSpan = maxL - minL
        if (lumaSpan < 28 || (meanLuma < 26f && lumaSpan < 44)) {
            val msBlank = (System.nanoTime() - t0) / 1_000_000.0
            lastDebugInfo = DebugFrameInfo("blankGate", 0, 0f, sharpness, meanLuma, 0f)
            return QuadResult(null, msBlank, false, 0f, sharpness, meanLuma)
        }

        // 1. Gaussian 3x3 smoothing on raw Y luma + separable morphological closing to erase thin ruled lines & ink strokes
        val b = IntArray(n)
        for (y in 0 until h) {
            val ym = max(0, y - 1) * w
            val y0 = y * w
            val yp = min(h - 1, y + 1) * w
            for (x in 0 until w) {
                val xm = max(0, x - 1)
                val xp = min(w - 1, x + 1)
                b[y0 + x] = (
                    g[ym + xm] + 2 * g[ym + x] + g[ym + xp] +
                        2 * g[y0 + xm] + 4 * g[y0 + x] + 2 * g[y0 + xp] +
                        g[yp + xm] + 2 * g[yp + x] + g[yp + xp]
                    ) ushr 4
            }
        }

        val closeRad = max(3, min(w, h) / 48).coerceAtMost(7)
        val closedY = morphCloseGray(b, w, h, closeRad)
        val closedClahe = claheEnhance(closedY, w, h)

        val stride = w + 1
        val closedInteg = LongArray((w + 1) * (h + 1))
        val rawInteg = LongArray((w + 1) * (h + 1))
        val cInteg = if (chromaDiff != null) LongArray((w + 1) * (h + 1)) else null
        val closedGrad = IntArray(n)
        val closedGx = IntArray(n)
        val closedGy = IntArray(n)
        val rawGrad = IntArray(n)
        val closedHist = LongArray(256)
        var closedGradSum = 0L
        var rawGradSum = 0L
        var closedSum = 0L
        val hasUv = uPlane != null && vPlane != null && uPlane.size >= n && vPlane.size >= n
        for (y in 0 until h) {
            val row = y * w
            val iRow = (y + 1) * stride
            val pRow = y * stride
            var cSumRow = 0L
            var rSumRow = 0L
            var chSumRow = 0L
            for (x in 0 until w) {
                val i = row + x
                val cv = closedY[i].coerceIn(0, 255)
                val rv = b[i].coerceIn(0, 255)
                closedHist[cv]++
                closedSum += cv
                cSumRow += cv
                rSumRow += rv
                closedInteg[iRow + x + 1] = closedInteg[pRow + x + 1] + cSumRow
                rawInteg[iRow + x + 1] = rawInteg[pRow + x + 1] + rSumRow
                if (cInteg != null && chromaDiff != null) {
                    chSumRow += chromaDiff[i]
                    cInteg[iRow + x + 1] = cInteg[pRow + x + 1] + chSumRow
                }
                if (x in 1 until w - 1 && y in 1 until h - 1) {
                    // Closed-paper gradient: text strokes & notebook lines are erased, leaving crisp paper boundaries + spine crease
                    val cgx = -closedY[i - w - 1] + closedY[i - w + 1] - 2 * closedY[i - 1] + 2 * closedY[i + 1] - closedY[i + w - 1] + closedY[i + w + 1]
                    val cgy = -closedY[i - w - 1] - 2 * closedY[i - w] - closedY[i - w + 1] + closedY[i + w - 1] + 2 * closedY[i + w] + closedY[i + w + 1]
                    val kgx = -closedClahe[i - w - 1] + closedClahe[i - w + 1] - 2 * closedClahe[i - 1] + 2 * closedClahe[i + 1] - closedClahe[i + w - 1] + closedClahe[i + w + 1]
                    val kgy = -closedClahe[i - w - 1] - 2 * closedClahe[i - w] - closedClahe[i - w + 1] + closedClahe[i + w - 1] + 2 * closedClahe[i + w] + closedClahe[i + w + 1]
                    val gx = if (abs(cgx) + abs(cgy) >= abs(kgx) + abs(kgy)) cgx else (cgx + kgx) shr 1
                    val gy = if (abs(cgx) + abs(cgy) >= abs(kgx) + abs(kgy)) cgy else (cgy + kgy) shr 1
                    var uvMag = 0
                    if (hasUv) {
                        val ugx = abs(uPlane!![i + 1] - uPlane[i - 1]) + abs(vPlane!![i + 1] - vPlane[i - 1])
                        val ugy = abs(uPlane[i + w] - uPlane[i - w]) + abs(vPlane[i + w] - vPlane[i - w])
                        uvMag = (ugx + ugy)
                    }
                    val cmag = ((abs(gx) + abs(gy)) ushr 2) + uvMag
                    closedGx[i] = gx
                    closedGy[i] = gy
                    closedGrad[i] = cmag
                    closedGradSum += cmag

                    val rgx = abs(-b[i - w - 1] + b[i - w + 1] - 2 * b[i - 1] + 2 * b[i + 1] - b[i + w - 1] + b[i + w + 1])
                    val rgy = abs(-b[i - w - 1] - 2 * b[i - w] - b[i - w + 1] + b[i + w - 1] + 2 * b[i + w] + b[i + w + 1])
                    val rmag = ((rgx + rgy) ushr 2) + uvMag
                    rawGrad[i] = rmag
                    rawGradSum += rmag
                }
            }
        }
        val meanClosedGrad = max(4.5, closedGradSum.toDouble() / n)
        val meanClosedLuma = closedSum.toFloat() / max(1, n)

        // Otsu threshold on closedY (paper vs dark table / spine)
        var sumB = 0L
        var wB = 0L
        var maxVar = -1.0
        var otsuThresh = 128
        for (i in 0..255) {
            wB += closedHist[i]
            if (wB == 0L) continue
            val wF = n - wB
            if (wF == 0L) break
            sumB += i.toLong() * closedHist[i]
            val mB = sumB.toDouble() / wB
            val mF = (closedSum - sumB).toDouble() / wF
            val v = wB.toDouble() * wF.toDouble() * (mB - mF) * (mB - mF)
            if (v > maxVar) {
                maxVar = v
                otsuThresh = i
            }
        }

        val rad = max(10, min(w, h) / 5)
        val maskPaperField = BooleanArray(n)
        val maskOtsuClosed = BooleanArray(n)
        val maskAdapClosed = BooleanArray(n)
        val maskChromaClosed = if (chromaDiff != null) BooleanArray(n) else null
        val closedEdgeWall = morphCloseEdgeMask(closedGrad, meanClosedGrad * 1.15, w, h)

        for (y in 0 until h) {
            val y0 = max(0, y - rad)
            val y1 = min(h - 1, y + rad)
            val iy0 = y0 * stride
            val iy1 = (y1 + 1) * stride
            val row = y * w
            for (x in 0 until w) {
                val i = row + x
                val cv = closedY[i]
                val notWall = !closedEdgeWall[i]
                val cd = if (chromaDiff != null && i < chromaDiff.size) chromaDiff[i] else 0
                val chromaNeutral = chromaDiff == null || cd < 42

                // Compute regional closed luma mean
                val x0 = max(0, x - rad)
                val x1 = min(w - 1, x + rad)
                val area = ((y1 - y0 + 1) * (x1 - x0 + 1)).toLong()
                val lSum = closedInteg[iy1 + x1 + 1] - closedInteg[iy0 + x1 + 1] - closedInteg[iy1 + x0] + closedInteg[iy0 + x0]
                val lMean = lSum.toFloat() / area

                // Paper field: neutral chroma + brighter than local shadows / above split threshold (ignores thin dark lines!)
                val paperThr = max(84f, min(otsuThresh.toFloat() - 6f, meanClosedLuma * 0.90f))
                maskPaperField[i] = notWall && chromaNeutral && cv >= paperThr && cv >= lMean * 0.78f
                maskOtsuClosed[i] = notWall && chromaNeutral && cv > max(78, otsuThresh - 8)
                maskAdapClosed[i] = notWall && chromaNeutral && cv > lMean * 0.91f && cv > max(76f, meanClosedLuma * 0.62f)

                if (maskChromaClosed != null && cInteg != null) {
                    val cLocal = (cInteg[iy1 + x1 + 1] - cInteg[iy0 + x1 + 1] - cInteg[iy1 + x0] + cInteg[iy0 + x0]).toFloat() / area
                    maskChromaClosed[i] = notWall && (cd <= cLocal * 0.85f && cd < 36 && cv > meanClosedLuma * 0.68f && cv > 64)
                }
            }
        }

        val evalCtx = QuadEvalCtx(closedY, chromaDiff, uPlane, vPlane, closedGrad, meanClosedGrad, otsuThresh, meanClosedLuma, w, h)
        val candidates = ArrayList<Pair<String, CandidateQuad>>(8)
        val primarySpecs = arrayListOf(
            "paperField" to maskPaperField,
            "otsuClosed" to maskOtsuClosed,
            "adapClosed" to maskAdapClosed
        )
        if (maskChromaClosed != null) primarySpecs.add("chromaClosed" to maskChromaClosed)

        for ((name, mask) in primarySpecs) {
            val cand = extractBestQuadFromClosedMask(mask, evalCtx, strictOnly = forLiveAutoCapture)
            if (cand != null) candidates.add(name to cand)
        }
        // Closed-paper orientation-gated Hough + border exit lines (detects tilted pages, spine gutters, and partial frame-edge sheets)
        val houghCand = extractClosedHoughQuad(closedGrad, closedGx, closedGy, evalCtx, maskPaperField, strictOnly = forLiveAutoCapture)
        if (houghCand != null) {
            candidates.add("closedHough" to houghCand)
        }

        val bestPair = candidates.maxByOrNull { it.second.score }
        val best = bestPair?.second
        val bestSrc = bestPair?.first ?: "none"
        val detectMs = (System.nanoTime() - t0) / 1_000_000.0
        var areaF = 0f
        if (best != null) {
            var aSum = 0f
            for (k in 0..3) {
                val nk = (k + 1) % 4
                aSum += best.quad[k][0] * best.quad[nk][1] - best.quad[nk][0] * best.quad[k][1]
            }
            areaF = abs(aSum) * 0.5f
        }
        lastDebugInfo = DebugFrameInfo(
            bestSource = bestSrc,
            candidateCount = candidates.size,
            confidence = best?.confidence ?: 0f,
            sharpness = sharpness,
            meanLuma = meanLuma,
            areaFrac = areaF
        )

        return QuadResult(
            quad = best?.quad,
            detectMs = detectMs,
            reused = false,
            confidence = best?.confidence ?: 0f,
            sharpness = sharpness,
            meanLuma = meanLuma
        )
    }

    private fun claheEnhance(gray: IntArray, w: Int, h: Int): IntArray {
        val gridX = 4; val gridY = 4
        val tx = max(8, w / gridX); val ty = max(8, h / gridY)
        val luts = Array(gridY) { Array(gridX) { IntArray(256) } }
        for (gy in 0 until gridY) {
            val y0 = gy * ty
            val y1 = if (gy == gridY - 1) h else min(h, (gy + 1) * ty)
            for (gx in 0 until gridX) {
                val x0 = gx * tx
                val x1 = if (gx == gridX - 1) w else min(w, (gx + 1) * tx)
                val hist = IntArray(256)
                var cnt = 0
                for (y in y0 until y1) {
                    val row = y * w
                    for (x in x0 until x1) { hist[gray[row + x].coerceIn(0, 255)]++; cnt++ }
                }
                if (cnt == 0) continue
                val clip = max(2, (cnt * 25) / (256 * 10)) // 2.5 clip limit
                var excess = 0
                for (i in 0..255) {
                    if (hist[i] > clip) { excess += hist[i] - clip; hist[i] = clip }
                }
                val add = excess / 256
                var cdf = 0
                val lut = luts[gy][gx]
                for (i in 0..255) {
                    cdf += hist[i] + add
                    lut[i] = ((cdf * 255L) / max(1, cnt)).toInt().coerceIn(0, 255)
                }
            }
        }
        val out = IntArray(gray.size)
        for (y in 0 until h) {
            val fy = (y + 0.5f) / ty - 0.5f
            val y0 = fy.toInt().coerceIn(0, gridY - 1)
            val y1 = (y0 + 1).coerceIn(0, gridY - 1)
            val wy = (fy - y0).coerceIn(0f, 1f)
            val row = y * w
            for (x in 0 until w) {
                val fx = (x + 0.5f) / tx - 0.5f
                val x0 = fx.toInt().coerceIn(0, gridX - 1)
                val x1 = (x0 + 1).coerceIn(0, gridX - 1)
                val wx = (fx - x0).coerceIn(0f, 1f)
                val v = gray[row + x].coerceIn(0, 255)
                val v00 = luts[y0][x0][v]; val v10 = luts[y0][x1][v]
                val v01 = luts[y1][x0][v]; val v11 = luts[y1][x1][v]
                val top = v00 * (1f - wx) + v10 * wx
                val bot = v01 * (1f - wx) + v11 * wx
                out[row + x] = ((v * 0.35f) + (top * (1f - wy) + bot * wy) * 0.65f).roundToInt().coerceIn(0, 255)
            }
        }
        return out
    }

    private fun morphCloseGray(src: IntArray, w: Int, h: Int, rad: Int): IntArray {
        val n = w * h
        val tmp = IntArray(n)
        val dil = IntArray(n)
        // Dilate horizontal then vertical
        for (y in 0 until h) {
            val row = y * w
            for (x in 0 until w) {
                var mx = 0
                val x0 = max(0, x - rad)
                val x1 = min(w - 1, x + rad)
                for (k in x0..x1) {
                    val v = src[row + k]
                    if (v > mx) mx = v
                }
                tmp[row + x] = mx
            }
        }
        for (y in 0 until h) {
            val y0 = max(0, y - rad)
            val y1 = min(h - 1, y + rad)
            val row = y * w
            for (x in 0 until w) {
                var mx = 0
                for (k in y0..y1) {
                    val v = tmp[k * w + x]
                    if (v > mx) mx = v
                }
                dil[row + x] = mx
            }
        }
        // Erode horizontal then vertical
        for (y in 0 until h) {
            val row = y * w
            for (x in 0 until w) {
                var mn = 255
                val x0 = max(0, x - rad)
                val x1 = min(w - 1, x + rad)
                for (k in x0..x1) {
                    val v = dil[row + k]
                    if (v < mn) mn = v
                }
                tmp[row + x] = mn
            }
        }
        val out = IntArray(n)
        for (y in 0 until h) {
            val y0 = max(0, y - rad)
            val y1 = min(h - 1, y + rad)
            val row = y * w
            for (x in 0 until w) {
                var mn = 255
                for (k in y0..y1) {
                    val v = tmp[k * w + x]
                    if (v < mn) mn = v
                }
                out[row + x] = mn
            }
        }
        return out
    }

    private data class QuadEvalCtx(
        val closedY: IntArray,
        val chromaDiff: IntArray?,
        val uPlane: IntArray?,
        val vPlane: IntArray?,
        val closedGrad: IntArray,
        val meanGrad: Double,
        val otsuThresh: Int,
        val meanClosedLuma: Float,
        val w: Int,
        val h: Int
    )

    private fun evaluateCandidateQuad(
        ptsPx: Array<FloatArray>,
        ctx: QuadEvalCtx,
        strictOnly: Boolean
    ): CandidateQuad? {
        val w = ctx.w
        val h = ctx.h
        val n = w * h
        val ordered = orderQuadClockwise(ptsPx)

        // Compute true centroid FIRST before inward normal checks
        var cxPx = 0.0
        var cyPx = 0.0
        for (i in 0..3) {
            cxPx += ordered[i][0]
            cyPx += ordered[i][1]
        }
        cxPx *= 0.25
        cyPx *= 0.25

        val minSide = 0.13 * min(w, h)
        var polyArea = 0.0
        var signCheck = 0
        val edgeLens = DoubleArray(4)
        for (i in 0..3) {
            val pPrev = ordered[(i + 3) % 4]
            val p0 = ordered[i]
            val p1 = ordered[(i + 1) % 4]
            val p2 = ordered[(i + 2) % 4]
            val edgeLen = hypot((p1[0] - p0[0]).toDouble(), (p1[1] - p0[1]).toDouble())
            edgeLens[i] = edgeLen
            if (edgeLen < minSide) return null
            polyArea += p0[0].toDouble() * p1[1] - p1[0].toDouble() * p0[1]
            val z = (p1[0] - p0[0]).toDouble() * (p2[1] - p1[1]) - (p1[1] - p0[1]).toDouble() * (p2[0] - p1[0])
            if (z < 0) signCheck-- else if (z > 0) signCheck++
            val v1x = (pPrev[0] - p0[0]).toDouble(); val v1y = (pPrev[1] - p0[1]).toDouble()
            val v2x = (p1[0] - p0[0]).toDouble(); val v2y = (p1[1] - p0[1]).toDouble()
            val denom = max(1e-6, hypot(v1x, v1y) * hypot(v2x, v2y))
            val deg = Math.toDegrees(acos(((v1x * v2x + v1y * v2y) / denom).coerceIn(-1.0, 1.0)))
            if (deg < 44.0 || deg > 136.0) return null
        }
        if (abs(signCheck) < 4) return null

        val areaFrac = (abs(polyArea) * 0.5 / n).toFloat()
        if (areaFrac < 0.15f || areaFrac > 0.998f) return null

        val topBotRatio = max(edgeLens[0], edgeLens[2]) / max(1.0, min(edgeLens[0], edgeLens[2]))
        val leftRightRatio = max(edgeLens[1], edgeLens[3]) / max(1.0, min(edgeLens[1], edgeLens[3]))
        val wAvg = (edgeLens[0] + edgeLens[2]) * 0.5
        val hAvg = (edgeLens[1] + edgeLens[3]) * 0.5
        val docAspect = max(wAvg, hAvg) / max(1.0, min(wAvg, hAvg))
        if (topBotRatio > 2.0 || leftRightRatio > 2.0 || docAspect > 2.7) return null

        // Sample interior 7x7 bilinear grid on closedY + U/V uniformity (blocks photos, t-shirts, collages, skin)
        val innerClosed = IntArray(49)
        val innerChroma = IntArray(49)
        val innerU = IntArray(49)
        val innerV = IntArray(49)
        var kIdx = 0
        for (iy in 0 until 7) {
            val v = 0.10f + iy * (0.80f / 6f)
            val omv = 1f - v
            for (ix in 0 until 7) {
                val u = 0.10f + ix * (0.80f / 6f)
                val omu = 1f - u
                val sx = (omu * omv * ordered[0][0] + u * omv * ordered[1][0] + u * v * ordered[2][0] + omu * v * ordered[3][0]).roundToInt().coerceIn(0, w - 1)
                val sy = (omu * omv * ordered[0][1] + u * omv * ordered[1][1] + u * v * ordered[2][1] + omu * v * ordered[3][1]).roundToInt().coerceIn(0, h - 1)
                val pi = sy * w + sx
                innerClosed[kIdx] = ctx.closedY[pi]
                innerChroma[kIdx] = ctx.chromaDiff?.getOrNull(pi) ?: 0
                innerU[kIdx] = ctx.uPlane?.getOrNull(pi) ?: 128
                innerV[kIdx] = ctx.vPlane?.getOrNull(pi) ?: 128
                kIdx++
            }
        }
        val sortedClosed = innerClosed.sortedArray()
        val refPaperLuma = sortedClosed[34] // ~70th percentile interior closed luma
        val medClosedLuma = sortedClosed[24]
        if (refPaperLuma < 74) return null

        val medU = innerU.sortedArray()[24]
        val medV = innerV.sortedArray()[24]
        var inPaperCnt = 0
        var inDarkCnt = 0
        var lumaOutlierCnt = 0
        var colorShiftSum = 0.0
        var chromaSum = 0.0
        val paperFloor = max(68f, refPaperLuma * 0.72f)
        val darkCeil = max(62f, refPaperLuma * 0.56f)
        for (m in 0 until 49) {
            val l = innerClosed[m]
            val c = innerChroma[m]
            chromaSum += c
            val uvDev = abs(innerU[m] - medU) + abs(innerV[m] - medV)
            colorShiftSum += uvDev
            if (abs(l - medClosedLuma) > 42) lumaOutlierCnt++
            if (l >= paperFloor && c < 44 && uvDev < 24) inPaperCnt++
            if (l < darkCeil) inDarkCnt++
        }
        val inPaperFrac = inPaperCnt / 49.0
        val inDarkFrac = inDarkCnt / 49.0
        val meanUvDev = colorShiftSum / 49.0
        val meanChromaIn = chromaSum / 49.0
        // Reject non-document natural photos, skin/faces, colorful clothes, and multi-tile photo galleries
        if (inPaperFrac < 0.62 || inDarkFrac > 0.20 || lumaOutlierCnt > 14 || meanUvDev > 11.5 || meanChromaIn > 32.0) return null

        // Check each of the 4 sides: interior boundary polarity + ridge support vs valid flush frame-exit border
        var interiorEdges = 0
        var strongInteriorEdges = 0
        var interiorWhiteBothSides = 0
        var flushExitEdges = 0
        var edgeQualitySum = 0.0
        val borderMarginX = 0.040f * w
        val borderMarginY = 0.040f * h
        val hasUv = ctx.uPlane != null && ctx.vPlane != null

        for (i in 0..3) {
            val p0 = ordered[i]
            val p1 = ordered[(i + 1) % 4]
            val flushL = p0[0] <= borderMarginX && p1[0] <= borderMarginX
            val flushR = p0[0] >= w - borderMarginX && p1[0] >= w - borderMarginX
            val flushT = p0[1] <= borderMarginY && p1[1] <= borderMarginY
            val flushB = p0[1] >= h - borderMarginY && p1[1] >= h - borderMarginY
            val isFlush = flushL || flushR || flushT || flushB

            var edx = -(p1[1] - p0[1]).toDouble()
            var edy = (p1[0] - p0[0]).toDouble()
            val elen = max(1.0, hypot(edx, edy))
            edx /= elen; edy /= elen
            val mxMid = (p0[0] + p1[0]) * 0.5
            val myMid = (p0[1] + p1[1]) * 0.5
            if (edx * (cxPx - mxMid) + edy * (cyPx - myMid) < 0.0) {
                edx = -edx; edy = -edy
            }

            // Verify thin 6% inset strip inside edge is mostly neutral paper (prevents swallowing laptop/top desk bar)
            var stripDark = 0
            for (tIdx in 1..5) {
                val tf = tIdx / 6.0
                val sx = p0[0] + (p1[0] - p0[0]) * tf + edx * min(w, h) * 0.04
                val sy = p0[1] + (p1[1] - p0[1]) * tf + edy * min(w, h) * 0.04
                val px = sx.roundToInt().coerceIn(0, w - 1)
                val py = sy.roundToInt().coerceIn(0, h - 1)
                if (ctx.closedY[py * w + px] < darkCeil) stripDark++
            }
            if (stripDark >= 2) return null

            if (isFlush) {
                var flushPaper = 0
                for (tIdx in 1..5) {
                    val tf = tIdx / 6.0
                    val sx = (p0[0] + (p1[0] - p0[0]) * tf + edx * 4.0).roundToInt().coerceIn(0, w - 1)
                    val sy = (p0[1] + (p1[1] - p0[1]) * tf + edy * 4.0).roundToInt().coerceIn(0, h - 1)
                    if (ctx.closedY[sy * w + sx] >= paperFloor) flushPaper++
                }
                if (flushPaper < 3) return null
                flushExitEdges++
                edgeQualitySum += 0.92
            } else {
                interiorEdges++
                val edgeGrad = sampleEdgeSupport(p0, p1, ctx.closedGrad, w, h) / max(4.5, ctx.meanGrad)
                var stepSum = 0.0
                var nearMinDropSum = 0.0
                var chromaStepSum = 0.0
                var whiteOutHits = 0
                for (tIdx in 1..5) {
                    val tf = tIdx / 6.0
                    val sx = p0[0] + (p1[0] - p0[0]) * tf
                    val sy = p0[1] + (p1[1] - p0[1]) * tf
                    val inX = (sx + edx * 6.0).roundToInt().coerceIn(0, w - 1)
                    val inY = (sy + edy * 6.0).roundToInt().coerceIn(0, h - 1)
                    val out1X = (sx - edx * 5.0).roundToInt().coerceIn(0, w - 1)
                    val out1Y = (sy - edy * 5.0).roundToInt().coerceIn(0, h - 1)
                    val out2X = (sx - edx * 12.0).roundToInt().coerceIn(0, w - 1)
                    val out2Y = (sy - edy * 12.0).roundToInt().coerceIn(0, h - 1)
                    val iIn = inY * w + inX
                    val iOut1 = out1Y * w + out1X
                    val iOut2 = out2Y * w + out2X
                    val lIn = ctx.closedY[iIn]
                    val lOut1 = ctx.closedY[iOut1]
                    val lOut2 = ctx.closedY[iOut2]
                    val lOutMin = min(lOut1, lOut2)
                    stepSum += (lIn - lOut2)
                    nearMinDropSum += (lIn - lOutMin)
                    if (lIn >= paperFloor && lOut2 >= paperFloor && abs(lIn - lOut2) < 11) {
                        whiteOutHits++
                    }
                    if (hasUv) {
                        val duv = abs(ctx.uPlane!![iIn] - ctx.uPlane[iOut2]) + abs(ctx.vPlane!![iIn] - ctx.vPlane[iOut2])
                        chromaStepSum += duv
                    }
                }
                val avgStep = stepSum / 5.0
                val avgNearDrop = nearMinDropSum / 5.0
                val avgChromaStep = chromaStepSum / 5.0
                val hasClearOutside = avgStep >= 9.0 || avgChromaStep >= 12.0 || (avgNearDrop >= 8.5 && edgeGrad >= 0.72)
                if (hasClearOutside) {
                    strongInteriorEdges++
                    edgeQualitySum += max(min(1.5, edgeGrad * 0.75), min(1.5, max(avgStep, avgNearDrop) / 22.0))
                } else {
                    if (whiteOutHits >= 4 && edgeGrad < 0.75) {
                        interiorWhiteBothSides++
                    }
                    edgeQualitySum += max(0.15, min(0.75, edgeGrad * 0.55))
                }
            }
        }

        // Reject sub-boxes inside uniform ruled paper (e.g., clipping at an interior code block or ruled line)
        if (interiorEdges > 0) {
            if (strongInteriorEdges == 0) return null
            if (interiorWhiteBothSides >= 2 && areaFrac < 0.78f) return null
            if (strictOnly && interiorEdges >= 3 && strongInteriorEdges < interiorEdges - 1) return null
        } else if (flushExitEdges == 4 && inPaperFrac < 0.68) {
            return null
        }

        val cxN = (cxPx / w).toFloat()
        val cyN = (cyPx / h).toFloat()
        val centerDist = hypot(cxN - 0.5, cyN - 0.5)
        val centerFactor = (1.14 - centerDist * 0.55).coerceIn(0.72, 1.14)
        val purityScore = inPaperFrac * (1.0 - min(0.65, inDarkFrac * 2.2))
        val boundaryRatio = (strongInteriorEdges + flushExitEdges) / 4.0
        val avgEdgeQual = (edgeQualitySum / 4.0).coerceIn(0.25, 1.45)

        val score = areaFrac * purityScore * (0.45 + 0.55 * boundaryRatio) * (0.55 + 0.45 * avgEdgeQual) * centerFactor *
            (if (interiorWhiteBothSides == 0) 1.08 else 0.76)
        val conf = ((purityScore * 0.36) + (boundaryRatio * 0.32) + (min(1.0, avgEdgeQual / 1.1) * 0.18) + (min(1.0, areaFrac * 1.45) * 0.14)).toFloat().coerceIn(0f, 0.99f)

        val normQuad = Array(4) { idx ->
            floatArrayOf(
                (ordered[idx][0] / w).coerceIn(0f, 1f),
                (ordered[idx][1] / h).coerceIn(0f, 1f)
            )
        }
        return CandidateQuad(normQuad, score, conf)
    }

    private fun extractBestQuadFromClosedMask(
        mask: BooleanArray,
        ctx: QuadEvalCtx,
        strictOnly: Boolean
    ): CandidateQuad? {
        val w = ctx.w
        val h = ctx.h
        val n = w * h
        val lab = ByteArray(n)
        val stack = IntArray(n)
        var best: CandidateQuad? = null

        for (start in 0 until n) {
            if (!mask[start] || lab[start].toInt() != 0) continue
            var sp = 0
            var area = 0
            stack[sp++] = start
            lab[start] = 1
            val borderPts = ArrayList<FloatArray>(320)
            val interiorEdgePts = ArrayList<FloatArray>(320)
            while (sp > 0) {
                val p = stack[--sp]
                val x = p % w
                val y = p / w
                area++
                val lOn = x > 0 && mask[p - 1]
                val rOn = x < w - 1 && mask[p + 1]
                val uOn = y > 0 && mask[p - w]
                val dOn = y < h - 1 && mask[p + w]
                if (!lOn || !rOn || !uOn || !dOn) {
                    if (borderPts.size < 1100) borderPts.add(floatArrayOf(x.toFloat(), y.toFloat()))
                    val nearImageEdge = x <= 2 || x >= w - 3 || y <= 2 || y >= h - 3
                    if (!nearImageEdge && interiorEdgePts.size < 900) {
                        interiorEdgePts.add(floatArrayOf(x.toFloat(), y.toFloat()))
                    }
                }
                if (lOn && lab[p - 1].toInt() == 0) { lab[p - 1] = 1; stack[sp++] = p - 1 }
                if (rOn && lab[p + 1].toInt() == 0) { lab[p + 1] = 1; stack[sp++] = p + 1 }
                if (uOn && lab[p - w].toInt() == 0) { lab[p - w] = 1; stack[sp++] = p - w }
                if (dOn && lab[p + w].toInt() == 0) { lab[p + w] = 1; stack[sp++] = p + w }
            }
            if (area < n * 0.11 || area > n * 0.998 || borderPts.size < 12) continue

            val hull = convexHull(borderPts)
            if (hull.size < 4) continue
            val quadRaw = reducePolygonTo4(hull) ?: continue
            evaluateCandidateQuad(quadRaw, ctx, strictOnly)?.let { cand ->
                if (best == null || cand.score > best!!.score) best = cand
            }
            if (interiorEdgePts.size >= 16) {
                val quadRefined = refineQuadEdges(quadRaw, interiorEdgePts, ctx.closedGrad, w, h)
                evaluateCandidateQuad(quadRefined, ctx, strictOnly)?.let { cand ->
                    if (best == null || cand.score > best!!.score) best = cand
                }
            }
        }
        return best
    }

    private fun extractClosedHoughQuad(
        grad: IntArray,
        gxArr: IntArray,
        gyArr: IntArray,
        ctx: QuadEvalCtx,
        maskPaperField: BooleanArray,
        strictOnly: Boolean
    ): CandidateQuad? {
        val w = ctx.w
        val h = ctx.h
        if (w < 24 || h < 24) return null
        val diag = hypot(w.toDouble(), h.toDouble()).roundToInt() + 2
        val thresh = max(6, (ctx.meanGrad * 0.90).roundToInt())

        val numTheta = 45
        val thetas = DoubleArray(numTheta) { -88.0 + it * 4.0 }
        val cosT = DoubleArray(numTheta) { kotlin.math.cos(Math.toRadians(thetas[it])) }
        val sinT = DoubleArray(numTheta) { kotlin.math.sin(Math.toRadians(thetas[it])) }

        val rhoBins = diag * 2 + 1
        val acc = Array(numTheta) { DoubleArray(rhoBins) }

        val stepY = if (h > 190) 2 else 1
        val stepX = if (w > 190) 2 else 1
        for (y in 2 until h - 2 step stepY) {
            val row = y * w
            for (x in 2 until w - 2 step stepX) {
                val i = row + x
                val g = grad[i]
                if (g < thresh) continue
                val agx = abs(gxArr[i])
                val agy = abs(gyArr[i])
                val isRidge = if (agx >= agy) (g >= grad[i - 1] && g >= grad[i + 1]) else (g >= grad[i - w] && g >= grad[i + w])
                if (!isRidge) continue
                var deg = Math.toDegrees(atan2(gyArr[i].toDouble(), gxArr[i].toDouble()))
                if (deg < -90.0) deg += 180.0
                if (deg >= 90.0) deg -= 180.0
                val centerBin = (((deg + 88.0) / 4.0).roundToInt()).coerceIn(0, numTheta - 1)
                val wg = min(g.toDouble(), ctx.meanGrad * 5.0)
                for (dBin in -2..2) {
                    val ti = (centerBin + dBin + numTheta) % numTheta
                    val wTheta = if (dBin == 0) 1.0 else if (abs(dBin) == 1) 0.7 else 0.35
                    val rho = (x * cosT[ti] + y * sinT[ti]).roundToInt() + diag
                    if (rho in 0 until rhoBins) acc[ti][rho] += wg * wTheta
                }
            }
        }

        data class HLine(val deg: Double, val cosT: Double, val sinT: Double, val rho: Double, val votes: Double)
        val minRhoSep = max(10.0, min(w, h) * 0.10)
        val peaks = ArrayList<HLine>(18)
        for (ti in 0 until numTheta) {
            val bins = acc[ti]
            for (ri in 2 until rhoBins - 2) {
                val v = bins[ri] + 0.45 * bins[ri - 1] + 0.45 * bins[ri + 1]
                if (v < ctx.meanGrad * min(w, h) * 0.12) continue
                val tPrev = (ti - 1 + numTheta) % numTheta
                val tNext = (ti + 1) % numTheta
                if (bins[ri] < bins[ri - 1] || bins[ri] < bins[ri + 1] ||
                    bins[ri] < acc[tPrev][ri] || bins[ri] < acc[tNext][ri]
                ) continue
                val rho = (ri - diag).toDouble()
                var merged = false
                for (pIdx in peaks.indices) {
                    val ep = peaks[pIdx]
                    val dAng = min(abs(ep.deg - thetas[ti]), 180.0 - abs(ep.deg - thetas[ti]))
                    if (dAng < 12.0 && abs(ep.rho - rho) < minRhoSep) {
                        if (v > ep.votes) peaks[pIdx] = HLine(thetas[ti], cosT[ti], sinT[ti], rho, v)
                        merged = true
                        break
                    }
                }
                if (!merged) peaks.add(HLine(thetas[ti], cosT[ti], sinT[ti], rho, v))
            }
        }
        val topPeaks = peaks.sortedByDescending { it.votes }.take(12).toMutableList()

        // Add frame-boundary exit lines when neutral bright paper reaches that frame wall
        fun borderPaperFrac(side: Int): Double {
            var hits = 0; val total = 24
            for (k in 1..total) {
                val frac = k / (total + 1.0)
                val x = when (side) { 0 -> 3; 1 -> w - 4; else -> (frac * (w - 1)).roundToInt() }
                val y = when (side) { 2 -> 3; 3 -> h - 4; else -> (frac * (h - 1)).roundToInt() }
                val i = y.coerceIn(0, h - 1) * w + x.coerceIn(0, w - 1)
                if (maskPaperField[i] || ctx.closedY[i] >= max(72f, ctx.meanClosedLuma * 0.90f)) hits++
            }
            return hits.toDouble() / total
        }
        val synthVotes = ctx.meanGrad * max(w, h) * 0.35
        if (borderPaperFrac(0) >= 0.38) topPeaks.add(HLine(0.0, 1.0, 0.0, 2.0, synthVotes))
        if (borderPaperFrac(1) >= 0.38) topPeaks.add(HLine(0.0, 1.0, 0.0, (w - 3).toDouble(), synthVotes))
        if (borderPaperFrac(2) >= 0.38) topPeaks.add(HLine(90.0, 0.0, 1.0, 2.0, synthVotes))
        if (borderPaperFrac(3) >= 0.38) topPeaks.add(HLine(90.0, 0.0, 1.0, (h - 3).toDouble(), synthVotes))

        fun intersectLines(a: HLine, b: HLine): FloatArray? {
            val det = a.cosT * b.sinT - b.cosT * a.sinT
            if (abs(det) < 0.34) return null
            val ix = ((b.sinT * a.rho - a.sinT * b.rho) / det).toFloat()
            val iy = ((a.cosT * b.rho - b.cosT * a.rho) / det).toFloat()
            if (ix < -w * 0.08f || ix > w * 1.08f || iy < -h * 0.08f || iy > h * 1.08f) return null
            return floatArrayOf(ix.coerceIn(0f, w.toFloat()), iy.coerceIn(0f, h.toFloat()))
        }

        var bestCand: CandidateQuad? = null
        val sepMin = min(w, h) * 0.16
        for (i1 in topPeaks.indices) {
            val a1 = topPeaks[i1]
            for (i2 in i1 + 1 until topPeaks.size) {
                val a2 = topPeaks[i2]
                val dAngA = min(abs(a1.deg - a2.deg), 180.0 - abs(a1.deg - a2.deg))
                if (dAngA > 26.0 || abs(a1.rho - a2.rho) < sepMin) continue
                for (j1 in topPeaks.indices) {
                    if (j1 == i1 || j1 == i2) continue
                    val b1 = topPeaks[j1]
                    val orth1 = min(abs(a1.deg - b1.deg), 180.0 - abs(a1.deg - b1.deg))
                    if (abs(orth1 - 90.0) > 28.0) continue
                    for (j2 in j1 + 1 until topPeaks.size) {
                        if (j2 == i1 || j2 == i2) continue
                        val b2 = topPeaks[j2]
                        val dAngB = min(abs(b1.deg - b2.deg), 180.0 - abs(b1.deg - b2.deg))
                        if (dAngB > 26.0 || abs(b1.rho - b2.rho) < sepMin) continue
                        val p11 = intersectLines(a1, b1) ?: continue
                        val p12 = intersectLines(a1, b2) ?: continue
                        val p22 = intersectLines(a2, b2) ?: continue
                        val p21 = intersectLines(a2, b1) ?: continue
                        val cand = evaluateCandidateQuad(arrayOf(p11, p12, p22, p21), ctx, strictOnly)
                        if (cand != null && (bestCand == null || cand.score > bestCand!!.score)) {
                            bestCand = cand
                        }
                    }
                }
            }
        }
        return bestCand
    }

    private fun morphCloseEdgeMask(grad: IntArray, meanGrad: Double, w: Int, h: Int): BooleanArray {
        val n = w * h
        val raw = BooleanArray(n)
        val wallThresh = max(18, (meanGrad * 2.4).roundToInt())
        for (y in 1 until h - 1) {
            val r = y * w
            for (x in 1 until w - 1) {
                val i = r + x
                val g = grad[i]
                if (g >= wallThresh) {
                    val isRidge = (g >= grad[i - 1] && g >= grad[i + 1]) || (g >= grad[i - w] && g >= grad[i + w])
                    if (isRidge) raw[i] = true
                }
            }
        }
        // Dilate 3x3 then erode 3x3 (closing gaps along faint edges)
        val dil = BooleanArray(n)
        for (y in 1 until h - 1) {
            val r = y * w
            for (x in 1 until w - 1) {
                val i = r + x
                if (raw[i] || raw[i - 1] || raw[i + 1] || raw[i - w] || raw[i + w]) dil[i] = true
            }
        }
        return dil
    }

    private fun buildTextDensityMask(grad: IntArray, meanGrad: Double, w: Int, h: Int): BooleanArray {
        val n = w * h
        val stride = w + 1
        val pref = IntArray((w + 1) * (h + 1))
        val strokeThr = max(16, (meanGrad * 1.4).roundToInt())
        for (y in 0 until h) {
            val r = y * w; val ir = (y + 1) * stride; val pr = y * stride
            var rs = 0
            for (x in 0 until w) {
                if (grad[r + x] >= strokeThr) rs++
                pref[ir + x + 1] = pref[pr + x + 1] + rs
            }
        }
        val rx = max(5, w / 22); val ry = max(3, h / 32)
        val out = BooleanArray(n)
        for (y in 0 until h) {
            val y0 = max(0, y - ry); val y1 = min(h - 1, y + ry)
            val iy0 = y0 * stride; val iy1 = (y1 + 1) * stride
            val row = y * w
            for (x in 0 until w) {
                val x0 = max(0, x - rx); val x1 = min(w - 1, x + rx)
                val area = max(1, (y1 - y0 + 1) * (x1 - x0 + 1))
                val cnt = pref[iy1 + x1 + 1] - pref[iy0 + x1 + 1] - pref[iy1 + x0] + pref[iy0 + x0]
                if (cnt * 100 >= area * 12) out[row + x] = true
            }
        }
        return out
    }

    private fun extractBestQuadFromMask(
        mask: BooleanArray,
        grad: IntArray,
        rawLuma: IntArray,
        meanGrad: Double,
        w: Int,
        h: Int,
        n: Int,
        biasLight: Boolean,
        strictOnly: Boolean = false
    ): CandidateQuad? {
        val lab = ByteArray(n)
        val stack = IntArray(n)
        val minSide = 0.14 * min(w, h)
        var best: CandidateQuad? = null

        for (start in 0 until n) {
            if (!mask[start] || lab[start].toInt() != 0) continue

            var sp = 0
            var area = 0
            stack[sp++] = start
            lab[start] = 1
            val borderPts = ArrayList<FloatArray>(256)

            while (sp > 0) {
                val p = stack[--sp]
                val x = p % w
                val y = p / w
                area++

                val lOn = x > 0 && mask[p - 1]
                val rOn = x < w - 1 && mask[p + 1]
                val uOn = y > 0 && mask[p - w]
                val dOn = y < h - 1 && mask[p + w]
                if (!lOn || !rOn || !uOn || !dOn) {
                    if (borderPts.size < 900) borderPts.add(floatArrayOf(x.toFloat(), y.toFloat()))
                }
                if (lOn && lab[p - 1].toInt() == 0) { lab[p - 1] = 1; stack[sp++] = p - 1 }
                if (rOn && lab[p + 1].toInt() == 0) { lab[p + 1] = 1; stack[sp++] = p + 1 }
                if (uOn && lab[p - w].toInt() == 0) { lab[p - w] = 1; stack[sp++] = p - w }
                if (dOn && lab[p + w].toInt() == 0) { lab[p + w] = 1; stack[sp++] = p + w }
            }

            if (area < n * 0.07 || area > n * 0.94 || borderPts.size < 12) continue

            // Convex hull -> Visvalingam-Whyatt collapse to 4 vertices -> edge-line TLS refinement
            val hull = convexHull(borderPts)
            if (hull.size < 4) continue
            val quadPx = reducePolygonTo4(hull) ?: continue
            val refinedPx = refineQuadEdges(quadPx, borderPts, grad, w, h)
            val ordered = orderQuadClockwise(refinedPx)

            // Geometric validation
            var edgeTouch = 0
            var shortEdge = false
            var polyArea = 0.0
            var signCheck = 0
            var badAngle = false
            var edgeSupportSum = 0.0
            var cx = 0.0
            var cy = 0.0

            val edgeLens = DoubleArray(4)
            var minEdgeSupport = Double.MAX_VALUE
            var posContrastEdges = 0
            var negContrastEdges = 0
            var edgeStepSum = 0.0
            val cxApprox = cx * 0.25
            val cyApprox = cy * 0.25
            for (i in 0..3) {
                val pPrev = ordered[(i + 3) % 4]
                val p0 = ordered[i]
                val p1 = ordered[(i + 1) % 4]
                val p2 = ordered[(i + 2) % 4]
                cx += p0[0]
                cy += p0[1]

                if (p0[0] < 0.020f * w || p0[0] > 0.980f * w || p0[1] < 0.020f * h || p0[1] > 0.980f * h) {
                    edgeTouch++
                }
                val edgeLen = hypot((p1[0] - p0[0]).toDouble(), (p1[1] - p0[1]).toDouble())
                edgeLens[i] = edgeLen
                if (edgeLen < minSide) shortEdge = true

                polyArea += p0[0].toDouble() * p1[1] - p1[0].toDouble() * p0[1]
                val z = (p1[0] - p0[0]).toDouble() * (p2[1] - p1[1]) - (p1[1] - p0[1]).toDouble() * (p2[0] - p1[0])
                if (z < 0) signCheck-- else if (z > 0) signCheck++

                // Interior corner angle check
                val v1x = (pPrev[0] - p0[0]).toDouble(); val v1y = (pPrev[1] - p0[1]).toDouble()
                val v2x = (p1[0] - p0[0]).toDouble(); val v2y = (p1[1] - p0[1]).toDouble()
                val denom = max(1e-6, hypot(v1x, v1y) * hypot(v2x, v2y))
                val cosT = ((v1x * v2x + v1y * v2y) / denom).coerceIn(-1.0, 1.0)
                val deg = Math.toDegrees(acos(cosT))
                if (deg < 50.0 || deg > 130.0) badAngle = true

                // Sample Sobel gradient support along edge
                val es = sampleEdgeSupport(p0, p1, grad, w, h)
                minEdgeSupport = min(minEdgeSupport, es)
                edgeSupportSum += es

                // Directional edge step (rawLuma in vs out along inward normal at 3 samples)
                var edx = -(p1[1] - p0[1]).toDouble()
                var edy = (p1[0] - p0[0]).toDouble()
                val elen = max(1.0, hypot(edx, edy))
                edx /= elen; edy /= elen
                val mxMid = (p0[0] + p1[0]) * 0.5
                val myMid = (p0[1] + p1[1]) * 0.5
                if (edx * (cxApprox - mxMid) + edy * (cyApprox - myMid) < 0.0) {
                    edx = -edx; edy = -edy
                }
                var stepAcc = 0.0
                for (tIdx in 1..3) {
                    val tf = tIdx * 0.25
                    val sx = p0[0] + (p1[0] - p0[0]) * tf
                    val sy = p0[1] + (p1[1] - p0[1]) * tf
                    val inX = (sx + edx * 4.5).roundToInt().coerceIn(0, w - 1)
                    val inY = (sy + edy * 4.5).roundToInt().coerceIn(0, h - 1)
                    val outX = (sx - edx * 4.5).roundToInt().coerceIn(0, w - 1)
                    val outY = (sy - edy * 4.5).roundToInt().coerceIn(0, h - 1)
                    stepAcc += (rawLuma[inY * w + inX] - rawLuma[outY * w + outX])
                }
                val edgeStep = stepAcc / 3.0
                if (edgeStep >= 5.0) posContrastEdges++ else if (edgeStep <= -5.0) negContrastEdges++
                edgeStepSum += abs(edgeStep)
            }
            val sameSignEdges = max(posContrastEdges, negContrastEdges)
            val avgEdgeStep = edgeStepSum / 4.0
            val topBotRatio = max(edgeLens[0], edgeLens[2]) / max(1.0, min(edgeLens[0], edgeLens[2]))
            val leftRightRatio = max(edgeLens[1], edgeLens[3]) / max(1.0, min(edgeLens[1], edgeLens[3]))
            val wAvg = (edgeLens[0] + edgeLens[2]) * 0.5
            val hAvg = (edgeLens[1] + edgeLens[3]) * 0.5
            val docAspect = max(wAvg, hAvg) / max(1.0, min(wAvg, hAvg))
            val minEdgeRatio = minEdgeSupport / max(8.0, meanGrad)
            val frac = area.toDouble() / n
            val avgEdgeGrad = (edgeSupportSum / 4.0) / max(8.0, meanGrad)
            val strongPlanarContrast = sameSignEdges >= 3 && avgEdgeStep >= 9.0
            val closeupValid = biasLight && frac >= 0.72 && (sameSignEdges >= 2 || avgEdgeGrad >= 0.65)
            val reqMinEdge = if (strongPlanarContrast || closeupValid) 0.24 else (if (strictOnly) 0.42 else 0.34)
            if ((edgeTouch >= 3 && !closeupValid) || shortEdge || abs(signCheck) < 4 || badAngle ||
                topBotRatio > 1.95 || leftRightRatio > 1.95 || docAspect > 2.45 || minEdgeRatio < reqMinEdge ||
                (strictOnly && sameSignEdges < 3 && avgEdgeStep < 8.0 && !closeupValid)
            ) continue
            polyArea = abs(polyArea) * 0.5
            val fill = area.toDouble() / max(1.0, polyArea)
            if (strictOnly && edgeTouch >= 2 && frac > 0.85 && !strongPlanarContrast && !closeupValid) continue
            if (!biasLight && strictOnly && (edgeTouch >= 2 || (minEdgeRatio < 0.52 && !strongPlanarContrast) || frac > 0.72)) continue
            val minFill = if (strictOnly) 0.74 else 0.70
            if (frac > 0.94 || fill < minFill || fill > 1.26) continue

            if (strictOnly && avgEdgeGrad < 0.72 && !strongPlanarContrast && !closeupValid) continue
            val edgeFactor = max(avgEdgeGrad / 1.7, avgEdgeStep / 24.0).coerceIn(0.45, 1.48)
            cx /= (4.0 * w)
            cy /= (4.0 * h)
            val centerDist = hypot(cx - 0.5, cy - 0.5)
            val centerFactor = (1.15 - centerDist * 0.7).coerceIn(0.65, 1.15)
            val lightBonus = if (biasLight) 1.16 else 0.76
            val fillSym = 1.0 - min(0.45, abs(1.0 - fill))

            // Skip non-document masks / cluttered objects: non-white/dark small blobs with low step
            val isRealPaper = sameSignEdges >= 3 && avgEdgeStep >= 8.5
            if (!isRealPaper && !closeupValid && frac < 0.45) continue
            val score = frac * fillSym * edgeFactor * centerFactor * lightBonus * (if (sameSignEdges >= 3) 1.08 else 0.82)
            val gradOrStep = max(min(1.0, avgEdgeGrad / 1.6), min(1.0, avgEdgeStep / 22.0))
            val conf = ((fillSym * 0.38) + (gradOrStep * 0.30) + (min(1.0, minEdgeRatio / 0.95) * 0.14) + (min(1.0, frac * 2.1) * 0.18)).toFloat().coerceIn(0f, 1f)
            if (best == null || score > best.score) {
                val normQuad = Array(4) { idx ->
                    floatArrayOf(
                        (ordered[idx][0] / w).coerceIn(0f, 1f),
                        (ordered[idx][1] / h).coerceIn(0f, 1f)
                    )
                }
                best = CandidateQuad(normQuad, score, conf)
            }
        }
        return best
    }

    private fun convexHull(pts: List<FloatArray>): MutableList<FloatArray> {
        val sorted = pts.sortedWith { a, b ->
            val dx = a[0].compareTo(b[0])
            if (dx != 0) dx else a[1].compareTo(b[1])
        }
        if (sorted.size <= 3) return sorted.toMutableList()
        fun cross(o: FloatArray, a: FloatArray, b: FloatArray): Double =
            (a[0] - o[0]).toDouble() * (b[1] - o[1]) - (a[1] - o[1]).toDouble() * (b[0] - o[0])

        val lower = ArrayList<FloatArray>()
        for (p in sorted) {
            while (lower.size >= 2 && cross(lower[lower.size - 2], lower[lower.size - 1], p) <= 0.0) {
                lower.removeAt(lower.size - 1)
            }
            lower.add(p)
        }
        val upper = ArrayList<FloatArray>()
        for (i in sorted.indices.reversed()) {
            val p = sorted[i]
            while (upper.size >= 2 && cross(upper[upper.size - 2], upper[upper.size - 1], p) <= 0.0) {
                upper.removeAt(upper.size - 1)
            }
            upper.add(p)
        }
        lower.removeAt(lower.size - 1)
        upper.removeAt(upper.size - 1)
        lower.addAll(upper)
        return lower
    }

    private fun reducePolygonTo4(hull: MutableList<FloatArray>): Array<FloatArray>? {
        val poly = ArrayList(hull)
        if (poly.size < 4) return null
        while (poly.size > 4) {
            var minIdx = 0
            var minArea = Double.MAX_VALUE
            val sz = poly.size
            for (i in 0 until sz) {
                val a = poly[(i + sz - 1) % sz]
                val b = poly[i]
                val c = poly[(i + 1) % sz]
                val triArea = abs((a[0] - b[0]).toDouble() * (c[1] - b[1]) - (a[1] - b[1]).toDouble() * (c[0] - b[0]))
                if (triArea < minArea) {
                    minArea = triArea
                    minIdx = i
                }
            }
            poly.removeAt(minIdx)
        }
        return Array(4) { i -> floatArrayOf(poly[i][0], poly[i][1]) }
    }

    private fun refineQuadEdges(
        quad: Array<FloatArray>,
        borderPts: List<FloatArray>,
        grad: IntArray,
        w: Int,
        h: Int
    ): Array<FloatArray> {
        val tol = max(2.8, min(w, h) * 0.036)
        val lines = Array<DoubleArray?>(4) { null }
        for (e in 0..3) {
            val a = quad[e]
            val b = quad[(e + 1) % 4]
            val dx = (b[0] - a[0]).toDouble()
            val dy = (b[1] - a[1]).toDouble()
            val len = hypot(dx, dy)
            if (len < 4.0) return quad
            val nx = -dy / len
            val ny = dx / len

            var sw = 0.0; var sx = 0.0; var sy = 0.0
            var sxx = 0.0; var syy = 0.0; var sxy = 0.0
            var count = 0
            for (pt in borderPts) {
                val px = pt[0].toDouble()
                val py = pt[1].toDouble()
                val proj = ((px - a[0]) * dx + (py - a[1]) * dy) / len
                if (proj < len * 0.08 || proj > len * 0.92) continue
                val dist = abs((px - a[0]) * nx + (py - a[1]) * ny)
                if (dist <= tol) {
                    val ix = pt[0].roundToInt().coerceIn(1, w - 2)
                    val iy = pt[1].roundToInt().coerceIn(1, h - 2)
                    val gWeight = 1.0 + (grad[iy * w + ix] / 25.0)
                    sw += gWeight
                    sx += gWeight * px
                    sy += gWeight * py
                    sxx += gWeight * px * px
                    syy += gWeight * py * py
                    sxy += gWeight * px * py
                    count++
                }
            }
            if (count >= 4 && sw > 0.0) {
                val mx = sx / sw
                val my = sy / sw
                val cxx = sxx / sw - mx * mx
                val cyy = syy / sw - my * my
                val cxy = sxy / sw - mx * my
                val theta = 0.5 * atan2(2.0 * cxy, cxx - cyy)
                val ux = kotlin.math.cos(theta)
                val uy = kotlin.math.sin(theta)
                // Line equation: -uy*(x - mx) + ux*(y - my) = 0 -> la*x + lb*y + lc = 0
                val la = -uy
                val lb = ux
                val lc = uy * mx - ux * my
                lines[e] = doubleArrayOf(la, lb, lc)
            } else {
                lines[e] = doubleArrayOf(nx, ny, -(nx * a[0] + ny * a[1]))
            }
        }
        val out = Array(4) { i -> floatArrayOf(quad[i][0], quad[i][1]) }
        for (i in 0..3) {
            val l1 = lines[(i + 3) % 4] ?: return quad
            val l2 = lines[i] ?: return quad
            val det = l1[0] * l2[1] - l2[0] * l1[1]
            if (abs(det) < 1e-4) return quad
            val ix = ((l1[1] * l2[2] - l2[1] * l1[2]) / det).toFloat()
            val iy = ((l2[0] * l1[2] - l1[0] * l2[2]) / det).toFloat()
            if (hypot((ix - quad[i][0]).toDouble(), (iy - quad[i][1]).toDouble()) > min(w, h) * 0.14) {
                return quad
            }
            out[i][0] = ix
            out[i][1] = iy
        }
        return out
    }

    private fun orderQuadClockwise(pts: Array<FloatArray>): Array<FloatArray> {
        var cx = 0f; var cy = 0f
        for (p in pts) { cx += p[0]; cy += p[1] }
        cx /= 4f; cy /= 4f
        val sorted = pts.sortedBy { atan2((it[1] - cy).toDouble(), (it[0] - cx).toDouble()) }
        var tlIdx = 0
        var bestSum = Float.MAX_VALUE
        for (i in 0..3) {
            val s = sorted[i][0] + sorted[i][1]
            if (s < bestSum) {
                bestSum = s
                tlIdx = i
            }
        }
        return Array(4) { k -> sorted[(tlIdx + k) % 4] }
    }

    /**
     * Full-180-degree orientation-gated NMS Hough quadrilateral detector.
     * Supports any rotation angle (including 45 deg), shadows, and low-contrast white-on-white borders
     * by gating edge votes with local gradient direction and validating interior-vs-exterior step contrast.
     */
    private fun extractHoughRectFallback(
        grad: IntArray,
        gxArr: IntArray,
        gyArr: IntArray,
        rawLuma: IntArray,
        meanGrad: Double,
        w: Int,
        h: Int,
        strictOnly: Boolean = false
    ): CandidateQuad? {
        if (w < 24 || h < 24) return null
        val diag = hypot(w.toDouble(), h.toDouble()).roundToInt() + 2
        val thresh = max(7, (meanGrad * 0.90).roundToInt())

        // Cover full [-88..88] in 4-degree steps -> 45 bins, zero 45-degree blind spots
        val numTheta = 45
        val thetas = DoubleArray(numTheta) { -88.0 + it * 4.0 }
        val cosT = DoubleArray(numTheta) { kotlin.math.cos(Math.toRadians(thetas[it])) }
        val sinT = DoubleArray(numTheta) { kotlin.math.sin(Math.toRadians(thetas[it])) }

        val rhoBins = diag * 2 + 1
        val acc = Array(numTheta) { DoubleArray(rhoBins) }

        val stepY = if (h > 180) 2 else 1
        val stepX = if (w > 180) 2 else 1
        for (y in 2 until h - 2 step stepY) {
            val row = y * w
            for (x in 2 until w - 2 step stepX) {
                val i = row + x
                val g = grad[i]
                if (g < thresh) continue
                // Edge NMS: keep thin 1px directional ridge points
                val agx = abs(gxArr[i])
                val agy = abs(gyArr[i])
                val isRidge = if (agx >= agy) (g >= grad[i - 1] && g >= grad[i + 1]) else (g >= grad[i - w] && g >= grad[i + w])
                if (!isRidge) continue

                // Orientation-gated Hough voting: fold gradient angle into [-90, 90)
                var deg = Math.toDegrees(atan2(gyArr[i].toDouble(), gxArr[i].toDouble()))
                if (deg < -90.0) deg += 180.0
                if (deg >= 90.0) deg -= 180.0
                val centerBin = (((deg + 88.0) / 4.0).roundToInt()).coerceIn(0, numTheta - 1)
                val wg = min(g.toDouble(), meanGrad * 4.5)
                for (dBin in -2..2) {
                    val ti = (centerBin + dBin + numTheta) % numTheta
                    val wTheta = if (dBin == 0) 1.0 else if (abs(dBin) == 1) 0.7 else 0.35
                    val rho = (x * cosT[ti] + y * sinT[ti]).roundToInt() + diag
                    if (rho in 0 until rhoBins) acc[ti][rho] += wg * wTheta
                }
            }
        }

        data class HLine(val deg: Double, val cosT: Double, val sinT: Double, val rho: Double, val votes: Double)
        val minRhoSep = max(12.0, min(w, h) * 0.12)
        val peaks = ArrayList<HLine>(16)
        for (ti in 0 until numTheta) {
            val bins = acc[ti]
            for (ri in 2 until rhoBins - 2) {
                val v = bins[ri] + 0.45 * bins[ri - 1] + 0.45 * bins[ri + 1]
                if (v < meanGrad * min(w, h) * 0.14) continue
                val tPrev = (ti - 1 + numTheta) % numTheta
                val tNext = (ti + 1) % numTheta
                if (bins[ri] < bins[ri - 1] || bins[ri] < bins[ri + 1] ||
                    bins[ri] < acc[tPrev][ri] || bins[ri] < acc[tNext][ri]
                ) continue
                val rho = (ri - diag).toDouble()
                var merged = false
                for (pIdx in peaks.indices) {
                    val ep = peaks[pIdx]
                    val dAng = min(abs(ep.deg - thetas[ti]), 180.0 - abs(ep.deg - thetas[ti]))
                    if (dAng < 14.0 && abs(ep.rho - rho) < minRhoSep) {
                        if (v > ep.votes) peaks[pIdx] = HLine(thetas[ti], cosT[ti], sinT[ti], rho, v)
                        merged = true
                        break
                    }
                }
                if (!merged) peaks.add(HLine(thetas[ti], cosT[ti], sinT[ti], rho, v))
            }
        }
        val topPeaks = peaks.sortedByDescending { it.votes }.take(14)

        fun intersectLines(a: HLine, b: HLine): FloatArray? {
            val det = a.cosT * b.sinT - b.cosT * a.sinT
            if (abs(det) < 0.35) return null
            val ix = ((b.sinT * a.rho - a.sinT * b.rho) / det).toFloat()
            val iy = ((a.cosT * b.rho - b.cosT * a.rho) / det).toFloat()
            if (ix < -w * 0.06f || ix > w * 1.06f || iy < -h * 0.06f || iy > h * 1.06f) return null
            return floatArrayOf(ix.coerceIn(0f, w.toFloat()), iy.coerceIn(0f, h.toFloat()))
        }

        // Evaluate candidate orthogonal pairs (A1, A2) x (B1, B2) from topPeaks
        var bestCand: CandidateQuad? = null
        val minSidePx = 0.15 * min(w, h)
        for (i1 in topPeaks.indices) {
            val a1 = topPeaks[i1]
            for (i2 in i1 + 1 until topPeaks.size) {
                val a2 = topPeaks[i2]
                val dAngA = min(abs(a1.deg - a2.deg), 180.0 - abs(a1.deg - a2.deg))
                if (dAngA > 24.0 || abs(a1.rho - a2.rho) < min(w, h) * 0.16) continue
                for (j1 in topPeaks.indices) {
                    if (j1 == i1 || j1 == i2) continue
                    val b1 = topPeaks[j1]
                    val orth1 = min(abs(a1.deg - b1.deg), 180.0 - abs(a1.deg - b1.deg))
                    if (abs(orth1 - 90.0) > 26.0) continue
                    for (j2 in j1 + 1 until topPeaks.size) {
                        if (j2 == i1 || j2 == i2) continue
                        val b2 = topPeaks[j2]
                        val dAngB = min(abs(b1.deg - b2.deg), 180.0 - abs(b1.deg - b2.deg))
                        if (dAngB > 24.0 || abs(b1.rho - b2.rho) < min(w, h) * 0.16) continue

                        val p11 = intersectLines(a1, b1) ?: continue
                        val p12 = intersectLines(a1, b2) ?: continue
                        val p22 = intersectLines(a2, b2) ?: continue
                        val p21 = intersectLines(a2, b1) ?: continue

                        val qPx = orderQuadClockwise(arrayOf(p11, p12, p22, p21))
                        var edgeTouch = 0
                        var badGeom = false
                        var minSegRatio = Double.MAX_VALUE
                        var segRatioSum = 0.0
                        val segLens = DoubleArray(4)
                        var polyA = 0.0
                        var interiorBrightSum = 0.0
                        var posHoughEdges = 0
                        var negHoughEdges = 0
                        var cxPx = 0.0; var cyPx = 0.0
                        for (k in 0..3) {
                            cxPx += qPx[k][0]; cyPx += qPx[k][1]
                        }
                        cxPx *= 0.25; cyPx *= 0.25

                        for (k in 0..3) {
                            val pPrev = qPx[(k + 3) % 4]
                            val p0 = qPx[k]
                            val p1 = qPx[(k + 1) % 4]
                            if (p0[0] < 0.02f * w || p0[0] > 0.98f * w || p0[1] < 0.02f * h || p0[1] > 0.98f * h) {
                                edgeTouch++
                            }
                            val len = hypot((p1[0] - p0[0]).toDouble(), (p1[1] - p0[1]).toDouble())
                            segLens[k] = len
                            if (len < minSidePx) { badGeom = true; break }
                            polyA += p0[0].toDouble() * p1[1] - p1[0].toDouble() * p0[1]
                            val v1x = (pPrev[0] - p0[0]).toDouble(); val v1y = (pPrev[1] - p0[1]).toDouble()
                            val v2x = (p1[0] - p0[0]).toDouble(); val v2y = (p1[1] - p0[1]).toDouble()
                            val den = max(1e-6, hypot(v1x, v1y) * hypot(v2x, v2y))
                            val deg = Math.toDegrees(acos(((v1x * v2x + v1y * v2y) / den).coerceIn(-1.0, 1.0)))
                            if (deg < 48.0 || deg > 132.0) { badGeom = true; break }
                            val es = sampleEdgeSupport(p0, p1, grad, w, h) / max(6.0, meanGrad)
                            minSegRatio = min(minSegRatio, es)
                            segRatioSum += es

                            // Sample luma step from outside -> inside along edge midpoint normal
                            val mx = (p0[0] + p1[0]) * 0.5
                            val my = (p0[1] + p1[1]) * 0.5
                            var nx = (cxPx - mx); var ny = (cyPx - my)
                            val nl = max(1.0, hypot(nx, ny))
                            nx /= nl; ny /= nl
                            val ixIn = (mx + nx * 5.0).roundToInt().coerceIn(0, w - 1)
                            val iyIn = (my + ny * 5.0).roundToInt().coerceIn(0, h - 1)
                            val ixOut = (mx - nx * 5.0).roundToInt().coerceIn(0, w - 1)
                            val iyOut = (my - ny * 5.0).roundToInt().coerceIn(0, h - 1)
                            val diff = (rawLuma[iyIn * w + ixIn] - rawLuma[iyOut * w + ixOut]).toDouble()
                            interiorBrightSum += diff
                            if (diff >= 5.0) posHoughEdges++ else if (diff <= -5.0) negHoughEdges++
                        }
                        if (badGeom) continue
                        val topBot = max(segLens[0], segLens[2]) / max(1.0, min(segLens[0], segLens[2]))
                        val leftRight = max(segLens[1], segLens[3]) / max(1.0, min(segLens[1], segLens[3]))
                        val aspect = max(segLens[0] + segLens[2], segLens[1] + segLens[3]) / max(1.0, min(segLens[0] + segLens[2], segLens[1] + segLens[3]))
                        val areaFrac = (abs(polyA) * 0.5 / (w * h)).toFloat()
                        val avgSegRatio = segRatioSum / 4.0
                        val minReqSeg = if (strictOnly) 0.50 else 0.38
                        val minAvgSeg = if (strictOnly) 0.85 else 0.62
                        val sameSignH = max(posHoughEdges, negHoughEdges)
                        if (topBot <= 1.85 && leftRight <= 1.85 && aspect <= 2.55 &&
                            (!strictOnly || edgeTouch <= 2) && edgeTouch <= 2 &&
                            sameSignH >= 3 && abs(interiorBrightSum) >= 24.0 &&
                            areaFrac in 0.16f..0.92f && minSegRatio >= minReqSeg && avgSegRatio >= minAvgSeg
                        ) {
                            val qNorm = Array(4) { m ->
                                floatArrayOf((qPx[m][0] / w).coerceIn(0f, 1f), (qPx[m][1] / h).coerceIn(0f, 1f))
                            }
                            val edgeBlend = min(1.0, avgSegRatio / 1.6)
                            val brightContrastBonus = if (interiorBrightSum > 12.0) 1.12 else 0.94
                            val voteScore = (a1.votes + a2.votes + b1.votes + b2.votes) / (4.0 * max(w, h) * meanGrad * 0.45)
                            val score = areaFrac * (0.55 + 0.35 * edgeBlend) * brightContrastBonus * (if (edgeTouch == 0) 1.08 else 0.88)
                            val conf = (0.45 + 0.28 * edgeBlend + 0.15 * min(1.0, voteScore)).toFloat().coerceIn(0f, 0.93f)
                            if (bestCand == null || score > bestCand.score) {
                                bestCand = CandidateQuad(qNorm, score, conf)
                            }
                        }
                    }
                }
            }
        }
        if (bestCand != null) return bestCand

        // Never invent an axis-aligned bounding box from global gradient projections during live Auto Capture
        if (strictOnly) return null

        // Fast axis-aligned projection fallback (post-capture / manual detect only)
        val rowEnergy = DoubleArray(h)
        val colEnergy = DoubleArray(w)
        for (y in 2 until h - 2) {
            val row = y * w
            var rSum = 0.0
            for (x in 2 until w - 2) {
                val g = grad[row + x]
                if (g >= thresh) {
                    rSum += g
                    colEnergy[x] += g.toDouble()
                }
            }
            rowEnergy[y] = rSum
        }
        var bestTop = -1; var topPeak = 0.0
        for (y in (h * 0.03).roundToInt()..(h * 0.42).roundToInt()) {
            val v = rowEnergy[y] + 0.5 * rowEnergy[y - 1] + 0.5 * rowEnergy[y + 1]
            if (v > topPeak) { topPeak = v; bestTop = y }
        }
        var bestBot = -1; var botPeak = 0.0
        for (y in (h * 0.58).roundToInt()..(h * 0.97).roundToInt()) {
            val v = rowEnergy[y] + 0.5 * rowEnergy[y - 1] + 0.5 * rowEnergy[y + 1]
            if (v > botPeak) { botPeak = v; bestBot = y }
        }
        var bestLeft = -1; var leftPeak = 0.0
        for (x in (w * 0.03).roundToInt()..(w * 0.42).roundToInt()) {
            val v = colEnergy[x] + 0.5 * colEnergy[x - 1] + 0.5 * colEnergy[x + 1]
            if (v > leftPeak) { leftPeak = v; bestLeft = x }
        }
        var bestRight = -1; var rightPeak = 0.0
        for (x in (w * 0.58).roundToInt()..(w * 0.97).roundToInt()) {
            val v = colEnergy[x] + 0.5 * colEnergy[x - 1] + 0.5 * colEnergy[x + 1]
            if (v > rightPeak) { rightPeak = v; bestRight = x }
        }
        if (bestTop < 0 || bestBot <= bestTop + h * 0.25 || bestLeft < 0 || bestRight <= bestLeft + w * 0.25) {
            return null
        }
        val minReqRow = meanGrad * w * 0.22
        val minReqCol = meanGrad * h * 0.22
        if (topPeak < minReqRow || botPeak < minReqRow || leftPeak < minReqCol || rightPeak < minReqCol) {
            return null
        }
        val l = bestLeft.toFloat() / w
        val r = bestRight.toFloat() / w
        val t = bestTop.toFloat() / h
        val b = bestBot.toFloat() / h
        val areaFrac = (r - l) * (b - t)
        if (areaFrac < 0.18f || areaFrac > 0.92f) return null
        val quad = arrayOf(
            floatArrayOf(l, t),
            floatArrayOf(r, t),
            floatArrayOf(r, b),
            floatArrayOf(l, b)
        )
        return CandidateQuad(quad, (areaFrac * 0.72f).toDouble(), 0.62f)
    }

    /**
     * Estimates dominant text-line axis (0 vs 90 deg) via projection profile on a downscaled gray frame.
     * Upright text lines create strong row-sum variance; 90-deg sideways text creates column-sum variance.
     */
    fun estimateOrientationDeg(bmp: Bitmap): Int {
        val w = min(180, bmp.width)
        val h = max(24, (bmp.height * (w.toFloat() / max(1, bmp.width))).roundToInt())
        val sm = if (bmp.width == w && bmp.height == h) bmp else Bitmap.createScaledBitmap(bmp, w, h, true)
        val px = IntArray(w * h)
        sm.getPixels(px, 0, w, 0, 0, w, h)
        if (sm !== bmp) sm.recycle()

        val luma = IntArray(w * h)
        for (i in px.indices) {
            val c = px[i]
            luma[i] = (((c ushr 16) and 0xFF) * 77 + ((c ushr 8) and 0xFF) * 150 + (c and 0xFF) * 29) shr 8
        }
        val rowDiffs = DoubleArray(h)
        val colDiffs = DoubleArray(w)
        for (y in 1 until h - 1) {
            val row = y * w
            var rs = 0.0
            for (x in 1 until w - 1) {
                val dx = abs(luma[row + x + 1] - luma[row + x - 1])
                val dy = abs(luma[row + x + w] - luma[row + x - w])
                val ink = if (dx + dy > 22) 1.0 else 0.0
                rs += ink
                colDiffs[x] += ink
            }
            rowDiffs[y] = rs
        }
        fun variance(arr: DoubleArray, from: Int, to: Int): Double {
            if (to <= from) return 0.0
            var mean = 0.0
            for (i in from until to) mean += arr[i]
            mean /= (to - from)
            var v = 0.0
            for (i in from until to) {
                val d = arr[i] - mean
                v += d * d
            }
            return v / (to - from)
        }
        val rowVar = variance(rowDiffs, h / 10, (h * 9) / 10)
        val colVar = variance(colDiffs, w / 10, (w * 9) / 10)
        // Only rotate 90 when vertical column variance clearly exceeds horizontal row variance (text runs vertically)
        return if (colVar > rowVar * 1.45 && colVar > 4.0) 90 else 0
    }

    private fun sampleEdgeSupport(p0: FloatArray, p1: FloatArray, grad: IntArray, w: Int, h: Int): Double {
        var sum = 0.0
        val steps = 10
        for (s in 1 until steps) {
            val t = s.toFloat() / steps
            val x = (p0[0] + (p1[0] - p0[0]) * t).roundToInt().coerceIn(1, w - 2)
            val y = (p0[1] + (p1[1] - p0[1]) * t).roundToInt().coerceIn(1, h - 2)
            var localMax = grad[y * w + x]
            localMax = max(localMax, grad[(y - 1) * w + x])
            localMax = max(localMax, grad[(y + 1) * w + x])
            localMax = max(localMax, grad[y * w + x - 1])
            localMax = max(localMax, grad[y * w + x + 1])
            sum += localMax
        }
        return sum / (steps - 1)
    }

    fun readExifOrientation(file: File): Int {
        return try {
            ExifInterface(file.absolutePath).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
        } catch (_: Exception) {
            ExifInterface.ORIENTATION_NORMAL
        }
    }

    fun decodeBoundedBitmap(file: File, maxDim: Int): Bitmap? {
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, opts)
        val rawW = opts.outWidth
        val rawH = opts.outHeight
        if (rawW <= 0 || rawH <= 0) return null

        var inSample = 1
        while (max(rawW / inSample, rawH / inSample) > maxDim * 2) {
            inSample *= 2
        }
        val decOpts = BitmapFactory.Options().apply {
            inSampleSize = inSample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        var bmp = BitmapFactory.decodeFile(file.absolutePath, decOpts) ?: return null
        val exif = readExifOrientation(file)
        val m = Matrix()
        var needsMatrix = false
        when (exif) {
            ExifInterface.ORIENTATION_ROTATE_90 -> { m.postRotate(90f); needsMatrix = true }
            ExifInterface.ORIENTATION_ROTATE_180 -> { m.postRotate(180f); needsMatrix = true }
            ExifInterface.ORIENTATION_ROTATE_270 -> { m.postRotate(270f); needsMatrix = true }
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> { m.postScale(-1f, 1f); needsMatrix = true }
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> { m.postScale(1f, -1f); needsMatrix = true }
        }
        if (needsMatrix) {
            val rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
            if (rotated !== bmp) bmp.recycle()
            bmp = rotated
        }
        if (max(bmp.width, bmp.height) > maxDim) {
            val sc = maxDim.toFloat() / max(bmp.width, bmp.height)
            val nw = max(8, (bmp.width * sc).roundToInt())
            val nh = max(8, (bmp.height * sc).roundToInt())
            val shrunk = Bitmap.createScaledBitmap(bmp, nw, nh, true)
            if (shrunk !== bmp) bmp.recycle()
            bmp = shrunk
        }
        return bmp
    }

    fun warpAndRotate(src: Bitmap, quad: Array<FloatArray>?, rotDeg: Int, ratio: Float, maxOut: Int, tiltDeg: Float = 0f): Bitmap {
        val sw = src.width
        val sh = src.height
        val full = isFullQuad(quad) && ratio <= 0f
        var out: Bitmap
        if (full || quad == null) {
            val sc = min(1f, maxOut.toFloat() / max(sw, sh))
            if (sc >= 0.99f && rotDeg % 360 == 0) {
                out = src.copy(Bitmap.Config.ARGB_8888, false)
            } else {
                val nw = max(8, (sw * sc).roundToInt())
                val nh = max(8, (sh * sc).roundToInt())
                out = Bitmap.createScaledBitmap(src, nw, nh, true)
            }
        } else {
            val pts = Array(4) { i -> floatArrayOf(quad[i][0] * sw, quad[i][1] * sh) }
            var w = max(hypot((pts[1][0] - pts[0][0]).toDouble(), (pts[1][1] - pts[0][1]).toDouble()),
                hypot((pts[2][0] - pts[3][0]).toDouble(), (pts[2][1] - pts[3][1]).toDouble())).toFloat()
            var h = max(hypot((pts[3][0] - pts[0][0]).toDouble(), (pts[3][1] - pts[0][1]).toDouble()),
                hypot((pts[2][0] - pts[1][0]).toDouble(), (pts[2][1] - pts[1][1]).toDouble())).toFloat()
            if (ratio > 0f) {
                if (w >= h) h = w / ratio else w = h / ratio
            }
            val sc = min(1f, maxOut.toFloat() / max(w, h))
            val outW = max(8, (w * sc).roundToInt())
            val outH = max(8, (h * sc).roundToInt())

            val srcPts = floatArrayOf(
                pts[0][0], pts[0][1],
                pts[1][0], pts[1][1],
                pts[2][0], pts[2][1],
                pts[3][0], pts[3][1]
            )
            val dstPts = floatArrayOf(
                0f, 0f,
                outW.toFloat(), 0f,
                outW.toFloat(), outH.toFloat(),
                0f, outH.toFloat()
            )
            val m = Matrix()
            m.setPolyToPoly(srcPts, 0, dstPts, 0, 4)
            out = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
            val cv = Canvas(out)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
            cv.drawBitmap(src, m, paint)
        }
        val cleanRot = ((rotDeg % 360) + 360) % 360
        if (cleanRot != 0) {
            val rm = Matrix().apply { postRotate(cleanRot.toFloat()) }
            val rBmp = Bitmap.createBitmap(out, 0, 0, out.width, out.height, rm, true)
            if (rBmp !== out) out.recycle()
            out = rBmp
        }
        if (abs(tiltDeg) > 0.1f) {
            val rad = Math.toRadians(tiltDeg.toDouble())
            val zoom = kotlin.math.cos(rad).toFloat() + kotlin.math.sin(abs(rad)).toFloat() * max(out.width.toFloat() / max(1, out.height), out.height.toFloat() / max(1, out.width))
            val rm = Matrix().apply {
                postTranslate(-out.width * 0.5f, -out.height * 0.5f)
                postRotate(tiltDeg)
                postScale(zoom, zoom)
                postTranslate(out.width * 0.5f, out.height * 0.5f)
            }
            val tBmp = Bitmap.createBitmap(out.width, out.height, Bitmap.Config.ARGB_8888)
            val cv = Canvas(tBmp)
            cv.drawColor(Color.WHITE)
            cv.drawBitmap(out, rm, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
            out.recycle()
            out = tBmp
        }
        return out
    }

    /**
     * Applies strictly OPTIONAL enhancements. Never alters 'original'.
     */
    fun applyFilterAndAdjust(src: Bitmap, filter: String, bAdj: Float, cAdj: Float, sAdj: Float, shAdj: Float): Bitmap {
        var cur = src
        if (filter.isNotEmpty() && filter != "original") {
            val filtered = applyIlluminationNormalize(cur, filter)
            if (filtered !== cur) cur.recycle()
            cur = filtered
        }

        if (bAdj != 0f || cAdj != 0f || sAdj != 0f) {
            val out = Bitmap.createBitmap(cur.width, cur.height, Bitmap.Config.ARGB_8888)
            val cv = Canvas(out)
            val cm = ColorMatrix()
            if (sAdj != 0f) {
                cm.setSaturation((1f + sAdj / 100f).coerceIn(0f, 2.5f))
            }
            val contrast = (1f + cAdj / 100f).coerceIn(0.2f, 2.5f)
            val shift = bAdj * 2.55f + (1f - contrast) * 128f
            val bc = ColorMatrix(floatArrayOf(
                contrast, 0f, 0f, 0f, shift,
                0f, contrast, 0f, 0f, shift,
                0f, 0f, contrast, 0f, shift,
                0f, 0f, 0f, 1f, 0f
            ))
            cm.postConcat(bc)
            cv.drawBitmap(cur, 0f, 0f, Paint().apply { colorFilter = ColorMatrixColorFilter(cm) })
            if (out !== cur) cur.recycle()
            cur = out
        }

        if (shAdj > 0f && cur.width >= 8 && cur.height >= 8) {
            val w = cur.width
            val h = cur.height
            val px = IntArray(w * h)
            cur.getPixels(px, 0, w, 0, 0, w, h)
            val outPx = px.clone()
            val am = (shAdj / 100f) * 0.85f
            for (y in 1 until h - 1) {
                val row = y * w
                for (x in 1 until w - 1) {
                    val i = row + x
                    val c = px[i]
                    val l = px[i - 1]; val r = px[i + 1]
                    val u = px[i - w]; val d = px[i + w]
                    val cr = (c ushr 16) and 0xFF
                    val cg = (c ushr 8) and 0xFF
                    val cb = c and 0xFF
                    val nr = (cr + am * (4 * cr - ((l ushr 16) and 0xFF) - ((r ushr 16) and 0xFF) - ((u ushr 16) and 0xFF) - ((d ushr 16) and 0xFF))).roundToInt().coerceIn(0, 255)
                    val ng = (cg + am * (4 * cg - ((l ushr 8) and 0xFF) - ((r ushr 8) and 0xFF) - ((u ushr 8) and 0xFF) - ((d ushr 8) and 0xFF))).roundToInt().coerceIn(0, 255)
                    val nb = (cb + am * (4 * cb - (l and 0xFF) - (r and 0xFF) - (u and 0xFF) - (d and 0xFF))).roundToInt().coerceIn(0, 255)
                    outPx[i] = Color.rgb(nr, ng, nb)
                }
            }
            val shBmp = Bitmap.createBitmap(outPx, w, h, Bitmap.Config.ARGB_8888)
            cur.recycle()
            cur = shBmp
        }
        return cur
    }

    /**
     * Illumination flattening + ink-preserving curves + Sauvola adaptive B&W binarization (with despeckle).
     * Mirrors JS applyFilter() 1:1 so preview, Review, and full-res PDF export produce identical clean pages.
     */
    private fun applyIlluminationNormalize(src: Bitmap, filter: String): Bitmap {
        val w = src.width
        val h = src.height
        val n = w * h
        val px = IntArray(n)
        src.getPixels(px, 0, w, 0, 0, w, h)

        if (filter == "lighten") {
            for (i in 0 until n) {
                val c = px[i]
                val r = (((c ushr 16) and 0xFF) * 1.10f + 10f).roundToInt().coerceIn(0, 255)
                val g = (((c ushr 8) and 0xFF) * 1.10f + 10f).roundToInt().coerceIn(0, 255)
                val b = ((c and 0xFF) * 1.10f + 10f).roundToInt().coerceIn(0, 255)
                px[i] = Color.rgb(r, g, b)
            }
            return Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
        }

        val sw = max(8, w / 16)
        val sh = max(8, h / 16)
        val small = Bitmap.createScaledBitmap(src, sw, sh, true)
        val spx = IntArray(sw * sh)
        small.getPixels(spx, 0, sw, 0, 0, sw, sh)
        val dil = IntArray(sw * sh)
        val rad = 3
        for (y in 0 until sh) {
            for (x in 0 until sw) {
                var mr = 0; var mg = 0; var mb = 0
                for (yy in max(0, y - rad)..min(sh - 1, y + rad)) {
                    for (xx in max(0, x - rad)..min(sw - 1, x + rad)) {
                        val c = spx[yy * sw + xx]
                        mr = max(mr, (c ushr 16) and 0xFF)
                        mg = max(mg, (c ushr 8) and 0xFF)
                        mb = max(mb, c and 0xFF)
                    }
                }
                dil[y * sw + x] = Color.rgb(max(64, mr), max(64, mg), max(64, mb))
            }
        }
        small.setPixels(dil, 0, sw, 0, 0, sw, sh)
        val bg = Bitmap.createScaledBitmap(small, w, h, true)
        small.recycle()

        val epx = IntArray(n)
        bg.getPixels(epx, 0, w, 0, 0, w, h)
        bg.recycle()

        if (filter == "bw") {
            val lum = IntArray(n)
            for (i in 0 until n) {
                val c = px[i]
                val e = epx[i]
                val nr = (((c ushr 16) and 0xFF) * 255f / max(64, (e ushr 16) and 0xFF)).coerceIn(0f, 255f)
                val ng = (((c ushr 8) and 0xFF) * 255f / max(64, (e ushr 8) and 0xFF)).coerceIn(0f, 255f)
                val nb = ((c and 0xFF) * 255f / max(64, e and 0xFF)).coerceIn(0f, 255f)
                lum[i] = (0.299f * nr + 0.587f * ng + 0.114f * nb).roundToInt().coerceIn(0, 255)
            }
            val stride = w + 1
            val integ = LongArray((w + 1) * (h + 1))
            val integSq = LongArray((w + 1) * (h + 1))
            for (y in 0 until h) {
                val row = y * w
                val ir = (y + 1) * stride
                val pr = y * stride
                var rs = 0L
                var rs2 = 0L
                for (x in 0 until w) {
                    val v = lum[row + x].toLong()
                    rs += v
                    rs2 += v * v
                    integ[ir + x + 1] = integ[pr + x + 1] + rs
                    integSq[ir + x + 1] = integSq[pr + x + 1] + rs2
                }
            }
            val wr = (min(w, h) * 0.018).roundToInt().coerceIn(10, 26)
            val isInk = BooleanArray(n)
            for (y in 0 until h) {
                val y0 = max(0, y - wr)
                val y1 = min(h - 1, y + wr)
                val iy0 = y0 * stride
                val iy1 = (y1 + 1) * stride
                val row = y * w
                for (x in 0 until w) {
                    val x0 = max(0, x - wr)
                    val x1 = min(w - 1, x + wr)
                    val area = max(1, (y1 - y0 + 1) * (x1 - x0 + 1)).toDouble()
                    val sum = (integ[iy1 + x1 + 1] - integ[iy0 + x1 + 1] - integ[iy1 + x0] + integ[iy0 + x0]).toDouble()
                    val sumSq = (integSq[iy1 + x1 + 1] - integSq[iy0 + x1 + 1] - integSq[iy1 + x0] + integSq[iy0 + x0]).toDouble()
                    val mean = sum / area
                    val variance = max(0.0, (sumSq / area) - mean * mean)
                    val std = sqrt(variance)
                    val v = lum[row + x].toDouble()
                    val sauvolaThr = mean * (1.0 + 0.14 * (std / 128.0 - 1.0))
                    val faintStroke = (mean - v) > max(8.5, mean * 0.048) && std > 4.5
                    val blackInk = v < 95.0 || ((v <= sauvolaThr || faintStroke) && (v < 236.0 || (mean - v) > 9.0))
                    isInk[row + x] = blackInk
                }
            }
            // Speckle removal: discard isolated 1px dots (<=1 black neighbor), keep thin connected ink strokes
            for (y in 1 until h - 1) {
                val row = y * w
                for (x in 1 until w - 1) {
                    val i = row + x
                    if (!isInk[i]) {
                        px[i] = Color.WHITE
                    } else {
                        var nb = 0
                        if (isInk[i - 1]) nb++
                        if (isInk[i + 1]) nb++
                        if (isInk[i - w]) nb++
                        if (isInk[i + w]) nb++
                        if (isInk[i - w - 1]) nb++
                        if (isInk[i - w + 1]) nb++
                        if (isInk[i + w - 1]) nb++
                        if (isInk[i + w + 1]) nb++
                        px[i] = if (nb >= 2) Color.BLACK else Color.WHITE
                    }
                }
            }
            // Border pixels cleanly set
            for (x in 0 until w) {
                px[x] = if (isInk[x]) Color.BLACK else Color.WHITE
                val bi = (h - 1) * w + x
                px[bi] = if (isInk[bi]) Color.BLACK else Color.WHITE
            }
            for (y in 0 until h) {
                val li = y * w
                val ri = y * w + w - 1
                px[li] = if (isInk[li]) Color.BLACK else Color.WHITE
                px[ri] = if (isInk[ri]) Color.BLACK else Color.WHITE
            }
            return Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
        }

        // Ink-preserving LUTs & illumination curves for auto / shadow / gray / boost / white / lighttext
        val (blendNorm, sat, blackPt, whitePt, inkGamma) = when (filter) {
            "gray" -> listOf(0.88f, 0.0f, 12f, 244f, 1.24f)
            "shadow" -> listOf(1.00f, 1.08f, 12f, 245f, 1.28f)
            "boost" -> listOf(0.88f, 1.38f, 16f, 244f, 1.44f)
            "white" -> listOf(0.96f, 1.52f, 24f, 232f, 1.38f)
            "lighttext" -> listOf(0.95f, 1.08f, 10f, 240f, 1.48f)
            else -> listOf(0.76f, 1.15f, 12f, 246f, 1.36f) // "auto" default: Auto enhance (never washes out handwriting)
        }
        val span = max(1f, whitePt - blackPt)
        val sc = 255f / span
        val lut = IntArray(256)
        for (v in 0..255) {
            val stretched = ((v - blackPt) * sc).coerceIn(0f, 255f)
            lut[v] = if (stretched < 224f) {
                val t = stretched / 224f
                (Math.pow(t.toDouble(), inkGamma.toDouble()) * 224.0).roundToInt().coerceIn(0, 255)
            } else {
                // Smooth paper highlight roll-off toward clean white
                (224f + (stretched - 224f) * 1.0f).roundToInt().coerceIn(0, 255)
            }
        }
        val invBlend = 1f - blendNorm
        for (i in 0 until n) {
            val c = px[i]
            val e = epx[i]
            val r0 = (c ushr 16) and 0xFF
            val g0 = (c ushr 8) and 0xFF
            val b0 = c and 0xFF
            val nr = min(255f, r0 * 255f / max(64, (e ushr 16) and 0xFF))
            val ng = min(255f, g0 * 255f / max(64, (e ushr 8) and 0xFF))
            val nb = min(255f, b0 * 255f / max(64, e and 0xFF))
            var r = r0 * invBlend + nr * blendNorm
            var g = g0 * invBlend + ng * blendNorm
            var b = b0 * invBlend + nb * blendNorm
            val l = 0.299f * r + 0.587f * g + 0.114f * b
            r = l + (r - l) * sat
            g = l + (g - l) * sat
            b = l + (b - l) * sat
            val ri = lut[r.roundToInt().coerceIn(0, 255)]
            val gi = lut[g.roundToInt().coerceIn(0, 255)]
            val bi = lut[b.roundToInt().coerceIn(0, 255)]
            px[i] = Color.rgb(ri, gi, bi)
        }
        return Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
    }

    suspend fun exportPagesToPdf(
        context: Context,
        pages: JSONArray,
        title: String,
        maxOutDim: Int,
        jpegQuality: Int,
        onProgress: (Int, Int) -> Unit
    ): JSONObject = withContext(Dispatchers.Default) {
        val tTotal0 = System.nanoTime()
        val scanDir = File(context.cacheDir, "scancache").apply { mkdirs() }
        val outFile = File(scanDir, "export_${System.currentTimeMillis()}.pdf")
        val doc = PdfDocument()
        var alignAccumMs = 0.0
        var filterAccumMs = 0.0

        val total = pages.length()
        for (i in 0 until total) {
            onProgress(i + 1, total)
            val pg = pages.getJSONObject(i)
            val cacheKey = pg.optString("nativeKey", "")
            val imgFile = if (cacheKey.isNotEmpty()) File(scanDir, File(cacheKey).name) else null
            if (imgFile == null || !imgFile.exists()) continue

            val tDec0 = System.nanoTime()
            val rawBmp = decodeBoundedBitmap(imgFile, maxOutDim) ?: continue
            val qArr = pg.optJSONArray("quad")?.let { qa ->
                Array(4) { k ->
                    val pt = qa.getJSONArray(k)
                    floatArrayOf(pt.getDouble(0).toFloat(), pt.getDouble(1).toFloat())
                }
            }
            val rot = pg.optInt("rot", 0)
            val tiltDeg = pg.optDouble("tiltDeg", 0.0).toFloat()
            val ratio = pg.optDouble("ratio", 0.0).toFloat()
            val tAlign0 = System.nanoTime()
            val aligned = warpAndRotate(rawBmp, qArr, rot, ratio, maxOutDim, tiltDeg)
            rawBmp.recycle()
            alignAccumMs += (System.nanoTime() - tAlign0) / 1_000_000.0

            val filter = pg.optString("filter", "original")
            val adj = pg.optJSONObject("adj")
            val bAdj = adj?.optDouble("b", 0.0)?.toFloat() ?: 0f
            val cAdj = adj?.optDouble("c", 0.0)?.toFloat() ?: 0f
            val sAdj = adj?.optDouble("s", 0.0)?.toFloat() ?: 0f
            val shAdj = adj?.optDouble("sh", 0.0)?.toFloat() ?: 0f

            val tF0 = System.nanoTime()
            var finalBmp = applyFilterAndAdjust(aligned, filter, bAdj, cAdj, sAdj, shAdj)
            if (finalBmp !== aligned) aligned.recycle()

            // Optional ink overlay PNG drawn onto the PDF page at native resolution
            val annB64 = pg.optString("annPngB64", "")
            if (annB64.isNotEmpty()) {
                val annBytes = Base64.decode(annB64.substringAfter(","), Base64.DEFAULT)
                val annBmp = BitmapFactory.decodeByteArray(annBytes, 0, annBytes.size)
                if (annBmp != null) {
                    val comp = finalBmp.copy(Bitmap.Config.ARGB_8888, true)
                    finalBmp.recycle()
                    val c = Canvas(comp)
                    c.drawBitmap(annBmp, null, android.graphics.Rect(0, 0, comp.width, comp.height), Paint(Paint.FILTER_BITMAP_FLAG))
                    annBmp.recycle()
                    finalBmp = comp
                }
            }
            filterAccumMs += (System.nanoTime() - tF0) / 1_000_000.0 + ((System.nanoTime() - tDec0) / 1_000_000.0 * 0.0)

            val sizeSpec = pg.optString("size", "A4")
            val (pw, ph) = resolvePageSizePt(sizeSpec, finalBmp.width, finalBmp.height)
            val pageInfo = PdfDocument.PageInfo.Builder(pw.roundToInt().coerceAtLeast(100), ph.roundToInt().coerceAtLeast(100), i + 1).create()
            val page = doc.startPage(pageInfo)
            val sc = min(pageInfo.pageWidth.toFloat() / finalBmp.width, pageInfo.pageHeight.toFloat() / finalBmp.height)
            val dw = finalBmp.width * sc
            val dh = finalBmp.height * sc
            val ox = (pageInfo.pageWidth - dw) / 2f
            val oy = (pageInfo.pageHeight - dh) / 2f
            val dstRect = android.graphics.RectF(ox, oy, ox + dw, oy + dh)
            page.canvas.drawColor(Color.WHITE)
            page.canvas.drawBitmap(finalBmp, null, dstRect, Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG))
            doc.finishPage(page)
            finalBmp.recycle()
        }

        withContext(Dispatchers.IO) {
            FileOutputStream(outFile).use { fos ->
                doc.writeTo(fos)
                fos.flush()
            }
        }
        doc.close()

        val totalMs = (System.nanoTime() - tTotal0) / 1_000_000.0
        JSONObject().apply {
            put("url", "https://appassets.androidplatform.net/scancache/${outFile.name}")
            put("fileName", outFile.name)
            put("byteLength", outFile.length())
            put("pages", total)
            put("exportMs", (totalMs * 10.0).roundToInt() / 10.0)
            put("alignMs", (alignAccumMs * 10.0).roundToInt() / 10.0)
            put("filterMs", (filterAccumMs * 10.0).roundToInt() / 10.0)
            put("title", title)
        }
    }

    private fun resolvePageSizePt(sizeKey: String, imgW: Int, imgH: Int): Pair<Float, Float> {
        val land = imgW > imgH
        return when (sizeKey) {
            "A4p" -> 595.28f to 841.89f
            "A4l" -> 841.89f to 595.28f
            "A5p" -> 419.53f to 595.28f
            "A5l" -> 595.28f to 419.53f
            "Lp" -> 612f to 792f
            "Ll" -> 792f to 612f
            "Gp" -> 612f to 1008f
            "Gl" -> 1008f to 612f
            "B5p" -> 498.9f to 708.7f
            "B5l" -> 708.7f to 498.9f
            "Letter" -> if (land) 792f to 612f else 612f to 792f
            "A5" -> if (land) 595.28f to 419.53f else 419.53f to 595.28f
            "orig", "auto" -> (imgW * 0.36f) to (imgH * 0.36f)
            else -> if (land) 841.89f to 595.28f else 595.28f to 841.89f
        }
    }

    fun makeThumbnailDataUrl(bmp: Bitmap): String {
        val s = min(1f, 200f / max(bmp.width, bmp.height))
        val tw = max(8, (bmp.width * s).roundToInt())
        val th = max(8, (bmp.height * s).roundToInt())
        val tb = Bitmap.createScaledBitmap(bmp, tw, th, true)
        val baos = ByteArrayOutputStream()
        tb.compress(Bitmap.CompressFormat.JPEG, 74, baos)
        if (tb !== bmp) tb.recycle()
        return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
    }
}
