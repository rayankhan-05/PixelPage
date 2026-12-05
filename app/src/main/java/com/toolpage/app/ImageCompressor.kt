package com.toolpage.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.os.Build
import androidx.exifinterface.media.ExifInterface
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.CRC32
import java.util.zip.Deflater
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * High-speed native Android Image Compression engine for PixelPage.
 *
 * Uses single-decode EXIF-aware bitmap loading, rate-prediction initial quality estimation,
 * log-secant quality convergence, single-jump dimension scaling only when required,
 * pooled ByteArrayOutputStream reuse (zero trial disk I/O), and indexed RGBA PNG encoding
 * with full transparency preservation for WebP and PNG.
 */
object ImageCompressor {

    private val cancelledReqs = ConcurrentHashMap.newKeySet<String>()

    fun compCacheDir(context: Context): File = File(context.cacheDir, "compcache").apply { mkdirs() }

    fun cancelRun(reqId: String) {
        if (reqId.isNotEmpty()) cancelledReqs.add(reqId)
    }

    private suspend fun checkCancel(reqId: String) {
        currentCoroutineContext().ensureActive()
        if (reqId.isNotEmpty() && cancelledReqs.contains(reqId)) {
            throw CancellationException("CANCELLED")
        }
    }

    private fun clamp(v: Double, lo: Double, hi: Double): Double = max(lo, min(hi, v))
    private fun clampInt(v: Int, lo: Int, hi: Int): Int = max(lo, min(hi, v))

    private fun readExifTransform(file: File): Int {
        return try {
            ExifInterface(file.absolutePath).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
        } catch (_: Exception) {
            ExifInterface.ORIENTATION_NORMAL
        }
    }

    private fun applyExif(bm: Bitmap, orientation: Int): Bitmap {
        val m = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> m.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> m.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> m.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.preScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.preScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { m.postRotate(90f); m.preScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { m.postRotate(270f); m.preScale(-1f, 1f) }
            else -> return bm
        }
        val out = Bitmap.createBitmap(bm, 0, 0, bm.width, bm.height, m, true)
        if (out !== bm) bm.recycle()
        return out
    }

    private fun prepareWorkingBitmap(src: Bitmap, w: Int, h: Int, flattenWhite: Boolean): Bitmap {
        val scaled = if (w == src.width && h == src.height) {
            if (flattenWhite && src.hasAlpha()) {
                val flat = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                val c = Canvas(flat)
                c.drawColor(Color.WHITE)
                c.drawBitmap(src, 0f, 0f, null)
                flat
            } else src
        } else {
            val rs = Bitmap.createScaledBitmap(src, w, h, true)
            if (flattenWhite && rs.hasAlpha()) {
                val flat = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                val c = Canvas(flat)
                c.drawColor(Color.WHITE)
                c.drawBitmap(rs, 0f, 0f, null)
                if (rs !== src) rs.recycle()
                flat
            } else rs
        }
        return scaled
    }

