package com.toolpage.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Thread-safe manager around Android's native PDFium-backed [PdfRenderer].
 * Renders base pages and zoomed viewport tiles for PixelPage's PDF Viewer so typography,
 * embedded/standard fonts, CMaps, symbols, clipping paths, and transparency match the
 * device's built-in PDF viewer identically while keeping zero-copy WebView PNG streaming.
 */
class PdfNativeManager(private val context: Context) {

    private class WriteSession(val tmpFile: File, val out: FileOutputStream)

    private class NativeDoc(
        val id: String,
        val file: File,
        val pfd: ParcelFileDescriptor,
        val renderer: PdfRenderer,
        val pageSizes: List<Pair<Int, Int>>,
        val lock: ReentrantLock = ReentrantLock(),
        @Volatile var closed: Boolean = false
    )

    private val cacheDir = File(context.cacheDir, "pdf_view_native").apply { mkdirs() }
    private val seq = AtomicInteger(0)
    private val sessions = ConcurrentHashMap<String, WriteSession>()
    private val docs = ConcurrentHashMap<String, NativeDoc>()

    fun clearDiskCache() {
        closeAll()
        try {
            cacheDir.listFiles()?.forEach { it.delete() }
        } catch (_: Exception) {}
    }

    fun beginWrite(): String {
        cacheDir.mkdirs()
        val token = "nv_${System.currentTimeMillis()}_${seq.incrementAndGet()}"
        val tmp = File(cacheDir, "$token.pdf.tmp")
        sessions[token] = WriteSession(tmp, FileOutputStream(tmp))
        return token
    }

    fun writeChunk(token: String, b64: String): Boolean {
        val sess = sessions[token] ?: return false
        return try {
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            sess.out.write(bytes)
            true
        } catch (_: Exception) {
            abortWrite(token)
            false
        }
    }

    fun abortWrite(token: String) {
        val sess = sessions.remove(token) ?: return
        try { sess.out.close() } catch (_: Exception) {}
        try { sess.tmpFile.delete() } catch (_: Exception) {}
    }

    fun finishAndOpen(token: String): String {
        val sess = sessions.remove(token)
            ?: return JSONObject().put("ok", false).put("fallback", true).toString()
        val pdfFile = File(cacheDir, "$token.pdf")
        try {
            sess.out.flush()
            sess.out.close()
        } catch (_: Exception) {
            try { sess.tmpFile.delete() } catch (_: Exception) {}
            return JSONObject().put("ok", false).put("fallback", true).toString()
        }

        if (!sess.tmpFile.exists() || sess.tmpFile.length() == 0L || !sess.tmpFile.renameTo(pdfFile)) {
            try { sess.tmpFile.delete() } catch (_: Exception) {}
            return JSONObject().put("ok", false).put("fallback", true).toString()
        }

        var pfd: ParcelFileDescriptor? = null
        var renderer: PdfRenderer? = null
        return try {
            pfd = ParcelFileDescriptor.open(pdfFile, ParcelFileDescriptor.MODE_READ_ONLY)
            renderer = PdfRenderer(pfd)
            val count = renderer.pageCount
            val sizes = ArrayList<Pair<Int, Int>>(count)
            val sizesJson = JSONArray()
            for (i in 0 until count) {
                val pg = renderer.openPage(i)
                try {
                    sizes.add(pg.width to pg.height)
                    sizesJson.put(JSONArray().put(pg.width).put(pg.height))
                } finally {
                    pg.close()
                }
            }
            val entry = NativeDoc(token, pdfFile, pfd, renderer, sizes)
            docs[token] = entry
            JSONObject().apply {
                put("ok", true)
                put("docId", token)
                put("pageCount", count)
                put("sizes", sizesJson)
            }.toString()
        } catch (_: Throwable) {
            try { renderer?.close() } catch (_: Exception) {}
            try { pfd?.close() } catch (_: Exception) {}
            try { pdfFile.delete() } catch (_: Exception) {}
            JSONObject().put("ok", false).put("fallback", true).toString()
        }
    }

    fun closeDoc(docId: String?) {
        if (docId.isNullOrBlank()) return
        val entry = docs.remove(docId) ?: return
        entry.closed = true
        entry.lock.withLock {
            try { entry.renderer.close() } catch (_: Exception) {}
            try { entry.pfd.close() } catch (_: Exception) {}
            try { entry.file.delete() } catch (_: Exception) {}
        }
    }

    fun closeAll() {
        sessions.keys.toList().forEach { abortWrite(it) }
        docs.keys.toList().forEach { closeDoc(it) }
    }

    fun renderPngFromUri(uri: Uri): ByteArray? {
        val docId = uri.getQueryParameter("doc") ?: return null
        val page1 = uri.getQueryParameter("p")?.toIntOrNull() ?: return null
        val fullW = uri.getQueryParameter("fw")?.toIntOrNull() ?: return null
        val fullH = uri.getQueryParameter("fh")?.toIntOrNull() ?: return null
        val ox = uri.getQueryParameter("ox")?.toIntOrNull() ?: 0
        val oy = uri.getQueryParameter("oy")?.toIntOrNull() ?: 0
        val outW = uri.getQueryParameter("w")?.toIntOrNull() ?: return null
        val outH = uri.getQueryParameter("h")?.toIntOrNull() ?: return null
        val rot = uri.getQueryParameter("rot")?.toIntOrNull() ?: 0
        return renderRegionPng(docId, page1, fullW, fullH, ox, oy, outW, outH, rot)
    }

    fun renderRegionPng(
        docId: String,
        page1Based: Int,
        fullW: Int,
        fullH: Int,
        ox: Int,
        oy: Int,
        outW: Int,
        outH: Int,
        viewRot: Int
    ): ByteArray? {
        val entry = docs[docId] ?: return null
        if (entry.closed) return null
        if (outW !in 1..4096 || outH !in 1..4096 || fullW < 1 || fullH < 1) return null
        val pageIdx = page1Based - 1
        if (pageIdx !in 0 until entry.pageSizes.size) return null

        return try {
            entry.lock.withLock {
                if (entry.closed) return null
                val pg = entry.renderer.openPage(pageIdx)
                try {
                    val pw = pg.width.toFloat().coerceAtLeast(1f)
                    val ph = pg.height.toFloat().coerceAtLeast(1f)
                    val r = ((viewRot % 360) + 360) % 360
                    val rotW = if (r == 90 || r == 270) ph else pw
                    val rotH = if (r == 90 || r == 270) pw else ph
                    val sx = fullW.toFloat() / rotW
                    val sy = fullH.toFloat() / rotH

                    val m = Matrix()
                    when (r) {
                        90 -> {
                            m.postRotate(90f)
                            m.postTranslate(ph, 0f)
                        }
                        180 -> {
                            m.postRotate(180f)
                            m.postTranslate(pw, ph)
                        }
                        270 -> {
                            m.postRotate(270f)
                            m.postTranslate(0f, pw)
                        }
                    }
                    m.postScale(sx, sy)
                    m.postTranslate(-ox.toFloat(), -oy.toFloat())

                    val bmp = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
                    try {
                        bmp.eraseColor(Color.WHITE)
                        pg.render(bmp, null, m, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        val baos = ByteArrayOutputStream(65536)
                        bmp.compress(Bitmap.CompressFormat.PNG, 100, baos)
                        baos.toByteArray()
                    } finally {
                        bmp.recycle()
                    }
                } finally {
                    pg.close()
                }
            }
        } catch (_: Throwable) {
            null
        }
    }
}
