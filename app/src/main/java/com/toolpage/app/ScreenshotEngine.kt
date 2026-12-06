package com.toolpage.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Rect
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import org.opencv.android.OpenCVLoader
import org.opencv.android.Utils
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import org.opencv.photo.Photo
import java.io.File
import java.io.FileOutputStream
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Offline native screenshot processing engine powered by:
 * - Google ML Kit Text Recognition (offline hierarchical block/line/element OCR)
 * - OpenCV Android (Photo.inpaint Telea/NS background reconstruction + Imgproc.warpPerspective)
 */
object ScreenshotEngine {

    @Volatile
    private var opencvInitialized = false

    @Volatile
    private var opencvAvailable = false

    private val cvLock = Any()

    fun ensureOpenCv(): Boolean {
        if (opencvInitialized) return opencvAvailable
        synchronized(cvLock) {
            if (!opencvInitialized) {
                opencvAvailable = try {
                    OpenCVLoader.initLocal()
                } catch (_: Throwable) {
                    false
                }
                opencvInitialized = true
            }
        }
        return opencvAvailable
    }

    fun shotCacheDir(context: Context): File = File(context.cacheDir, "shotcache").apply { mkdirs() }

    internal data class OcrCand(
        val text: String,
        val x: Float,
        val y: Float,
        val w: Float,
        val h: Float,
        val angle: Double,
        val conf: Double,
        val contrast: Double,
        val lang: String = "",
        val passPriority: Int = 0
    )

    private fun measureInkContrast(gray: IntArray, gw: Int, gh: Int, rx: Int, ry: Int, rw: Int, rh: Int): Double {
        if (gw < 4 || gh < 4 || rw < 2 || rh < 2) return 60.0
        val x0 = rx.coerceIn(0, gw - 1)
        val y0 = ry.coerceIn(0, gh - 1)
        val x1 = (rx + rw - 1).coerceIn(x0, gw - 1)
        val y1 = (ry + rh - 1).coerceIn(y0, gh - 1)
        val bx0 = (x0 - 3).coerceIn(0, gw - 1)
        val by0 = (y0 - 3).coerceIn(0, gh - 1)
        val bx1 = (x1 + 3).coerceIn(bx0, gw - 1)
        val by1 = (y1 + 3).coerceIn(by0, gh - 1)

        var ringSum = 0L
        var ringCnt = 0
        for (x in bx0..bx1) {
            ringSum += gray[by0 * gw + x] + gray[by1 * gw + x]
            ringCnt += 2
        }
        for (y in (by0 + 1) until by1) {
            ringSum += gray[y * gw + bx0] + gray[y * gw + bx1]
            ringCnt += 2
        }
        val bgLum = if (ringCnt > 0) ringSum.toDouble() / ringCnt else 255.0

        val step = if (rw * rh > 2500) 2 else 1
        var maxDelta = 0.0
        val deltas = ArrayList<Double>()
        var y = y0
        while (y <= y1) {
            val rowOff = y * gw
            var x = x0
            while (x <= x1) {
                val d = abs(gray[rowOff + x] - bgLum)
                if (d > maxDelta) maxDelta = d
                if (d > 14.0) deltas.add(d)
                x += step
            }
            y += step
        }
        if (deltas.isEmpty()) return maxDelta * 0.5
        deltas.sort()
        val p80 = deltas[(deltas.size * 0.80).toInt().coerceIn(0, deltas.size - 1)]
        return max(p80, maxDelta * 0.65)
    }

    internal fun hasVerticalGridBetween(gray: IntArray, gw: Int, gh: Int, xLeft: Int, xRight: Int, yTop: Int, yBot: Int): Boolean {
        if (xRight <= xLeft + 2 || gw < 8 || gh < 8) return false
        val yA = (yTop - 4).coerceIn(0, gh - 1)
        val yB = (yBot + 4).coerceIn(yA, gh - 1)
        val span = yB - yA + 1
        if (span < 8) return false
        val midY = (yA + yB) / 2
        for (x in (xLeft + 1) until min(gw, xRight)) {
            var colSum = 0L
            for (y in yA..yB) colSum += gray[y * gw + x]
            val meanCol = colSum.toDouble() / span
            var dev = 0
            for (y in yA..yB) {
                if (abs(gray[y * gw + x] - meanCol) < 26.0) dev++
            }
            if (dev.toDouble() / span > 0.84) {
                val nbL = gray[midY * gw + max(0, x - 3)]
                val nbR = gray[midY * gw + min(gw - 1, x + 3)]
                if (abs(meanCol - ((nbL + nbR) * 0.5)) > 18.0) return true
            }
        }
        return false
    }

