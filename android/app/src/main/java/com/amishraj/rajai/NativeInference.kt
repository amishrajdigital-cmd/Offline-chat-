package com.amishraj.rajai

/**
 * Thin Kotlin surface over the JNI library (librajai_llama.so).
 *
 * All methods are blocking; callers must run them on a background thread.
 * The library is built from android/app/src/main/cpp/rajai_llama.cpp and links
 * llama.cpp (pinned v1.1.1) statically.
 */
object NativeInference {

    interface TokenCallback {
        fun onToken(token: String)
    }

    @Volatile
    private var initialized = false

    @Volatile
    var loadError: String? = null
        private set

    @Synchronized
    fun available(): Boolean {
        if (initialized) return true
        if (loadError != null) return false
        return try {
            System.loadLibrary("rajai_llama")
            nativeInit()
            initialized = true
            true
        } catch (t: Throwable) {
            loadError = t.message ?: t.javaClass.simpleName
            false
        }
    }

    external fun nativeInit(): Boolean
    external fun nativeVersion(): String
    external fun nativeLoadModel(path: String, nCtx: Int, nThreads: Int, nGpuLayers: Int): Boolean
    external fun nativeUnloadModel()
    external fun nativeIsLoaded(): Boolean
    external fun nativeModelInfo(): String
    external fun nativeStatus(): String
    external fun nativeCancel(): Boolean
    external fun nativeGenerate(
        roles: Array<String>,
        contents: Array<String>,
        maxTokens: Int,
        temperature: Float,
        topP: Float,
        topK: Int,
        seed: Int,
        callback: TokenCallback,
    ): String
}
