package com.toolpage.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Presentation
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color
import android.hardware.display.DisplayManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.view.ActionMode
import android.view.Display
import android.view.Gravity
import android.view.Surface
import android.view.View
import android.widget.ImageView
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.canhub.cropper.CropImageContract
import com.canhub.cropper.CropImageContractOptions
import com.canhub.cropper.CropImageOptions
import com.canhub.cropper.CropImageView
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import kotlinx.coroutines.Job
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import android.widget.FrameLayout
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.Executors

/**
 * Hosts the offline Pixel Page web app (assets/index.html) in a WebView.
 * Native pieces: camera permission, CameraX document scanner, file picking, saving to Downloads, and sharing.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val BUILD_CACHE_TAG = "R6.01-20261207-r16"
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var web: WebView
    @Volatile private var allowNativeSelection: Boolean = false
    @Volatile private var activeRefreshRateHz: Float = 60f
    @Volatile private var isLightUiTheme: Boolean = false
    private var nativeScanner: NativeScannerOverlay? = null
    private var pendingNativeScanOpts: JSONObject? = null
    private val actScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val shotOcrJobs = java.util.concurrent.ConcurrentHashMap<String, Job>()
    private val shotStreams = java.util.concurrent.ConcurrentHashMap<String, FileOutputStream>()
    private val shotSeq = java.util.concurrent.atomic.AtomicInteger(0)
    private val compJobs = java.util.concurrent.ConcurrentHashMap<String, Job>()
    private val compStreams = java.util.concurrent.ConcurrentHashMap<String, FileOutputStream>()
    private val compSeq = java.util.concurrent.atomic.AtomicInteger(0)
    private var chooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermission: PermissionRequest? = null
    private var pendingSaveFile: File? = null
    private var pendingSaveAsFile: File? = null
    private var activeDocUri: Uri? = null
    private var activeDocName: String = ""
    private var slidePresentation: SlidePresentation? = null

    private inner class SlidePresentation(context: Context, display: Display) : Presentation(context, display) {
        private lateinit var imgView: ImageView
        override fun onCreate(savedInstanceState: Bundle?) {
            super.onCreate(savedInstanceState)
            val root = FrameLayout(context).apply {
                setBackgroundColor(Color.BLACK)
                imgView = ImageView(context).apply {
                    scaleType = ImageView.ScaleType.FIT_CENTER
                    layoutParams = FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        Gravity.CENTER
                    )
                }
                addView(imgView)
            }
            setContentView(root)
        }
        fun showSlideBytes(bytes: ByteArray) {
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return
            imgView.setImageBitmap(bmp)
        }
    }
    private var pageReady = false
    private var lastBack = 0L
    private var pendingOpen: String? = null

    private var out: FileOutputStream? = null
    private var outFile: File? = null
    private var outName = ""
    private var outMime = ""

    private var histOut: FileOutputStream? = null
    private var histOutTmpFile: File? = null
    private var histOutTargetFile: File? = null
    private val bgPool = Executors.newCachedThreadPool()
    private val pdfNative by lazy { PdfNativeManager(applicationContext) }
    private val offlineAi by lazy {
        OfflineTranslatorManager(applicationContext) { ev, code, ok, msg ->
            val state = when {
                ev == "download" && ok -> "ready"
                ev == "download" && !ok -> "error"
                ev == "progress" -> "progress"
                ev == "cancelled" -> "cancelled"
                ev == "delete" && ok -> "deleted"
                else -> "info"
            }
            val payload = JSONObject().apply {
                put("event", ev)
                put("state", state)
                put("code", code)
                put("ok", ok)
                put("installed", ev == "download" && ok)
                put("message", msg)
            }.toString()
            val js = "window.__onOfflineModelEvent&&window.__onOfflineModelEvent(${JSONObject.quote(payload)})"
            runOnUiThread { if (::web.isInitialized) web.evaluateJavascript(js, null) }
        }
    }

    private fun safeSeg(s: String, fallback: String = "file"): String {
        val clean = s.replace(Regex("[\\\\/:*?\"<>|\\r\\n]+"), "_").trim().trimStart('.')
        return clean.ifBlank { fallback }
    }

    private fun safeChild(root: File, vararg segments: String): File {
        var cur = root
        for (seg in segments) {
            cur = File(cur, safeSeg(seg, "item"))
        }
        val rootCanon = root.canonicalPath
        val curCanon = cur.canonicalPath
        if (curCanon != rootCanon && !curCanon.startsWith(rootCanon + File.separator)) {
            throw SecurityException("Blocked path traversal")
        }
        return cur
    }

    private fun historyRootDir(): File = File(filesDir, "history").apply { mkdirs() }

    private fun isNetworkAvailable(): Boolean {
        return try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            if (Build.VERSION.SDK_INT >= 23) {
                val net = cm.activeNetwork ?: return false
                val caps = cm.getNetworkCapabilities(net) ?: return false
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            } else {
                @Suppress("DEPRECATION")
                cm.activeNetworkInfo?.isConnected == true
            }
        } catch (_: Exception) {
            true
        }
    }

    private val pickFiles =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
            val cb = chooserCallback
            chooserCallback = null
            if (cb == null) return@registerForActivityResult
            if (r.resultCode != RESULT_OK || r.data == null) {
                cb.onReceiveValue(null)
                return@registerForActivityResult
            }
            val uris = mutableListOf<Uri>()
            val data = r.data!!
            val clip = data.clipData
            if (clip != null && clip.itemCount > 0) {
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { uris.add(it) }
                }
            }
            if (uris.isEmpty()) {
                data.data?.let { uris.add(it) }
            }
            if (uris.isEmpty()) {
                val parsed = WebChromeClient.FileChooserParams.parseResult(r.resultCode, data)
                if (parsed != null) uris.addAll(parsed)
            }
            if (uris.isEmpty()) {
                cb.onReceiveValue(null)
                return@registerForActivityResult
            }
            // Retain persistable URI permissions where provider grants them, and track active PDF URI.
            for (u in uris) {
                try {
                    contentResolver.takePersistableUriPermission(
                        u, Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                } catch (_: Exception) {}
                try {
                    contentResolver.takePersistableUriPermission(
                        u, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    )
                } catch (_: Exception) {}
            }
            val first = uris[0]
            val firstMime = contentResolver.getType(first) ?: ""
            val firstName = queryDisplayName(first)
            if (uris.size == 1 && (firstMime.contains("pdf", ignoreCase = true) || firstName.endsWith(".pdf", ignoreCase = true))) {
                activeDocUri = first
                activeDocName = firstName
            } else {
                activeDocUri = null
                activeDocName = ""
            }
            cb.onReceiveValue(uris.toTypedArray())
        }

    // Used for Android 9 and older MediaStore fallback AND explicit "Save As" on all versions.
    private val createDocument =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
            val uri = r.data?.data
            val f = pendingSaveFile
            pendingSaveFile = null
            if (r.resultCode == RESULT_OK && uri != null && f != null) {
                try {
                    contentResolver.openOutputStream(uri)?.use { o -> f.inputStream().use { it.copyTo(o) } }
                    try { f.delete() } catch (_: Exception) {}
                    toast("Saved")
                    notifySaveResult(true, "Saved", queryDisplayName(uri))
                } catch (e: Exception) {
                    toast("Could not save file")
                    notifySaveResult(false, "Could not save file", "")
                }
            } else {
                notifySaveResult(false, "Cancelled", "")
            }
        }

    private val createDocumentSaveAs =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
            val uri = r.data?.data
            val f = pendingSaveAsFile
            pendingSaveAsFile = null
            if (r.resultCode == RESULT_OK && uri != null && f != null) {
                try {
                    contentResolver.openOutputStream(uri, "wt")?.use { o ->
                        f.inputStream().use { it.copyTo(o) }
                    } ?: contentResolver.openOutputStream(uri)?.use { o ->
                        f.inputStream().use { it.copyTo(o) }
                    } ?: throw IllegalStateException("No output stream")
                    try {
                        contentResolver.takePersistableUriPermission(
                            uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        )
                    } catch (_: Exception) {}
                    val savedName = queryDisplayName(uri)
                    activeDocUri = uri
                    activeDocName = savedName
                    try { f.delete() } catch (_: Exception) {}
                    toast("Saved as $savedName")
                    notifySaveResult(true, "Saved as $savedName", savedName)
                } catch (e: Exception) {
                    toast("Could not save file")
                    notifySaveResult(false, "Could not save file", "")
                }
            } else {
                notifySaveResult(false, "Cancelled", "")
            }
        }

    private fun queryDisplayName(uri: Uri): String {
        var name = "document.pdf"
        try {
            contentResolver.query(uri, null, null, null, null)?.use { c ->
                val ix = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (ix >= 0 && c.moveToFirst()) name = c.getString(ix) ?: name
            }
        } catch (_: Exception) {}
        return name
    }

    private fun notifySaveResult(ok: Boolean, message: String, name: String) {
        val js = "window.__onDocSaved&&window.__onDocSaved(${if (ok) "true" else "false"},${JSONObject.quote(message)},${JSONObject.quote(name)})"
        runOnUiThread { web.evaluateJavascript(js, null) }
    }

    private val cameraPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val scanOpts = pendingNativeScanOpts
            pendingNativeScanOpts = null
            if (scanOpts != null) {
                if (granted) launchNativeScannerOverlay(scanOpts)
                else web.evaluateJavascript("window.__onNativeScanFallback&&window.__onNativeScanFallback('permission')", null)
                return@registerForActivityResult
            }
            val req = pendingPermission
            pendingPermission = null
            if (req != null) {
                if (granted) req.grant(req.resources) else req.deny()
            }
        }

    private val mlKitScanLauncher =
        registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { res ->
            if (res.resultCode == RESULT_CANCELED) {
                web.evaluateJavascript("window.__onMlKitScanCancelled&&window.__onMlKitScanCancelled()", null)
                return@registerForActivityResult
            }
            val data = res.data
            if (res.resultCode != RESULT_OK || data == null) {
                val msg = "Document scanner could not finish. Switching to classic scanner."
                val js = "window.__onMlKitScanFallback&&window.__onMlKitScanFallback('result_error',${JSONObject.quote(msg)})"
                web.evaluateJavascript(js, null)
                return@registerForActivityResult
            }
            val scanResult = try {
                GmsDocumentScanningResult.fromActivityResultIntent(data)
            } catch (_: Exception) { null }
            if (scanResult == null) {
                val msg = "No scan data returned. Switching to classic scanner."
                val js = "window.__onMlKitScanFallback&&window.__onMlKitScanFallback('empty_result',${JSONObject.quote(msg)})"
                web.evaluateJavascript(js, null)
                return@registerForActivityResult
            }
            actScope.launch {
                val outPayload = withContext(Dispatchers.IO) {
                    try {
                        val scanDir = File(cacheDir, "scancache").apply { mkdirs() }
                        val ts = System.currentTimeMillis()
                        var pdfUrl = ""
                        var pdfSize = 0L
                        val pdfInfo = scanResult.pdf
                        if (pdfInfo != null) {
                            val pdfName = "mlkit_$ts.pdf"
                            val pdfFile = File(scanDir, pdfName)
                            contentResolver.openInputStream(pdfInfo.uri)?.use { inp ->
                                FileOutputStream(pdfFile).use { out -> inp.copyTo(out) }
                            }
                            if (pdfFile.exists() && pdfFile.length() > 0L) {
                                pdfUrl = "https://appassets.androidplatform.net/scancache/$pdfName"
                                pdfSize = pdfFile.length()
                            }
                        }
                        val pagesJson = JSONArray()
                        var firstThumb = ""
                        val pages = scanResult.pages ?: emptyList()
                        for ((idx, pg) in pages.withIndex()) {
                            val imgName = "mlkit_${ts}_p${idx + 1}.jpg"
                            val imgFile = File(scanDir, imgName)
                            contentResolver.openInputStream(pg.imageUri)?.use { inp ->
                                FileOutputStream(imgFile).use { out -> inp.copyTo(out) }
                            }
                            if (imgFile.exists() && imgFile.length() > 0L) {
                                var pgThumb = ""
                                try {
                                    val bm = ScannerEngine.decodeBoundedBitmap(imgFile, 320)
                                    if (bm != null) {
                                        pgThumb = ScannerEngine.makeThumbnailDataUrl(bm)
                                        if (idx == 0) firstThumb = pgThumb
                                        bm.recycle()
                                    }
                                } catch (_: Exception) {}
                                pagesJson.put(JSONObject().apply {
                                    put("url", "https://appassets.androidplatform.net/scancache/$imgName")
                                    put("nativeKey", imgName)
                                    put("thumb", pgThumb)
                                })
                            }
                        }
                        if (pdfUrl.isEmpty() && pagesJson.length() == 0) {
                            return@withContext null to "Could not read scanned pages from device storage."
                        }
                        val payload = JSONObject().apply {
                            put("pdfUrl", pdfUrl)
                            put("pdfSize", pdfSize)
                            put("pageCount", maxOf(pagesJson.length(), pdfInfo?.pageCount ?: 0))
                            put("thumb", firstThumb)
                            put("pages", pagesJson)
                        }
                        payload to null
                    } catch (e: Exception) {
                        val msg = if ((e.message ?: "").contains("ENOSPC", ignoreCase = true) ||
                            (e.message ?: "").contains("space", ignoreCase = true)
                        ) {
                            "Not enough storage space to save the scan."
                        } else {
                            "Could not import scanned document: ${e.message ?: "storage error"}"
                        }
                        null to msg
                    }
                }
                val (payload, errMsg) = outPayload
                if (payload != null) {
                    val js = "window.__onMlKitScanResult&&window.__onMlKitScanResult(${JSONObject.quote(payload.toString())})"
                    web.evaluateJavascript(js, null)
                } else {
                    val msg = errMsg ?: "Could not import scan. Switching to classic scanner."
                    val js = "window.__onMlKitScanFallback&&window.__onMlKitScanFallback('import_error',${JSONObject.quote(msg)})"
                    web.evaluateJavascript(js, null)
                }
            }
        }

    private val canhubCropLauncher =
        registerForActivityResult(CropImageContract()) { result ->
            if (!result.isSuccessful) {
                val err = result.error?.message ?: ""
                if (err.isNotBlank()) {
                    val js = "window.__onShotCropperResult&&window.__onShotCropperResult(false,${JSONObject.quote(err)})"
                    web.evaluateJavascript(js, null)
                }
                return@registerForActivityResult
            }
            val uri = result.uriContent ?: return@registerForActivityResult
            actScope.launch {
                val urlOrErr = withContext(Dispatchers.IO) {
                    try {
                        val dir = ScreenshotEngine.shotCacheDir(applicationContext)
                        val name = "crop_${System.currentTimeMillis()}_${shotSeq.incrementAndGet()}.png"
                        val outF = File(dir, name)
                        contentResolver.openInputStream(uri)?.use { inp ->
                            FileOutputStream(outF).use { out -> inp.copyTo(out) }
                        } ?: result.getUriFilePath(applicationContext, uniqueName = true)?.let { fp ->
                            File(fp).copyTo(outF, overwrite = true)
                        }
                        if (!outF.exists() || outF.length() == 0L) throw IllegalStateException("Empty cropped image")
                        true to "https://${WebViewAssetLoader.DEFAULT_DOMAIN}/shotcache/$name"
                    } catch (e: Exception) {
                        false to (e.message ?: "Crop export failed")
                    }
                }
                val js = "window.__onShotCropperResult&&window.__onShotCropperResult(${urlOrErr.first},${JSONObject.quote(urlOrErr.second)})"
                web.evaluateJavascript(js, null)
            }
        }

    private fun launchNativeScannerOverlay(opts: JSONObject) {
        try {
            nativeScanner?.destroy()
            val ov = NativeScannerOverlay(
                context = this,
                lifecycleOwner = this,
                container = rootContainer,
                initialMode = opts.optString("mode", "doc"),
                initialAuto = opts.optBoolean("auto", true),
                initialGrid = opts.optBoolean("grid", false),
                initialHq = opts.optBoolean("hq", false),
                initialPageCount = opts.optInt("pageCount", 0),
                onCaptured = { pgJson ->
                    val js = "window.__onNativeScanCapture&&window.__onNativeScanCapture(${pgJson})"
                    runOnUiThread { web.evaluateJavascript(js, null) }
                },
                onGalleryRequested = {
                    runOnUiThread {
                        nativeScanner?.destroy()
                        nativeScanner = null
                        web.evaluateJavascript("window.__onNativeScanGallery&&window.__onNativeScanGallery()", null)
                    }
                },
                onDoneRequested = {
                    runOnUiThread {
                        nativeScanner?.destroy()
                        nativeScanner = null
                        web.evaluateJavascript("window.__onNativeScanDone&&window.__onNativeScanDone()", null)
                    }
                },
                onCloseRequested = {
                    runOnUiThread {
                        nativeScanner = null
                        web.evaluateJavascript("window.__onNativeScanClose&&window.__onNativeScanClose()", null)
                    }
                },
                onFallback = { reason ->
                    runOnUiThread {
                        nativeScanner = null
                        web.evaluateJavascript("window.__onNativeScanFallback&&window.__onNativeScanFallback(${JSONObject.quote(reason)})", null)
                    }
                },
                onAutoChanged = { enabled ->
                    runOnUiThread {
                        web.evaluateJavascript("window.__onNativeScanAutoChanged&&window.__onNativeScanAutoChanged(${if (enabled) "true" else "false"})", null)
                    }
                }
            )
            nativeScanner = ov
            ov.start()
        } catch (e: Exception) {
            nativeScanner = null
            web.evaluateJavascript("window.__onNativeScanFallback&&window.__onNativeScanFallback(${JSONObject.quote(e.message ?: "error")})", null)
        }
    }

    private fun toast(t: String) = runOnUiThread { Toast.makeText(this, t, Toast.LENGTH_SHORT).show() }

    private fun begin(name: String, mime: String) {
        try { out?.close() } catch (_: Exception) {}
        val dir = File(cacheDir, "out").apply { mkdirs() }
        val safeName = safeSeg(name, "document.bin")
        val f = safeChild(dir, safeName)
        outFile = f
        outName = f.name
        outMime = mime.ifBlank { "application/octet-stream" }
        out = FileOutputStream(f)
    }

    private fun chunk(b64: String) {
        out?.write(Base64.decode(b64, Base64.DEFAULT))
    }

    private fun closeOut(): File? {
        try { out?.close() } catch (_: Exception) {}
        out = null
        return outFile
    }

    private fun commitDownload(f: File, name: String, mime: String) {
        if (Build.VERSION.SDK_INT >= 29) {
            val v = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Pixel Page")
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)
            if (uri != null) {
                contentResolver.openOutputStream(uri)?.use { o -> f.inputStream().use { it.copyTo(o) } }
                try { f.delete() } catch (_: Exception) {}
                toast("Saved to Downloads/Pixel Page")
            } else {
                toast("Could not save file")
            }
        } else {
            runOnUiThread {
                pendingSaveFile = f
                createDocument.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mime
                    putExtra(Intent.EXTRA_TITLE, name)
                })
            }
        }
    }

    private fun shareFile(f: File, name: String, mime: String) {
        val uri = FileProvider.getUriForFile(this, "$packageName.files", f)
        runOnUiThread {
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(send, name))
        }
    }

    /** Called from JavaScript (window.Android) to hand finished files to the phone. */
    inner class Bridge {
        @JavascriptInterface fun saveBegin(name: String, mime: String) = begin(name, mime)
        @JavascriptInterface fun saveChunk(b64: String) = chunk(b64)
        @JavascriptInterface fun saveEnd() {
            val f = closeOut() ?: return
            commitDownload(f, outName, outMime)
        }

        @JavascriptInterface fun saveAsBegin(name: String, mime: String) = begin(name, mime)
        @JavascriptInterface fun saveAsChunk(b64: String) = chunk(b64)
        @JavascriptInterface fun saveAsEnd() {
            val f = closeOut() ?: return
            runOnUiThread {
                pendingSaveAsFile = f
                try {
                    createDocumentSaveAs.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = outMime
                        putExtra(Intent.EXTRA_TITLE, outName)
                    })
                } catch (_: Exception) {
                    pendingSaveAsFile = null
                    commitDownload(f, outName, outMime)
                }
            }
        }

        @JavascriptInterface fun canOverwriteActive(): Boolean {
            val uri = activeDocUri ?: return false
            return try {
                var supportsWrite = false
                if (DocumentsContract.isDocumentUri(this@MainActivity, uri)) {
                    contentResolver.query(uri, arrayOf(DocumentsContract.Document.COLUMN_FLAGS), null, null, null)?.use { c ->
                        if (c.moveToFirst()) {
                            val flags = c.getInt(0)
                            supportsWrite = (flags and DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0
                        }
                    }
                }
                if (!supportsWrite) {
                    supportsWrite = contentResolver.persistedUriPermissions.any { it.uri == uri && it.isWritePermission }
                }
                supportsWrite
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface fun saveOverwriteBegin() = begin(activeDocName.ifBlank { "document.pdf" }, "application/pdf")
        @JavascriptInterface fun saveOverwriteChunk(b64: String) = chunk(b64)
        @JavascriptInterface fun saveOverwriteEnd() {
            val f = closeOut() ?: return
            val uri = activeDocUri
            if (uri == null || !f.exists() || f.length() == 0L) {
                notifySaveResult(false, "Original file is not writable", "")
                return
            }
            try {
                (contentResolver.openOutputStream(uri, "wt") ?: contentResolver.openOutputStream(uri))?.use { o ->
                    f.inputStream().use { it.copyTo(o) }
                } ?: throw IllegalStateException("Could not open original file")
                try { f.delete() } catch (_: Exception) {}
                toast("Overwrote ${activeDocName.ifBlank { "original PDF" }}")
                notifySaveResult(true, "Saved changes to original file", activeDocName)
            } catch (_: Exception) {
                notifySaveResult(false, "Cannot overwrite original location; use Save As", "")
            }
        }

        @JavascriptInterface fun getActiveUriInfo(): String {
            val obj = JSONObject()
            obj.put("hasUri", activeDocUri != null)
            obj.put("name", activeDocName)
            obj.put("canWrite", canOverwriteActive())
            return obj.toString()
        }

        @JavascriptInterface fun clearActiveUri() {
            activeDocUri = null
            activeDocName = ""
            getSharedPreferences("pp_doc_session", MODE_PRIVATE).edit().clear().apply()
        }

        @JavascriptInterface fun shareBegin(name: String, mime: String) = begin(name, mime)
        @JavascriptInterface fun shareChunk(b64: String) = chunk(b64)
        @JavascriptInterface fun shareEnd() {
            val f = closeOut() ?: return
            shareFile(f, outName, outMime)
        }

        // ---- Phase 2: Atomic physical History file operations ----
        @JavascriptInterface fun histWriteBegin(id: String, name: String) {
            try { histOut?.close() } catch (_: Exception) {}
            val dir = safeChild(historyRootDir(), id).apply { mkdirs() }
            val target = safeChild(dir, safeSeg(name, "document.pdf"))
            val tmp = File(dir, target.name + ".pp_tmp")
            histOutTargetFile = target
            histOutTmpFile = tmp
            histOut = FileOutputStream(tmp)
        }

        @JavascriptInterface fun histWriteChunk(b64: String) {
            histOut?.write(Base64.decode(b64, Base64.DEFAULT))
        }

        @JavascriptInterface fun histWriteEnd(): String {
            try { histOut?.close() } catch (_: Exception) {}
            histOut = null
            val tmp = histOutTmpFile
            val target = histOutTargetFile
            histOutTmpFile = null
            histOutTargetFile = null
            val obj = JSONObject()
            if (tmp != null && target != null && tmp.exists() && tmp.length() > 0) {
                target.parentFile?.listFiles()?.forEach { child ->
                    if (child.name != tmp.name && child.name != target.name) child.delete()
                }
                if (target.exists()) target.delete()
                val ok = tmp.renameTo(target)
                if (ok && target.exists()) {
                    obj.put("ok", true)
                    obj.put("name", target.name)
                    obj.put("size", target.length())
                    obj.put("modified", target.lastModified())
                } else {
                    tmp.delete()
                    obj.put("ok", false)
                }
            } else {
                tmp?.delete()
                obj.put("ok", false)
            }
            return obj.toString()
        }

        @JavascriptInterface fun histRename(id: String, oldName: String, newName: String): String {
            val obj = JSONObject()
            val dir = safeChild(historyRootDir(), id)
            val src = safeChild(dir, safeSeg(oldName, "document.pdf")).let { cand ->
                if (cand.exists()) cand else dir.listFiles()?.firstOrNull { !it.name.endsWith(".pp_tmp") }
            }
            if (src == null || !src.exists()) {
                obj.put("ok", false)
                obj.put("error", "File not found on storage")
                return obj.toString()
            }
            val cleanNew = safeSeg(newName, src.name)
            val dst = safeChild(dir, cleanNew)
            if (src.absolutePath == dst.absolutePath || src.renameTo(dst)) {
                dst.setLastModified(System.currentTimeMillis())
                obj.put("ok", true)
                obj.put("name", dst.name)
                obj.put("size", dst.length())
                obj.put("modified", dst.lastModified())
            } else {
                obj.put("ok", false)
                obj.put("error", "Could not rename file")
            }
            return obj.toString()
        }

        @JavascriptInterface fun histDelete(idsJson: String): String {
            val obj = JSONObject()
            var removed = 0
            try {
                val arr = JSONArray(idsJson)
                val root = historyRootDir()
                for (i in 0 until arr.length()) {
                    val id = safeSeg(arr.optString(i), "")
                    if (id.isNotEmpty()) {
                        val d = safeChild(root, id)
                        if (d.exists() && d.deleteRecursively()) removed++
                    }
                }
                obj.put("ok", true)
                obj.put("removed", removed)
            } catch (e: Exception) {
                obj.put("ok", false)
                obj.put("error", e.message ?: "Delete failed")
            }
            return obj.toString()
        }

        @JavascriptInterface fun histGetInfo(id: String, name: String): String {
            val obj = JSONObject()
            val dir = safeChild(historyRootDir(), id)
            val f = safeChild(dir, safeSeg(name, "document.pdf")).let { cand ->
                if (cand.exists()) cand else dir.listFiles()?.firstOrNull { !it.name.endsWith(".pp_tmp") }
            }
            if (f != null && f.exists()) {
                obj.put("exists", true)
                obj.put("name", f.name)
                obj.put("size", f.length())
                obj.put("modified", f.lastModified())
            } else {
                obj.put("exists", false)
            }
            return obj.toString()
        }

        @JavascriptInterface fun histShare(itemsJson: String): Boolean {
            return try {
                val arr = JSONArray(itemsJson)
                val uris = ArrayList<Uri>()
                val mimes = mutableListOf<String>()
                var clip: ClipData? = null
                val root = historyRootDir()
                for (i in 0 until arr.length()) {
                    val item = arr.optJSONObject(i) ?: continue
                    val id = safeSeg(item.optString("id"), "")
                    val name = safeSeg(item.optString("name"), "document.pdf")
                    val mimeType = item.optString("mime").ifBlank { "application/pdf" }
                    val dir = safeChild(root, id)
                    val f = safeChild(dir, name).let { if (it.exists()) it else dir.listFiles()?.firstOrNull { c -> !c.name.endsWith(".pp_tmp") } }
                    if (f != null && f.exists() && f.canonicalPath.startsWith(root.canonicalPath + File.separator)) {
                        val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.files", f)
                        uris.add(uri)
                        mimes.add(mimeType)
                        if (clip == null) {
                            clip = ClipData.newUri(contentResolver, f.name, uri)
                        } else {
                            clip.addItem(ClipData.Item(uri))
                        }
                    }
                }
                if (uris.isEmpty()) return false
                runOnUiThread {
                    val intent = if (uris.size == 1) {
                        Intent(Intent.ACTION_SEND).apply {
                            type = mimes[0]
                            putExtra(Intent.EXTRA_STREAM, uris[0])
                        }
                    } else {
                        val commonMime = if (mimes.distinct().size == 1) mimes[0] else "*/*"
                        Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                            type = commonMime
                            putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                        }
                    }
                    intent.clipData = clip
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    startActivity(Intent.createChooser(intent, if (uris.size == 1) "Share file" else "Share ${uris.size} files"))
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        // ---- Part 2: On-Device AI, Device Compatibility & Offline Language Packs ----
        @JavascriptInterface fun getDeviceAiCapabilities(): String = offlineAi.getDeviceCapabilitiesJson()

        @JavascriptInterface fun mlkitListModels(reqId: String) {
            bgPool.execute {
                val res = offlineAi.listModelsSnapshot().toString()
                val js = "window.__onMlkitList&&window.__onMlkitList(${JSONObject.quote(reqId)},${JSONObject.quote(res)})"
                runOnUiThread { web.evaluateJavascript(js, null) }
            }
        }

        @JavascriptInterface fun mlkitCheckPairAvailability(reqId: String, srcCode: String, dstCode: String) {
            bgPool.execute {
                val res = offlineAi.checkPairAvailability(srcCode, dstCode).toString()
                val js = "window.__onMlkitPairCheck&&window.__onMlkitPairCheck(${JSONObject.quote(reqId)},${JSONObject.quote(res)})"
                runOnUiThread { web.evaluateJavascript(js, null) }
            }
        }

        @JavascriptInterface fun mlkitDownloadModel(langCode: String, requireWifi: Boolean) {
            bgPool.execute { offlineAi.downloadLanguagePack(langCode, requireWifi) }
        }

        @JavascriptInterface fun mlkitCancelDownload(langCode: String) {
            offlineAi.cancelLanguagePackDownload(langCode)
        }

        @JavascriptInterface fun mlkitPrewarm(srcCode: String, dstCode: String) {
            bgPool.execute { offlineAi.prewarmPair(srcCode, dstCode) }
        }

        @JavascriptInterface fun mlkitDeleteModel(langCode: String) {
            bgPool.execute { offlineAi.deleteLanguagePack(langCode) }
        }

        @JavascriptInterface fun mlkitCancelTranslation() {
            offlineAi.requestCancelTranslation()
        }

        @JavascriptInterface fun mlkitReleaseResources() {
            bgPool.execute { offlineAi.releaseIdleResources() }
        }

        @JavascriptInterface fun isOnline(): Boolean = isNetworkAvailable()

        @JavascriptInterface fun mlkitTranslateOfflineBatch(
            reqId: String,
            srcCode: String,
            dstCode: String,
            textsJson: String
        ) {
            bgPool.execute {
                val callback = { ok: Boolean, payload: String ->
                    val js = "window.__onTranslateBatchResult&&window.__onTranslateBatchResult(${JSONObject.quote(reqId)},${if (ok) "true" else "false"},${JSONObject.quote(payload)})"
                    runOnUiThread { web.evaluateJavascript(js, null) }
                }
                try {
                    val arr = JSONArray(textsJson)
                    val texts = ArrayList<String>(arr.length())
                    for (i in 0 until arr.length()) texts.add(arr.optString(i, ""))
                    val result = offlineAi.translateOfflineBatch(srcCode, dstCode, texts)
                    callback(true, result.toString())
                } catch (e: Exception) {
                    callback(false, e.message ?: "Offline translation failed")
                }
            }
        }

        @JavascriptInterface fun mlkitIdentifyLanguage(text: String): String {
            return offlineAi.identifyLanguageDetailed(text).toString()
        }

        @JavascriptInterface fun getAppRuntimeInfo(): String {
            return try {
                val pInfo = packageManager.getPackageInfo(packageName, 0)
                val vCode = if (Build.VERSION.SDK_INT >= 28) pInfo.longVersionCode else @Suppress("DEPRECATION") pInfo.versionCode.toLong()
                JSONObject().apply {
                    put("buildTag", BUILD_CACHE_TAG)
                    put("versionName", pInfo.versionName ?: "6.0.1")
                    put("versionCode", vCode)
                    put("refreshHz", activeRefreshRateHz.toDouble())
                }.toString()
            } catch (_: Exception) {
                """{"buildTag":"$BUILD_CACHE_TAG","versionName":"6.0.1","versionCode":6,"refreshHz":60}"""
            }
        }

        /** Native haptics through the view (respects the phone's "touch feedback" setting). kind: tick|select|heavy|ok|no */
        @JavascriptInterface fun haptic(kind: String) {
            runOnUiThread {
                val c = when (kind) {
                    "select" -> if (Build.VERSION.SDK_INT >= 23) android.view.HapticFeedbackConstants.CONTEXT_CLICK else android.view.HapticFeedbackConstants.KEYBOARD_TAP
                    "heavy" -> android.view.HapticFeedbackConstants.LONG_PRESS
                    "ok" -> if (Build.VERSION.SDK_INT >= 30) android.view.HapticFeedbackConstants.CONFIRM else android.view.HapticFeedbackConstants.KEYBOARD_TAP
                    "no" -> if (Build.VERSION.SDK_INT >= 30) android.view.HapticFeedbackConstants.REJECT else android.view.HapticFeedbackConstants.LONG_PRESS
                    else -> if (Build.VERSION.SDK_INT >= 27) android.view.HapticFeedbackConstants.KEYBOARD_PRESS else android.view.HapticFeedbackConstants.KEYBOARD_TAP
                }
                web.performHapticFeedback(c)
            }
        }

        @JavascriptInterface fun setNativeSelectable(allow: Boolean) {
            allowNativeSelection = allow
            runOnUiThread {
                try { web.isLongClickable = allow } catch (_: Exception) {}
            }
        }

        @JavascriptInterface fun getDisplayRefreshRate(): Float {
            return activeRefreshRateHz
        }

        @JavascriptInterface fun hideKeyboard() {
            runOnUiThread {
                try {
                    val imm = getSystemService(INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager
                    imm?.hideSoftInputFromWindow(web.windowToken, 0)
                    web.clearFocus()
                } catch (_: Exception) {}
            }
        }

        /** The page can ask for the current system-bar insets at any time. */
        @JavascriptInterface fun insets(): String = if (lastInsets.isNotEmpty()) lastInsets else "0,0,0,0"

        /** Opens this app's page in the phone's Settings so camera access can be switched on. */
        @JavascriptInterface fun openSettings() {
            runOnUiThread {
                try {
                    startActivity(
                        Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                            .setData(Uri.fromParts("package", packageName, null))
                    )
                } catch (_: Exception) {}
            }
        }

        // ---- Google ML Kit Document Scanner (Default) + CameraX Classic Fallback ----
        @JavascriptInterface fun scannerOpenMlKit(optsJson: String) {
            runOnUiThread {
                try {
                    val opts = try { JSONObject(optsJson) } catch (_: Exception) { JSONObject() }
                    val limit = opts.optInt("pageLimit", 60).coerceIn(50, 200)
                    val scannerOpts = GmsDocumentScannerOptions.Builder()
                        .setGalleryImportAllowed(true)
                        .setPageLimit(limit)
                        .setResultFormats(
                            GmsDocumentScannerOptions.RESULT_FORMAT_JPEG,
                            GmsDocumentScannerOptions.RESULT_FORMAT_PDF
                        )
                        .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
                        .build()
                    val scanner = GmsDocumentScanning.getClient(scannerOpts)
                    scanner.getStartScanIntent(this@MainActivity)
                        .addOnSuccessListener { intentSender ->
                            try {
                                mlKitScanLauncher.launch(IntentSenderRequest.Builder(intentSender).build())
                            } catch (ex: Exception) {
                                val msg = "Could not launch Google document scanner (${ex.message ?: "error"}). Switching to classic scanner."
                                val js = "window.__onMlKitScanFallback&&window.__onMlKitScanFallback('launch_failed',${JSONObject.quote(msg)})"
                                web.evaluateJavascript(js, null)
                            }
                        }
                        .addOnFailureListener { ex ->
                            val raw = ex.message ?: ""
                            val msg = when {
                                raw.contains("download", ignoreCase = true) || raw.contains("install", ignoreCase = true) ->
                                    "Google document scanner module is downloading or unavailable. Opening classic scanner."
                                raw.contains("Play services", ignoreCase = true) || raw.contains("GMS", ignoreCase = true) || raw.contains("API", ignoreCase = true) ->
                                    "Google Play services scanner is unavailable or outdated on this device. Opening classic scanner."
                                else ->
                                    "Google document scanner unavailable (${raw.ifBlank { "error" }}). Opening classic scanner."
                            }
                            val js = "window.__onMlKitScanFallback&&window.__onMlKitScanFallback('gms_unavailable',${JSONObject.quote(msg)})"
                            web.evaluateJavascript(js, null)
                        }
                } catch (e: Exception) {
                    val msg = "ML Kit document scanner unavailable (${e.message ?: "error"}). Opening classic scanner."
                    val js = "window.__onMlKitScanFallback&&window.__onMlKitScanFallback('init_error',${JSONObject.quote(msg)})"
                    web.evaluateJavascript(js, null)
                }
            }
        }

        // ---- Native CameraX & Coroutines Document Scanner Bridge ----
        @JavascriptInterface fun scannerOpen(optsJson: String) {
            runOnUiThread {
                val opts = try { JSONObject(optsJson) } catch (_: Exception) { JSONObject() }
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED
                ) {
                    launchNativeScannerOverlay(opts)
                } else {
                    pendingNativeScanOpts = opts
                    cameraPermission.launch(Manifest.permission.CAMERA)
                }
            }
        }

        @JavascriptInterface fun scannerClose() {
            runOnUiThread {
                nativeScanner?.destroy()
                nativeScanner = null
            }
        }

        @JavascriptInterface fun scannerClearCache() {
            bgPool.execute {
                try { File(cacheDir, "scancache").deleteRecursively() } catch (_: Exception) {}
            }
        }

        private val scanStreams = java.util.concurrent.ConcurrentHashMap<String, FileOutputStream>()

        @JavascriptInterface fun scannerCacheBegin(key: String) {
            val dir = File(cacheDir, "scancache").apply { mkdirs() }
            val f = safeChild(dir, safeSeg(key, "pg.bin"))
            scanStreams[f.name]?.let { try { it.close() } catch (_: Exception) {} }
            scanStreams[f.name] = FileOutputStream(f)
        }

        @JavascriptInterface fun scannerCacheChunk(key: String, b64: String) {
            val name = safeSeg(key, "pg.bin")
            val fos = scanStreams[name] ?: return
            fos.write(Base64.decode(b64, Base64.DEFAULT))
        }

        @JavascriptInterface fun scannerCacheFinish(key: String): String {
            val name = safeSeg(key, "pg.bin")
            scanStreams.remove(name)?.let {
                try { it.flush(); it.close() } catch (_: Exception) {}
            }
            return name
        }

        @JavascriptInterface fun scannerGetOverlayStats(): String {
            val ov = nativeScanner
            return JSONObject().apply {
                put("active", ov != null)
                put("detectorCalls", ov?.getDetectorCallCount() ?: -1)
                put("framesAnalyzed", ov?.getFramesAnalyzed() ?: -1)
                put("cameraBinds", ov?.getCameraBindCount() ?: -1)
            }.toString()
        }

        @JavascriptInterface fun scannerDetectCacheKey(key: String): String {
            return try {
                val scanDir = File(cacheDir, "scancache")
                val f = safeChild(scanDir, safeSeg(key, "pg.bin"))
                if (!f.exists()) return ""
                val res = ScannerEngine.validateCapturedImageHighRes(f, null, false) ?: return ""
                res.thumbBitmap?.recycle()
                JSONObject().apply {
                    put("quad", JSONArray().apply {
                        res.quad.forEach { p -> put(JSONArray().put(p[0].toDouble()).put(p[1].toDouble())) }
                    })
                    put("suggestedRot", res.suggestedRot)
                    put("confidence", res.confidence.toDouble())
                    put("sharpness", res.sharpness.toDouble())
                    put("unreliable", res.unreliable)
                    put("detectMs", res.detectMs)
                }.toString()
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface fun scannerBuildPdf(
            reqId: String,
            pagesJson: String,
            title: String,
            maxDim: Int,
            jpegQuality: Int
        ) {
            actScope.launch {
                try {
                    val pages = JSONArray(pagesJson)
                    val res = ScannerEngine.exportPagesToPdf(
                        context = applicationContext,
                        pages = pages,
                        title = title,
                        maxOutDim = maxDim.coerceIn(1000, 4096),
                        jpegQuality = jpegQuality.coerceIn(45, 100),
                        onProgress = { done, total ->
                            val jsProg = "window.__onScanPdfProgress&&window.__onScanPdfProgress(${JSONObject.quote(reqId)},$done,$total)"
                            runOnUiThread { web.evaluateJavascript(jsProg, null) }
                        }
                    )
                    val js = "window.__onScanPdfDone&&window.__onScanPdfDone(${JSONObject.quote(reqId)},true,${JSONObject.quote(res.toString())})"
                    runOnUiThread { web.evaluateJavascript(js, null) }
                } catch (e: Exception) {
                    val js = "window.__onScanPdfDone&&window.__onScanPdfDone(${JSONObject.quote(reqId)},false,${JSONObject.quote(e.message ?: "Scan export failed")})"
                    runOnUiThread { web.evaluateJavascript(js, null) }
                }
            }
        }

        @JavascriptInterface fun pdfNativeBegin(): String = pdfNative.beginWrite()

        @JavascriptInterface fun pdfNativeChunk(token: String, b64: String): Boolean =
            pdfNative.writeChunk(token, b64)

        @JavascriptInterface fun pdfNativeOpen(token: String): String =
            pdfNative.finishAndOpen(token)

        @JavascriptInterface fun pdfNativeAbort(token: String) {
            pdfNative.abortWrite(token)
        }

        @JavascriptInterface fun pdfNativeClose(docId: String) {
            bgPool.execute { pdfNative.closeDoc(docId) }
        }

        // ---- External Display Presentation Bridge for PowerPoint Projection ----
        @JavascriptInterface fun getExternalDisplayCount(): Int {
            return try {
                val dm = getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
                dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION).size
            } catch (_: Exception) { 0 }
        }

        @JavascriptInterface fun presentProjectionSlide(dataUrl: String): Boolean {
            return try {
                val comma = dataUrl.indexOf(',')
                val b64 = if (comma >= 0) dataUrl.substring(comma + 1) else dataUrl
                val bytes = Base64.decode(b64, Base64.DEFAULT)
                val dm = getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
                val displays = dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)
                if (displays.isEmpty()) return false
                runOnUiThread {
                    try {
                        val disp = displays[0]
                        val cur = slidePresentation
                        val p = if (cur != null && cur.display?.displayId == disp.displayId && cur.isShowing) {
                            cur
                        } else {
                            cur?.dismiss()
                            SlidePresentation(this@MainActivity, disp).also {
                                it.show()
                                slidePresentation = it
                            }
                        }
                        p.showSlideBytes(bytes)
                    } catch (_: Exception) {}
                }
                true
            } catch (_: Exception) { false }
        }

        @JavascriptInterface fun dismissProjection() {
            runOnUiThread {
                try { slidePresentation?.dismiss() } catch (_: Exception) {}
                slidePresentation = null
            }
        }

        @JavascriptInterface fun setSystemTheme(isLight: Boolean) {
            runOnUiThread {
                if (isLightUiTheme != isLight) {
                    isLightUiTheme = isLight
                    applySystemBarAppearance()
                }
            }
        }

        // ---- Offline Screenshot Editor Engine Bridges (ML Kit OCR + OpenCV + CanHub Cropper) ----
        @JavascriptInterface fun shotEngineCapabilities(): String {
            return JSONObject().apply {
                put("opencv", ScreenshotEngine.ensureOpenCv())
                put("mlkitOcr", true)
                put("canhubCropper", true)
            }.toString()
        }

        @JavascriptInterface fun shotClearCache() {
            bgPool.execute {
                try { File(cacheDir, "shotcache").deleteRecursively() } catch (_: Exception) {}
            }
        }

        @JavascriptInterface fun shotCacheBegin(key: String) {
            val dir = ScreenshotEngine.shotCacheDir(applicationContext)
            val f = safeChild(dir, safeSeg(key, "shot.png"))
            shotStreams.remove(f.name)?.let { try { it.close() } catch (_: Exception) {} }
            shotStreams[f.name] = FileOutputStream(f)
        }

        @JavascriptInterface fun shotCacheChunk(key: String, b64: String) {
            val name = safeSeg(key, "shot.png")
            val fos = shotStreams[name] ?: return
            fos.write(Base64.decode(b64, Base64.DEFAULT))
        }

        @JavascriptInterface fun shotCacheFinish(key: String): String {
            val name = safeSeg(key, "shot.png")
            shotStreams.remove(name)?.let {
                try { it.flush(); it.close() } catch (_: Exception) {}
            }
            return name
        }

        @JavascriptInterface fun shotCancelOcr(reqId: String) {
            shotOcrJobs.remove(reqId)?.cancel()
        }

        @JavascriptInterface fun shotRecognizeText(reqId: String, key: String) {
            // Cancel stale OCR jobs so slow large images never pile up
            shotOcrJobs.values.forEach { it.cancel() }
            shotOcrJobs.clear()
            val job = actScope.launch {
                try {
                    val f = safeChild(ScreenshotEngine.shotCacheDir(applicationContext), safeSeg(key, "shot.png"))
                    if (!f.exists()) throw IllegalStateException("Cached screenshot missing")
                    val res = withContext(Dispatchers.Default) {
                        ScreenshotEngine.recognizeText(f)
                    }
                    val js = "window.__onShotOcrResult&&window.__onShotOcrResult(${JSONObject.quote(reqId)},true,${JSONObject.quote(res.toString())})"
                    web.evaluateJavascript(js, null)
                } catch (e: Exception) {
                    if (e is kotlinx.coroutines.CancellationException) return@launch
                    val js = "window.__onShotOcrResult&&window.__onShotOcrResult(${JSONObject.quote(reqId)},false,${JSONObject.quote(e.message ?: "OCR failed")})"
                    web.evaluateJavascript(js, null)
                } finally {
                    shotOcrJobs.remove(reqId)
                }
            }
            shotOcrJobs[reqId] = job
        }

        @JavascriptInterface fun shotRecognizeCrop(reqId: String, key: String) {
            actScope.launch {
                try {
                    val f = safeChild(ScreenshotEngine.shotCacheDir(applicationContext), safeSeg(key, "crop.png"))
                    if (!f.exists()) throw IllegalStateException("Crop image missing")
                    val res = withContext(Dispatchers.Default) {
                        ScreenshotEngine.recognizeCrop(f)
                    }
                    val js = "window.__onShotOcrResult&&window.__onShotOcrResult(${JSONObject.quote(reqId)},true,${JSONObject.quote(res.toString())})"
                    web.evaluateJavascript(js, null)
                } catch (e: Exception) {
                    val js = "window.__onShotOcrResult&&window.__onShotOcrResult(${JSONObject.quote(reqId)},false,${JSONObject.quote(e.message ?: "Crop OCR failed")})"
                    web.evaluateJavascript(js, null)
                }
            }
        }

        @JavascriptInterface fun shotInpaintPatch(
            reqId: String,
            srcKey: String,
            maskKey: String,
            method: String,
            radius: Double,
            fgHex: String,
            bgHex: String,
            bg2Hex: String
        ) {
            actScope.launch {
                try {
                    val dir = ScreenshotEngine.shotCacheDir(applicationContext)
                    val srcF = safeChild(dir, safeSeg(srcKey, "src.png"))
                    val maskF = if (maskKey.isNotBlank()) safeChild(dir, safeSeg(maskKey, "mask.png")) else null
                    val outName = "inp_${System.currentTimeMillis()}_${shotSeq.incrementAndGet()}.png"
                    val outF = File(dir, outName)
                    val ok = withContext(Dispatchers.Default) {
                        ScreenshotEngine.inpaintPatch(srcF, maskF, outF, method, radius, fgHex, bgHex, bg2Hex)
                    }
                    if (!ok || !outF.exists()) throw IllegalStateException("Inpaint failed")
                    val url = "https://${WebViewAssetLoader.DEFAULT_DOMAIN}/shotcache/$outName"
                    val js = "window.__onShotInpaintDone&&window.__onShotInpaintDone(${JSONObject.quote(reqId)},true,${JSONObject.quote(url)})"
                    web.evaluateJavascript(js, null)
                } catch (e: Exception) {
                    val js = "window.__onShotInpaintDone&&window.__onShotInpaintDone(${JSONObject.quote(reqId)},false,${JSONObject.quote(e.message ?: "Inpaint failed")})"
                    web.evaluateJavascript(js, null)
                }
            }
        }

        @JavascriptInterface fun shotWarpPerspective(
            reqId: String,
            srcKey: String,
            cornersJson: String,
            outW: Int,
            outH: Int
        ) {
            actScope.launch {
                try {
                    val arr = JSONArray(cornersJson)
                    val pts = FloatArray(8)
                    for (i in 0 until minOf(4, arr.length())) {
                        val pt = arr.getJSONArray(i)
                        pts[i * 2] = pt.getDouble(0).toFloat()
                        pts[i * 2 + 1] = pt.getDouble(1).toFloat()
                    }
                    val dir = ScreenshotEngine.shotCacheDir(applicationContext)
                    val srcF = safeChild(dir, safeSeg(srcKey, "src.png"))
                    val outName = "warp_${System.currentTimeMillis()}_${shotSeq.incrementAndGet()}.png"
                    val outF = File(dir, outName)
                    val ok = withContext(Dispatchers.Default) {
                        ScreenshotEngine.warpPerspective(srcF, outF, pts, outW, outH)
                    }
                    if (!ok || !outF.exists()) throw IllegalStateException("Perspective warp failed")
                    val url = "https://${WebViewAssetLoader.DEFAULT_DOMAIN}/shotcache/$outName"
                    val js = "window.__onShotTransformDone&&window.__onShotTransformDone(${JSONObject.quote(reqId)},true,${JSONObject.quote(url)})"
                    web.evaluateJavascript(js, null)
                } catch (e: Exception) {
                    val js = "window.__onShotTransformDone&&window.__onShotTransformDone(${JSONObject.quote(reqId)},false,${JSONObject.quote(e.message ?: "Perspective failed")})"
                    web.evaluateJavascript(js, null)
                }
            }
        }

        @JavascriptInterface fun shotOpenCropper(key: String, aspectX: Int, aspectY: Int, freeCrop: Boolean) {
            runOnUiThread {
                try {
                    val dir = ScreenshotEngine.shotCacheDir(applicationContext)
                    val srcF = safeChild(dir, safeSeg(key, "shot.png"))
                    if (!srcF.exists()) {
                        toast("Image not cached for cropper")
                        return@runOnUiThread
                    }
                    val contentUri = FileProvider.getUriForFile(
                        this@MainActivity,
                        "${packageName}.files",
                        srcF
                    )
                    val cropOpts = CropImageOptions().apply {
                        guidelines = CropImageView.Guidelines.ON
                        activityTitle = "Crop & Rotate"
                        toolbarColor = Color.parseColor("#0A1530")
                        toolbarTitleColor = Color.WHITE
                        toolbarBackButtonColor = Color.WHITE
                        toolbarTintColor = Color.WHITE
                        activityBackgroundColor = Color.BLACK
                        borderLineColor = Color.parseColor("#2F6BFF")
                        borderCornerColor = Color.parseColor("#7FB0FF")
                        guidelinesColor = Color.argb(120, 127, 176, 255)
                        allowRotation = true
                        allowFlipping = true
                        autoZoomEnabled = true
                        outputCompressFormat = android.graphics.Bitmap.CompressFormat.PNG
                        outputCompressQuality = 100
                        cropShape = if (freeCrop) CropImageView.CropShape.OVAL else CropImageView.CropShape.RECTANGLE
                        if (aspectX > 0 && aspectY > 0) {
                            fixAspectRatio = true
                            aspectRatioX = aspectX
                            aspectRatioY = aspectY
                        } else {
                            fixAspectRatio = false
                        }
                    }
                    canhubCropLauncher.launch(CropImageContractOptions(contentUri, cropOpts))
                } catch (e: Exception) {
                    val js = "window.__onShotCropperResult&&window.__onShotCropperResult(false,${JSONObject.quote(e.message ?: "Cropper unavailable")})"
                    web.evaluateJavascript(js, null)
                }
            }
        }

        // ---- Fast Native Image Compressor Bridges ----
        @JavascriptInterface fun compCacheBegin(key: String) {
            val dir = ImageCompressor.compCacheDir(applicationContext)
            val f = safeChild(dir, safeSeg(key, "in.bin"))
            compStreams.remove(f.name)?.let { try { it.close() } catch (_: Exception) {} }
            compStreams[f.name] = FileOutputStream(f)
        }

        @JavascriptInterface fun compCacheChunk(key: String, b64: String) {
            val name = safeSeg(key, "in.bin")
            val fos = compStreams[name] ?: return
            fos.write(Base64.decode(b64, Base64.DEFAULT))
        }

        @JavascriptInterface fun compCacheFinish(key: String): String {
            val name = safeSeg(key, "in.bin")
            compStreams.remove(name)?.let {
                try { it.flush(); it.close() } catch (_: Exception) {}
            }
            return name
        }

        @JavascriptInterface fun compCancelRun(reqId: String) {
            ImageCompressor.cancelRun(reqId)
            compJobs.remove(reqId)?.cancel()
        }

        @JavascriptInterface fun compCancelAll() {
            compJobs.keys.forEach { ImageCompressor.cancelRun(it) }
            compJobs.values.forEach { it.cancel() }
            compJobs.clear()
        }

        @JavascriptInterface fun compClearCache() {
            bgPool.execute {
                try { File(cacheDir, "compcache").deleteRecursively() } catch (_: Exception) {}
            }
        }

        @JavascriptInterface fun compRun(
            reqId: String,
            srcKey: String,
            origMime: String,
            targetKb: Int,
            fmt: String
        ) {
            val job = actScope.launch {
                val dir = ImageCompressor.compCacheDir(applicationContext)
                val srcF = safeChild(dir, safeSeg(srcKey, "in.bin"))
                try {
                    if (!srcF.exists()) throw IllegalStateException("Source image missing in cache")
                    val ext = when (fmt.lowercase()) {
                        "webp", "image/webp" -> "webp"
                        "png", "image/png" -> "png"
                        else -> "jpg"
                    }
                    val outName = "cmp_${System.currentTimeMillis()}_${compSeq.incrementAndGet()}.$ext"
                    val outF = File(dir, outName)
                    val res = withContext(Dispatchers.Default) {
                        ImageCompressor.compressToTarget(
                            context = applicationContext,
                            srcFile = srcF,
                            outFile = outF,
                            origMime = origMime,
                            targetKb = targetKb,
                            fmtRaw = fmt,
                            reqId = reqId
                        )
                    }
                    try { srcF.delete() } catch (_: Exception) {}
                    res.put("url", "https://${WebViewAssetLoader.DEFAULT_DOMAIN}/compcache/$outName")
                    val js = "window.__onCompDone&&window.__onCompDone(${JSONObject.quote(reqId)},true,${JSONObject.quote(res.toString())})"
                    web.evaluateJavascript(js, null)
                } catch (e: Exception) {
                    try { srcF.delete() } catch (_: Exception) {}
                    val msg = if (e is kotlinx.coroutines.CancellationException) "CANCELLED" else (e.message ?: "Compression failed")
                    val js = "window.__onCompDone&&window.__onCompDone(${JSONObject.quote(reqId)},false,${JSONObject.quote(msg)})"
                    web.evaluateJavascript(js, null)
                } finally {
                    compJobs.remove(reqId)
                }
            }
            compJobs[reqId] = job
        }
    }

    private fun unusedSpacer() {}

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        val isDebugBuild = (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (isDebugBuild) {
            android.os.StrictMode.setThreadPolicy(
                android.os.StrictMode.ThreadPolicy.Builder()
                    .detectNetwork()
                    .detectCustomSlowCalls()
                    .penaltyLog()
                    .build()
            )
            android.os.StrictMode.setVmPolicy(
                android.os.StrictMode.VmPolicy.Builder()
                    .detectLeakedClosableObjects()
                    .detectActivityLeaks()
                    .penaltyLog()
                    .build()
            )
        }
        super.onCreate(savedInstanceState)

        val incoming = File(cacheDir, "incoming")
        val histDir = historyRootDir()
        val scanCacheDir = File(cacheDir, "scancache")
        val shotCacheDir = File(cacheDir, "shotcache")
        val compCacheDir = File(cacheDir, "compcache")

        // Move startup temp/preference cleanup off UI thread cleanly for StrictMode compliance
        Thread {
            try {
                getSharedPreferences("pp_doc_session", MODE_PRIVATE).edit().clear().apply()
                File(cacheDir, "out").deleteRecursively()
                incoming.mkdirs()
                histDir.listFiles()?.forEach { dir ->
                    dir.listFiles()?.forEach { f -> if (f.name.endsWith(".pp_tmp")) f.delete() }
                }
                scanCacheDir.mkdirs()
                scanCacheDir.listFiles()?.forEach { it.delete() }
                shotCacheDir.mkdirs()
                shotCacheDir.listFiles()?.forEach { it.delete() }
                compCacheDir.mkdirs()
                compCacheDir.listFiles()?.forEach { it.delete() }
                File(cacheDir, "pdf_view_native").deleteRecursively()
            } catch (_: Exception) {}
        }.start()

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/incoming/", WebViewAssetLoader.InternalStoragePathHandler(this, incoming))
            .addPathHandler("/history/", WebViewAssetLoader.InternalStoragePathHandler(this, histDir))
            .addPathHandler("/scancache/", WebViewAssetLoader.InternalStoragePathHandler(this, scanCacheDir))
            .addPathHandler("/shotcache/", WebViewAssetLoader.InternalStoragePathHandler(this, shotCacheDir))
            .addPathHandler("/compcache/", WebViewAssetLoader.InternalStoragePathHandler(this, compCacheDir))
            .build()

        // Enable WebView inspection strictly on debuggable builds; always off in release builds.
        WebView.setWebContentsDebuggingEnabled(isDebugBuild)
        web = WebView(this).apply {
            setBackgroundColor(0xFF000000.toInt())
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            isNestedScrollingEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            isLongClickable = false
            isHapticFeedbackEnabled = true
            setOnLongClickListener { !allowNativeSelection }
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true // localStorage + IndexedDB (saved scans)
                offscreenPreRaster = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                mediaPlaybackRequiresUserGesture = false
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(false)
                setGeolocationEnabled(false)
                allowFileAccessFromFileURLs = false
                allowUniversalAccessFromFileURLs = false
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                useWideViewPort = false
                loadWithOverviewMode = false
                cacheMode = WebSettings.LOAD_DEFAULT
            }
            addJavascriptInterface(Bridge(), "Android")

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView, request: WebResourceRequest
                ): WebResourceResponse? {
                    val u = request.url
                    val sch = (u.scheme ?: "").lowercase(java.util.Locale.US)
                    // Allow in-memory data/blob/about resources cleanly (strictly zero network access)
                    if (sch == "data" || sch == "blob" || sch == "about") return null
                    // K4 Strictly Offline Policy: allow ONLY local appassets.androidplatform.net requests
                    if (u.host != WebViewAssetLoader.DEFAULT_DOMAIN || sch != "https") {
                        return WebResourceResponse(
                            "text/plain",
                            "utf-8",
                            403,
                            "Offline Policy Blocked",
                            emptyMap(),
                            java.io.ByteArrayInputStream(byteArrayOf())
                        )
                    }
                    if ((u.path ?: "") == "/__pdfnative__/render") {
                        val png = pdfNative.renderPngFromUri(u)
                        return if (png != null) {
                            WebResourceResponse(
                                "image/png",
                                null,
                                200,
                                "OK",
                                mapOf("Cache-Control" to "no-store"),
                                java.io.ByteArrayInputStream(png)
                            )
                        } else {
                            WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), java.io.ByteArrayInputStream(byteArrayOf()))
                        }
                    }
                    val r = loader.shouldInterceptRequest(u) ?: return null
                    val p = (u.path ?: "").lowercase(java.util.Locale.US)
                    // ES modules, workers, WASM, traineddata, Bergamot NMT bins, CMaps, PFB, and TTF fonts need explicit MIME types.
                    return when {
                        p.endsWith(".mjs") || p.endsWith(".js") -> WebResourceResponse("text/javascript", "utf-8", r.data)
                        p.endsWith(".wasm") -> WebResourceResponse("application/wasm", null, r.data)
                        p.endsWith(".traineddata") || p.endsWith(".bin") || p.endsWith(".spm") || p.endsWith(".bcmap") || p.endsWith(".pfb") ->
                            WebResourceResponse("application/octet-stream", null, r.data)
                        p.endsWith(".yml") || p.endsWith(".yaml") -> WebResourceResponse("text/plain", "utf-8", r.data)
                        p.endsWith(".ttf") -> WebResourceResponse("font/ttf", null, r.data)
                        else -> r
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView, detail: android.webkit.RenderProcessGoneDetail
                ): Boolean {
                    toast("Pixel Page ran out of memory and will restart")
                    finish()
                    return true
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    pageReady = true
                    lastInsets = ""
                    pushInsets()
                    pendingOpen?.let { view.evaluateJavascript(it, null); pendingOpen = null }
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView, request: WebResourceRequest
                ): Boolean {
                    val u = request.url
                    val sch = (u.scheme ?: "").lowercase(java.util.Locale.US)
                    if (!request.isForMainFrame && (sch == "data" || sch == "blob" || sch == "about")) {
                        return false
                    }
                    return !(sch == "https" && u.host == WebViewAssetLoader.DEFAULT_DOMAIN)
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView,
                    callback: ValueCallback<Array<Uri>>,
                    params: FileChooserParams
                ): Boolean {
                    chooserCallback?.onReceiveValue(null)
                    chooserCallback = callback
                    return try {
                        val intent = if (params.isCaptureEnabled) {
                            params.createIntent()
                        } else {
                            val rawTypes = params.acceptTypes?.filter { it.isNotBlank() } ?: emptyList()
                            val tokens = rawTypes.flatMap { it.split(",") }.map { it.trim() }.filter { it.isNotEmpty() }
                            val wantsPdfOnly = tokens.isNotEmpty() && tokens.all {
                                val low = it.lowercase(java.util.Locale.US)
                                low == "application/pdf" || low == ".pdf"
                            }
                            if (wantsPdfOnly) {
                                Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                                    addCategory(Intent.CATEGORY_OPENABLE)
                                    type = "application/pdf"
                                    if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                                    }
                                    addFlags(
                                        Intent.FLAG_GRANT_READ_URI_PERMISSION or
                                            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                                    )
                                }
                            } else {
                            val expanded = mutableListOf<String>()
                            var wantsOffice = false
                            for (t in tokens) {
                                val lower = t.lowercase(java.util.Locale.US)
                                if (lower.startsWith(".")) {
                                    val ext = lower.removePrefix(".")
                                    if (ext in listOf("doc", "docx", "ppt", "pptx", "xls", "xlsx", "rtf")) wantsOffice = true
                                    val mapped = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                                    if (!mapped.isNullOrBlank()) expanded.add(mapped)
                                    when (ext) {
                                        "doc" -> {
                                            expanded.add("application/msword")
                                            expanded.add("application/vnd.ms-word")
                                            expanded.add("application/vnd.ms-office")
                                        }
                                        "docx" -> expanded.add("application/vnd.openxmlformats-officedocument.wordprocessingml.document")
                                        "ppt" -> {
                                            expanded.add("application/vnd.ms-powerpoint")
                                            expanded.add("application/powerpoint")
                                            expanded.add("application/mspowerpoint")
                                            expanded.add("application/x-mspowerpoint")
                                        }
                                        "pptx" -> expanded.add("application/vnd.openxmlformats-officedocument.presentationml.presentation")
                                        "xls" -> expanded.add("application/vnd.ms-excel")
                                        "xlsx" -> expanded.add("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                                    }
                                } else {
                                    if (lower.contains("word") || lower.contains("powerpoint") || lower.contains("presentation") || lower.contains("spreadsheet")) {
                                        wantsOffice = true
                                    }
                                    expanded.add(t)
                                }
                            }
                            if (wantsOffice) {
                                // Android Downloads/WhatsApp providers frequently classify DOC/DOCX/PPT/PPTX as octet-stream or zip
                                expanded.add("application/octet-stream")
                                expanded.add("application/zip")
                            }
                            val mimes = expanded.distinct()
                            val primary = if (mimes.size == 1) mimes[0] else "*/*"
                            Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                type = primary
                                if (mimes.size > 1 && !mimes.contains("*/*")) {
                                    putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
                                }
                                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                                }
                                addFlags(
                                    Intent.FLAG_GRANT_READ_URI_PERMISSION or
                                        Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                                        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                                )
                            }
                            }
                        }
                        pickFiles.launch(intent)
                        true
                    } catch (_: ActivityNotFoundException) {
                        try {
                            pickFiles.launch(params.createIntent())
                            true
                        } catch (_: Exception) {
                            chooserCallback = null
                            false
                        }
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest) {
                    runOnUiThread {
                        val wantsCamera = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                        if (!wantsCamera) { request.deny(); return@runOnUiThread }
                        if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA)
                            == PackageManager.PERMISSION_GRANTED
                        ) {
                            request.grant(request.resources)
                        } else {
                            pendingPermission = request
                            cameraPermission.launch(Manifest.permission.CAMERA)
                        }
                    }
                }
            }
        }
        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
        setContentView(rootContainer)
        // Draw edge-to-edge on every Android version with zero contrast scrim, then pass
        // real system insets into CSS variables (--sat/--sab/--sal/--sar).
        WindowCompat.setDecorFitsSystemWindows(window, false)
        applySystemBarAppearance()
        requestHighestRefreshRate()
        ViewCompat.setOnApplyWindowInsetsListener(web) { _, insets ->
            web.post {
                applySystemBarAppearance()
                pushInsets()
            }
            insets
        }
        web.viewTreeObserver.addOnGlobalLayoutListener { pushInsets() }
        ViewCompat.requestApplyInsets(web)
        if (intent != null && !intent.getBooleanExtra("__pp_handled", false)) handleIntent(intent)
        ensureVisibleInRecents()
        NativeScannerOverlay.prewarm(this)

        val cb = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val ov = nativeScanner
                if (ov != null) {
                    nativeScanner = null
                    ov.closeFromUser()
                    return
                }
                // Central layered back handling (B2): keyboard -> popup -> dialog -> sheet -> selection -> edit -> review -> scanner -> viewer -> home -> background preserving task
                web.evaluateJavascript("(function(){return window.appBack?(appBack()?1:0):0})()") { r ->
                    if (r != "1") {
                        val now = System.currentTimeMillis()
                        if (now - lastBack < 2000L) {
                            moveTaskToBack(true)
                        } else {
                            lastBack = now
                            Toast.makeText(this@MainActivity, "Press back again to exit", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
        }
        onBackPressedDispatcher.addCallback(this, cb)

        val buildPrefs = getSharedPreferences("pp_build_prefs", MODE_PRIVATE)
        if (buildPrefs.getString("build_tag", null) != BUILD_CACHE_TAG) {
            try { web.clearCache(true) } catch (_: Exception) {}
            buildPrefs.edit().putString("build_tag", BUILD_CACHE_TAG).apply()
        }
        if (savedInstanceState == null) {
            web.loadUrl("https://${WebViewAssetLoader.DEFAULT_DOMAIN}/assets/index.html")
        } else {
            web.restoreState(savedInstanceState)
        }
    }

    private var lastInsets = ""
    private var lastAppliedLight: Boolean? = null
    private var lastTappableBottom: Int = -1

    /** Synchronizes edge-to-edge system bar transparency, contrast scrim removal, and theme background. */
    private fun applySystemBarAppearance() {
        val tappableBottom = ViewCompat.getRootWindowInsets(web)
            ?.getInsets(WindowInsetsCompat.Type.tappableElement())?.bottom ?: 0
        if (lastAppliedLight == isLightUiTheme && lastTappableBottom == tappableBottom) return
        lastAppliedLight = isLightUiTheme
        lastTappableBottom = tappableBottom

        val bg = if (isLightUiTheme) Color.parseColor("#F4F4F7") else Color.BLACK
        window.decorView.setBackgroundColor(bg)
        if (::rootContainer.isInitialized) rootContainer.setBackgroundColor(bg)
        if (::web.isInitialized) web.setBackgroundColor(bg)
        @Suppress("DEPRECATION")
        run {
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = if (tappableBottom > 0) bg else Color.TRANSPARENT
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        WindowCompat.getInsetsController(window, web).apply {
            isAppearanceLightStatusBars = isLightUiTheme
            isAppearanceLightNavigationBars = isLightUiTheme
        }
    }

    /** Pixels (as CSS px) the page must keep clear: [top, barsBottom, left, right, imeOverlap, imeTotal]. */
    private fun currentInsets(): String {
        val root = ViewCompat.getRootWindowInsets(web) ?: return "0,0,0,0,0,0"
        val bars = root.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val ime = root.getInsets(WindowInsetsCompat.Type.ime())
        val d = resources.displayMetrics.density
        val loc = IntArray(2)
        web.getLocationInWindow(loc)
        val rootH = web.rootView.height
        val rootW = web.rootView.width
        val webSlackBottom = maxOf(0, rootH - (loc[1] + web.height))
        val top = maxOf(0, bars.top - loc[1])
        val barsBottom = maxOf(0, bars.bottom - webSlackBottom)
        val imeOverlap = maxOf(0, ime.bottom - webSlackBottom)
        val left = maxOf(0, bars.left - loc[0])
        val right = maxOf(0, bars.right - (rootW - (loc[0] + web.width)))
        fun f(v: Int) = String.format(java.util.Locale.US, "%.1f", v / d)
        return "${f(top)},${f(barsBottom)},${f(left)},${f(right)},${f(imeOverlap)},${f(ime.bottom)}"
    }

    private fun pushInsets() {
        val v = currentInsets()
        if (v == lastInsets) return
        lastInsets = v
        web.evaluateJavascript("window.__insets&&window.__insets($v)", null)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        ensureVisibleInRecents()
        handleIntent(intent)
    }

    private fun ensureVisibleInRecents() {
        try {
            val am = getSystemService(ACTIVITY_SERVICE) as? android.app.ActivityManager ?: return
            am.appTasks?.forEach { task ->
                try { task.setExcludeFromRecents(false) } catch (_: Exception) {}
            }
        } catch (_: Exception) {}
    }

    /** "Open with Pixel Page" / Share to Pixel Page from Files, WhatsApp, Gmail, browsers, etc. */
    private fun handleIntent(i: Intent?) {
        val view = i ?: return
        if (view.getBooleanExtra(IncomingIntentHelper.EXTRA_HANDLED, false)) return
        val stagedStr = view.getStringExtra(IncomingIntentHelper.EXTRA_STAGED_INCOMING_JSON)
        val arr: JSONArray? = if (!stagedStr.isNullOrBlank()) {
            try { JSONArray(stagedStr) } catch (_: Exception) { null }
        } else if (IncomingIntentHelper.isIncomingDocumentAction(view.action)) {
            IncomingIntentHelper.stageIncomingIntent(this, view)
        } else {
            null
        }
        if (arr == null || arr.length() == 0) return
        try {
            view.putExtra(IncomingIntentHelper.EXTRA_HANDLED, true)
            view.removeExtra(IncomingIntentHelper.EXTRA_STAGED_INCOMING_JSON)
        } catch (_: Exception) {}
        activeDocUri = null
        activeDocName = ""
        try {
            val payloadJson = JSONObject.quote(arr.toString())
            val js = if (arr.length() == 1) {
                val first = arr.getJSONObject(0)
                val urlQ = JSONObject.quote(first.getString("url"))
                val nameQ = JSONObject.quote(first.getString("name"))
                val mimeQ = JSONObject.quote(first.optString("mime", ""))
                "if(window.openIncomingMulti){window.openIncomingMulti($payloadJson);}else if(window.openIncoming){window.openIncoming($urlQ,$nameQ,$mimeQ);}"
            } else {
                "window.openIncomingMulti&&window.openIncomingMulti($payloadJson)"
            }
            if (pageReady) web.evaluateJavascript(js, null) else pendingOpen = js
        } catch (_: Exception) {
            toast("Could not open that file")
        }
    }

    override fun onResume() {
        super.onResume()
        ensureVisibleInRecents()
        requestHighestRefreshRate()
        try { nativeScanner?.onHostResume() } catch (_: Exception) {}
        if (pageReady) {
            try { web.evaluateJavascript("window.TabStore&&TabStore.onLifecycleResume()", null) } catch (_: Exception) {}
        }
    }

    override fun onPause() {
        try { nativeScanner?.onHostPause() } catch (_: Exception) {}
        if (pageReady) {
            try { web.evaluateJavascript("window.TabStore&&TabStore.onLifecycleHidden(0)", null) } catch (_: Exception) {}
        }
        super.onPause()
    }

    override fun onActionModeStarted(mode: ActionMode?) {
        super.onActionModeStarted(mode)
        if (!allowNativeSelection) {
            try { mode?.finish() } catch (_: Exception) {}
        }
    }

    private fun requestHighestRefreshRate() {
        try {
            val disp = if (Build.VERSION.SDK_INT >= 30) display else @Suppress("DEPRECATION") windowManager.defaultDisplay
            if (disp == null) return
            activeRefreshRateHz = disp.refreshRate
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val cur = disp.mode
                val best = disp.supportedModes
                    .filter { it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight }
                    .maxByOrNull { it.refreshRate }
                    ?: disp.supportedModes.maxByOrNull { it.refreshRate }
                if (best != null) {
                    activeRefreshRateHz = best.refreshRate
                    val lp = window.attributes
                    if (lp.preferredDisplayModeId != best.modeId || lp.preferredRefreshRate != best.refreshRate) {
                        lp.preferredDisplayModeId = best.modeId
                        lp.preferredRefreshRate = best.refreshRate
                        window.attributes = lp
                    }
                }
            }
            android.util.Log.i("PixelPagePerf", "Active display refresh=${activeRefreshRateHz}Hz sdk=${Build.VERSION.SDK_INT}")
            if (Build.VERSION.SDK_INT >= 35) {
                try {
                    val m = View::class.java.getMethod("setRequestedFrameRate", Float::class.javaPrimitiveType)
                    m.invoke(window.decorView, maxOf(120f, activeRefreshRateHz))
                    m.invoke(web, maxOf(120f, activeRefreshRateHz))
                } catch (_: Exception) {}
            } else if (Build.VERSION.SDK_INT >= 30) {
                // Reflection hook for AttachedSurfaceControl/Surface frame rate hint where exposed
                try {
                    val m = window.javaClass.getMethod("setFrameRate", Float::class.javaPrimitiveType, Int::class.javaPrimitiveType)
                    m.invoke(window, activeRefreshRateHz, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT)
                } catch (_: Exception) {}
            }
        } catch (_: Exception) {}
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_UI_HIDDEN) {
            try { offlineAi.releaseIdleResources() } catch (_: Exception) {}
        try { pdfNative.clearDiskCache() } catch (_: Exception) {}
            if (pageReady) {
                try { web.evaluateJavascript("window.TabStore&&TabStore.onLifecycleHidden($level)", null) } catch (_: Exception) {}
            }
        }
    }

    override fun onDestroy() {
        try { slidePresentation?.dismiss(); slidePresentation = null } catch (_: Exception) {}
        try { nativeScanner?.destroy(); nativeScanner = null } catch (_: Exception) {}
        try { actScope.cancel() } catch (_: Exception) {}
        try { offlineAi.releaseIdleResources() } catch (_: Exception) {}
        try { pdfNative.clearDiskCache() } catch (_: Exception) {}
        try { File(cacheDir, "out").deleteRecursively() } catch (_: Exception) {}
        IncomingIntentHelper.pruneOldIncoming(cacheDir, 300_000L)
        try { File(cacheDir, "scancache").deleteRecursively() } catch (_: Exception) {}
        try { File(cacheDir, "shotcache").deleteRecursively() } catch (_: Exception) {}
        try { File(cacheDir, "compcache").deleteRecursively() } catch (_: Exception) {}
        try { bgPool.shutdownNow() } catch (_: Exception) {}
        web.destroy()
        super.onDestroy()
    }
}
