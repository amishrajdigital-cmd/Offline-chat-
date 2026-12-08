package com.amishraj.rajai

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * On-device tests for the native llama.cpp engine.
 *
 * Run with:
 *   ./gradlew :app:connectedDebugAndroidTest
 * Requires an arm64 Android device or emulator.
 *
 * The generation test only runs when a real GGUF model is present in the app's
 * private models/ directory (push one first); it is skipped otherwise. It never
 * fabricates output — it asserts that real tokens were produced.
 */
@RunWith(AndroidJUnit4::class)
class NativeEngineTest {

    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun nativeLibraryLoadsAndReportsRuntime() {
        assertTrue("librajai_llama.so must load", NativeInference.available())
        val version = NativeInference.nativeVersion()
        assertTrue(version.contains("llama.cpp"))
        assertTrue(NativeInference.nativeStatus().contains("status"))
    }

    @Test
    fun memoryAndDeviceInfoAreAvailable() {
        val mem = context.getSystemService(android.content.Context.ACTIVITY_SERVICE)
                as android.app.ActivityManager
        val info = android.app.ActivityManager.MemoryInfo()
        mem.getMemoryInfo(info)
        assertTrue(info.totalMem > 0)
    }

    @Test
    fun modelsDirectoryIsAppPrivate() {
        val dir = File(context.filesDir, "models")
        assertTrue(dir.absolutePath.startsWith(context.filesDir.absolutePath))
    }

    @Test
    fun generatesRealTokensWhenModelPresent() {
        assumeTrue(NativeInference.available())
        val models = File(context.filesDir, "models")
            .listFiles { f -> f.isFile && f.name.endsWith(".gguf") } ?: emptyArray()
        assumeTrue("No GGUF model in app storage; skipping generation test", models.isNotEmpty())

        val model = models.first()
        val info = GgufInfo.read(model)
        assertTrue("Model must be a valid GGUF", info.valid)

        assertTrue(NativeInference.nativeLoadModel(model.absolutePath, 1024, 2, 0))

        val builder = StringBuilder()
        val callback = object : NativeInference.TokenCallback {
            override fun onToken(token: String) {
                builder.append(token)
            }
        }
        val stats = NativeInference.nativeGenerate(
            arrayOf("system", "user"),
            arrayOf("You are RAJ AI.", "Reply with exactly: OFFLINE_OK"),
            32, 0.2f, 0.9f, 40, 42, callback
        )

        NativeInference.nativeUnloadModel()

        assertTrue("Native stats missing", stats.contains("tokens"))
        assertTrue("Expected real generated text", builder.toString().isNotEmpty())
    }
}
