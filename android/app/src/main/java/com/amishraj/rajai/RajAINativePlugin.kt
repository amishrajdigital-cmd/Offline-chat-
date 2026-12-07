package com.amishraj.rajai

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * RajAINative — Capacitor bridge for on-device AI.
 *
 * This file is the CONTRACT between the web app and future native inference.
 * The JavaScript side lives in src/services/nativeBridge.js and mirrors every
 * method below.
 *
 * STATUS (Phase 1):
 *  - Device/memory/status methods are implemented with real Android APIs.
 *  - loadModel / unloadModel / generateResponse are NOT implemented yet:
 *    llama.cpp (libllama + libggml) has not been compiled into the APK and no
 *    JNI wrapper exists. They reject with NOT_IMPLEMENTED instead of pretending
 *    to run a model. No simulated output is ever produced.
 *
 * Phase 2 plan:
 *  1. Build llama.cpp for arm64-v8a / armeabi-v7a with the NDK and add the
 *     prebuilt .so files under src/main/jniLibs/<abi>/.
 *  2. Add a JNI wrapper (native-lib.cpp) exposing load_model / generate /
 *     cancel over a request id.
 *  3. Implement the three methods below using that wrapper, emitting
 *     `generationToken` and `generationStatus` events tagged with requestId.
 */
@CapacitorPlugin(name = "RajAINative")
class RajAINativePlugin : Plugin() {

    companion object {
        private const val TAG = "RajAINative"
        private const val NOT_IMPLEMENTED = "NOT_IMPLEMENTED"
        private const val MIB = 1024L * 1024L
    }

    /** Real device facts reported by the Android platform. */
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

    /** Free/total RAM from ActivityManager (used for model-fit checks). */
    @PluginMethod
    fun getAvailableMemory(call: PluginCall) {
        try {
            val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val memoryInfo = ActivityManager.MemoryInfo()
            manager.getMemoryInfo(memoryInfo)
            val info = JSObject()
            info.put("totalMb", memoryInfo.totalMem / MIB)
            info.put("freeMb", memoryInfo.availMem / MIB)
            info.put("lowMemory", memoryInfo.lowMemory)
            call.resolve(info)
        } catch (err: Exception) {
            call.reject("Could not read memory info: ${err.message}", "MEMORY_UNAVAILABLE")
        }
    }

    /** No model is loaded because native inference is not integrated yet. */
    @PluginMethod
    fun getModelStatus(call: PluginCall) {
        val status = JSObject()
        status.put("modelId", null as String?)
        status.put("loaded", false)
        status.put("path", null as String?)
        status.put("fileSizeBytes", 0)
        status.put("contextSize", 0)
        call.resolve(status)
    }

    /** Interface only — llama.cpp is not linked into the app yet. */
    @PluginMethod
    fun loadModel(call: PluginCall) {
        call.reject(
            "Native model loading is not implemented yet. llama.cpp has not been integrated into the Android app.",
            NOT_IMPLEMENTED
        )
    }

    /** Interface only — nothing is loaded, so there is nothing to unload. */
    @PluginMethod
    fun unloadModel(call: PluginCall) {
        call.reject(
            "Native model unloading is not implemented yet. llama.cpp has not been integrated into the Android app.",
            NOT_IMPLEMENTED
        )
    }

    /**
     * Interface only. When implemented, stream tokens via notifyListeners(
     * "generationToken", { requestId, token }) and finish with a JSObject
     * { content, tokens, ms, cancelled }.
     */
    @PluginMethod
    fun generateResponse(call: PluginCall) {
        call.reject(
            "On-device generation is not implemented yet. llama.cpp has not been integrated into the Android app.",
            NOT_IMPLEMENTED
        )
    }

    /** No generation can be running, so report truthfully that nothing was cancelled. */
    @PluginMethod
    fun cancelGeneration(call: PluginCall) {
        val result = JSObject()
        result.put("cancelled", false)
        result.put("reason", "Native inference is not implemented yet.")
        call.resolve(result)
    }

    /** Truthful runtime status: the engine is not available in Phase 1. */
    @PluginMethod
    fun getInferenceStatus(call: PluginCall) {
        val status = JSObject()
        status.put("runtime", "unavailable")
        status.put("runtimeError", "Native llama.cpp engine is not integrated yet.")
        status.put("status", "idle")
        status.put("busy", false)
        status.put("modelId", null as String?)
        status.put("error", null as String?)
        status.put("backend", null as String?)
        status.put("version", null as String?)
        call.resolve(status)
    }
}
