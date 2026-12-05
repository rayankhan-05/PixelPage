package com.toolpage.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/**
 * Shared incoming-document extractor and cache stager for VIEW / SEND / SEND_MULTIPLE intents.
 */
object IncomingIntentHelper {
    const val EXTRA_STAGED_INCOMING_JSON = "__pp_staged_incoming_json"
    const val EXTRA_HANDLED = "__pp_handled"

    fun extractUrisFromIntent(i: Intent): List<Uri> {
        val out = LinkedHashSet<Uri>()
        when (i.action) {
            Intent.ACTION_VIEW -> { i.data?.let { out.add(it) } }
            Intent.ACTION_SEND -> {
                val u = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                else @Suppress("DEPRECATION") i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
                u?.let { out.add(it) }
                i.data?.let { out.add(it) }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val list = if (Build.VERSION.SDK_INT >= 33) i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                else @Suppress("DEPRECATION") i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
                list?.forEach { out.add(it) }
            }
        }
        val clip = i.clipData
        if (out.isEmpty() && clip != null) {
            for (idx in 0 until clip.itemCount) {
                clip.getItemAt(idx)?.uri?.let { out.add(it) }
            }
        }
        return out.toList()
    }

    fun isIncomingDocumentAction(act: String?): Boolean {
        return act == Intent.ACTION_VIEW || act == Intent.ACTION_SEND || act == Intent.ACTION_SEND_MULTIPLE
    }

    fun pruneOldIncoming(cacheDir: File, maxAgeMs: Long = 300_000L) {
        try {
            val cutoff = System.currentTimeMillis() - maxAgeMs
            val dir = File(cacheDir, "incoming")
            if (dir.exists()) {
                dir.listFiles()?.forEach {
                    if (it.lastModified() < cutoff) it.deleteRecursively()
                }
            }
        } catch (_: Exception) {}
    }

    fun stageIncomingIntent(context: Context, view: Intent?): JSONArray? {
        val i = view ?: return null
        val act = i.action ?: return null
        if (!isIncomingDocumentAction(act)) return null
        val uris = extractUrisFromIntent(i)
        if (uris.isEmpty()) return null

        val cr = context.contentResolver
        val dir = File(context.cacheDir, "incoming").apply { mkdirs() }
        pruneOldIncoming(context.cacheDir)

        val arr = JSONArray()
        val ts = System.currentTimeMillis()
        val nonce = System.nanoTime() and 0xFFFFFFL
        uris.forEachIndexed { idx, uri ->
            try {
                if ((i.flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
                    try {
                        cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    } catch (_: Exception) {}
                }
                val crMime = (cr.getType(uri) ?: i.type ?: "").lowercase(java.util.Locale.US)
                var displayName = ""
                cr.query(uri, null, null, null, null)?.use { c ->
                    val ix = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (ix >= 0 && c.moveToFirst()) displayName = (c.getString(ix) ?: "").trim()
                }
                if (displayName.isBlank()) {
                    displayName = (uri.lastPathSegment?.substringAfterLast('/')?.substringAfterLast(':') ?: "document_$idx").trim()
                }
                var ext = displayName.substringAfterLast('.', "").lowercase(java.util.Locale.US).trim()
                if (ext.isBlank() || ext.length > 6 || ext == displayName.lowercase(java.util.Locale.US)) {
                    ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(crMime) ?: when {
                        crMime.contains("pdf") -> "pdf"
                        crMime.contains("wordprocessingml") -> "docx"
                        crMime == "application/msword" || crMime == "application/vnd.ms-word" -> "doc"
                        crMime.contains("spreadsheetml") -> "xlsx"
                        crMime == "application/vnd.ms-excel" -> "xls"
                        crMime.contains("presentationml") -> "pptx"
                        crMime.contains("powerpoint") -> "ppt"
                        crMime.contains("svg") -> "svg"
                        crMime.contains("csv") -> "csv"
                        crMime.contains("markdown") -> "md"
                        crMime.contains("html") -> "html"
                        crMime.contains("rtf") -> "rtf"
                        crMime.startsWith("text/") -> "txt"
                        crMime.startsWith("image/") -> "jpg"
                        else -> "bin"
                    }
                }
                val safeDisk = "item_${idx}_${ts}_${nonce}.${ext.replace(Regex("[^a-z0-9]"), "").ifEmpty { "bin" }}"
                val f = File(dir, safeDisk)
                cr.openInputStream(uri)?.use { inp -> FileOutputStream(f).use { inp.copyTo(it) } }
                if (!f.exists() || f.length() == 0L) {
                    f.delete()
                    return@forEachIndexed
                }
                val head = ByteArray(minOf(4096, f.length().toInt()))
                f.inputStream().use { it.read(head) }
                val headAscii = String(head, Charsets.US_ASCII)
                val isZip = head.size >= 4 && head[0] == 0x50.toByte() && head[1] == 0x4B.toByte()
                val isCfb = head.size >= 8 && head[0] == 0xD0.toByte() && head[1] == 0xCF.toByte() &&
                    head[2] == 0x11.toByte() && head[3] == 0xE0.toByte()
                if (ext in listOf("bin", "zip") && headAscii.trimStart().startsWith("%PDF-")) {
                    ext = "pdf"
                } else if (isZip && (ext in listOf("bin", "zip", "doc", "ppt", "xls"))) {
                    try {
                        java.util.zip.ZipFile(f).use { zf ->
                            ext = when {
                                zf.getEntry("ppt/presentation.xml") != null -> "pptx"
                                zf.getEntry("word/document.xml") != null -> "docx"
                                zf.getEntry("xl/workbook.xml") != null -> "xlsx"
                                else -> ext
                            }
                        }
                    } catch (_: Exception) {}
                } else if (isCfb && ext in listOf("bin", "doc", "ppt", "xls")) {
                    val probeLen = minOf(65536, f.length().toInt())
                    val probe = ByteArray(probeLen)
                    f.inputStream().use { it.read(probe) }
                    val utf16Ascii = StringBuilder()
                    var k = 0
                    while (k + 1 < probe.size) {
                        val ch = (probe[k].toInt() and 0xFF) or ((probe[k + 1].toInt() and 0xFF) shl 8)
                        if (ch in 32..126) utf16Ascii.append(ch.toChar())
                        k += 2
                    }
                    val dirStr = utf16Ascii.toString()
                    ext = when {
                        dirStr.contains("PowerPoint Document") -> "ppt"
                        dirStr.contains("WordDocument") -> "doc"
                        dirStr.contains("Workbook") || dirStr.contains("Book") -> "xls"
                        crMime.contains("powerpoint") || displayName.lowercase(java.util.Locale.US).contains("ppt") -> "ppt"
                        else -> if (ext == "bin") "doc" else ext
                    }
                }
                if (ext != "bin" && !displayName.lowercase(java.util.Locale.US).endsWith(".$ext")) {
                    displayName = "$displayName.$ext"
                }
                val finalSafeDisk = "item_${idx}_${ts}_${nonce}.${ext.replace(Regex("[^a-z0-9]"), "").ifEmpty { "bin" }}"
                val finalFile = if (finalSafeDisk != safeDisk) {
                    val nf = File(dir, finalSafeDisk)
                    if (f.renameTo(nf)) nf else f
                } else f
                arr.put(JSONObject().apply {
                    put("url", "https://${WebViewAssetLoader.DEFAULT_DOMAIN}/incoming/${finalFile.name}?t=$ts")
                    put("name", displayName)
                    put("mime", crMime)
                    put("ext", ext)
                })
            } catch (_: Exception) {}
        }
        return if (arr.length() > 0) arr else null
    }
}
