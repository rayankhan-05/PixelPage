package com.toolpage.app

import android.Manifest
import android.animation.ValueAnimator
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.util.Log
import android.util.Size
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.UseCaseGroup
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.camera.view.TransformExperimental
import androidx.camera.view.transform.CoordinateTransform
import androidx.camera.view.transform.ImageProxyTransformFactory
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.Observer
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Hardware-accelerated CameraX document scanner overlay with PixelPage dark/blue UI.
 * All CV analysis, Book two-page splitting, and JPEG writing run off the main thread.
 */
class NativeScannerOverlay(
    private val context: Context,
    private val lifecycleOwner: LifecycleOwner,
    private val container: FrameLayout,
    private val initialMode: String,
    private val initialAuto: Boolean,
    private val initialGrid: Boolean,
    private val initialHq: Boolean,
    private val initialPageCount: Int,
    private val onCaptured: (JSONObject) -> Unit,
    private val onGalleryRequested: () -> Unit,
    private val onDoneRequested: () -> Unit,
    private val onCloseRequested: () -> Unit,
    private val onFallback: (String) -> Unit,
    private val onAutoChanged: ((Boolean) -> Unit)? = null
) {
    companion object {
        private const val TAG = "PP_SCAN"
        @Volatile
        private var cachedFuture: ListenableFuture<ProcessCameraProvider>? = null

        fun prewarm(ctx: Context) {
            try {
                if (cachedFuture == null) {
                    cachedFuture = ProcessCameraProvider.getInstance(ctx.applicationContext)
                }
            } catch (_: Exception) {}
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val analysisExec: ExecutorService = Executors.newSingleThreadExecutor()
    @OptIn(TransformExperimental::class)
    private val proxyTransformFactory = ImageProxyTransformFactory().apply {
        isUsingRotationDegrees = true
    }

    private val root = FrameLayout(context).apply {
        setBackgroundColor(Color.BLACK)
        elevation = 200f
        isClickable = true
        isFocusable = true
    }
    private val previewView = PreviewView(context).apply {
        implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        scaleType = PreviewView.ScaleType.FILL_CENTER
    }
    private val quadOverlay = QuadOverlayView(context)
    private val focusReticle = FocusReticleView(context)
    private val statusPill: TextView
    private val debugHud: TextView
    private val countBadge: TextView
    private val thumbPreview: ImageView
    private val emptyPageIcon: OutlineIconView
    private val doneBox: FrameLayout
    private val stackTopBtn: OutlineIconView
    private val flashBtn: OutlineIconView
    private val autoIconBtn: OutlineIconView
    private lateinit var gridBtn: OutlineIconView
    private lateinit var shutterRing: ShutterRingView
    private val shutterInner: View
    private val shutterInnerBg = GradientDrawable().apply { shape = GradientDrawable.OVAL }
    private val flashOverlay: View
    private val idSideHint: TextView
    private val bookSwapBtn: TextView
    private val scanSegBtn: TextView
    private val enhanceSegBtn: TextView
    private lateinit var autoCardWrap: LinearLayout
    private val autoCardTitle: TextView
    private val autoCardBody: TextView
    private lateinit var autoSmallPill: TextView

    private var cameraProvider: ProcessCameraProvider? = null
    private var camera: Camera? = null
    private var imageCapture: ImageCapture? = null
    private var imageAnalysis: ImageAnalysis? = null

    private var mode = initialMode
    private var autoCapture = initialAuto
    private var enhanceMode = false
    private var bookSwapOrder = false // false => top=1, bottom=2; true => top=2, bottom=1
    private var showGrid = initialGrid
    private var hqMode = initialHq
    private var flashState = 0 // 0=Off, 1=Auto, 2=On
    private var pageCount = initialPageCount
    private var closed = false
    private var debugHudVisible = false
    private var hasShownBigAutoToast = false
    private val cornerTracker = ScannerEngine.CornerTracker()

    @Volatile private var busyCapture = false
    @Volatile private var previewStreaming = false
    @Volatile private var framesAnalyzed = 0
    @Volatile private var detectorCallCount = 0
    @Volatile private var cameraBindCount = 0
    @Volatile private var prevSig: ByteArray? = null
    @Volatile private var lockFrameSig: ByteArray? = null
    @Volatile private var lockQuad: Array<FloatArray>? = null
    @Volatile private var lockedAfterShot = false
    @Volatile private var stableSinceMs = 0L
    @Volatile private var softStableSinceMs = 0L
    @Volatile private var lastGoodQuadMs = 0L
    @Volatile private var lastShotMs = 0L
    @Volatile private var lastPillMsg = ""
    @Volatile private var lastPillMsgAtMs = 0L
    @Volatile private var lastDetectMs = 0.0
    @Volatile private var lastFrameNs = 0L
    @Volatile private var emaFps = 0.0
    private val openStartNs = System.nanoTime()
    private var camStartMs = 0.0
    private val baseStabilityMs = 820L

    fun getDetectorCallCount(): Int = detectorCallCount
    fun getFramesAnalyzed(): Int = framesAnalyzed
    fun getCameraBindCount(): Int = cameraBindCount

    private val hideToastRunnable: Runnable by lazy {
        Runnable {
            if (!closed) {
                autoCardWrap.animate().alpha(0f).setDuration(180L).withEndAction {
                    if (!closed) autoCardWrap.visibility = View.GONE
                }.start()
                autoSmallPill.animate().alpha(0f).setDuration(180L).withEndAction {
                    if (!closed) autoSmallPill.visibility = View.GONE
                }.start()
            }
        }
    }

    private val idleSpinAnimator: ValueAnimator by lazy {
        ValueAnimator.ofFloat(0f, 360f).apply {
            duration = 2200L
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener { anim ->
                if (!closed && autoCapture) {
                    shutterRing.setSpinAngle(anim.animatedValue as Float)
                }
            }
        }
    }

    private val streamObserver = Observer<PreviewView.StreamState> { state ->
        previewStreaming = (state == PreviewView.StreamState.STREAMING)
    }

    init {
        quadOverlay.showGrid = showGrid
        quadOverlay.scanMode = mode
        quadOverlay.bookSwapped = bookSwapOrder

        debugHud = TextView(context).apply {
            visibility = View.GONE
            setTextColor(0xFF93F5B6.toInt())
            textSize = 10.5f
            typeface = Typeface.MONOSPACE
            setPadding(dp(10), dp(6), dp(10), dp(6))
            background = GradientDrawable().apply {
                setColor(0xCC0D1017.toInt())
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), 0x554F9BFF)
            }
        }

        // Top Bar (PixelPage black bar): [Home]  ---  [Batch/Stack icon]  ---  [Grid/Debug]
        val topBar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(36), dp(14), dp(10))
            setBackgroundColor(Color.BLACK)
        }
        val homeBtn = makeCircleIconBtn("home", "Back to home") { closeAndNotify() }.apply {
            background = null
            setIconColor(Color.WHITE)
        }
        stackTopBtn = makeCircleIconBtn("stack", "Pages stack") {
            if (pageCount > 0) onDoneRequested() else showHintPill("Capture a page first")
        }.apply {
            background = null
            setIconColor(if (pageCount > 0) 0xFF4F9BFF.toInt() else 0xFFD0D6E2.toInt())
        }
        gridBtn = makeCircleIconBtn("grid", "Toggle grid") {
            showGrid = !showGrid
            quadOverlay.showGrid = showGrid
            quadOverlay.postInvalidate()
            gridBtn.setIconColor(if (showGrid) 0xFF4F9BFF.toInt() else Color.WHITE)
        }
        gridBtn.apply {
            background = null
            setIconColor(if (showGrid) 0xFF4F9BFF.toInt() else Color.WHITE)
            setOnLongClickListener {
                debugHudVisible = !debugHudVisible
                debugHud.visibility = if (debugHudVisible) View.VISIBLE else View.GONE
                true
            }
        }
        topBar.addView(homeBtn)
        topBar.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
        topBar.addView(stackTopBtn)
        topBar.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
        topBar.addView(gridBtn)

        // Viewfinder overlays: ID side badge, Book spine swap pill, status pill, focus reticle, two-tier Auto toast
        idSideHint = TextView(context).apply {
            text = if (pageCount % 2 == 0) "Front side of ID card" else "Back side of ID card"
            setTextColor(Color.WHITE)
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(12), dp(5), dp(12), dp(5))
            background = GradientDrawable().apply {
                setColor(0xB82F6BFF.toInt())
                cornerRadius = dp(14).toFloat()
            }
            visibility = if (mode == "id") View.VISIBLE else View.GONE
        }

        bookSwapBtn = TextView(context).apply {
            text = if (bookSwapOrder) "2 \u21C5 1" else "1 \u21C5 2"
            setTextColor(Color.WHITE)
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(10), dp(6), dp(10), dp(6))
            background = GradientDrawable().apply {
                setColor(0xCC1B1F2A.toInt())
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1), 0xFFA855F7.toInt())
            }
            visibility = if (mode == "book") View.VISIBLE else View.GONE
            setOnClickListener {
                bookSwapOrder = !bookSwapOrder
                text = if (bookSwapOrder) "2 \u21C5 1" else "1 \u21C5 2"
                quadOverlay.bookSwapped = bookSwapOrder
                quadOverlay.postInvalidate()
            }
        }

        statusPill = TextView(context).apply {
            text = "Looking for document"
            setTextColor(Color.WHITE)
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(16), dp(8), dp(16), dp(8))
            background = GradientDrawable().apply {
                setColor(0xB810131C.toInt())
                cornerRadius = dp(22).toFloat()
                setStroke(dp(1), 0x2FFFFFFF)
            }
            setOnLongClickListener {
                debugHudVisible = !debugHudVisible
                debugHud.visibility = if (debugHudVisible) View.VISIBLE else View.GONE
                true
            }
        }

        // Floating [Scan | Enhance] segmented pill at bottom of preview
        val segWrap = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(3), dp(3), dp(3), dp(3))
            background = GradientDrawable().apply {
                setColor(0xCC11151E.toInt())
                cornerRadius = dp(20).toFloat()
                setStroke(dp(1), 0x33FFFFFF)
            }
        }
        scanSegBtn = TextView(context).apply {
            text = "Scan"
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(18), dp(7), dp(18), dp(7))
            setOnClickListener { setEnhanceMode(false) }
        }
        enhanceSegBtn = TextView(context).apply {
            text = "Enhance"
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(14), dp(7), dp(14), dp(7))
            setOnClickListener { setEnhanceMode(true) }
        }
        segWrap.addView(scanSegBtn)
        segWrap.addView(enhanceSegBtn)
        updateEnhancePillUi()

        // Two-tier Auto-capture toast views
        autoCardTitle = TextView(context).apply {
            setTextColor(Color.WHITE)
            textSize = 15.5f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }
        autoCardBody = TextView(context).apply {
            setTextColor(0xFFCBD5E1.toInt())
            textSize = 12.5f
            gravity = Gravity.CENTER
            setPadding(0, dp(6), 0, 0)
        }
        autoCardWrap = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            visibility = View.GONE
            alpha = 0f
            setPadding(dp(20), dp(16), dp(20), dp(16))
            background = GradientDrawable().apply {
                setColor(0xE6141822.toInt())
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), 0xFF2F6BFF.toInt())
            }
            addView(autoCardTitle)
            addView(autoCardBody)
        }
        autoSmallPill = TextView(context).apply {
            visibility = View.GONE
            alpha = 0f
            setTextColor(Color.WHITE)
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(16), dp(8), dp(16), dp(8))
            background = GradientDrawable().apply {
                setColor(0xE0141822.toInt())
                cornerRadius = dp(20).toFloat()
                setStroke(dp(1), 0x882F6BFF.toInt())
            }
        }

        // Bottom Dock (PixelPage Dark/Blue)
        val bottomCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
            setPadding(0, dp(8), 0, dp(22))
        }

        val modeScroll = HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
        }
        val modeRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(28), dp(2), dp(28), dp(10))
        }
        val modeList = listOf(
            "white" to "Whiteboard",
            "book" to "Book",
            "doc" to "Document",
            "id" to "ID card",
            "card" to "Business card"
        )
        val modeViews = mutableListOf<Pair<String, TextView>>()
        for ((key, label) in modeList) {
            val tv = TextView(context).apply {
                text = label
                textSize = 14f
                typeface = Typeface.DEFAULT_BOLD
                setPadding(dp(14), dp(6), dp(14), dp(6))
                setTextColor(if (key == mode) 0xFF3B82F6.toInt() else 0xFFD1D5DB.toInt())
                setOnClickListener { v ->
                    // Switch capture mode instantly WITHOUT restarting camera or ImageAnalysis
                    mode = key
                    quadOverlay.scanMode = mode
                    quadOverlay.postInvalidate()
                    idSideHint.visibility = if (mode == "id" || mode == "card") View.VISIBLE else View.GONE
                    idSideHint.text = when (mode) {
                        "id" -> if (pageCount % 2 == 0) "Front side of ID card" else "Back side of ID card"
                        "card" -> "Align business card"
                        else -> ""
                    }
                    bookSwapBtn.visibility = if (mode == "book") View.VISIBLE else View.GONE
                    modeViews.forEach { (mk, mv) ->
                        mv.setTextColor(if (mk == mode) 0xFF3B82F6.toInt() else 0xFFD1D5DB.toInt())
                    }
                    modeScroll.smoothScrollTo((v.left - modeScroll.width / 2 + v.width / 2).coerceAtLeast(0), 0)
                }
            }
            modeViews.add(key to tv)
            modeRow.addView(tv)
        }
        modeScroll.addView(modeRow)
        modeScroll.post {
            val act = modeViews.firstOrNull { it.first == mode }?.second
            if (act != null) modeScroll.scrollTo((act.left - modeScroll.width / 2 + act.width / 2).coerceAtLeast(0), 0)
        }
        bottomCol.addView(modeScroll)

        // Controls row: [Gallery | Auto icon | Shutter | Flash | Last Thumb + Badge]
        val actRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(18), dp(6), dp(18), dp(4))
        }

        val galWrap = makeCircleIconBtn("gallery", "Import from gallery") { onGalleryRequested() }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
            background = GradientDrawable().apply {
                setColor(0xFF141720.toInt())
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), 0xFF333945.toInt())
            }
            setIconColor(Color.WHITE)
        }

        autoIconBtn = makeCircleIconBtn("autocap", "Toggle auto-capture") { toggleAutoCapture() }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
            background = null
            setOnLongClickListener {
                debugHudVisible = !debugHudVisible
                debugHud.visibility = if (debugHudVisible) View.VISIBLE else View.GONE
                true
            }
        }

        val shutterOuter = FrameLayout(context).apply {
            layoutParams = LinearLayout.LayoutParams(dp(76), dp(76))
            contentDescription = "Capture document"
            setOnClickListener { triggerCapture(fromAuto = false) }
        }
        shutterRing = ShutterRingView(context)
        shutterInner = View(context).apply { background = shutterInnerBg }
        shutterOuter.addView(shutterRing, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        shutterOuter.addView(shutterInner, FrameLayout.LayoutParams(dp(56), dp(56), Gravity.CENTER))

        flashBtn = makeCircleIconBtn("flash_off", "Flash mode") { cycleFlashMode() }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
            background = null
            setIconColor(Color.WHITE)
        }

        doneBox = FrameLayout(context).apply {
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(52))
            background = GradientDrawable().apply {
                setColor(0xFF1A1D24.toInt())
                cornerRadius = dp(8).toFloat()
                setStroke(dp(1), 0xFF374151.toInt())
            }
            contentDescription = "Review captured pages"
            setOnClickListener {
                if (pageCount > 0) onDoneRequested() else showHintPill("Capture a page first")
            }
        }
        thumbPreview = ImageView(context).apply { scaleType = ImageView.ScaleType.CENTER_CROP }
        emptyPageIcon = OutlineIconView(context, "page").apply {
            setIconColor(0xFF6B7280.toInt())
            alpha = if (pageCount > 0) 0f else 1f
        }
        countBadge = TextView(context).apply {
            text = pageCount.toString()
            visibility = if (pageCount > 0) View.VISIBLE else View.GONE
            setTextColor(Color.WHITE)
            textSize = 10.5f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                setColor(0xFF2F6BFF.toInt())
                cornerRadius = dp(10).toFloat()
            }
            setPadding(dp(5), dp(1), dp(5), dp(1))
        }
        doneBox.addView(emptyPageIcon, FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER))
        doneBox.addView(thumbPreview, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        doneBox.addView(countBadge, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
            setMargins(0, 0, dp(2), dp(2))
        })

        actRow.addView(galWrap)
        actRow.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
        actRow.addView(autoIconBtn)
        actRow.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
        actRow.addView(shutterOuter)
        actRow.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
        actRow.addView(flashBtn)
        actRow.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
        actRow.addView(doneBox)
        bottomCol.addView(actRow)

        flashOverlay = View(context).apply {
            setBackgroundColor(Color.WHITE)
            alpha = 0f
            isClickable = false
        }

        val previewWrap = FrameLayout(context).apply {
            addView(previewView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(quadOverlay, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(focusReticle, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(flashOverlay, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(debugHud, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
                leftMargin = dp(12); topMargin = dp(10)
            })
            addView(idSideHint, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply {
                topMargin = dp(14)
            })
            addView(bookSwapBtn, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL or Gravity.START).apply {
                leftMargin = dp(10)
            })
            addView(statusPill, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
            addView(autoCardWrap, FrameLayout.LayoutParams(dp(290), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
            addView(autoSmallPill, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM).apply {
                bottomMargin = dp(68)
            })
            addView(segWrap, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM).apply {
                bottomMargin = dp(14)
            })
            setOnTouchListener { _, ev ->
                if (ev.action == MotionEvent.ACTION_UP) {
                    focusAt(ev.x, ev.y)
                }
                true
            }
        }

        val shell = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            addView(topBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(previewWrap, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(bottomCol, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        root.addView(shell, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        updateAutoUi()
    }

    private fun setEnhanceMode(enabled: Boolean) {
        if (enhanceMode == enabled) return
        enhanceMode = enabled
        updateEnhancePillUi()
    }

    private fun updateEnhancePillUi() {
        scanSegBtn.setTextColor(if (!enhanceMode) Color.WHITE else 0xFFCBD5E1.toInt())
        scanSegBtn.background = if (!enhanceMode) GradientDrawable().apply {
            setColor(0xFF2F6BFF.toInt()); cornerRadius = dp(17).toFloat()
        } else null
        enhanceSegBtn.setTextColor(if (enhanceMode) Color.WHITE else 0xFFCBD5E1.toInt())
        enhanceSegBtn.background = if (enhanceMode) GradientDrawable().apply {
            setColor(0xFF2F6BFF.toInt()); cornerRadius = dp(17).toFloat()
        } else null
    }

    private fun showHintPill(msg: String) {
        statusPill.text = msg
        statusPill.visibility = View.VISIBLE
        if (!autoCapture && !busyCapture) {
            statusPill.postDelayed({
                if (!closed && !autoCapture && !busyCapture) statusPill.visibility = View.GONE
            }, 1400L)
        }
    }

    private fun toggleAutoCapture() {
        autoCapture = !autoCapture
        stableSinceMs = 0L
        softStableSinceMs = 0L
        lastPillMsg = ""
        lastPillMsgAtMs = 0L
        lockedAfterShot = false
        cornerTracker.reset()
        shutterRing.setProgress(0f)
        if (!autoCapture) {
            quadOverlay.updateQuad(null)
            Log.i(TAG, "Auto OFF: analyzer paused completely (framesAnalyzed=$framesAnalyzed, detectorCalls=$detectorCallCount)")
        }
        updateAutoUi()
        onAutoChanged?.invoke(autoCapture)
        showAutoToast(autoCapture)
    }

    private fun showAutoToast(enabled: Boolean) {
        statusPill.removeCallbacks(hideToastRunnable)
        if (!hasShownBigAutoToast) {
            hasShownBigAutoToast = true
            statusPill.visibility = View.GONE
            autoCardTitle.text = if (enabled) "Auto-capture on" else "Auto-capture off"
            autoCardBody.text = if (enabled) {
                "Point at a page. Pixel Page detects borders and captures automatically."
            } else {
                "Scan pages faster manually. Tap shutter anytime, and adjust borders later."
            }
            autoSmallPill.visibility = View.GONE
            autoCardWrap.visibility = View.VISIBLE
            autoCardWrap.alpha = 0f
            autoCardWrap.animate().alpha(1f).setDuration(140L).start()
            statusPill.postDelayed(hideToastRunnable, 1900L)
        } else {
            autoSmallPill.text = if (enabled) "Auto-capture on" else "Auto-capture off"
            autoCardWrap.visibility = View.GONE
            autoSmallPill.visibility = View.VISIBLE
            autoSmallPill.alpha = 0f
            autoSmallPill.animate().alpha(1f).setDuration(120L).start()
            statusPill.postDelayed(hideToastRunnable, 1500L)
        }
    }

    fun start() {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            onFallback("permission")
            return
        }
        if (root.parent == null) {
            container.addView(root, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        previewView.previewStreamState.observe(lifecycleOwner, streamObserver)
        val fut = cachedFuture ?: ProcessCameraProvider.getInstance(context.applicationContext).also { cachedFuture = it }
        fut.addListener({
            if (closed) return@addListener
            try {
                val provider = fut.get()
                cameraProvider = provider
                bindUseCases(provider)
            } catch (e: Exception) {
                destroy()
                onFallback(e.message ?: "camera_unavailable")
            }
        }, ContextCompat.getMainExecutor(context))
    }

    fun onHostPause() {
        try {
            idleSpinAnimator.pause()
            if (camera?.cameraInfo?.hasFlashUnit() == true) camera?.cameraControl?.enableTorch(false)
        } catch (_: Exception) {}
    }

    fun onHostResume() {
        if (!closed && autoCapture) {
            if (!idleSpinAnimator.isStarted) idleSpinAnimator.start() else idleSpinAnimator.resume()
        }
        if (!closed && cameraProvider != null && camera == null) {
            cameraProvider?.let { bindUseCases(it) }
        }
    }

    private fun bindUseCases(provider: ProcessCameraProvider) {
        if (closed) return
        val preview = Preview.Builder().build().also {
            it.setSurfaceProvider(previewView.surfaceProvider)
        }
        val capTarget = if (hqMode) Size(2560, 1920) else Size(1600, 1200)
        val capRes = ResolutionSelector.Builder()
            .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
            .setResolutionStrategy(ResolutionStrategy(capTarget, ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
            .build()
        imageCapture = ImageCapture.Builder()
            .setCaptureMode(if (hqMode) ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY else ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
            .setResolutionSelector(capRes)
            .build()

        val anaRes = ResolutionSelector.Builder()
            .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
            .setResolutionStrategy(ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
            .build()

        framesAnalyzed = 0
        cornerTracker.reset()

        imageAnalysis = ImageAnalysis.Builder()
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .setResolutionSelector(anaRes)
            .build()
            .also { ana ->
                ana.setAnalyzer(analysisExec) { proxy ->
                    try {
                        // D1: When Auto-capture is OFF, skip detection completely so detector CPU load & framesAnalyzed stay 0
                        if (closed || !autoCapture || busyCapture) return@setAnalyzer

                        val yPlane = proxy.planes[0]
                        val uPlane = if (proxy.planes.size > 1) proxy.planes[1] else null
                        val vPlane = if (proxy.planes.size > 2) proxy.planes[2] else null
                        val rot = proxy.imageInfo.rotationDegrees
                        val (res, sig) = ScannerEngine.detectQuadFromYUV(
                            yBuffer = yPlane.buffer,
                            uBuffer = uPlane?.buffer,
                            vBuffer = vPlane?.buffer,
                            width = proxy.width,
                            height = proxy.height,
                            yRowStride = yPlane.rowStride,
                            uvRowStride = uPlane?.rowStride ?: 0,
                            uvPixelStride = uPlane?.pixelStride ?: 0,
                            rotationDeg = rot,
                            prevSig = prevSig,
                            prevQuad = cornerTracker.currentQuad
                        )
                        var sigDiff = 0
                        val oldSig = prevSig
                        if (oldSig != null && oldSig.size == sig.size) {
                            for (i in sig.indices) {
                                sigDiff += abs((sig[i].toInt() and 0xFF) - (oldSig[i].toInt() and 0xFF))
                            }
                        }
                        prevSig = sig
                        framesAnalyzed++
                        detectorCallCount++
                        lastDetectMs = res.detectMs
                        val now = System.currentTimeMillis()
                        val frameNs = System.nanoTime()
                        if (lastFrameNs > 0L) {
                            val fpsNow = 1_000_000_000.0 / max(1L, frameNs - lastFrameNs)
                            emaFps = if (emaFps <= 0.0) fpsNow else emaFps * 0.8 + fpsNow * 0.2
                        }
                        lastFrameNs = frameNs

                        val q = res.quad
                        val areaRaw = if (q != null) quadArea(q) else 0f
                        val confOk = q != null && areaRaw in 0.14f..0.995f && res.confidence >= 0.42f
                        if (confOk) lastGoodQuadMs = now

                        val trackedQuad = cornerTracker.update(q, confOk, now, frameNs)
                        val sqArea = if (trackedQuad != null) quadArea(trackedQuad) else 0f
                        val sharpOk = res.sharpness >= 6.5f
                        val darkFrame = res.meanLuma < 28f
                        val overExposed = res.clipRatio >= 0.44f
                        val lightOk = res.meanLuma in 28f..244f && !overExposed
                        // Flush page boundaries (0.0..1.0) are valid; warn only if severely over-cropped/clipped
                        val inMargins = trackedQuad != null && sqArea <= 0.994f &&
                            trackedQuad.all { p -> p[0] in -0.02f..1.02f && p[1] in -0.02f..1.02f }
                        val largeEnough = sqArea in 0.15f..0.995f
                        val sceneCalm = sigDiff <= 72
                        val cornersCalm = cornerTracker.lastSpeedNormPerSec < 0.125f && cornerTracker.windowJitter < 0.032f

                        val okForStrict = autoCapture && confOk && inMargins && largeEnough &&
                            sharpOk && lightOk && sceneCalm && cornersCalm && res.confidence >= 0.45f
                        val okForSoft = autoCapture && confOk && largeEnough && lightOk &&
                            res.sharpness >= 5.0f && sigDiff <= 105 && cornerTracker.lastSpeedNormPerSec < 0.18f

                        if (okForStrict) {
                            if (stableSinceMs == 0L) stableSinceMs = now
                        } else if (!okForSoft) {
                            stableSinceMs = 0L
                        }
                        if (okForSoft) {
                            if (softStableSinceMs == 0L) softStableSinceMs = now
                        } else {
                            softStableSinceMs = 0L
                        }

                        if (lockedAfterShot) {
                            val lq = lockQuad
                            val lSig = lockFrameSig
                            val sq = trackedQuad
                            val quadMoved = (sq == null && now - lastGoodQuadMs > 420L) ||
                                (sq != null && lq != null && (0..3).maxOf { k -> hypot((sq[k][0] - lq[k][0]).toDouble(), (sq[k][1] - lq[k][1]).toDouble()) } > 0.14)
                            val contentChanged = lSig != null && sig.size == lSig.size && (now - lastShotMs > 1200L) &&
                                (sig.indices.sumOf { i -> abs((sig[i].toInt() and 0xFF) - (lSig[i].toInt() and 0xFF)) } > 140)
                            if (quadMoved || contentChanged || (now - lastShotMs > 2800L && sq == null)) {
                                lockedAfterShot = false
                                stableSinceMs = 0L
                                softStableSinceMs = 0L
                            }
                        }

                        val reqStableMs = if (cornerTracker.windowJitter < 0.012f && res.sharpness >= 12f) 700L else baseStabilityMs
                        val stabElapsed = if (autoCapture && stableSinceMs > 0L) (now - stableSinceMs) else 0L
                        val softElapsed = if (autoCapture && softStableSinceMs > 0L) (now - softStableSinceMs) else 0L
                        val progStrict = if (stabElapsed > 0L) stabElapsed.toFloat() / reqStableMs.toFloat() else 0f
                        val progSoft = if (softElapsed > 0L) softElapsed.toFloat() / 2800f else 0f
                        val ringProg = if (autoCapture && !lockedAfterShot && !busyCapture) {
                            max(progStrict, progSoft).coerceIn(0f, 1f)
                        } else 0f

                        if (closed || !autoCapture) return@setAnalyzer
                        val mappedPreviewQuad = mapQuadViaCoordinateTransform(trackedQuad, proxy)
                        val anaRotW = if (rot % 180 != 0) proxy.height else proxy.width
                        val anaRotH = if (rot % 180 != 0) proxy.width else proxy.height
                        quadOverlay.post {
                            if (!closed && autoCapture) {
                                quadOverlay.updateQuad(trackedQuad, mappedPreviewQuad, anaRotW, anaRotH, ringProg)
                            } else {
                                quadOverlay.updateQuad(null)
                            }
                        }
                        shutterRing.post { shutterRing.setProgress(if (autoCapture) ringProg else 0f) }

                        val rawMsg = when {
                            !previewStreaming && framesAnalyzed < 2 -> "Starting camera…"
                            trackedQuad == null && darkFrame -> "Low light · Tap flash"
                            trackedQuad == null -> "Looking for document"
                            lockedAfterShot -> "Captured · Move to next page"
                            !inMargins -> "Move back slightly"
                            sqArea < 0.15f -> "Move closer"
                            overExposed -> "Reduce glare · Adjust angle"
                            darkFrame -> "Low light · Tap flash"
                            ringProg >= 0.30f -> "Capturing… hold steady"
                            !sharpOk || !sceneCalm || !cornersCalm -> "Hold camera steady…"
                            else -> "Hold camera steady…"
                        }
                        // >= 750ms guidance pill hysteresis so pills never flicker or contradict every frame
                        val urgent = rawMsg == "Captured · Move to next page" || rawMsg == "Capturing… hold steady"
                        val holdOk = (now - lastPillMsgAtMs) >= 750L || lastPillMsg.isEmpty() || urgent
                        val shownMsg = if (rawMsg == lastPillMsg || holdOk) {
                            if (rawMsg != lastPillMsg) {
                                lastPillMsg = rawMsg
                                lastPillMsgAtMs = now
                            }
                            rawMsg
                        } else {
                            lastPillMsg
                        }
                        statusPill.post {
                            if (!closed && autoCapture && autoCardWrap.visibility != View.VISIBLE) {
                                statusPill.text = shownMsg
                                statusPill.visibility = View.VISIBLE
                            }
                        }

                        if (debugHudVisible) {
                            val dbg = ScannerEngine.lastDebugInfo
                            val dbgTxt = "src:${dbg.bestSource} (${dbg.candidateCount}) conf:${"%.2f".format(dbg.confidence)}\n" +
                                "frames:$framesAnalyzed det:$detectorCallCount jit:${"%.3f".format(cornerTracker.windowJitter)} ${"%.1f".format(res.detectMs)}ms"
                            debugHud.post { debugHud.text = dbgTxt }
                        }

                        val readyTrigger = (okForStrict && stabElapsed >= reqStableMs) || (okForSoft && softElapsed >= 2800L)
                        if (autoCapture && previewStreaming && framesAnalyzed >= 5 && !lockedAfterShot &&
                            trackedQuad != null && readyTrigger && now - lastShotMs > 1400L
                        ) {
                            statusPill.post {
                                if (autoCapture && !closed && !busyCapture && !lockedAfterShot) {
                                    triggerCapture(fromAuto = true)
                                }
                            }
                        }
                    } finally {
                        proxy.close()
                    }
                }
            }

        provider.unbindAll()
        val vp = previewView.viewPort
        camera = if (vp != null) {
            val ucg = UseCaseGroup.Builder()
                .setViewPort(vp)
                .addUseCase(preview)
                .addUseCase(imageCapture!!)
                .addUseCase(imageAnalysis!!)
                .build()
            provider.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, ucg)
        } else {
            provider.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, preview, imageCapture, imageAnalysis)
        }
        applyFlashMode()
        cameraBindCount++
        camStartMs = (System.nanoTime() - openStartNs) / 1_000_000.0
    }

    @androidx.annotation.OptIn(TransformExperimental::class)
    private fun mapQuadViaCoordinateTransform(normQuad: Array<FloatArray>?, proxy: ImageProxy): Array<FloatArray>? {
        if (normQuad == null) return null
        val pvTransform = try {
            if (previewView.width > 0 && previewView.height > 0) previewView.outputTransform else null
        } catch (_: Throwable) { null } ?: return null

        val proxyTf = try { proxyTransformFactory.getOutputTransform(proxy) } catch (_: Throwable) { return null }
        val coordTf = try { CoordinateTransform(proxyTf, pvTransform) } catch (_: Throwable) { return null }

        val rot = proxy.imageInfo.rotationDegrees
        val rw = if (rot % 180 != 0) proxy.height else proxy.width
        val rh = if (rot % 180 != 0) proxy.width else proxy.height
        return Array(4) { i ->
            val pts = floatArrayOf(normQuad[i][0] * rw, normQuad[i][1] * rh)
            coordTf.mapPoints(pts)
            pts
        }
    }

    private fun triggerCapture(fromAuto: Boolean = false) {
        val ic = imageCapture ?: return
        if (busyCapture || closed) return
        if (fromAuto && !autoCapture) return
        Log.i(TAG, "triggerCapture fromAuto=$fromAuto autoCapture=$autoCapture framesAnalyzed=$framesAnalyzed mode=$mode")
        busyCapture = true
        lastShotMs = System.currentTimeMillis()
        if (fromAuto) {
            stableSinceMs = 0L
            lockedAfterShot = true
            val curQuad = cornerTracker.currentQuad
            lockQuad = curQuad?.let { Array(4) { i -> it[i].clone() } }
            lockFrameSig = prevSig?.clone()
        }
        val curQuad = cornerTracker.currentQuad
        shutterRing.setProgress(1f)
        statusPill.text = "Capturing…"
        statusPill.visibility = View.VISIBLE
        if (Build.VERSION.SDK_INT >= 27) root.performHapticFeedback(android.view.HapticFeedbackConstants.KEYBOARD_TAP)

        // D1: Manual capture executes IMMEDIATELY with zero AF stall; Auto capture uses quick <=320ms AF hint
        if (fromAuto && camera != null && previewView.width > 0 && previewView.height > 0) {
            val cam = camera!!
            val cx = if (curQuad != null) ((curQuad[0][0] + curQuad[1][0] + curQuad[2][0] + curQuad[3][0]) * 0.25f) * previewView.width else previewView.width * 0.5f
            val cy = if (curQuad != null) ((curQuad[0][1] + curQuad[1][1] + curQuad[2][1] + curQuad[3][1]) * 0.25f) * previewView.height else previewView.height * 0.5f
            try {
                val pt = previewView.meteringPointFactory.createPoint(cx, cy)
                val afAction = FocusMeteringAction.Builder(pt, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE)
                    .setAutoCancelDuration(1500, TimeUnit.MILLISECONDS)
                    .build()
                val fut = cam.cameraControl.startFocusAndMetering(afAction)
                var shotFired = false
                val fireOnce = Runnable {
                    if (!shotFired && !closed) {
                        shotFired = true
                        executeImageCapture(ic, true, curQuad)
                    }
                }
                fut.addListener({ fireOnce.run() }, ContextCompat.getMainExecutor(context))
                statusPill.postDelayed(fireOnce, 320L)
                return
            } catch (_: Exception) {}
        }
        executeImageCapture(ic, fromAuto, curQuad)
    }

    private fun executeImageCapture(ic: ImageCapture, fromAuto: Boolean, previewQuad: Array<FloatArray>?) {
        flashOverlay.alpha = 0.68f
        flashOverlay.animate().alpha(0f).setDuration(160L).start()

        val scanDir = File(context.cacheDir, "scancache").apply { mkdirs() }
        val ts = System.currentTimeMillis()
        val fileName = "cam_$ts.jpg"
        val outFile = File(scanDir, fileName)
        val outOpts = ImageCapture.OutputFileOptions.Builder(outFile).build()
        val shotStartNs = System.nanoTime()

        // 5-second safety watchdog so busyCapture never wedges on stalled camera drivers
        var completed = false
        val watchdog = Runnable {
            if (!completed && !closed) {
                completed = true
                busyCapture = false
                shutterRing.setProgress(0f)
                statusPill.text = if (autoCapture) "Looking for document" else ""
                if (!autoCapture) statusPill.visibility = View.GONE
            }
        }
        statusPill.postDelayed(watchdog, 5000L)

        ic.takePicture(outOpts, analysisExec, object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(outputFileResults: ImageCapture.OutputFileResults) {
                scope.launch {
                    if (completed || closed) return@launch
                    completed = true
                    statusPill.removeCallbacks(watchdog)

                    val runDetect = autoCapture || fromAuto
                    // Book mode splits 1 photo across dashed purple center line into 2 sequential pages
                    if (mode == "book") {
                        val twoPages = withContext(Dispatchers.Default) {
                            splitBookFileToTwoJson(scanDir, ts, outFile, previewQuad, shotStartNs, skipDetect = !runDetect)
                        }
                        if (runDetect) detectorCallCount += 2
                        if (!closed && twoPages.isNotEmpty()) {
                            for ((idx, item) in twoPages.withIndex()) {
                                val (thBmp, json) = item
                                pageCount++
                                countBadge.text = pageCount.toString()
                                countBadge.visibility = View.VISIBLE
                                emptyPageIcon.alpha = 0f
                                stackTopBtn.setIconColor(0xFF4F9BFF.toInt())
                                if (idx == twoPages.lastIndex && thBmp != null) thumbPreview.setImageBitmap(thBmp)
                                else thBmp?.recycle()
                                onCaptured(json)
                            }
                            showHintPill("2 book pages captured")
                        }
                        shutterRing.setProgress(0f)
                        busyCapture = false
                        return@launch
                    }

                    val resultJson = withContext(Dispatchers.Default) {
                        val fullQuad = arrayOf(
                            floatArrayOf(0f, 0f), floatArrayOf(1f, 0f), floatArrayOf(1f, 1f), floatArrayOf(0f, 1f)
                        )
                        val capMs = (System.nanoTime() - shotStartNs) / 1_000_000.0
                        if (!runDetect) {
                            // Q2: Auto OFF performs zero detection and keeps full uncropped photo
                            val thSrc = ScannerEngine.decodeBoundedBitmap(outFile, 320)
                            val thumbUrl = if (thSrc != null) ScannerEngine.makeThumbnailDataUrl(thSrc) else ""
                            val thumbBmp = if (thSrc != null) {
                                val thH = max(120, (120f * thSrc.height / max(1, thSrc.width)).roundToInt())
                                Bitmap.createScaledBitmap(thSrc, 120, thH, true).also {
                                    if (it !== thSrc) thSrc.recycle()
                                }
                            } else null
                            thumbBmp to JSONObject().apply {
                                put("url", "https://appassets.androidplatform.net/scancache/$fileName")
                                put("nativeKey", fileName)
                                put("thumb", thumbUrl)
                                put("mode", mode)
                                put("enhance", enhanceMode)
                                put("suggestedRot", 0)
                                put("detectSkipped", true)
                                put("unreliable", false)
                                put("quad", JSONArray().apply {
                                    fullQuad.forEach { p -> put(JSONArray().put(p[0].toDouble()).put(p[1].toDouble())) }
                                })
                                put("camStartMs", camStartMs)
                                put("detectMs", 0.0)
                                put("captureMs", capMs)
                                put("bestSource", "autoOff")
                                put("sharpness", 0.0)
                            }
                        } else {
                            detectorCallCount++
                            val valRes = ScannerEngine.validateCapturedImageHighRes(outFile, previewQuad, fromAuto)
                            val q = valRes?.quad ?: fullQuad
                            val suggestedRot = valRes?.suggestedRot ?: 0
                            val thumbUrl = valRes?.thumbDataUrl ?: ""
                            val thumbBmp = valRes?.thumbBitmap
                            thumbBmp to JSONObject().apply {
                                put("url", "https://appassets.androidplatform.net/scancache/$fileName")
                                put("nativeKey", fileName)
                                put("thumb", thumbUrl)
                                put("mode", mode)
                                put("enhance", enhanceMode)
                                put("suggestedRot", suggestedRot)
                                put("detectSkipped", false)
                                put("unreliable", valRes?.unreliable ?: false)
                                put("quad", JSONArray().apply {
                                    q.forEach { p -> put(JSONArray().put(p[0].toDouble()).put(p[1].toDouble())) }
                                })
                                put("camStartMs", camStartMs)
                                put("detectMs", valRes?.detectMs ?: lastDetectMs)
                                put("captureMs", capMs)
                                put("bestSource", ScannerEngine.lastDebugInfo.bestSource)
                                put("sharpness", (valRes?.sharpness ?: ScannerEngine.lastDebugInfo.sharpness).toDouble())
                            }
                        }
                    }
                    if (!closed) {
                        pageCount++
                        countBadge.text = pageCount.toString()
                        countBadge.visibility = View.VISIBLE
                        emptyPageIcon.alpha = 0f
                        stackTopBtn.setIconColor(0xFF4F9BFF.toInt())
                        resultJson.first?.let { thumbPreview.setImageBitmap(it) }
                        if (mode == "id") {
                            idSideHint.visibility = View.VISIBLE
                            idSideHint.text = if (pageCount % 2 == 0) "Front side of ID card" else "Back side of ID card"
                        }
                        showHintPill("Page $pageCount captured")
                        shutterRing.setProgress(0f)
                        onCaptured(resultJson.second)
                    } else {
                        resultJson.first?.recycle()
                    }
                    busyCapture = false
                }
            }

            override fun onError(exception: ImageCaptureException) {
                scope.launch {
                    completed = true
                    statusPill.removeCallbacks(watchdog)
                    busyCapture = false
                    lockedAfterShot = false
                    shutterRing.setProgress(0f)
                    showHintPill("Capture failed · Tap shutter again")
                }
            }
        })
    }

    private fun splitBookFileToTwoJson(
        scanDir: File,
        ts: Long,
        outFile: File,
        previewQuad: Array<FloatArray>?,
        shotStartNs: Long,
        skipDetect: Boolean = false
    ): List<Pair<Bitmap?, JSONObject>> {
        val fullBmp = ScannerEngine.decodeBoundedBitmap(outFile, 2400) ?: return emptyList()
        return try {
            val w = fullBmp.width
            val h = fullBmp.height
            val midY = h / 2
            val topHalf = Bitmap.createBitmap(fullBmp, 0, 0, w, max(8, midY))
            val botHalf = Bitmap.createBitmap(fullBmp, 0, midY, w, max(8, h - midY))
            val rotM = Matrix().apply { postRotate(-90f) }
            val pTop = Bitmap.createBitmap(topHalf, 0, 0, topHalf.width, topHalf.height, rotM, true)
            val pBot = Bitmap.createBitmap(botHalf, 0, 0, botHalf.width, botHalf.height, rotM, true)
            if (pTop !== topHalf) topHalf.recycle()
            if (pBot !== botHalf) botHalf.recycle()

            val ordered = if (bookSwapOrder) listOf(pBot, pTop) else listOf(pTop, pBot)
            val out = ArrayList<Pair<Bitmap?, JSONObject>>(2)
            val capMs = (System.nanoTime() - shotStartNs) / 1_000_000.0
            ordered.forEachIndexed { idx, pgBmp ->
                val fName = "cam_${ts}_b${idx + 1}.jpg"
                val pgFile = File(scanDir, fName)
                FileOutputStream(pgFile).use { fos -> pgBmp.compress(Bitmap.CompressFormat.JPEG, 94, fos) }
                val det = if (skipDetect) null else ScannerEngine.detectQuadFromBitmap(pgBmp, false)
                val q = if (skipDetect) arrayOf(
                    floatArrayOf(0f, 0f), floatArrayOf(1f, 0f), floatArrayOf(1f, 1f), floatArrayOf(0f, 1f)
                ) else (det?.quad ?: arrayOf(
                    floatArrayOf(0f, 0f), floatArrayOf(1f, 0f), floatArrayOf(1f, 1f), floatArrayOf(0f, 1f)
                ))
                val thUrl = ScannerEngine.makeThumbnailDataUrl(pgBmp)
                val thH = max(100, (100f * pgBmp.height / max(1, pgBmp.width)).roundToInt())
                val thBmp = Bitmap.createScaledBitmap(pgBmp, 100, thH, true)
                pgBmp.recycle()
                out.add(thBmp to JSONObject().apply {
                    put("url", "https://appassets.androidplatform.net/scancache/$fName")
                    put("nativeKey", fName)
                    put("thumb", thUrl)
                    put("mode", "book")
                    put("enhance", enhanceMode)
                    put("bookSplitIndex", idx + 1)
                    put("suggestedRot", 0)
                    put("quad", JSONArray().apply {
                        q.forEach { p -> put(JSONArray().put(p[0].toDouble()).put(p[1].toDouble())) }
                    })
                    put("camStartMs", camStartMs)
                    put("detectMs", det?.detectMs ?: 0.0)
                    put("captureMs", capMs)
                    put("detectSkipped", skipDetect)
                    put("bestSource", if (skipDetect) "autoOff" else ScannerEngine.lastDebugInfo.bestSource)
                    put("sharpness", (det?.sharpness ?: 0f).toDouble())
                })
            }
            out
        } finally {
            fullBmp.recycle()
        }
    }

    private fun focusAt(x: Float, y: Float) {
        focusReticle.moveTo(x, y)
        val cam = camera ?: return
        try {
            val pt = previewView.meteringPointFactory.createPoint(x, y)
            val action = FocusMeteringAction.Builder(pt, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE)
                .setAutoCancelDuration(3, TimeUnit.SECONDS)
                .build()
            cam.cameraControl.startFocusAndMetering(action)
        } catch (_: Exception) {}
    }

    private fun cycleFlashMode() {
        flashState = (flashState + 1) % 3
        applyFlashMode()
    }

    private fun applyFlashMode() {
        val cam = camera
        val ic = imageCapture
        when (flashState) {
            1 -> { // Auto
                ic?.flashMode = ImageCapture.FLASH_MODE_AUTO
                if (cam?.cameraInfo?.hasFlashUnit() == true) cam.cameraControl.enableTorch(false)
                flashBtn.setKind("flash_auto")
                flashBtn.setIconColor(0xFF4F9BFF.toInt())
            }
            2 -> { // On
                ic?.flashMode = ImageCapture.FLASH_MODE_ON
                if (cam?.cameraInfo?.hasFlashUnit() == true) cam.cameraControl.enableTorch(true)
                flashBtn.setKind("flash")
                flashBtn.setIconColor(0xFFEFB034.toInt())
            }
            else -> { // Off
                ic?.flashMode = ImageCapture.FLASH_MODE_OFF
                if (cam?.cameraInfo?.hasFlashUnit() == true) cam.cameraControl.enableTorch(false)
                flashBtn.setKind("flash_off")
                flashBtn.setIconColor(Color.WHITE)
            }
        }
    }

    private fun updateAutoUi() {
        autoIconBtn.setIconColor(if (autoCapture) 0xFF3B82F6.toInt() else 0xFF8E97A8.toInt())
        shutterRing.setAutoMode(autoCapture)
        if (autoCapture) {
            shutterInnerBg.setColor(0xFF0A0D14.toInt())
            shutterRing.setProgress(0f)
            if (!idleSpinAnimator.isStarted) idleSpinAnimator.start()
            statusPill.visibility = View.VISIBLE
            statusPill.text = "Looking for document"
        } else {
            idleSpinAnimator.cancel()
            shutterInnerBg.setColor(0xFFD8DCE6.toInt())
            shutterRing.setProgress(0f)
            if (!busyCapture) statusPill.visibility = View.GONE
        }
    }

    private fun makeCircleIconBtn(kind: String, desc: String, onClick: () -> Unit): OutlineIconView {
        return OutlineIconView(context, kind).apply {
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(40))
            contentDescription = desc
            setOnClickListener { onClick() }
        }
    }

    private class FocusReticleView(ctx: Context) : View(ctx) {
        private var cx = -1f
        private var cy = -1f
        private val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xAA60A5FA.toInt()
            style = Paint.Style.STROKE
            strokeWidth = 3f
            strokeCap = Paint.Cap.SQUARE
        }
        fun moveTo(x: Float, y: Float) {
            cx = x; cy = y
            invalidate()
        }
        override fun onDraw(canvas: Canvas) {
            val px = if (cx > 0f) cx else width * 0.5f
            val py = if (cy > 0f) cy else height * 0.5f
            if (px <= 0f || py <= 0f) return
            val s = 26f * resources.displayMetrics.density
            val tick = 9f * resources.displayMetrics.density
            val l = px - s; val r = px + s; val t = py - s; val b = py + s
            canvas.drawLine(l, t, l + tick, t, p); canvas.drawLine(l, t, l, t + tick, p)
            canvas.drawLine(r - tick, t, r, t, p); canvas.drawLine(r, t, r, t + tick, p)
            canvas.drawLine(l, b, l + tick, b, p); canvas.drawLine(l, b - tick, l, b, p)
            canvas.drawLine(r - tick, b, r, b, p); canvas.drawLine(r, b - tick, r, b, p)
        }
    }

    private class OutlineIconView(ctx: Context, private var kind: String) : View(ctx) {
        private val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.STROKE
            strokeWidth = 1.9f
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.FILL
        }
        private val iconPath = Path()
        private var iconColor: Int = Color.WHITE

        fun setIconColor(c: Int) {
            iconColor = c
            invalidate()
        }
        fun setKind(k: String) {
            kind = k
            invalidate()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val sz = min(width, height) * 0.54f
            val ox = (width - sz) * 0.5f
            val oy = (height - sz) * 0.5f
            val s = sz / 24f
            iconPaint.color = iconColor
            dotPaint.color = iconColor
            iconPaint.strokeWidth = 1.9f

            canvas.save()
            canvas.translate(ox, oy)
            canvas.scale(s, s)
            when (kind) {
                "home" -> {
                    iconPath.reset()
                    iconPath.moveTo(3f, 10.5f); iconPath.lineTo(12f, 3f); iconPath.lineTo(21f, 10.5f)
                    iconPath.lineTo(21f, 20f); iconPath.lineTo(15f, 20f); iconPath.lineTo(15f, 14f)
                    iconPath.lineTo(9f, 14f); iconPath.lineTo(9f, 20f); iconPath.lineTo(3f, 20f)
                    iconPath.close()
                    canvas.drawPath(iconPath, iconPaint)
                }
                "stack" -> {
                    canvas.drawLine(12f, 3f, 20f, 7.5f, iconPaint)
                    canvas.drawLine(20f, 7.5f, 12f, 12f, iconPaint)
                    canvas.drawLine(12f, 12f, 4f, 7.5f, iconPaint)
                    canvas.drawLine(4f, 7.5f, 12f, 3f, iconPaint)
                    canvas.drawLine(4f, 12f, 12f, 16.5f, iconPaint)
                    canvas.drawLine(12f, 16.5f, 20f, 12f, iconPaint)
                    canvas.drawLine(4f, 16.5f, 12f, 21f, iconPaint)
                    canvas.drawLine(12f, 21f, 20f, 16.5f, iconPaint)
                }
                "autocap" -> {
                    canvas.drawLine(4f, 8f, 4f, 4f, iconPaint); canvas.drawLine(4f, 4f, 8f, 4f, iconPaint)
                    canvas.drawLine(16f, 4f, 20f, 4f, iconPaint); canvas.drawLine(20f, 4f, 20f, 8f, iconPaint)
                    canvas.drawLine(4f, 16f, 4f, 20f, iconPaint); canvas.drawLine(4f, 20f, 8f, 20f, iconPaint)
                    canvas.drawLine(16f, 20f, 20f, 20f, iconPaint); canvas.drawLine(20f, 20f, 20f, 16f, iconPaint)
                    canvas.drawCircle(12f, 12f, 2.2f, dotPaint)
                }
                "grid" -> {
                    canvas.drawRoundRect(4f, 4f, 20f, 20f, 2.5f, 2.5f, iconPaint)
                    canvas.drawLine(9.5f, 4f, 9.5f, 20f, iconPaint); canvas.drawLine(14.5f, 4f, 14.5f, 20f, iconPaint)
                    canvas.drawLine(4f, 9.5f, 20f, 9.5f, iconPaint); canvas.drawLine(4f, 14.5f, 20f, 14.5f, iconPaint)
                }
                "flash", "flash_auto", "flash_off" -> {
                    iconPath.reset()
                    iconPath.moveTo(13f, 3f); iconPath.lineTo(5f, 14f); iconPath.lineTo(11f, 14f)
                    iconPath.lineTo(10f, 21f); iconPath.lineTo(18f, 10f); iconPath.lineTo(12f, 10f); iconPath.close()
                    canvas.drawPath(iconPath, iconPaint)
                    if (kind == "flash_off") canvas.drawLine(3.5f, 3.5f, 20.5f, 20.5f, iconPaint)
                }
                "gallery" -> {
                    canvas.drawRoundRect(3.5f, 4.5f, 20.5f, 19.5f, 2.5f, 2.5f, iconPaint)
                    canvas.drawCircle(8.5f, 9.5f, 1.5f, dotPaint)
                    iconPath.reset()
                    iconPath.moveTo(4.5f, 17f); iconPath.lineTo(9.5f, 12.5f); iconPath.lineTo(13.5f, 16f)
                    iconPath.lineTo(16.5f, 13.5f); iconPath.lineTo(19.5f, 17f)
                    canvas.drawPath(iconPath, iconPaint)
                }
                "page" -> {
                    canvas.drawRoundRect(5f, 3f, 19f, 21f, 2f, 2f, iconPaint)
                    canvas.drawLine(8f, 9f, 16f, 9f, iconPaint); canvas.drawLine(8f, 13f, 16f, 13f, iconPaint)
                    canvas.drawLine(8f, 17f, 13f, 17f, iconPaint)
                }
            }
            canvas.restore()
        }
    }

    private class ShutterRingView(ctx: Context) : View(ctx) {
        private var progress = 0f
        private var autoMode = true
        private var spinAngle = -90f
        private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.STROKE
            strokeWidth = 7.5f
        }
        private val sweepPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF3B82F6.toInt()
            style = Paint.Style.STROKE
            strokeWidth = 8.5f
            strokeCap = Paint.Cap.ROUND
        }
        private val oval = RectF()

        fun setAutoMode(auto: Boolean) {
            if (autoMode != auto) { autoMode = auto; invalidate() }
        }
        fun setSpinAngle(deg: Float) {
            spinAngle = deg - 90f
            if (progress <= 0.01f && autoMode) invalidate()
        }
        fun setProgress(p: Float) {
            val np = p.coerceIn(0f, 1f)
            if (abs(np - progress) < 0.01f && (np == 0f || np == 1f) && progress == np) return
            progress = np
            invalidate()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val pad = 5.5f
            oval.set(pad, pad, width.toFloat() - pad, height.toFloat() - pad)
            canvas.drawOval(oval, trackPaint)
            if (!autoMode) return
            if (progress > 0.01f) {
                canvas.drawArc(oval, -90f, 360f * progress, false, sweepPaint)
            } else {
                // Idle rotating blue arc matching Auto ON indicator
                canvas.drawArc(oval, spinAngle, 72f, false, sweepPaint)
            }
        }
    }

    fun closeFromUser() {
        closeAndNotify()
    }

    private fun closeAndNotify() {
        if (closed) return
        destroy()
        onCloseRequested()
    }

    fun destroy() {
        if (closed) return
        closed = true
        idleSpinAnimator.cancel()
        statusPill.removeCallbacks(hideToastRunnable)
        try { previewView.previewStreamState.removeObserver(streamObserver) } catch (_: Exception) {}
        try { cameraProvider?.unbindAll() } catch (_: Exception) {}
        try { (container).removeView(root) } catch (_: Exception) {}
        try { analysisExec.shutdownNow() } catch (_: Exception) {}
        scope.cancel()
    }

    private fun quadArea(q: Array<FloatArray>): Float {
        var a = 0f
        for (i in 0..3) {
            val j = (i + 1) % 4
            a += q[i][0] * q[j][1] - q[j][0] * q[i][1]
        }
        return abs(a) * 0.5f
    }

    private fun dp(v: Int): Int = (v * context.resources.displayMetrics.density).toInt()

    private class QuadOverlayView(ctx: Context) : View(ctx) {
        @Volatile var showGrid = false
        @Volatile var scanMode = "doc"
        @Volatile var bookSwapped = false
        @Volatile private var normQuad: Array<FloatArray>? = null
        @Volatile private var previewMappedQuad: Array<FloatArray>? = null
        @Volatile private var srcW = 0
        @Volatile private var srcH = 0
        @Volatile private var lockProg = 0f

        private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0x55FFFFFF; style = Paint.Style.STROKE; strokeWidth = 1.6f
        }
        private val bracketPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE; style = Paint.Style.STROKE; strokeWidth = 6f; strokeCap = Paint.Cap.SQUARE
        }
        private val bookLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFD946EF.toInt()
            style = Paint.Style.STROKE
            strokeWidth = 5.5f
            pathEffect = DashPathEffect(floatArrayOf(18f, 14f), 0f)
        }
        private val bookNumPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xAA9333EA.toInt()
            textSize = 96f
            typeface = Typeface.DEFAULT_BOLD
            textAlign = Paint.Align.CENTER
        }
        private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF3B82F6.toInt(); style = Paint.Style.STROKE; strokeWidth = 4.2f; strokeJoin = Paint.Join.ROUND
        }
        private val dotFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF2F6BFF.toInt(); style = Paint.Style.FILL
        }
        private val dotStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE; style = Paint.Style.STROKE; strokeWidth = 4.2f
        }
        private val path = Path()

        fun updateQuad(q: Array<FloatArray>?, mappedPreview: Array<FloatArray>? = null, anaW: Int = 0, anaH: Int = 0, prog: Float = 0f) {
            normQuad = q
            previewMappedQuad = mappedPreview
            srcW = anaW
            srcH = anaH
            lockProg = prog
            postInvalidate()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 0f || h <= 0f) return

            if (showGrid) {
                canvas.drawLine(w / 3f, 0f, w / 3f, h, gridPaint)
                canvas.drawLine(2f * w / 3f, 0f, 2f * w / 3f, h, gridPaint)
                canvas.drawLine(0f, h / 3f, w, h / 3f, gridPaint)
                canvas.drawLine(0f, 2f * h / 3f, w, 2f * h / 3f, gridPaint)
            }

            if (scanMode == "id" || scanMode == "card") {
                val aspect = if (scanMode == "card") 1.75f else 1.586f
                val bw = w * 0.84f
                val bh = bw / aspect
                val l = (w - bw) * 0.5f; val t = (h - bh) * 0.5f; val r = l + bw; val b = t + bh
                val arm = min(bw, bh) * 0.14f
                canvas.drawLine(l, t, l + arm, t, bracketPaint); canvas.drawLine(l, t, l, t + arm, bracketPaint)
                canvas.drawLine(r - arm, t, r, t, bracketPaint); canvas.drawLine(r, t, r, t + arm, bracketPaint)
                canvas.drawLine(l, b, l + arm, b, bracketPaint); canvas.drawLine(l, b - arm, l, b, bracketPaint)
                canvas.drawLine(r - arm, b, r, b, bracketPaint); canvas.drawLine(r, b - arm, r, b, bracketPaint)
            } else if (scanMode == "book") {
                val midY = h * 0.5f
                canvas.drawLine(w * 0.04f, midY, w * 0.96f, midY, bookLinePaint)
                val topNum = if (bookSwapped) "2" else "1"
                val botNum = if (bookSwapped) "1" else "2"
                canvas.save(); canvas.translate(w * 0.5f, h * 0.27f); canvas.rotate(-90f); canvas.drawText(topNum, 0f, 34f, bookNumPaint); canvas.restore()
                canvas.save(); canvas.translate(w * 0.5f, h * 0.73f); canvas.rotate(-90f); canvas.drawText(botNum, 0f, 34f, bookNumPaint); canvas.restore()
            }

            val pts = previewMappedQuad ?: run {
                val q = normQuad ?: return
                val sw = if (srcW > 0) srcW.toFloat() else w
                val sh = if (srcH > 0) srcH.toFloat() else h
                val sc = max(w / sw, h / sh)
                val dw = sw * sc; val dh = sh * sc
                val ox = (w - dw) * 0.5f; val oy = (h - dh) * 0.5f
                Array(4) { i -> floatArrayOf(ox + q[i][0] * dw, oy + q[i][1] * dh) }
            }

            val fillAlpha = (0x20 + (lockProg * 0x1E).toInt()).coerceIn(0x1C, 0x44)
            fillPaint.color = (fillAlpha shl 24) or 0x2F6BFF
            path.reset()
            path.moveTo(pts[0][0], pts[0][1])
            for (i in 1..3) path.lineTo(pts[i][0], pts[i][1])
            path.close()
            canvas.drawPath(path, fillPaint)
            canvas.drawPath(path, strokePaint)

            val dotR = (10f + lockProg * 2.5f) * resources.displayMetrics.density * 0.45f
            for (i in 0..3) {
                canvas.drawCircle(pts[i][0], pts[i][1], dotR, dotFill)
                canvas.drawCircle(pts[i][0], pts[i][1], dotR, dotStroke)
            }
        }
    }
}
