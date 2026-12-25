package com.amishraj.rajai

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.logging.Logger

/**
 * RajAINative — Capacitor bridge for on-device llama.cpp inference.
 *
 * Native work runs on a single background executor, so only one model can be
 * loaded and only one generation can run at a time (low-memory friendly).
 * Tokens are streamed to JS as `generationToken` events tagged with requestId.
 *
 * If the native library is missing or llama.cpp fails, calls reject with a
 * clear error. Responses are never simulated and never sent to a remote API.
 */
@CapacitorPlugin(name = "RajAINative")
class RajAINativePlugin : Plugin() {

    companion object {
        private const val MIB = 1024L * 1024L
        private const val MODELS_DIR = "models"
        private const val MAX_CONTEXT = 8192
        private const val MIN_CONTEXT = 256
        private val logger = Logger.getLogger(RajAINativePlugin::class.java.name)
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val generating = AtomicBoolean(false)
    private val downloading = AtomicBoolean(false)
    private val downloadCancelled = AtomicBoolean(false)

    @Volatile private var status: String = "idle"
    @Volatile private var loadedModel: File? = null
    @Volatile private var loadedContext: Int = 0
    @Volatile private var loadedThreads: Int = 0
    @Volatile private var lastError: String? = null

    private fun modelsDir(): File {
        val dir = File(context.filesDir, MODELS_DIR)
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun safeModelFile(id: String): File? {
        val clean = id.substringAfterLast('/').substringAfterLast('\\')
        if (clean.isEmpty() || clean.contains("..")) return null
        val file = File(modelsDir(), if (clean.endsWith(".gguf")) clean else "$clean.gguf")
        val canonical = file.canonicalFile
        return if (canonical.parentFile == modelsDir().canonicalFile) canonical else null
    }

    private fun modelIdFor(file: File): String = file.name.removeSuffix(".gguf")

    private fun onMain(block: () -> Unit) {
        val activity = activity
        if (activity != null) activity.runOnUiThread(block) else block()
    }

    private fun emitStatus() {
        val event = JSObject()
        event.put("status", status)
        event.put("modelId", loadedModel?.let { modelIdFor(it) })
        event.put("busy", generating.get() || status == "loading")
        notifyListeners("modelStatus", event)
    }

    private fun memoryInfo(): ActivityManager.MemoryInfo {
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        return ActivityManager.MemoryInfo().also { manager.getMemoryInfo(it) }
    }

    private fun modelJson(file: File): JSObject {
        val info = GgufInfo.read(file)
        val json = JSObject()
        json.put("id", modelIdFor(file))
        json.put("filename", file.name)
        json.put("fileSizeBytes", file.length())
        json.put("valid", info.valid)
        json.put("compatible", info.compatible)
        json.put("version", info.version)
        json.put("architecture", info.architecture)
        json.put("name", info.name)
        json.put("quantization", info.quantization)
        json.put("contextLength", info.contextLength)
        json.put("blockCount", info.blockCount)
        json.put("headCount", info.headCount)
        json.put("headCountKv", info.headCountKv)
        json.put("embeddingLength", info.embeddingLength)
        json.put("metadataComplete", info.metadataComplete)
        json.put("loaded", loadedModel?.canonicalPath == file.canonicalPath)

        val issues = JSArray()
        if (!info.valid) issues.put(info.error ?: "Invalid GGUF file")
        if (info.valid && !info.compatible) {
            issues.put("Unsupported architecture: ${info.architecture.ifEmpty { "unknown" }}")
        }
        json.put("issues", issues)

        val warnings = JSArray()
        if (info.contextLength in 1..2047) warnings.put("Small training context (${info.contextLength})")
        json.put("warnings", warnings)

        val need = GgufInfo.estimateMemoryBytes(info, file.length(), 2048)
        val memory = JSObject()
        memory.put("totalBytes", need)
        memory.put("totalMb", need / MIB)
        json.put("memory", memory)
        return json
    }

    /* ------------------------------------------------------------------ */
    /* Device / runtime                                                   */
    /* ------------------------------------------------------------------ */

    @PluginMethod
    fun getDeviceInfo(call: PluginCall) {
        val info = JSObject()
        info.put("manufacturer", Build.MANUFACTURER ?: "unknown")
        info.put("brand", Build.BRAND ?: "unknown")
        info.put("model", Build.MODEL ?: "unknown")
        info.put("device", Build.DEVICE ?: "unknown")
        info.put("androidVersion", Build.VERSION.RELEASE ?: "")
        info.put("sdkInt", Build.VERSION.SDK_INT)
        info.put("cpuCores", Runtime.getRuntime().availableProcessors())
        val abis = JSArray()
        for (abi in Build.SUPPORTED_ABIS) abis.put(abi)
        info.put("abis", abis)
        call.resolve(info)
    }

    @PluginMethod
    fun getAvailableMemory(call: PluginCall) {
        try {
            val mem = memoryInfo()
            val info = JSObject()
            info.put("totalMb", mem.totalMem / MIB)
            info.put("freeMb", mem.availMem / MIB)
            info.put("lowMemory", mem.lowMemory)
            info.put("thresholdMb", mem.threshold / MIB)
            call.resolve(info)
        } catch (err: Exception) {
            call.reject("Could not read memory info: ${err.message}", "MEMORY_UNAVAILABLE")
        }
    }

    @PluginMethod
    fun getInferenceStatus(call: PluginCall) {
        val available = NativeInference.available()
        val info = JSObject()
        info.put("runtime", if (available) "available" else "unavailable")
        info.put(
            "runtimeError",
            if (available) null as String? else (NativeInference.loadError ?: "Native library not loaded")
        )
        info.put("status", status)
        info.put("busy", generating.get() || status == "loading")
        info.put("modelId", loadedModel?.let { modelIdFor(it) })
        info.put("contextSize", if (loadedContext > 0) loadedContext else null)
        info.put("threads", if (loadedThreads > 0) loadedThreads else null)
        info.put("error", lastError)
        info.put("backend", if (available) "cpu" else null)
        info.put("version", if (available) NativeInference.nativeVersion() else null)
        call.resolve(info)
    }

    @PluginMethod
    fun getModelStatus(call: PluginCall) {
        val file = loadedModel
        val result = JSObject()
        result.put("modelId", file?.let { modelIdFor(it) })
        result.put("loaded", file != null)
        result.put("path", file?.absolutePath)
        result.put("fileSizeBytes", file?.length() ?: 0L)
        result.put("contextSize", loadedContext)
        call.resolve(result)
    }

    @PluginMethod
    fun getModelInfo(call: PluginCall) {
        val file = loadedModel
        if (file == null) {
            call.resolve(JSObject())
            return
        }
        val result = modelJson(file)
        try {
            val native = JSONObject(NativeInference.nativeModelInfo())
            for (key in native.keys()) result.put(key, native.get(key))
        } catch (_: Exception) {
            /* native details are best-effort */
        }
        call.resolve(result)
    }

    /* ------------------------------------------------------------------ */
    /* Model management (app-private storage)                             */
    /* ------------------------------------------------------------------ */

    @PluginMethod
    fun listModels(call: PluginCall) {
        val models = JSArray()
        val files = modelsDir().listFiles { f -> f.isFile && f.name.endsWith(".gguf") } ?: emptyArray()
        files.sortedBy { it.name.lowercase() }.forEach { file ->
            // One malformed / unreadable file must never hide the whole list.
            try {
                models.put(modelJson(file))
            } catch (err: Throwable) {
                val fallback = JSObject()
                fallback.put("id", modelIdFor(file))
                fallback.put("filename", file.name)
                fallback.put("fileSizeBytes", try { file.length() } catch (_: Throwable) { 0L })
                fallback.put("valid", false)
                fallback.put("compatible", false)
                val issues = JSArray()
                issues.put(err.message ?: "Could not read model metadata")
                fallback.put("issues", issues)
                fallback.put("warnings", JSArray())
                models.put(fallback)
            }
        }
        val result = JSObject()
        result.put("models", models)
        result.put("modelsDir", modelsDir().absolutePath)
        call.resolve(result)
    }

    @PluginMethod
    fun deleteModel(call: PluginCall) {
        val id = call.getString("modelId") ?: call.getString("id")
        if (id.isNullOrBlank()) {
            call.reject("modelId is required", "BAD_REQUEST")
            return
        }
        val file = safeModelFile(id)
        if (file == null || !file.exists()) {
            call.reject("Model not found", "MODEL_NOT_FOUND")
            return
        }
        if (loadedModel?.canonicalPath == file.canonicalPath) {
            call.reject("Unload the model before deleting it", "MODEL_LOADED")
            return
        }
        if (!file.delete()) {
            call.reject("Could not delete model file", "DELETE_FAILED")
            return
        }
        val result = JSObject()
        result.put("deleted", true)
        result.put("modelId", id)
        call.resolve(result)
    }

    @PluginMethod
    fun pickModel(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/octet-stream", "application/gguf"))
        }
        startActivityForResult(call, intent, "handlePickedModel")
    }

    @ActivityCallback
    fun handlePickedModel(call: PluginCall?, result: androidx.activity.result.ActivityResult) {
        if (call == null) return
        if (result.resultCode != Activity.RESULT_OK) {
            call.reject("Model import cancelled", "CANCELLED")
            return
        }
        val uri: Uri? = result.data?.data
        if (uri == null) {
            call.reject("No file selected", "NO_FILE")
            return
        }
        executor.execute {
            try {
                val imported = importUri(uri)
                onMain { call.resolve(imported) }
            } catch (err: Exception) {
                logger.warning(
                    "SAF import failed scheme=${uri.scheme} type=${err.javaClass.simpleName} " +
                        "message=${err.message ?: "(no message)"}"
                )
                onMain { call.reject(err.message ?: "Import failed", "IMPORT_FAILED") }
            }
        }
    }

    private fun importUri(uri: Uri): JSObject {
        val resolver = context.contentResolver
        val displayName = queryDisplayName(uri) ?: "model-${System.currentTimeMillis()}.gguf"
        val baseName = displayName.substringAfterLast('/').substringAfterLast('\\')
        val safeName = baseName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifEmpty { "model.gguf" }
        val targetName = if (safeName.endsWith(".gguf")) safeName else "$safeName.gguf"

        val temp = File(context.cacheDir, "import-${System.currentTimeMillis()}.part")
        var received = 0L
        resolver.openInputStream(uri)?.use { input ->
            temp.outputStream().use { out ->
                val buffer = ByteArray(1 shl 20)
                var lastEmit = 0L
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    if (read == 0) continue
                    out.write(buffer, 0, read)
                    received += read
                    if (received - lastEmit >= 2L * MIB) {
                        lastEmit = received
                        val progress = JSObject()
                        progress.put("received", received)
                        onMain { notifyListeners("importProgress", progress) }
                    }
                }
            }
        } ?: throw IllegalStateException("Could not open selected file")

        val stagedLength = temp.length()
        logger.info(
            "SAF import staged name=$targetName scheme=${uri.scheme} bytesRead=$received " +
                "fileLength=$stagedLength readable=${temp.canRead()}"
        )
        if (!temp.isFile || !temp.canRead() || stagedLength != received) {
            temp.delete()
            throw IllegalStateException(
                "Imported file copy mismatch (bytes read=$received, file size=$stagedLength)"
            )
        }

        // Validate by magic only; metadata is a best-effort UI hint, not a
        // reason to reject a structurally valid GGUF the user selected.
        if (!GgufInfo.isGgufFile(temp)) {
            temp.delete()
            throw IllegalArgumentException("Selected file is not a valid GGUF model")
        }

        var destination = File(modelsDir(), targetName)
        var counter = 1
        while (destination.exists()) {
            destination = File(modelsDir(), "${targetName.removeSuffix(".gguf")}-$counter.gguf")
            counter++
        }
        if (!temp.renameTo(destination)) {
            temp.copyTo(destination, overwrite = true)
            temp.delete()
        }
        return modelJson(destination)
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) cursor.getString(idx) else null
                } else null
            }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Download a GGUF model over HTTPS directly into app-private storage.
     *
     * This is the only network step in the local-inference path; once the file
     * is on disk, loading and generation are fully offline. Progress is emitted
     * as `downloadProgress` events. The file is validated as GGUF before it is
     * moved out of the cache directory.
     */
    @PluginMethod
    fun downloadModel(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim()
        if (rawUrl.isNullOrBlank()) {
            call.reject("url is required", "BAD_REQUEST")
            return
        }
        val parsed = try {
            URL(rawUrl)
        } catch (err: Exception) {
            call.reject("Invalid URL: ${err.message}", "BAD_REQUEST")
            return
        }
        // Cleartext HTTP is disabled app-wide (usesCleartextTraffic=false), so
        // only HTTPS downloads can succeed. Reject http early with a clear error
        // instead of letting it fail opaquely at the socket layer.
        if (parsed.protocol != "https") {
            call.reject("Only HTTPS URLs are supported for model downloads", "BAD_REQUEST")
            return
        }
        if (!downloading.compareAndSet(false, true)) {
            call.reject("A download is already in progress", "BUSY")
            return
        }
        downloadCancelled.set(false)

        val requestedName = call.getString("filename")
        val targetName = sanitizeModelName(
            requestedName ?: parsed.path.substringAfterLast('/').ifEmpty { null }
                ?: "model-${System.currentTimeMillis()}.gguf"
        )

        val progress = JSObject()
        progress.put("status", "downloading")
        progress.put("received", 0L)
        progress.put("total", 0L)
        progress.put("percent", 0)
        onMain { notifyListeners("downloadProgress", progress) }

        executor.execute {
            val temp = File(context.cacheDir, "download-${System.currentTimeMillis()}.part")
            var connection: HttpURLConnection? = null
            try {
                connection = (parsed.openConnection() as HttpURLConnection).apply {
                    connectTimeout = 30_000
                    readTimeout = 60_000
                    instanceFollowRedirects = true
                    setRequestProperty("User-Agent", "RAJ-AI-Android")
                    connect()
                }
                val code = connection.responseCode
                if (code !in 200..299) {
                    throw IllegalStateException("Server returned HTTP $code")
                }
                val total = connection.contentLengthLong
                connection.inputStream.use { input ->
                    temp.outputStream().use { out ->
                        val buffer = ByteArray(1 shl 16)
                        var received = 0L
                        var lastEmit = 0L
                        while (true) {
                            if (downloadCancelled.get()) {
                                throw DownloadCancelled()
                            }
                            val read = input.read(buffer)
                            if (read <= 0) break
                            out.write(buffer, 0, read)
                            received += read
                            if (received - lastEmit >= 1L * MIB) {
                                lastEmit = received
                                val event = JSObject()
                                event.put("status", "downloading")
                                event.put("received", received)
                                event.put("total", total)
                                event.put("percent", if (total > 0) ((received * 100) / total).toInt() else 0)
                                onMain { notifyListeners("downloadProgress", event) }
                            }
                        }
                    }
                }

                // Validate by magic only. A metadata parse failure must never
                // delete a correctly-downloaded GGUF (metadata is only a UI hint).
                if (!GgufInfo.isGgufFile(temp)) {
                    throw IllegalArgumentException("Downloaded file is not a valid GGUF model")
                }

                var destination = File(modelsDir(), targetName)
                var counter = 1
                while (destination.exists()) {
                    destination = File(modelsDir(), "${targetName.removeSuffix(".gguf")}-$counter.gguf")
                    counter++
                }
                if (!temp.renameTo(destination)) {
                    temp.copyTo(destination, overwrite = true)
                    temp.delete()
                }

                val done = JSObject()
                done.put("status", "complete")
                done.put("received", destination.length())
                done.put("total", destination.length())
                done.put("percent", 100)
                val model = modelJson(destination)
                onMain {
                    notifyListeners("downloadProgress", done)
                    call.resolve(model)
                }
            } catch (err: DownloadCancelled) {
                temp.delete()
                onMain { call.reject("Download cancelled", "CANCELLED") }
            } catch (err: Throwable) {
                temp.delete()
                onMain { call.reject(err.message ?: "Download failed", "DOWNLOAD_FAILED") }
            } finally {
                connection?.disconnect()
                downloading.set(false)
            }
        }
    }

    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        downloadCancelled.set(true)
        val result = JSObject()
        result.put("cancelled", downloading.get())
        call.resolve(result)
    }

    private fun sanitizeModelName(raw: String): String {
        val base = raw.substringAfterLast('/').substringAfterLast('\\')
        val safe = base.replace(Regex("[^A-Za-z0-9._-]"), "_").ifEmpty { "model.gguf" }
        return if (safe.endsWith(".gguf")) safe else "$safe.gguf"
    }

    private class DownloadCancelled : Exception("Download cancelled")

    /* ------------------------------------------------------------------ */
    /* Loading / unloading                                                */
    /* ------------------------------------------------------------------ */

    @PluginMethod
    fun loadModel(call: PluginCall) {
        if (!NativeInference.available()) {
            call.reject(
                NativeInference.loadError ?: "Native llama.cpp library is not available",
                "RUNTIME_UNAVAILABLE"
            )
            return
        }
        val id = call.getString("modelId") ?: call.getString("id")
        if (id.isNullOrBlank()) {
            call.reject("modelId is required", "BAD_REQUEST")
            return
        }
        val file = safeModelFile(id)
        if (file == null || !file.exists()) {
            call.reject("Model not found: $id", "MODEL_NOT_FOUND")
            return
        }

        val info = GgufInfo.read(file)
        if (!info.valid) {
            call.reject(info.error ?: "Invalid GGUF model", "INVALID_MODEL")
            return
        }
        if (!info.compatible) {
            call.reject("Unsupported model architecture: ${info.architecture}", "UNSUPPORTED_MODEL")
            return
        }

        val contextSize = (call.getInt("contextSize") ?: 2048).coerceIn(MIN_CONTEXT, MAX_CONTEXT)
        val threads = (call.getInt("threads") ?: 2)
            .coerceIn(1, Runtime.getRuntime().availableProcessors())
        val need = GgufInfo.estimateMemoryBytes(info, file.length(), contextSize)
        val mem = memoryInfo()
        val budget = (mem.availMem * 0.85).toLong()
        if (need > budget) {
            call.reject(
                "Not enough memory: need ~${need / MIB} MB, ${mem.availMem / MIB} MB free",
                "INSUFFICIENT_MEMORY"
            )
            return
        }

        status = "loading"
        lastError = null
        emitStatus()

        executor.execute {
            try {
                val ok = NativeInference.nativeLoadModel(file.absolutePath, contextSize, threads, 0)
                if (!ok) throw IllegalStateException("Native loader returned false")
                loadedModel = file
                loadedContext = contextSize
                loadedThreads = threads
                status = "ready"
                val result = modelJson(file)
                onMain {
                    emitStatus()
                    call.resolve(result)
                }
            } catch (err: Throwable) {
                lastError = err.message
                status = "error"
                loadedModel = null
                onMain {
                    emitStatus()
                    call.reject(err.message ?: "Model load failed", "LOAD_FAILED")
                }
            }
        }
    }

    @PluginMethod
    fun unloadModel(call: PluginCall) {
        if (generating.get()) {
            call.reject("Cannot unload while generating", "BUSY")
            return
        }
        executor.execute {
            try {
                if (NativeInference.available()) NativeInference.nativeUnloadModel()
                loadedModel = null
                loadedContext = 0
                loadedThreads = 0
                status = "idle"
                val result = JSObject()
                result.put("unloaded", true)
                onMain {
                    emitStatus()
                    call.resolve(result)
                }
            } catch (err: Throwable) {
                onMain { call.reject(err.message ?: "Unload failed", "UNLOAD_FAILED") }
            }
        }
    }

    /* ------------------------------------------------------------------ */
    /* Generation                                                         */
    /* ------------------------------------------------------------------ */

    @PluginMethod
    fun generateResponse(call: PluginCall) {
        if (!NativeInference.available()) {
            call.reject(NativeInference.loadError ?: "Native runtime unavailable", "RUNTIME_UNAVAILABLE")
            return
        }
        if (loadedModel == null) {
            call.reject("No model is loaded", "NO_MODEL")
            return
        }
        if (!generating.compareAndSet(false, true)) {
            call.reject("A generation is already running", "BUSY")
            return
        }

        val requestId = call.getString("requestId") ?: "gen-${System.currentTimeMillis()}"
        val messages = call.getArray("messages") ?: JSArray()
        val roles = ArrayList<String>()
        val contents = ArrayList<String>()
        try {
            for (i in 0 until messages.length()) {
                val msg = messages.getJSONObject(i)
                roles.add(msg.optString("role", "user"))
                contents.add(msg.optString("content", ""))
            }
        } catch (_: Exception) {
            generating.set(false)
            call.reject("Invalid messages payload", "BAD_REQUEST")
            return
        }
        if (contents.isEmpty()) {
            generating.set(false)
            call.reject("No messages provided", "BAD_REQUEST")
            return
        }

        val maxTokens = (call.getInt("maxTokens") ?: 512).coerceIn(1, 4096)
        val temperature = call.getFloat("temperature") ?: 0.7f
        val topP = call.getFloat("topP") ?: 0.9f
        val topK = call.getInt("topK") ?: 40
        val seed = (call.getInt("seed") ?: -1).let {
            if (it >= 0) it else (System.nanoTime() and 0x7fffffff).toInt()
        }

        status = "generating"
        val startEvent = JSObject()
        startEvent.put("requestId", requestId)
        startEvent.put("status", "generating")
        onMain {
            notifyListeners("generationStatus", startEvent)
            emitStatus()
        }

        val builder = StringBuilder()
        val callback = object : NativeInference.TokenCallback {
            override fun onToken(token: String) {
                builder.append(token)
                val event = JSObject()
                event.put("requestId", requestId)
                event.put("token", token)
                onMain { notifyListeners("generationToken", event) }
            }
        }

        executor.execute {
            try {
                val raw = NativeInference.nativeGenerate(
                    roles.toTypedArray(), contents.toTypedArray(),
                    maxTokens, temperature, topP, topK, seed, callback
                )
                val stats = JSONObject(raw)
                if (stats.has("error")) throw IllegalStateException("Native generation failed")
                val result = JSObject()
                result.put("content", builder.toString())
                result.put("model", loadedModel?.let { modelIdFor(it) })
                result.put("tokens", stats.optInt("tokens", 0))
                result.put("ms", stats.optLong("ms", 0))
                result.put("cancelled", stats.optBoolean("cancelled", false))
                status = "ready"
                onMain {
                    val done = JSObject()
                    done.put("requestId", requestId)
                    done.put("status", "ready")
                    notifyListeners("generationStatus", done)
                    emitStatus()
                    call.resolve(result)
                }
            } catch (err: Throwable) {
                lastError = err.message
                status = "ready"
                onMain {
                    emitStatus()
                    call.reject(err.message ?: "Generation failed", "GENERATION_FAILED")
                }
            } finally {
                generating.set(false)
            }
        }
    }

    @PluginMethod
    fun cancelGeneration(call: PluginCall) {
        val requestId = call.getString("requestId")
        val cancelled = if (NativeInference.available()) NativeInference.nativeCancel() else false
        val result = JSObject()
        result.put("cancelled", cancelled)
        result.put("requestId", requestId)
        call.resolve(result)
    }
}