    private fun applyClaheTileBitmap(srcTile: Bitmap, targetScale: Float): Bitmap {
        val dstW = max(8, (srcTile.width * targetScale).roundToInt())
        val dstH = max(8, (srcTile.height * targetScale).roundToInt())
        if (!ensureOpenCv()) {
            return if (dstW != srcTile.width || dstH != srcTile.height) {
                Bitmap.createScaledBitmap(srcTile, dstW, dstH, true)
            } else srcTile.copy(Bitmap.Config.ARGB_8888, false)
        }
        return try {
            val rgba = Mat()
            Utils.bitmapToMat(srcTile, rgba)
            val bgr = Mat()
            Imgproc.cvtColor(rgba, bgr, Imgproc.COLOR_RGBA2BGR)
            val lab = Mat()
            Imgproc.cvtColor(bgr, lab, Imgproc.COLOR_BGR2Lab)
            val chans = ArrayList<Mat>(3)
            Core.split(lab, chans)
            val clahe = Imgproc.createCLAHE(2.4, Size(8.0, 8.0))
            val lEq = Mat()
            clahe.apply(chans[0], lEq)
            chans[0].release()
            chans[0] = lEq
            val merged = Mat()
            Core.merge(chans, merged)
            val enhBgr = Mat()
            Imgproc.cvtColor(merged, enhBgr, Imgproc.COLOR_Lab2BGR)
            val scaledBgr = if (dstW != enhBgr.cols() || dstH != enhBgr.rows()) {
                Mat().also {
                    Imgproc.resize(enhBgr, it, Size(dstW.toDouble(), dstH.toDouble()), 0.0, 0.0, Imgproc.INTER_CUBIC)
                }
            } else enhBgr
            val outRgba = Mat()
            Imgproc.cvtColor(scaledBgr, outRgba, Imgproc.COLOR_BGR2RGBA)
            val outBmp = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.ARGB_8888)
            Utils.matToBitmap(outRgba, outBmp)
            rgba.release(); bgr.release(); lab.release(); merged.release()
            enhBgr.release(); if (scaledBgr !== enhBgr) scaledBgr.release(); outRgba.release()
            chans.forEach { it.release() }
            outBmp
        } catch (_: Throwable) {
            if (dstW != srcTile.width || dstH != srcTile.height) {
                Bitmap.createScaledBitmap(srcTile, dstW, dstH, true)
            } else srcTile.copy(Bitmap.Config.ARGB_8888, false)
        }
    }

    private fun candIoU(a: OcrCand, b: OcrCand): Double {
        val ix = max(0f, min(a.x + a.w, b.x + b.w) - max(a.x, b.x))
        val iy = max(0f, min(a.y + a.h, b.y + b.h) - max(a.y, b.y))
        val inter = (ix * iy).toDouble()
        if (inter <= 0.0) return 0.0
        val ua = (a.w * a.h).toDouble()
        val ub = (b.w * b.h).toDouble()
        return inter / max(1.0, ua + ub - inter)
    }

    private fun candMinCover(a: OcrCand, b: OcrCand): Double {
        val ix = max(0f, min(a.x + a.w, b.x + b.w) - max(a.x, b.x))
        val iy = max(0f, min(a.y + a.h, b.y + b.h) - max(a.y, b.y))
        val inter = (ix * iy).toDouble()
        if (inter <= 0.0) return 0.0
        return inter / max(1.0, min((a.w * a.h).toDouble(), (b.w * b.h).toDouble()))
    }

    private fun ingestMlKitResult(
        visionText: Text,
        gray: IntArray,
        gw: Int,
        gh: Int,
        offX: Float,
        offY: Float,
        bmpScale: Float,
        invScaleX: Float,
        invScaleY: Float,
        passPriority: Int,
        outBlocks: MutableList<OcrCand>,
        outLines: MutableList<OcrCand>,
        outElems: MutableList<OcrCand>
    ) {
        val invBmp = if (bmpScale > 0.01f) 1f / bmpScale else 1f
        fun mapRectX(v: Int): Float = (offX + v) * invScaleX
        fun mapRectY(v: Int): Float = (offY + v) * invScaleY
        fun mapDimX(v: Int): Float = v * invScaleX
        fun mapDimY(v: Int): Float = v * invScaleY
        fun grayX(v: Int): Int = ((offX + v) * invBmp).roundToInt()
        fun grayY(v: Int): Int = ((offY + v) * invBmp).roundToInt()
        fun grayD(v: Int): Int = max(1, (v * invBmp).roundToInt())

        for (block in visionText.textBlocks) {
            val br = block.boundingBox
            if (br != null && block.text.isNotBlank()) {
                val bx = mapRectX(br.left)
                val by = mapRectY(br.top)
                val bw = max(2f, mapDimX(br.width()))
                val bh = max(2f, mapDimY(br.height()))
                val c = measureInkContrast(
                    gray, gw, gh,
                    grayX(br.left), grayY(br.top),
                    grayD(br.width()), grayD(br.height())
                )
                outBlocks.add(OcrCand(block.text.trim(), bx, by, bw, bh, 0.0, 0.8, c, block.recognizedLanguage, passPriority))
            }

            for (line in block.lines) {
                val rawElems = line.elements
                if (rawElems.isEmpty()) {
                    val lr = line.boundingBox ?: continue
                    val tx = line.text.trim()
                    if (tx.isEmpty()) continue
                    val lc = measureInkContrast(
                        gray, gw, gh,
                        grayX(lr.left), grayY(lr.top),
                        grayD(lr.width()), grayD(lr.height())
                    )
                    if (lc < 16.0) continue
                    outLines.add(OcrCand(tx, mapRectX(lr.left), mapRectY(lr.top), max(2f, mapDimX(lr.width())), max(2f, mapDimY(lr.height())), line.angle.toDouble(), line.confidence.toDouble(), lc, "", passPriority))
                    continue
                }

                // Measure contrast of each element inside line to drop faint watermark artifacts
                data class ElInfo(val rect: Rect, val text: String, val angle: Double, val conf: Double, val contrast: Double)
                val elInfos = ArrayList<ElInfo>(rawElems.size)
                var maxElContrast = 0.0
                for (el in rawElems) {
                    val er = el.boundingBox ?: continue
                    val txt = el.text.trim()
                    if (txt.isEmpty()) continue
                    val ec = measureInkContrast(
                        gray, gw, gh,
                        grayX(er.left), grayY(er.top),
                        grayD(er.width()), grayD(er.height())
                    )
                    if (ec > maxElContrast) maxElContrast = ec
                    elInfos.add(ElInfo(er, txt, el.angle.toDouble(), el.confidence.toDouble(), ec))
                }
                val keptElems = elInfos.filter { el ->
                    !(maxElContrast >= 50.0 && el.contrast < 34.0 && el.contrast < maxElContrast * 0.45) && el.contrast >= 15.0
                }
                if (keptElems.isEmpty()) continue

                for (el in keptElems) {
                    outElems.add(
                        OcrCand(
                            el.text,
                            mapRectX(el.rect.left), mapRectY(el.rect.top),
                            max(2f, mapDimX(el.rect.width())), max(2f, mapDimY(el.rect.height())),
                            el.angle, el.conf, el.contrast, "", passPriority
                        )
                    )
                }

                // Split line across wide table gaps or continuous vertical grid borders
                val sorted = keptElems.sortedBy { it.rect.left }
                val seg = ArrayList<ElInfo>()
                fun flushSeg() {
                    if (seg.isEmpty()) return
                    var sx0 = Int.MAX_VALUE; var sy0 = Int.MAX_VALUE
                    var sx1 = Int.MIN_VALUE; var sy1 = Int.MIN_VALUE
                    var sumConf = 0.0; var maxC = 0.0
                    val sb = StringBuilder()
                    for ((idx, item) in seg.withIndex()) {
                        if (idx > 0) sb.append(' ')
                        sb.append(item.text)
                        sx0 = min(sx0, item.rect.left); sy0 = min(sy0, item.rect.top)
                        sx1 = max(sx1, item.rect.right); sy1 = max(sy1, item.rect.bottom)
                        sumConf += item.conf
                        if (item.contrast > maxC) maxC = item.contrast
                    }
                    outLines.add(
                        OcrCand(
                            sb.toString().trim(),
                            mapRectX(sx0), mapRectY(sy0),
                            max(2f, mapDimX(sx1 - sx0)), max(2f, mapDimY(sy1 - sy0)),
                            line.angle.toDouble(), sumConf / seg.size, maxC, "", passPriority
                        )
                    )
                    seg.clear()
                }
                for (item in sorted) {
                    if (seg.isNotEmpty()) {
                        val prev = seg.last()
                        val gap = item.rect.left - prev.rect.right
                        val elH = max(prev.rect.height(), item.rect.height())
                        val gridSep = gap >= 2 && hasVerticalGridBetween(
                            gray, gw, gh,
                            grayX(prev.rect.right), grayX(item.rect.left),
                            grayY(min(prev.rect.top, item.rect.top)),
                            grayY(max(prev.rect.bottom, item.rect.bottom))
                        )
                        if (gap > max(elH * 1.35, 18.0 * bmpScale) || gridSep) flushSeg()
                    }
                    seg.add(item)
                }
                flushSeg()
            }
        }
    }

    internal fun dedupeCands(cands: List<OcrCand>, maxHFrac: Float, origH: Int): List<OcrCand> {
        // Prefer clean passPriority (0 = original resolution pass), then higher contrast/confidence & complete text
        val sorted = cands
            .filter { it.text.isNotBlank() && it.w >= 2f && it.h >= 4f && it.h <= origH * maxHFrac }
            .sortedWith(
                compareBy<OcrCand> { it.passPriority }
                    .thenByDescending { it.contrast + it.conf * 30.0 }
                    .thenByDescending { it.text.length }
            )
        val out = ArrayList<OcrCand>(sorted.size)
        for (c in sorted) {
            var dup = false
            for (kept in out) {
                val iou = candIoU(c, kept)
                val cov = candMinCover(c, kept)
                val ix = max(0f, min(c.x + c.w, kept.x + kept.w) - max(c.x, kept.x))
                val iy = max(0f, min(c.y + c.h, kept.y + kept.h) - max(c.y, kept.y))
                val minW = max(1f, min(c.w, kept.w))
                val minH = max(1f, min(c.h, kept.h))
                val sameBandHorizDup = (iy / minH) >= 0.55f && (ix / minW) >= 0.44f
                if (iou >= 0.34 || cov >= 0.56 || sameBandHorizDup) {
                    dup = true
                    break
                }
            }
            if (!dup) out.add(c)
        }
        return out.sortedWith(compareBy<OcrCand> { it.y }.thenBy { it.x })
    }

    /**
     * Runs Multi-Pass Google ML Kit offline Text Recognition on [imageFile]:
     * Pass 1: Full-resolution source image (up to 3840px)
     * Pass 2: Overlapping grid tiles enhanced with OpenCV LAB CLAHE + 1.5x cubic upscaling for tiny/colored/bordered cells
     * Includes local contrast watermark filtering and vertical grid-line cell separation.
     */
    fun recognizeText(imageFile: File): JSONObject {
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(imageFile.absolutePath, opts)
        val origW = opts.outWidth
        val origH = opts.outHeight
        if (origW <= 0 || origH <= 0) throw IllegalArgumentException("Unreadable screenshot image")

        val maxDim = 3840
        var sample = 1
        while (max(origW / sample, origH / sample) > maxDim) sample *= 2
        val bmp = BitmapFactory.decodeFile(
            imageFile.absolutePath,
            BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
        ) ?: throw IllegalStateException("Failed to decode image")

        val bw = bmp.width
        val bh = bmp.height
        val sx = origW.toFloat() / max(1, bw).toFloat()
        val sy = origH.toFloat() / max(1, bh).toFloat()

        val px = IntArray(bw * bh)
        bmp.getPixels(px, 0, bw, 0, 0, bw, bh)
        val gray = IntArray(bw * bh) { i ->
            val p = px[i]
            ((p ushr 16 and 0xFF) * 77 + (p ushr 8 and 0xFF) * 150 + (p and 0xFF) * 29) ushr 8
        }

        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        val allBlocks = ArrayList<OcrCand>()
        val allLines = ArrayList<OcrCand>()
        val allElems = ArrayList<OcrCand>()

        return try {
            // Pass 1: Full original frame
            val vt1 = Tasks.await(recognizer.process(InputImage.fromBitmap(bmp, 0)))
            ingestMlKitResult(vt1, gray, bw, bh, 0f, 0f, 1f, sx, sy, 0, allBlocks, allLines, allElems)

            // Pass 2: Overlapping tiles with OpenCV CLAHE + cubic upscale for dense tables, small fonts & colored UI
            val cols = if (bw >= 900) 2 else 1
            val rows = if (bh > bw * 1.45 && bh >= 1100) 3 else if (bh >= 800) 2 else 1
            if (cols > 1 || rows > 1 || max(bw, bh) >= 480) {
                val ovX = (bw * 0.14f / max(1, cols)).roundToInt().coerceIn(24, 140)
                val ovY = (bh * 0.14f / max(1, rows)).roundToInt().coerceIn(24, 140)
                val stepX = bw / cols
                val stepY = bh / rows
                for (r in 0 until rows) {
                    val ty0 = max(0, r * stepY - (if (r > 0) ovY else 0))
                    val ty1 = min(bh, if (r == rows - 1) bh else (r + 1) * stepY + ovY)
                    val th = ty1 - ty0
                    if (th < 16) continue
                    for (c in 0 until cols) {
                        val tx0 = max(0, c * stepX - (if (c > 0) ovX else 0))
                        val tx1 = min(bw, if (c == cols - 1) bw else (c + 1) * stepX + ovX)
                        val tw = tx1 - tx0
                        if (tw < 16) continue
                        val sub = Bitmap.createBitmap(bmp, tx0, ty0, tw, th)
                        val maxTileEdge = max(tw, th)
                        val tileScale = if (maxTileEdge < 1200) 1.55f else 1.2f
                        val enhTile = applyClaheTileBitmap(sub, tileScale)
                        sub.recycle()
                        try {
                            val vtTile = Tasks.await(recognizer.process(InputImage.fromBitmap(enhTile, 0)))
                            ingestMlKitResult(
                                vtTile, gray, bw, bh,
                                tx0 * tileScale, ty0 * tileScale, tileScale,
                                sx / tileScale, sy / tileScale,
                                1,
                                allBlocks, allLines, allElems
                            )
                        } finally {
                            enhTile.recycle()
                        }
                    }
                }
            }

            val cleanBlocks = dedupeCands(allBlocks, 0.96f, origH)
            val cleanLines = dedupeCands(allLines, 0.48f, origH)
            val cleanElems = dedupeCands(allElems, 0.45f, origH)

            fun toJsonArr(list: List<OcrCand>): JSONArray {
                val arr = JSONArray()
                for (c in list) {
                    arr.put(JSONObject().apply {
                        put("text", c.text)
                        put("x", c.x.roundToInt())
                        put("y", c.y.roundToInt())
                        put("w", max(2, c.w.roundToInt()))
                        put("h", max(2, c.h.roundToInt()))
                        put("angle", c.angle)
                        put("conf", c.conf)
                        put("contrast", c.contrast)
                        if (c.lang.isNotEmpty()) put("lang", c.lang)
                    })
                }
                return arr
            }

            val joinedText = cleanLines.joinToString("\n") { it.text }.ifBlank { vt1.text }
            JSONObject().apply {
                put("engine", "ML Kit Multi-Pass + OpenCV")
                put("text", joinedText)
                put("width", origW)
                put("height", origH)
                put("blocks", toJsonArr(cleanBlocks))
                put("lines", toJsonArr(cleanLines))
                put("elements", toJsonArr(cleanElems))
            }
        } finally {
            try { recognizer.close() } catch (_: Exception) {}
            bmp.recycle()
        }
    }

    /**
     * High-resolution local crop OCR with 2.5x OpenCV cubic upscale + CLAHE + border padding
     * when tapping a region that full-frame detection missed.
     */
    fun recognizeCrop(cropFile: File): JSONObject {
        val raw = BitmapFactory.decodeFile(cropFile.absolutePath, BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }) ?: return JSONObject().apply { put("text", "") }
        val pad = 18
        val padded = Bitmap.createBitmap(raw.width + pad * 2, raw.height + pad * 2, Bitmap.Config.ARGB_8888)
        val cv = Canvas(padded)
        // Edge-extend color instead of plain black/white box
        val pxEdge = raw.getPixel(0, 0)
        cv.drawColor(pxEdge)
        cv.drawBitmap(raw, pad.toFloat(), pad.toFloat(), null)
        val upScale = if (max(raw.width, raw.height) < 360) 2.4f else 1.5f
        val enh = applyClaheTileBitmap(padded, upScale)
        padded.recycle()
        raw.recycle()

        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        return try {
            val vt = Tasks.await(recognizer.process(InputImage.fromBitmap(enh, 0)))
            JSONObject().apply {
                put("text", vt.text.trim())
                put("engine", "ML Kit Crop HD")
            }
        } finally {
            try { recognizer.close() } catch (_: Exception) {}
            enh.recycle()
        }
    }

    /**
     * Reconstructs the background behind erased text or brushed repair marks using OpenCV Photo.inpaint
     * (Telea Fast Marching or Navier-Stokes fluid propagation) with table grid-line protection.
     */
    fun inpaintPatch(
        srcFile: File,
        maskFile: File?,
        outFile: File,
        method: String = "telea",
        radiusPx: Double = 4.0,
        fgHex: String = "#111111",
        bgHex: String = "#ffffff",
        bg2Hex: String = "#ffffff"
    ): Boolean {
        val srcBmp = BitmapFactory.decodeFile(srcFile.absolutePath, BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }) ?: return false
        val w = srcBmp.width
        val h = srcBmp.height
        if (w < 4 || h < 4) {
            srcBmp.recycle()
            return false
        }

        val maskBmpRaw = if (maskFile != null && maskFile.exists()) {
            BitmapFactory.decodeFile(maskFile.absolutePath, BitmapFactory.Options().apply {
                inPreferredConfig = Bitmap.Config.ARGB_8888
            })
        } else null

        val maskBytes = ByteArray(w * h)
        val gridProtect = ByteArray(w * h)
        var maskedCount = 0

        if (maskBmpRaw != null) {
            val scaledMask = if (maskBmpRaw.width != w || maskBmpRaw.height != h) {
                Bitmap.createScaledBitmap(maskBmpRaw, w, h, true).also { maskBmpRaw.recycle() }
            } else maskBmpRaw
            val mp = IntArray(w * h)
            scaledMask.getPixels(mp, 0, w, 0, 0, w, h)
            scaledMask.recycle()
            for (i in mp.indices) {
                val a = Color.alpha(mp[i])
                val r = Color.red(mp[i])
                if (a > 64 && (r > 64 || a > 128)) {
                    maskBytes[i] = 255.toByte()
                    maskedCount++
                }
            }
        } else {
            maskedCount = buildAutomaticTextMask(srcBmp, maskBytes, gridProtect, fgHex, bgHex, bg2Hex)
        }

        val outBmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        if (maskedCount == 0) {
            val px = IntArray(w * h)
            srcBmp.getPixels(px, 0, w, 0, 0, w, h)
            outBmp.setPixels(px, 0, w, 0, 0, w, h)
            srcBmp.recycle()
            FileOutputStream(outFile).use { outBmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
            outBmp.recycle()
            return true
        }

        val okCv = if (ensureOpenCv()) {
            try {
                val rgba = Mat()
                Utils.bitmapToMat(srcBmp, rgba)
                val rgb = Mat()
                Imgproc.cvtColor(rgba, rgb, Imgproc.COLOR_RGBA2RGB)

                val maskMat = Mat(h, w, CvType.CV_8UC1)
                maskMat.put(0, 0, maskBytes)

                // Dilate mask across anti-aliased glyph halos while strictly protecting continuous grid lines
                val dilK = if (radiusPx >= 4.2) 5.0 else 3.0
                val kernel = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(dilK, dilK))
                val maskDil = Mat()
                Imgproc.dilate(maskMat, maskDil, kernel)

                val dilArr = ByteArray(w * h)
                maskDil.get(0, 0, dilArr)
                for (i in dilArr.indices) {
                    if (gridProtect[i].toInt() != 0) dilArr[i] = 0
                }
                maskDil.put(0, 0, dilArr)

                val dstRgb = Mat()
                val rad = radiusPx.coerceIn(3.0, 9.0)
                val flag = if (method.equals("ns", ignoreCase = true)) Photo.INPAINT_NS else Photo.INPAINT_TELEA
                Photo.inpaint(rgb, maskDil, dstRgb, rad, flag)

                val dstRgba = Mat()
                Imgproc.cvtColor(dstRgb, dstRgba, Imgproc.COLOR_RGB2RGBA)
                Utils.matToBitmap(dstRgba, outBmp)

                rgba.release(); rgb.release(); maskMat.release(); kernel.release()
                maskDil.release(); dstRgb.release(); dstRgba.release()
                true
            } catch (_: Throwable) {
                false
            }
        } else false

        if (!okCv) {
            fallbackIdwInpaint(srcBmp, maskBytes, outBmp)
        }

        srcBmp.recycle()
        FileOutputStream(outFile).use { outBmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        outBmp.recycle()
        return true
    }

    private fun parseHexRgb(hex: String, fallback: IntArray): IntArray {
        return try {
            val c = Color.parseColor(if (hex.startsWith("#")) hex else "#$hex")
            intArrayOf(Color.red(c), Color.green(c), Color.blue(c))
        } catch (_: Exception) {
            fallback
        }
    }

    private fun buildAutomaticTextMask(
        src: Bitmap,
        maskOut: ByteArray,
        gridProtectOut: ByteArray,
        fgHex: String,
        bgHex: String,
        bg2Hex: String
    ): Int {
        val w = src.width
        val h = src.height
        val px = IntArray(w * h)
        src.getPixels(px, 0, w, 0, 0, w, h)

        val fg = parseHexRgb(fgHex, intArrayOf(17, 17, 17))
        val bgTop = parseHexRgb(bgHex, intArrayOf(255, 255, 255))
        val bgBot = parseHexRgb(bg2Hex, bgTop)

        val bgMidR = (bgTop[0] + bgBot[0]) * 0.5
        val bgMidG = (bgTop[1] + bgBot[1]) * 0.5
        val bgMidB = (bgTop[2] + bgBot[2]) * 0.5
        val fgDist = max(36.0, hypot((fg[0] - bgMidR), hypot(fg[1] - bgMidG, fg[2] - bgMidB)))
        val thr = (fgDist * 0.16).coerceIn(14.0, 42.0)

        val fgLum = 0.299 * fg[0] + 0.587 * fg[1] + 0.114 * fg[2]
        val bgLum = 0.299 * bgMidR + 0.587 * bgMidG + 0.114 * bgMidB
        val darkInkOnLight = fgLum <= bgLum

        val padX = max(1, min(3, (w * 0.02).roundToInt()))
        val padY = max(1, min(3, (h * 0.04).roundToInt()))

        // Measure row/column line continuity relative to immediate neighbors so table borders/rules stay intact
        val dPx = DoubleArray(w * h)
        val lumArr = DoubleArray(w * h)
        for (i in px.indices) {
            val c = px[i]
            val r = Color.red(c); val g = Color.green(c); val b = Color.blue(c)
            lumArr[i] = 0.299 * r + 0.587 * g + 0.114 * b
            dPx[i] = hypot(r - bgMidR, hypot(g - bgMidG, b - bgMidB))
        }

        for (y in 0 until h) {
            val upY = max(0, y - 3)
            val dnY = min(h - 1, y + 3)
            var spanSum = 0.0
            for (x in 0 until w) spanSum += lumArr[y * w + x]
            val meanY = spanSum / max(1, w)
            var consistentLine = 0
            for (x in 0 until w) {
                val lv = lumArr[y * w + x]
                val nb = (lumArr[upY * w + x] + lumArr[dnY * w + x]) * 0.5
                if (abs(lv - meanY) < 22.0 && abs(lv - nb) > 18.0) consistentLine++
            }
            if (consistentLine >= (w * 0.85).roundToInt()) {
                for (x in 0 until w) gridProtectOut[y * w + x] = 1
            }
        }
        for (x in 0 until w) {
            val lfX = max(0, x - 3)
            val rtX = min(w - 1, x + 3)
            var spanSum = 0.0
            for (y in 0 until h) spanSum += lumArr[y * w + x]
            val meanX = spanSum / max(1, h)
            var consistentLine = 0
            for (y in 0 until h) {
                val lv = lumArr[y * w + x]
                val nb = (lumArr[y * w + lfX] + lumArr[y * w + rtX]) * 0.5
                if (abs(lv - meanX) < 22.0 && abs(lv - nb) > 18.0) consistentLine++
            }
            if (consistentLine >= (h * 0.85).roundToInt()) {
                for (y in 0 until h) gridProtectOut[y * w + x] = 1
            }
        }

        // OpenCV multi-cue stroke segmentation: morphological BlackHat/TopHat + local adaptive threshold
        var adaptArr: ByteArray? = null
        var morphArr: ByteArray? = null
        if (ensureOpenCv() && w >= 12 && h >= 12) {
            try {
                val rgba = Mat()
                Utils.bitmapToMat(src, rgba)
                val grayMat = Mat()
                Imgproc.cvtColor(rgba, grayMat, Imgproc.COLOR_RGBA2GRAY)

                val blk = ((min(w, h) * 0.65).roundToInt() or 1).coerceIn(11, 51)
                val tType = if (darkInkOnLight) Imgproc.THRESH_BINARY_INV else Imgproc.THRESH_BINARY
                val bin = Mat()
                Imgproc.adaptiveThreshold(grayMat, bin, 255.0, Imgproc.ADAPTIVE_THRESH_GAUSSIAN_C, tType, blk, 6.0)
                adaptArr = ByteArray(w * h).also { bin.get(0, 0, it) }

                val mSz = ((min(w, h) * 0.34).roundToInt() or 1).coerceIn(7, 21).toDouble()
                val mKer = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(mSz, mSz))
                val morph = Mat()
                val mOp = if (darkInkOnLight) Imgproc.MORPH_BLACKHAT else Imgproc.MORPH_TOPHAT
                Imgproc.morphologyEx(grayMat, morph, mOp, mKer)
                val mThr = Mat()
                Imgproc.threshold(morph, mThr, max(16.0, fgDist * 0.14).coerceAtMost(48.0), 255.0, Imgproc.THRESH_BINARY)
                morphArr = ByteArray(w * h).also { mThr.get(0, 0, it) }

                rgba.release(); grayMat.release(); bin.release(); mKer.release(); morph.release(); mThr.release()
            } catch (_: Throwable) { }
        }

        var count = 0
        val yMin = min(padY, 1)
        val yMax = max(yMin + 1, h - yMin)
        val xMin = min(padX, 1)
        val xMax = max(xMin + 1, w - xMin)
        val vx = fg[0] - bgMidR
        val vy = fg[1] - bgMidG
        val vz = fg[2] - bgMidB
        val vLen2 = max(1.0, vx * vx + vy * vy + vz * vz)

        for (y in yMin until yMax) {
            for (x in xMin until xMax) {
                val idx = y * w + x
                if (gridProtectOut[idx].toInt() != 0) continue
                val c = px[idx]
                val r = Color.red(c); val g = Color.green(c); val b = Color.blue(c)
                val dBg = dPx[idx]
                val dFg = hypot((r - fg[0]).toDouble(), hypot((g - fg[1]).toDouble(), (b - fg[2]).toDouble()))
                val adaptHit = adaptArr == null || adaptArr[idx].toInt() != 0
                val morphHit = morphArr != null && morphArr[idx].toInt() != 0

                val dr0 = r - bgMidR; val dg0 = g - bgMidG; val db0 = b - bgMidB
                val tRamp = (dr0 * vx + dg0 * vy + db0 * vz) / vLen2
                val perp = hypot(dr0 - tRamp * vx, hypot(dg0 - tRamp * vy, db0 - tRamp * vz))
                val onGlyphRamp = tRamp in 0.14..1.25 && perp <= max(32.0, fgDist * 0.24)

                // Match text color/anti-aliased ramp OR local stroke extraction while avoiding erasing unrelated shapes
                val strongFgMatch = dFg < max(52.0, fgDist * 0.45) && (adaptHit || morphHit || dFg < dBg * 1.25)
                val localStrokeMatch = morphHit && adaptHit && (dFg < fgDist * 0.72 || abs(lumArr[idx] - fgLum) < abs(lumArr[idx] - bgLum) * 1.45)
                val uniformBgDelta = adaptHit && dFg < dBg * 1.65 && dBg > thr
                if (strongFgMatch || onGlyphRamp || localStrokeMatch || uniformBgDelta) {
                    maskOut[idx] = 255.toByte()
                    count++
                }
            }
        }

        // Last-resort safety: if strict pass missed low-contrast text, fall back to pure morphological/adaptive stroke mask
        if (count == 0 && (morphArr != null || adaptArr != null)) {
            for (y in 1 until h - 1) {
                for (x in 1 until w - 1) {
                    val idx = y * w + x
                    if (gridProtectOut[idx].toInt() != 0) continue
                    val hit = (morphArr != null && morphArr[idx].toInt() != 0) ||
                        (adaptArr != null && adaptArr[idx].toInt() != 0 && dPx[idx] > 14.0)
                    if (hit) {
                        maskOut[idx] = 255.toByte()
                        count++
                    }
                }
            }
        }
        return count
    }

    private fun fallbackIdwInpaint(src: Bitmap, mask: ByteArray, dst: Bitmap) {
        val w = src.width
        val h = src.height
        val px = IntArray(w * h)
        src.getPixels(px, 0, w, 0, 0, w, h)
        val rf = FloatArray(w * h)
        val gf = FloatArray(w * h)
        val bf = FloatArray(w * h)
        val maskList = ArrayList<Int>(w * h / 4)

        for (i in px.indices) {
            rf[i] = Color.red(px[i]).toFloat()
            gf[i] = Color.green(px[i]).toFloat()
            bf[i] = Color.blue(px[i]).toFloat()
            if (mask[i].toInt() != 0) maskList.add(i)
        }
        for (i in maskList) {
            val x = i % w
            val y = i / w
            var lx = x - 1; while (lx > 0 && mask[y * w + lx].toInt() != 0) lx--
            var rx = x + 1; while (rx < w - 1 && mask[y * w + rx].toInt() != 0) rx++
            var uy = y - 1; while (uy > 0 && mask[uy * w + x].toInt() != 0) uy--
            var dy = y + 1; while (dy < h - 1 && mask[dy * w + x].toInt() != 0) dy++
            var sr = 0f; var sg = 0f; var sb = 0f; var sw = 0f
            val pts = arrayOf(
                intArrayOf(y * w + lx, x - lx),
                intArrayOf(y * w + rx, rx - x),
                intArrayOf(uy * w + x, y - uy),
                intArrayOf(dy * w + x, dy - y)
            )
            for (pt in pts) {
                val idx = pt[0]
                if (mask[idx].toInt() == 0) {
                    val d = max(1, pt[1]).toFloat()
                    val weight = 1f / (d * d)
                    sr += Color.red(px[idx]) * weight
                    sg += Color.green(px[idx]) * weight
                    sb += Color.blue(px[idx]) * weight
                    sw += weight
                }
            }
            if (sw > 0f) {
                rf[i] = sr / sw; gf[i] = sg / sw; bf[i] = sb / sw
            }
        }
        for (it in 0 until 8) {
            for (i in maskList) {
                val x = i % w; val y = i / w
                if (x in 1 until w - 1 && y in 1 until h - 1) {
                    rf[i] = (rf[i - 1] + rf[i + 1] + rf[i - w] + rf[i + w]) * 0.25f
                    gf[i] = (gf[i - 1] + gf[i + 1] + gf[i - w] + gf[i + w]) * 0.25f
                    bf[i] = (bf[i - 1] + bf[i + 1] + bf[i - w] + bf[i + w]) * 0.25f
                }
            }
        }
        for (i in maskList) {
            px[i] = Color.rgb(
                rf[i].roundToInt().coerceIn(0, 255),
                gf[i].roundToInt().coerceIn(0, 255),
                bf[i].roundToInt().coerceIn(0, 255)
            )
        }
        dst.setPixels(px, 0, w, 0, 0, w, h)
    }

    /**
     * Warps [srcFile] with arbitrary 4 normalized corner coordinates [tlX,tlY, trX,trY, brX,brY, blX,blY]
     * using OpenCV Imgproc.warpPerspective (or Android Matrix.setPolyToPoly fallback).
     */
    fun warpPerspective(
        srcFile: File,
        outFile: File,
        cornersNorm: FloatArray,
        outW: Int,
        outH: Int
    ): Boolean {
        if (cornersNorm.size < 8) return false
        val srcBmp = BitmapFactory.decodeFile(srcFile.absolutePath, BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }) ?: return false
        val sw = srcBmp.width.toFloat()
        val sh = srcBmp.height.toFloat()
        val targetW = outW.coerceIn(16, 4096)
        val targetH = outH.coerceIn(16, 4096)

        val dstBmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
        val okCv = if (ensureOpenCv()) {
            try {
                val srcMat = Mat()
                Utils.bitmapToMat(srcBmp, srcMat)
                val srcPts = MatOfPoint2f(
                    Point((cornersNorm[0] * sw).toDouble(), (cornersNorm[1] * sh).toDouble()),
                    Point((cornersNorm[2] * sw).toDouble(), (cornersNorm[3] * sh).toDouble()),
                    Point((cornersNorm[4] * sw).toDouble(), (cornersNorm[5] * sh).toDouble()),
                    Point((cornersNorm[6] * sw).toDouble(), (cornersNorm[7] * sh).toDouble())
                )
                val dstPts = MatOfPoint2f(
                    Point(0.0, 0.0),
                    Point(targetW.toDouble(), 0.0),
                    Point(targetW.toDouble(), targetH.toDouble()),
                    Point(0.0, targetH.toDouble())
                )
                val xform = Imgproc.getPerspectiveTransform(srcPts, dstPts)
                val dstMat = Mat()
                Imgproc.warpPerspective(
                    srcMat, dstMat, xform,
                    Size(targetW.toDouble(), targetH.toDouble()),
                    Imgproc.INTER_LINEAR,
                    org.opencv.core.Core.BORDER_REPLICATE
                )
                Utils.matToBitmap(dstMat, dstBmp)
                srcMat.release(); srcPts.release(); dstPts.release(); xform.release(); dstMat.release()
                true
            } catch (_: Throwable) {
                false
            }
        } else false

        if (!okCv) {
            val mat = Matrix()
            val sPts = floatArrayOf(
                cornersNorm[0] * sw, cornersNorm[1] * sh,
                cornersNorm[2] * sw, cornersNorm[3] * sh,
                cornersNorm[4] * sw, cornersNorm[5] * sh,
                cornersNorm[6] * sw, cornersNorm[7] * sh
            )
            val dPts = floatArrayOf(
                0f, 0f,
                targetW.toFloat(), 0f,
                targetW.toFloat(), targetH.toFloat(),
                0f, targetH.toFloat()
            )
            mat.setPolyToPoly(sPts, 0, dPts, 0, 4)
            val canvas = Canvas(dstBmp)
            canvas.drawBitmap(srcBmp, mat, android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG or android.graphics.Paint.FILTER_BITMAP_FLAG))
        }

        srcBmp.recycle()
        FileOutputStream(outFile).use { dstBmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        dstBmp.recycle()
        return true
    }
}
