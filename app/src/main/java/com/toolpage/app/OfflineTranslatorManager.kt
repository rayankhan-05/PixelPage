package com.toolpage.app

import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Environment
import android.os.StatFs
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Manages genuine on-device translation models (ML Kit Translate 17.0.3),
 * offline language identification, device resource diagnostics, and explicit
 * user-consented language pack downloads/removals.
 *
 * Security & privacy guarantees:
 * - Never downloads language models without explicit user action.
 * - Never executes downloaded model weights as application code (managed by ML Kit).
 * - Never silently falls back to cloud translation during offline translation.
 */
class OfflineTranslatorManager(
    private val context: Context,
    private val emitEvent: (event: String, code: String, ok: Boolean, message: String) -> Unit
) {

    data class LangSpec(
        val code: String,
        val name: String,
        val mlkitCode: String?,
        val approxMb: Int,
        val rtl: Boolean = false
    )

    companion object {
        // Every user-facing language paired honestly with ML Kit 17.0.3 offline availability.
        val SUPPORTED_LANGUAGES: List<LangSpec> = listOf(
            LangSpec("en", "English", TranslateLanguage.ENGLISH, 30),
            LangSpec("hi", "Hindi", TranslateLanguage.HINDI, 32),
            LangSpec("kn", "Kannada", TranslateLanguage.KANNADA, 33),
            LangSpec("ta", "Tamil", TranslateLanguage.TAMIL, 33),
            LangSpec("te", "Telugu", TranslateLanguage.TELUGU, 33),
            LangSpec("ml", "Malayalam", null, 0),
            LangSpec("mr", "Marathi", TranslateLanguage.MARATHI, 32),
            LangSpec("bn", "Bengali", TranslateLanguage.BENGALI, 32),
            LangSpec("gu", "Gujarati", TranslateLanguage.GUJARATI, 32),
            LangSpec("pa", "Punjabi", null, 0),
            LangSpec("ur", "Urdu", TranslateLanguage.URDU, 32, rtl = true),
            LangSpec("ar", "Arabic", TranslateLanguage.ARABIC, 33, rtl = true),
            LangSpec("es", "Spanish", TranslateLanguage.SPANISH, 30),
            LangSpec("fr", "French", TranslateLanguage.FRENCH, 30),
            LangSpec("de", "German", TranslateLanguage.GERMAN, 31),
            LangSpec("pt", "Portuguese", TranslateLanguage.PORTUGUESE, 30),
            LangSpec("it", "Italian", TranslateLanguage.ITALIAN, 30),
            LangSpec("zh", "Chinese", TranslateLanguage.CHINESE, 36),
            LangSpec("ja", "Japanese", TranslateLanguage.JAPANESE, 35),
            LangSpec("ko", "Korean", TranslateLanguage.KOREAN, 34),
            LangSpec("ru", "Russian", TranslateLanguage.RUSSIAN, 33),
            LangSpec("tr", "Turkish", TranslateLanguage.TURKISH, 30),
            LangSpec("id", "Indonesian", TranslateLanguage.INDONESIAN, 29),
            LangSpec("vi", "Vietnamese", TranslateLanguage.VIETNAMESE, 30),
            LangSpec("th", "Thai", TranslateLanguage.THAI, 31),
            LangSpec("nl", "Dutch", TranslateLanguage.DUTCH, 29),
            LangSpec("pl", "Polish", TranslateLanguage.POLISH, 30),
            LangSpec("sv", "Swedish", TranslateLanguage.SWEDISH, 29)
        )

        private val BY_CODE: Map<String, LangSpec> = SUPPORTED_LANGUAGES.associateBy { it.code }
        private val BY_NAME: Map<String, LangSpec> = SUPPORTED_LANGUAGES.associateBy { it.name.lowercase() }
        private val BY_MLKIT: Map<String, LangSpec> = SUPPORTED_LANGUAGES
            .mapNotNull { spec -> spec.mlkitCode?.lowercase()?.let { it to spec } }
            .toMap()
    }

    private val modelManager = RemoteModelManager.getInstance()
    private val activeDownloads = ConcurrentHashMap<String, Boolean>()
    private val cancelledDownloads = ConcurrentHashMap<String, Boolean>()
    private val translatorCache = LinkedHashMap<String, Translator>(4, 0.75f, true)
    private val cancelRequested = AtomicBoolean(false)

    fun normalizeCode(raw: String): String {
        val clean = raw.trim().lowercase().replace('_', '-')
        if (clean.isEmpty() || clean == "auto") return "auto"
        if (clean == "zh-cn" || clean == "zh-tw" || clean == "zh-hans" || clean == "zh-hant") return "zh"
        if (clean == "he") return "he"
        BY_CODE[clean]?.let { return it.code }
        BY_NAME[clean]?.let { return it.code }
        BY_MLKIT[clean]?.let { return it.code }
        val base = clean.substringBefore('-')
        BY_CODE[base]?.let { return it.code }
        return if (clean == "und") "und" else base
    }

    private fun toMlKitCode(raw: String): String? {
        val norm = normalizeCode(raw)
        if (norm == "auto" || norm == "und") return null
        return BY_CODE[norm]?.mlkitCode ?: TranslateLanguage.fromLanguageTag(norm)
    }

    private fun queryDownloadedMlKitCodes(): Set<String>? {
        return try {
            val models = Tasks.await(
                modelManager.getDownloadedModels(TranslateRemoteModel::class.java),
                8, TimeUnit.SECONDS
            )
            models.mapNotNull { it.language?.lowercase() }.toHashSet()
        } catch (_: Exception) {
            null
        }
    }

    private fun verifyModelInstalledLive(mk: String, downloadedSnapshot: Set<String>? = null): Boolean {
        val mdl = TranslateRemoteModel.Builder(mk).build()
        val isDl = try {
            Tasks.await(modelManager.isModelDownloaded(mdl), 5, TimeUnit.SECONDS)
        } catch (_: Exception) {
            false
        }
        if (!isDl) return false
        if (downloadedSnapshot != null) {
            return downloadedSnapshot.contains(mk.lowercase())
        }
        return true
    }

    fun isNetworkConnected(): Boolean {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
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
            false
        }
    }

    fun getDeviceCapabilitiesJson(): String {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        val totalRamMb = (mi.totalMem / (1024L * 1024L)).toInt()
        val availRamMb = (mi.availMem / (1024L * 1024L)).toInt()

        val stat = StatFs(Environment.getDataDirectory().path)
        val freeStorageMb = (stat.availableBlocksLong * stat.blockSizeLong / (1024L * 1024L)).toInt()
        val cpuCores = Runtime.getRuntime().availableProcessors()
        val abis = Build.SUPPORTED_ABIS?.toList() ?: emptyList()

        val compatibleForMlKit = totalRamMb >= 1200 && freeStorageMb >= 120 && !mi.lowMemory
        val maxParallelChunks = when {
            totalRamMb >= 4000 -> 4
            totalRamMb >= 2500 -> 2
            else -> 1
        }

        return JSONObject().apply {
            put("totalRamMb", totalRamMb)
            put("availRamMb", availRamMb)
            put("lowMemory", mi.lowMemory)
            put("freeStorageMb", freeStorageMb)
            put("cpuCores", cpuCores)
            put("abis", JSONArray(abis))
            put("mlkitSupported", true)
            put("compatibleForOfflineModels", compatibleForMlKit)
            put("minRamMbRequired", 1200)
            put("minStorageMbPerPack", 40)
            put("maxParallelChunks", maxParallelChunks)
            put("ocrEngine", "On-Device Tesseract LSTM (eng built-in)")
            put("summarizerEngine", "On-Device LexRank + BM25 Grounded NLP")
        }.toString()
    }

    fun listModelsSnapshot(): JSONObject {
        val installedSet = queryDownloadedMlKitCodes() ?: emptySet()

        val arr = JSONArray()
        for (spec in SUPPORTED_LANGUAGES) {
            val mk = spec.mlkitCode
            val installed = mk != null && installedSet.contains(mk.lowercase()) && verifyModelInstalledLive(mk, installedSet)
            val downloading = activeDownloads[spec.code] == true
            arr.put(JSONObject().apply {
                put("code", spec.code)
                put("name", spec.name)
                put("offlineSupported", mk != null)
                put("mlkitCode", mk ?: "")
                put("approxMb", spec.approxMb)
                put("rtl", spec.rtl)
                put("installed", installed)
                put("downloading", downloading)
                put("status", when {
                    mk == null -> "unsupported"
                    downloading -> "downloading"
                    installed -> "installed"
                    else -> "missing"
                })
            })
        }
        return JSONObject().apply {
            put("models", arr)
            put("installedCount", installedSet.size)
            put("totalInstalledMb", installedSet.size * 31)
        }
    }

    /**
     * Checks live ML Kit availability for a requested translation pair (NO cached booleans).
     * Distinguishes installed, downloading, missing, and unsupported models.
     */
    fun checkPairAvailability(srcRaw: String, dstRaw: String): JSONObject {
        val normSrc = normalizeCode(srcRaw)
        val normDst = normalizeCode(dstRaw)
        val srcSpec = BY_CODE[normSrc]
        val dstSpec = BY_CODE[normDst]
        val srcName = srcSpec?.name ?: normSrc
        val dstName = dstSpec?.name ?: normDst

        val unsupportedArr = JSONArray()
        val dstMk = if (normDst == "auto" || normDst == "und") null else toMlKitCode(normDst)
        if (normDst != "auto" && normDst != "und" && dstMk == null) {
            unsupportedArr.put(JSONObject().apply {
                put("code", normDst)
                put("name", dstName)
            })
        }
        val concreteSrc = normSrc != "auto" && normSrc != "und"
        val srcMk = if (concreteSrc) toMlKitCode(normSrc) else null
        if (concreteSrc && srcMk == null) {
            unsupportedArr.put(JSONObject().apply {
                put("code", normSrc)
                put("name", srcName)
            })
        }
        if (unsupportedArr.length() > 0) {
            val firstUnsupported = unsupportedArr.getJSONObject(0).optString("name", dstName)
            return JSONObject().apply {
                put("ok", false)
                put("allReady", false)
                put("srcCode", normSrc)
                put("dstCode", normDst)
                put("srcName", srcName)
                put("dstName", dstName)
                put("required", JSONArray())
                put("missing", JSONArray())
                put("downloading", JSONArray())
                put("unsupported", unsupportedArr)
                put("message", "$firstUnsupported offline pack is not supported by on-device ML Kit.")
            }
        }

        if (srcMk != null && dstMk != null && srcMk == dstMk) {
            return JSONObject().apply {
                put("ok", true)
                put("allReady", true)
                put("sameLanguage", true)
                put("srcCode", normSrc)
                put("dstCode", normDst)
                put("srcName", srcName)
                put("dstName", dstName)
                put("required", JSONArray())
                put("missing", JSONArray())
                put("downloading", JSONArray())
                put("unsupported", JSONArray())
                put("message", "Source and target languages are the same.")
            }
        }

        val needed = ArrayList<Pair<String, String>>(3)
        if (srcMk != null && srcMk != TranslateLanguage.ENGLISH) needed.add(normSrc to srcMk)
        if (dstMk != null && dstMk != TranslateLanguage.ENGLISH) needed.add(normDst to dstMk)
        needed.add("en" to TranslateLanguage.ENGLISH)
        val distinctNeeded = needed.distinctBy { it.second }

        val snap = queryDownloadedMlKitCodes()
        val reqArr = JSONArray()
        val missArr = JSONArray()
        val dlArr = JSONArray()

        for ((code, mk) in distinctNeeded) {
            val spec = BY_CODE[code]
            val name = spec?.name ?: code
            val approxMb = spec?.approxMb ?: 31
            val isDownloading = activeDownloads[code] == true
            val isInstalled = verifyModelInstalledLive(mk, snap)
            val status = when {
                isInstalled -> "installed"
                isDownloading -> "downloading"
                else -> "missing"
            }
            val item = JSONObject().apply {
                put("code", code)
                put("name", name)
                put("mlkitCode", mk)
                put("approxMb", approxMb)
                put("installed", isInstalled)
                put("downloading", isDownloading)
                put("status", status)
            }
            reqArr.put(item)
            if (!isInstalled) {
                if (isDownloading) dlArr.put(item) else missArr.put(item)
            }
        }

        val allReady = missArr.length() == 0 && dlArr.length() == 0
        return JSONObject().apply {
            put("ok", true)
            put("allReady", allReady)
            put("sameLanguage", false)
            put("srcCode", normSrc)
            put("dstCode", normDst)
            put("srcName", srcName)
            put("dstName", dstName)
            put("required", reqArr)
            put("missing", missArr)
            put("downloading", dlArr)
            put("unsupported", unsupportedArr)
        }
    }

    fun downloadLanguagePack(rawCode: String, requireWifi: Boolean) {
        val norm = normalizeCode(rawCode)
        val spec = BY_CODE[norm]
        val displayName = spec?.name ?: norm
        val mk = toMlKitCode(norm)
        if (mk == null) {
            emitEvent("download", norm, false, "$displayName does not have an offline ML Kit language pack.")
            return
        }

        // Prevent duplicate concurrent download calls for the same language.
        if (activeDownloads.putIfAbsent(norm, true) != null) {
            emitEvent("progress", norm, true, "Already downloading $displayName pack…")
            return
        }

        val condBuilder = DownloadConditions.Builder()
        if (requireWifi) condBuilder.requireWifi()
        val model = TranslateRemoteModel.Builder(mk).build()
        val enModel = TranslateRemoteModel.Builder(TranslateLanguage.ENGLISH).build()

        try {
            cancelledDownloads.remove(norm)
            val snapBefore = queryDownloadedMlKitCodes()
            val targetAlready = verifyModelInstalledLive(mk, snapBefore)
            val enAlready = verifyModelInstalledLive(TranslateLanguage.ENGLISH, snapBefore)

            // If required model(s) are genuinely already installed and usable, reuse without re-downloading.
            if (targetAlready && (mk == TranslateLanguage.ENGLISH || enAlready)) {
                activeDownloads.remove(norm)
                emitEvent("download", norm, true, "$displayName offline pack already installed.")
                return
            }

            if (!isNetworkConnected()) {
                activeDownloads.remove(norm)
                emitEvent("download", norm, false, "Connect to the internet to download the $displayName offline language pack.")
                return
            }

            val stat = StatFs(Environment.getDataDirectory().path)
            val freeMb = stat.availableBlocksLong * stat.blockSizeLong / (1024L * 1024L)
            if (freeMb < 90) {
                activeDownloads.remove(norm)
                emitEvent("download", norm, false, "Low storage (${freeMb} MB free). Need at least 90 MB free to install language pack.")
                return
            }

            emitEvent("progress", norm, true, "Downloading $displayName pack (~${spec?.approxMb ?: 31} MB)…")

            if (!enAlready && mk != TranslateLanguage.ENGLISH) {
                if (cancelledDownloads[norm] == true) throw IllegalStateException("Download cancelled.")
                Tasks.await(modelManager.download(enModel, condBuilder.build()), 120, TimeUnit.SECONDS)
            }
            if (!targetAlready) {
                if (cancelledDownloads[norm] == true) throw IllegalStateException("Download cancelled.")
                Tasks.await(modelManager.download(model, condBuilder.build()), 180, TimeUnit.SECONDS)
            }
            if (cancelledDownloads[norm] == true) {
                try { Tasks.await(modelManager.deleteDownloadedModel(model), 10, TimeUnit.SECONDS) } catch (_: Exception) {}
                activeDownloads.remove(norm)
                emitEvent("cancelled", norm, false, "$displayName download paused/cancelled.")
                return
            }

            // Mandatory post-download verification against live ML Kit storage (never assume success).
            val snapAfter = queryDownloadedMlKitCodes()
            val enVerified = verifyModelInstalledLive(TranslateLanguage.ENGLISH, snapAfter)
            val targetVerified = verifyModelInstalledLive(mk, snapAfter)
            activeDownloads.remove(norm)

            if (!targetVerified || (mk != TranslateLanguage.ENGLISH && !enVerified)) {
                evictTranslatorsFor(mk)
                emitEvent("download", norm, false, "Installation check failed for $displayName pack. Please retry.")
                return
            }
            emitEvent("download", norm, true, "$displayName offline pack installed.")
        } catch (e: Exception) {
            activeDownloads.remove(norm)
            val wasCancelled = cancelledDownloads.remove(norm) == true
            if (wasCancelled) {
                emitEvent("cancelled", norm, false, "$displayName download paused/cancelled.")
            } else {
                val rawErr = e.message ?: ""
                val msg = if (requireWifi && Regex("wifi|network|condition", RegexOption.IGNORE_CASE).containsMatchIn(rawErr)) {
                    "Wi-Fi required by Settings. Connect to Wi-Fi or turn off Wi-Fi Only to download $displayName."
                } else {
                    rawErr.ifBlank { "Download failed for $displayName." }
                }
                emitEvent("download", norm, false, msg)
            }
        }
    }

    fun cancelLanguagePackDownload(rawCode: String) {
        val norm = normalizeCode(rawCode)
        val spec = BY_CODE[norm]
        cancelledDownloads[norm] = true
        activeDownloads.remove(norm)
        emitEvent("cancelled", norm, false, "${spec?.name ?: norm} download paused/cancelled.")
    }

    fun prewarmPair(srcRaw: String, dstRaw: String) {
        try {
            val srcMk = toMlKitCode(srcRaw) ?: return
            val dstMk = toMlKitCode(dstRaw) ?: return
            if (srcMk == dstMk) return
            getOrCreateTranslator(srcMk, dstMk)
        } catch (_: Exception) {}
    }

    fun deleteLanguagePack(rawCode: String) {
        val norm = normalizeCode(rawCode)
        val spec = BY_CODE[norm]
        val mk = toMlKitCode(norm)
        if (mk == null) {
            emitEvent("delete", norm, false, "Model not supported.")
            return
        }
        try {
            evictTranslatorsFor(mk)
            val model = TranslateRemoteModel.Builder(mk).build()
            Tasks.await(modelManager.deleteDownloadedModel(model), 15, TimeUnit.SECONDS)
            emitEvent("delete", norm, true, "Removed ${spec?.name ?: norm} offline pack.")
        } catch (e: Exception) {
            emitEvent("delete", norm, false, e.message ?: "Could not remove pack.")
        }
    }

    fun requestCancelTranslation() {
        cancelRequested.set(true)
    }

    private fun getOrCreateTranslator(srcMlKit: String, dstMlKit: String): Translator {
        val key = "$srcMlKit->$dstMlKit"
        synchronized(translatorCache) {
            translatorCache[key]?.let { return it }
            if (translatorCache.size >= 4) {
                val oldestKey = translatorCache.entries.first().key
                val old = translatorCache.remove(oldestKey)
                try { old?.close() } catch (_: Exception) {}
            }
            val opts = TranslatorOptions.Builder()
                .setSourceLanguage(srcMlKit)
                .setTargetLanguage(dstMlKit)
                .build()
            val client = Translation.getClient(opts)
            translatorCache[key] = client
            return client
        }
    }

    private fun evictTranslatorsFor(lang: String) {
        synchronized(translatorCache) {
            val it = translatorCache.entries.iterator()
            while (it.hasNext()) {
                val e = it.next()
                if (e.key.contains(lang)) {
                    try { e.value.close() } catch (_: Exception) {}
                    it.remove()
                }
            }
        }
    }

    fun releaseIdleResources() {
        synchronized(translatorCache) {
            for (t in translatorCache.values) {
                try { t.close() } catch (_: Exception) {}
            }
            translatorCache.clear()
        }
    }

    fun identifyLanguageDetailed(rawText: String): JSONObject {
        val cleaned = rawText
            .replace(Regex("""https?://\S+|www\.\S+""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}"""), " ")
            .replace(Regex("""[0-9]+(?:[.,:/-][0-9]+)*"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
        val alphaCount = cleaned.count { it.isLetter() }
        if (alphaCount < 8) {
            return JSONObject().apply {
                put("code", "und")
                put("confidence", 0.1)
                put("candidates", JSONArray())
            }
        }
        val sample = cleaned.take(800)
        val idClient = LanguageIdentification.getClient()
        return try {
            val cands = Tasks.await(idClient.identifyPossibleLanguages(sample), 5, TimeUnit.SECONDS)
            val arr = JSONArray()
            for (c in cands) {
                arr.put(JSONObject().apply {
                    put("code", normalizeCode(c.languageTag))
                    put("confidence", c.confidence.toDouble())
                })
            }
            val top = cands.firstOrNull()
            val topCode = if (top != null && top.languageTag != "und" && top.confidence >= 0.35f) normalizeCode(top.languageTag) else "und"
            val topConf = top?.confidence?.toDouble() ?: 0.0
            JSONObject().apply {
                put("code", topCode)
                put("confidence", topConf)
                put("candidates", arr)
            }
        } catch (_: Exception) {
            JSONObject().apply {
                put("code", "und")
                put("confidence", 0.0)
                put("candidates", JSONArray())
            }
        } finally {
            try { idClient.close() } catch (_: Exception) {}
        }
    }

    /**
     * Strictly offline ML Kit translation. Never touches network!
     * Returns JSON { translations, detectedSource } or throws a structured error
     * when offline language packs have not been downloaded yet.
     */
    fun translateOfflineBatch(srcRaw: String, dstRaw: String, texts: List<String>): JSONObject {
        cancelRequested.set(false)
        val normDst = normalizeCode(dstRaw)
        val dstMk = toMlKitCode(normDst)
            ?: throw IllegalStateException("MODEL_UNSUPPORTED:${BY_CODE[normDst]?.name ?: dstRaw} offline pack is not supported by on-device ML Kit.")

        var normSrc = normalizeCode(srcRaw)
        var detectedCode = if (normSrc == "auto") "" else normSrc

        if (normSrc == "auto") {
            val sample = texts.filter { it.trim().length >= 3 }.take(12).joinToString(" ").take(900)
            val idRes = identifyLanguageDetailed(sample)
            val top = idRes.optString("code", "und")
            if (top.isNotBlank() && top != "und") {
                normSrc = top
                detectedCode = top
            } else {
                normSrc = "und"
                detectedCode = "und"
            }
        }
        if (normSrc == "und") {
            return JSONObject().apply {
                put("translations", JSONArray(texts))
                put("detectedSource", "und")
                put("offline", true)
            }
        }

        val srcMk = toMlKitCode(normSrc)
            ?: throw IllegalStateException("MODEL_UNSUPPORTED:${BY_CODE[normSrc]?.name ?: normSrc} offline pack is not supported by on-device ML Kit.")

        if (srcMk == dstMk) {
            return JSONObject().apply {
                put("translations", JSONArray(texts))
                put("detectedSource", detectedCode)
                put("offline", true)
            }
        }

        // Verify downloaded models live from ML Kit (never trust cached booleans).
        val missingNames = ArrayList<String>()
        val missingCodes = ArrayList<String>()
        val downloadingNames = ArrayList<String>()
        val needed = listOfNotNull(
            if (srcMk != TranslateLanguage.ENGLISH) Pair(normSrc, srcMk) else null,
            if (dstMk != TranslateLanguage.ENGLISH) Pair(normDst, dstMk) else null,
            Pair("en", TranslateLanguage.ENGLISH)
        ).distinctBy { it.second }

        val snap = queryDownloadedMlKitCodes()
        for ((code, mk) in needed) {
            val ok = verifyModelInstalledLive(mk, snap)
            if (!ok) {
                val nm = BY_CODE[code]?.name ?: code
                if (activeDownloads[code] == true) {
                    downloadingNames.add(nm)
                } else {
                    missingCodes.add(code)
                    missingNames.add(nm)
                }
            }
        }

        if (missingCodes.isNotEmpty()) {
            throw IllegalStateException(
                "MODEL_NOT_INSTALLED:${missingCodes.joinToString(",")}:Download offline language pack(s) first: ${missingNames.joinToString(", ")}"
            )
        }
        if (downloadingNames.isNotEmpty()) {
            throw IllegalStateException(
                "Still downloading language pack(s): ${downloadingNames.joinToString(", ")}. Please wait a moment."
            )
        }

        val translator = getOrCreateTranslator(srcMk, dstMk)
        val out = MutableList(texts.size) { texts[it] }
        val nonBlankIdx = ArrayList<Int>(texts.size)
        for (i in texts.indices) {
            if (texts[i].trim().isNotEmpty()) nonBlankIdx.add(i)
        }
        // Fire ML Kit translation tasks concurrently in batches of 64 for maximum offline throughput (L5)
        var pos = 0
        while (pos < nonBlankIdx.size) {
            if (cancelRequested.get()) {
                throw IllegalStateException("CANCELLED:Translation cancelled by user.")
            }
            val end = minOf(pos + 64, nonBlankIdx.size)
            val slice = nonBlankIdx.subList(pos, end)
            val tasks = slice.map { idx -> translator.translate(texts[idx].trim()) }
            Tasks.await(Tasks.whenAllComplete(tasks), 30, TimeUnit.SECONDS)
            var failCount = 0
            var firstErr: Exception? = null
            for (k in slice.indices) {
                val orig = texts[slice[k]].trim()
                val t = tasks[k]
                val res = if (t.isSuccessful) t.result?.trim() else null
                if (!t.isSuccessful) {
                    failCount++
                    if (firstErr == null) firstErr = t.exception
                }
                out[slice[k]] = if (!res.isNullOrEmpty()) res else orig
            }
            if (failCount == slice.size && failCount > 0 && firstErr != null) {
                val errMsg = firstErr.message ?: ""
                if (Regex("model|not_found|download|unavailable|corrupt|missing", RegexOption.IGNORE_CASE).containsMatchIn(errMsg)) {
                    evictTranslatorsFor(srcMk)
                    evictTranslatorsFor(dstMk)
                    val missAfter = ArrayList<String>()
                    val missNamesAfter = ArrayList<String>()
                    val snapAfter = queryDownloadedMlKitCodes()
                    for ((code, mk) in needed) {
                        if (!verifyModelInstalledLive(mk, snapAfter)) {
                            missAfter.add(code)
                            missNamesAfter.add(BY_CODE[code]?.name ?: code)
                        }
                    }
                    val reportCodes = if (missAfter.isNotEmpty()) missAfter else listOfNotNull(if (dstMk != TranslateLanguage.ENGLISH) normDst else null, normSrc).distinct()
                    val reportNames = if (missNamesAfter.isNotEmpty()) missNamesAfter else reportCodes.map { BY_CODE[it]?.name ?: it }
                    throw IllegalStateException(
                        "MODEL_NOT_INSTALLED:${reportCodes.joinToString(",")}:Offline language pack unavailable or corrupted: ${reportNames.joinToString(", ")}"
                    )
                }
            }
            pos = end
        }

        return JSONObject().apply {
            put("translations", JSONArray(out))
            put("detectedSource", detectedCode)
            put("offline", true)
        }
    }
}