    private fun encodeToStream(
        bm: Bitmap,
        fmt: String,
        q: Int,
        baos: ByteArrayOutputStream
    ): ByteArray {
        baos.reset()
        val cf = when (fmt) {
            "webp" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Bitmap.CompressFormat.WEBP_LOSSY
            } else {
                @Suppress("DEPRECATION")
                Bitmap.CompressFormat.WEBP
            }
            "png" -> Bitmap.CompressFormat.PNG
            else -> Bitmap.CompressFormat.JPEG
        }
        bm.compress(cf, q.coerceIn(1, 100), baos)
        return baos.toByteArray()
    }

    private fun buildIndexedPng(bm: Bitmap, maxColors: Int): ByteArray {
        val w = bm.width
        val h = bm.height
        val n = w * h
        val argb = IntArray(n)
        bm.getPixels(argb, 0, w, 0, 0, w, h)

        var hasAlpha = false
        val step = max(1, n / 75000)
        // Quantize to 5-bit RGB + 3-bit Alpha (18 bits -> HashMap of active buckets for speed & zero alloc bloat)
        val counts = HashMap<Int, Int>(4096)
        var i = 0
        while (i < n) {
            val p = argb[i]
            val a = (p ushr 24) and 255
            if (a < 254) hasAlpha = true
            val r = (p ushr 16) and 255
            val g = (p ushr 8) and 255
            val b = p and 255
            val key = ((r shr 3) shl 13) or ((g shr 3) shl 8) or ((b shr 3) shl 3) or (a shr 5)
            counts[key] = (counts[key] ?: 0) + 1
            i += step
        }
        // Quick full alpha check on corners/sparse pass if missed by stride
        if (!hasAlpha && bm.hasAlpha()) {
            var j = 0
            val ckStep = max(1, n / 16000)
            while (j < n) {
                if (((argb[j] ushr 24) and 255) < 254) {
                    hasAlpha = true
                    break
                }
                j += ckStep
            }
        }

        class ColorBucket(val r: Int, val g: Int, val b: Int, val a: Int, val c: Int)

        val buckets = ArrayList<ColorBucket>(counts.size)
        for ((k, c) in counts) {
            val r = min(255, ((k ushr 13) and 31) * 8 + 4)
            val g = min(255, ((k ushr 8) and 31) * 8 + 4)
            val b = min(255, ((k ushr 3) and 31) * 8 + 4)
            val a = if ((k and 7) == 7) 255 else min(255, (k and 7) * 36)
            buckets.add(ColorBucket(r, g, b, a, c))
        }
        if (buckets.isEmpty()) buckets.add(ColorBucket(0, 0, 0, 255, 1))

        val boxes = ArrayList<MutableList<ColorBucket>>(maxColors)
        boxes.add(buckets)
        while (boxes.size < maxColors) {
            var bestIdx = -1
            var bestScore = -1L
            for (bi in boxes.indices) {
                val bx = boxes[bi]
                if (bx.size < 2) continue
                var cSum = 0L
                for (p in bx) cSum += p.c
                if (cSum > bestScore) {
                    bestScore = cSum
                    bestIdx = bi
                }
            }
            if (bestIdx < 0) break
            val bx = boxes[bestIdx]
            var rMin = 255; var rMax = 0
            var gMin = 255; var gMax = 0
            var bMin = 255; var bMax = 0
            var aMin = 255; var aMax = 0
            var totalC = 0L
            for (p in bx) {
                if (p.r < rMin) rMin = p.r; if (p.r > rMax) rMax = p.r
                if (p.g < gMin) gMin = p.g; if (p.g > gMax) gMax = p.g
                if (p.b < bMin) bMin = p.b; if (p.b > bMax) bMax = p.b
                if (p.a < aMin) aMin = p.a; if (p.a > aMax) aMax = p.a
                totalC += p.c
            }
            val rr = rMax - rMin; val gr = gMax - gMin; val br = bMax - bMin; val ar = (aMax - aMin) * 2
            bx.sortWith { u, v ->
                when {
                    ar >= rr && ar >= gr && ar >= br -> u.a - v.a
                    rr >= gr && rr >= br -> u.r - v.r
                    gr >= br -> u.g - v.g
                    else -> u.b - v.b
                }
            }
            val half = totalC / 2
            var acc = 0L
            var cut = 1
            for (idx in bx.indices) {
                acc += bx[idx].c
                if (acc >= half) {
                    cut = max(1, min(bx.size - 1, idx + 1))
                    break
                }
            }
            val left = bx.subList(0, cut).toMutableList()
            val right = bx.subList(cut, bx.size).toMutableList()
            boxes[bestIdx] = left
            boxes.add(right)
        }

        val palSize = boxes.size
        val pr = IntArray(palSize)
        val pg = IntArray(palSize)
        val pb = IntArray(palSize)
        val pa = IntArray(palSize)
        for (pi in 0 until palSize) {
            val bx = boxes[pi]
            var sr = 0L; var sg = 0L; var sb = 0L; var sa = 0L; var sc = 0L
            for (p in bx) {
                val wC = p.c.toLong()
                sr += p.r * wC; sg += p.g * wC; sb += p.b * wC; sa += p.a * wC; sc += wC
            }
            val inv = max(1L, sc)
            pr[pi] = ((sr / inv).toInt()).coerceIn(0, 255)
            pg[pi] = ((sg / inv).toInt()).coerceIn(0, 255)
            pb[pi] = ((sb / inv).toInt()).coerceIn(0, 255)
            pa[pi] = if (hasAlpha) ((sa / inv).toInt()).coerceIn(0, 255) else 255
        }

        // Fast 4-bit-per-channel cached index lookup (65536 slots, O(1) per pixel)
        val lut = IntArray(65536) { -1 }
        val raw = ByteArray(h * (1 + w))
        var rp = 0
        for (y in 0 until h) {
            raw[rp++] = 0 // scanline filter None
            val rowOff = y * w
            for (x in 0 until w) {
                val p = argb[rowOff + x]
                val a = (p ushr 24) and 255
                val r = (p ushr 16) and 255
                val g = (p ushr 8) and 255
                val b = p and 255
                val key = ((r ushr 4) shl 12) or ((g ushr 4) shl 8) or ((b ushr 4) shl 4) or (a ushr 4)
                var best = lut[key]
                if (best < 0) {
                    var bestD = Int.MAX_VALUE
                    best = 0
                    for (k in 0 until palSize) {
                        val dr = pr[k] - r
                        val dg = pg[k] - g
                        val db = pb[k] - b
                        val da = if (hasAlpha) (pa[k] - a) * 2 else 0
                        val d = dr * dr + dg * dg + db * db + da * da
                        if (d < bestD) {
                            bestD = d
                            best = k
                        }
                    }
                    lut[key] = best
                }
                raw[rp++] = best.toByte()
            }
        }

        // Deflate raw scanlines at level 6 (great speed/ratio balance)
        val deflater = Deflater(6)
        deflater.setInput(raw)
        deflater.finish()
        val idatOut = ByteArrayOutputStream(raw.size / 3)
        val tmpBuf = ByteArray(16384)
        while (!deflater.finished()) {
            val cnt = deflater.deflate(tmpBuf)
            if (cnt > 0) idatOut.write(tmpBuf, 0, cnt) else break
        }
        deflater.end()
        val idatBytes = idatOut.toByteArray()

        val png = ByteArrayOutputStream(128 + palSize * 4 + idatBytes.size)
        // PNG Signature
        png.write(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10))
        val crc = CRC32()
        fun writeIntBE(out: ByteArrayOutputStream, v: Int) {
            out.write((v ushr 24) and 255)
            out.write((v ushr 16) and 255)
            out.write((v ushr 8) and 255)
            out.write(v and 255)
        }
        fun writeChunk(type: String, data: ByteArray) {
            writeIntBE(png, data.size)
            val tb = type.toByteArray(Charsets.US_ASCII)
            png.write(tb)
            png.write(data)
            crc.reset()
            crc.update(tb)
            crc.update(data)
            writeIntBE(png, crc.value.toInt())
        }

        // IHDR
        val ihdr = ByteArrayOutputStream(13)
        writeIntBE(ihdr, w)
        writeIntBE(ihdr, h)
        ihdr.write(8) // bit depth 8
        ihdr.write(3) // color type 3 (Indexed)
        ihdr.write(0); ihdr.write(0); ihdr.write(0)
        writeChunk("IHDR", ihdr.toByteArray())

        // PLTE
        val plte = ByteArray(palSize * 3)
        for (pi in 0 until palSize) {
            plte[pi * 3] = pr[pi].toByte()
            plte[pi * 3 + 1] = pg[pi].toByte()
            plte[pi * 3 + 2] = pb[pi].toByte()
        }
        writeChunk("PLTE", plte)

        // tRNS if any entry is non-opaque
        if (hasAlpha) {
            var lastTrans = -1
            for (pi in 0 until palSize) if (pa[pi] < 255) lastTrans = pi
            if (lastTrans >= 0) {
                val trns = ByteArray(lastTrans + 1) { idx -> pa[idx].toByte() }
                writeChunk("tRNS", trns)
            }
        }

        writeChunk("IDAT", idatBytes)
        writeChunk("IEND", ByteArray(0))
        return png.toByteArray()
    }

    suspend fun compressToTarget(
        context: Context,
        srcFile: File,
        outFile: File,
        origMime: String,
        targetKb: Int,
        fmtRaw: String,
        reqId: String
    ): JSONObject {
        val t0 = System.nanoTime()
        cancelledReqs.remove(reqId)
        val fmt = when (fmtRaw.lowercase()) {
            "webp", "image/webp" -> "webp"
            "png", "image/png" -> "png"
            else -> "jpeg"
        }
        val targetBytes = max(10 * 1024L, targetKb.toLong() * 1024L)

        // Step 1: Read bounds + EXIF without loading full pixel buffer
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(srcFile.absolutePath, boundsOpts)
        var rawW = boundsOpts.outWidth
        var rawH = boundsOpts.outHeight
        if (rawW <= 0 || rawH <= 0) throw IllegalStateException("Unsupported or corrupted image")

        val exifOrient = readExifTransform(srcFile)
        val swapped = exifOrient == ExifInterface.ORIENTATION_ROTATE_90 ||
            exifOrient == ExifInterface.ORIENTATION_ROTATE_270 ||
            exifOrient == ExifInterface.ORIENTATION_TRANSPOSE ||
            exifOrient == ExifInterface.ORIENTATION_TRANSVERSE
        val srcW = if (swapped) rawH else rawW
        val srcH = if (swapped) rawW else rawH

        val sameFmt = (fmt == "jpeg" && (origMime.contains("jpeg") || origMime.contains("jpg"))) ||
            (fmt == "webp" && origMime.contains("webp")) ||
            (fmt == "png" && origMime.contains("png"))

        if (sameFmt && srcFile.length() <= targetBytes) {
            srcFile.copyTo(outFile, overwrite = true)
            val elapsedMs = ((System.nanoTime() - t0) / 1_000_000L).toInt()
            return JSONObject().apply {
                put("width", srcW)
                put("height", srcH)
                put("outBytes", outFile.length())
                put("elapsedMs", elapsedMs)
                put("encodes", 0)
                put("same", true)
                put("mime", when (fmt) { "webp" -> "image/webp"; "png" -> "image/png"; else -> "image/jpeg" })
            }
        }

        checkCancel(reqId)

        // Decode source ONCE cleanly (apply inSampleSize only for ultra-large > 24MP inputs so OOM never occurs)
        val decOpts = BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
            var ss = 1
            while ((rawW.toLong() / ss) * (rawH.toLong() / ss) > 24_000_000L) ss *= 2
            inSampleSize = ss
        }
        var decoded = BitmapFactory.decodeFile(srcFile.absolutePath, decOpts)
            ?: throw IllegalStateException("Could not decode image")
        decoded = applyExif(decoded, exifOrient)

        val dW = decoded.width
        val dH = decoded.height
        val isWebp = fmt == "webp"
        val isPng = fmt == "png"
        val isJpeg = fmt == "jpeg"
        val baos = ByteArrayOutputStream(min(targetBytes.toInt() * 2, 262144).coerceAtLeast(32768))

        var encodes = 0
        var bestBytes: ByteArray? = null
        var bestW = dW
        var bestH = dH
        var smallestBytes: ByteArray? = null
        var smallestW = dW
        var smallestH = dH

        try {
            if (isPng) {
                var scale = 1.0
                for (iter in 0 until 6) {
                    checkCancel(reqId)
                    val w = max(16, (dW * scale).roundToInt())
                    val h = max(16, (dH * scale).roundToInt())
                    val work = prepareWorkingBitmap(decoded, w, h, flattenWhite = false)
                    try {
                        // First try 256-color indexed PNG
                        val colorsList = intArrayOf(256, 64, 24)
                        var hitScale = false
                        var minAtScale: ByteArray? = null
                        for (kColors in colorsList) {
                            checkCancel(reqId)
                            val b = buildIndexedPng(work, kColors)
                            encodes++
                            if (smallestBytes == null || b.size < smallestBytes!!.size) {
                                smallestBytes = b; smallestW = w; smallestH = h
                            }
                            if (minAtScale == null || b.size < minAtScale.size) minAtScale = b
                            if (b.size <= targetBytes) {
                                bestBytes = b; bestW = w; bestH = h
                                hitScale = true
                                break
                            }
                        }
                        if (hitScale) break
                        val curSize = minAtScale?.size ?: break
                        val ratio = sqrt((targetBytes * 0.90) / max(1, curSize))
                        scale *= clamp(ratio, 0.25, 0.85)
                        if (min(w, h) < 120) break
                    } finally {
                        if (work !== decoded) work.recycle()
                    }
                }
            } else {
                val qFloor = 25
                val qCeil = 95
                val minBppCap = if (isWebp) 0.14 else 0.22
                var scale = 1.0

                for (iter in 0 until 6) {
                    checkCancel(reqId)
                    val w = max(16, (dW * scale).roundToInt())
                    val h = max(16, (dH * scale).roundToInt())
                    val work = prepareWorkingBitmap(decoded, w, h, flattenWhite = isJpeg)
                    try {
                        val bpp = (targetBytes * 8.0) / max(1.0, w.toDouble() * h)
                        val relBpp = bpp / (if (isWebp) 0.65 else 1.0)
                        val qEst = clampInt((22.0 + 54.0 * relBpp.pow(0.52)).roundToInt(), qFloor + 2, qCeil)

                        var sFloor = -1
                        var bFloor: ByteArray? = null

                        // If bits-per-pixel budget is tight for current resolution, test qFloor ONCE first
                        if (bpp < minBppCap) {
                            bFloor = encodeToStream(work, fmt, qFloor, baos)
                            encodes++
                            sFloor = bFloor.size
                            if (smallestBytes == null || sFloor < smallestBytes!!.size) {
                                smallestBytes = bFloor; smallestW = w; smallestH = h
                            }
                            if (sFloor > targetBytes) {
                                val ratio = sqrt((targetBytes * 0.97) / max(1, sFloor))
                                val nextScale = scale * clamp(ratio, 0.28, 0.94)
                                if (min(w, h) <= 180 || nextScale * min(dW, dH) < 120) break
                                scale = nextScale
                                continue
                            } else {
                                bestBytes = bFloor; bestW = w; bestH = h
                            }
                        }

                        var loQ = if (sFloor > 0) qFloor else -1
                        var hiQ = -1
                        var sLo = sFloor
                        var sHi = -1

                        if (sFloor <= 0 || qEst > qFloor + 2) {
                            checkCancel(reqId)
                            val b1 = encodeToStream(work, fmt, qEst, baos)
                            encodes++
                            val s1 = b1.size
                            if (smallestBytes == null || s1 < smallestBytes!!.size) {
                                smallestBytes = b1; smallestW = w; smallestH = h
                            }
                            if (s1 <= targetBytes) {
                                bestBytes = b1; bestW = w; bestH = h
                                loQ = qEst; sLo = s1
                                if (s1 >= targetBytes * 0.90 || qEst >= qCeil - 1) break
                                // Test top bound once or close upward bracket
                                val probeUp = if (s1 >= targetBytes * 0.72) min(qCeil, qEst + 14) else qCeil
                                checkCancel(reqId)
                                val bUp = encodeToStream(work, fmt, probeUp, baos)
                                encodes++
                                val sUp = bUp.size
                                if (sUp <= targetBytes) {
                                    bestBytes = bUp; bestW = w; bestH = h
                                    loQ = probeUp; sLo = sUp
                                    if (probeUp >= qCeil || sUp >= targetBytes * 0.92) break
                                    hiQ = qCeil
                                } else {
                                    hiQ = probeUp; sHi = sUp
                                }
                            } else {
                                hiQ = qEst; sHi = s1
                                if (loQ < 0) {
                                    checkCancel(reqId)
                                    bFloor = encodeToStream(work, fmt, qFloor, baos)
                                    encodes++
                                    sFloor = bFloor.size
                                    if (smallestBytes == null || sFloor < smallestBytes!!.size) {
                                        smallestBytes = bFloor; smallestW = w; smallestH = h
                                    }
                                    if (sFloor > targetBytes) {
                                        val ratio = sqrt((targetBytes * 0.97) / max(1, sFloor))
                                        val nextScale = scale * clamp(ratio, 0.28, 0.94)
                                        if (min(w, h) <= 180 || nextScale * min(dW, dH) < 120) break
                                        scale = nextScale
                                        continue
                                    }
                                    bestBytes = bFloor; bestW = w; bestH = h
                                    loQ = qFloor; sLo = sFloor
                                }
                            }
                        } else {
                            hiQ = qCeil
                        }

                        // Up to 3 log-secant refinements inside confirmed valid bracket [loQ..hiQ]
                        for (step in 0 until 3) {
                            if (hiQ - loQ <= 3) break
                            if (bestBytes != null && bestBytes!!.size >= targetBytes * 0.93) break
                            checkCancel(reqId)
                            val frac = if (sHi > sLo && sLo > 0) {
                                clamp(
                                    (ln(targetBytes.toDouble()) - ln(sLo.toDouble())) /
                                        max(0.01, ln(sHi.toDouble()) - ln(sLo.toDouble())),
                                    0.18,
                                    0.82
                                )
                            } else 0.5
                            var mid = (loQ + frac * (hiQ - loQ)).roundToInt()
                            if (mid <= loQ) mid = loQ + 1
                            if (mid >= hiQ) mid = hiQ - 1
                            val bmTry = encodeToStream(work, fmt, mid, baos)
                            encodes++
                            val sm = bmTry.size
                            if (sm <= targetBytes) {
                                bestBytes = bmTry; bestW = w; bestH = h
                                loQ = mid; sLo = sm
                            } else {
                                hiQ = mid; sHi = sm
                            }
                        }
                        if (bestBytes != null) break
                    } finally {
                        if (work !== decoded) work.recycle()
                    }
                }
            }
        } finally {
            cancelledReqs.remove(reqId)
            decoded.recycle()
        }

        val finalBytes = bestBytes ?: smallestBytes ?: throw IllegalStateException("Compression produced empty result")
        val finalW = if (bestBytes != null) bestW else smallestW
        val finalH = if (bestBytes != null) bestH else smallestH

        FileOutputStream(outFile).use { fos ->
            fos.write(finalBytes)
            fos.flush()
        }
        val elapsedMs = ((System.nanoTime() - t0) / 1_000_000L).toInt()
        return JSONObject().apply {
            put("width", finalW)
            put("height", finalH)
            put("outBytes", finalBytes.size)
            put("elapsedMs", elapsedMs)
            put("encodes", encodes)
            put("same", false)
            put("mime", when (fmt) { "webp" -> "image/webp"; "png" -> "image/png"; else -> "image/jpeg" })
        }
    }
}
