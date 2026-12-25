package com.amishraj.rajai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import java.util.Base64
import java.util.logging.Handler
import java.util.logging.LogRecord
import java.util.logging.Logger

/**
 * JVM unit tests for [GgufInfo]. These run on the host (`gradlew testDebugUnitTest`)
 * because GgufInfo only uses java.io — no Android framework is needed.
 *
 * The regression this guards against: GGUF is little-endian, but the old reader
 * used DataInputStream.readLong() (big-endian) for v2/v3 counts, decoding a
 * kvCount of 26 as 0x1a00000000000000 and reporting "Corrupt metadata".
 */
class GgufInfoTest {

    // Real first 256 bytes of the official Qwen2.5-0.5B-Instruct Q4_K_M GGUF
    // (fetched via an HTTP Range request from Hugging Face).
    private val realQwenHeaderB64 =
        "R0dVRgMAAAAjAQAAAAAAABoAAAAAAAAAFAAAAAAAAABnZW5lcmFsLmFyY2hpdGVjdHVyZQgAAAAFAAAAAAAAAHF3ZW4y" +
        "DAAAAAAAAABnZW5lcmFsLnR5cGUIAAAABQAAAAAAAABtb2RlbAwAAAAAAAAAZ2VuZXJhbC5uYW1lCAAAABUAAAAAAAAA" +
        "cXdlbjIuNS0wLjViLWluc3RydWN0DwAAAAAAAABnZW5lcmFsLnZlcnNpb24IAAAABAAAAAAAAAB2MC4xEAAAAAAAAABn" +
        "ZW5lcmFsLmZpbmV0dW5lCAAAABUAAAAAAAAAcXdlbjIuNS0wLjViLWluc3RydWN0Eg=="

    /* ------------------------------------------------------------------ */
    /* Encoding helpers                                                    */
    /* ------------------------------------------------------------------ */

    private fun u32(v: Int): ByteArray = byteArrayOf(
        v.toByte(), (v ushr 8).toByte(), (v ushr 16).toByte(), (v ushr 24).toByte()
    )

    private fun u64(v: Long): ByteArray = u32(v.toInt()) + u32((v ushr 32).toInt())

    private fun len(n: Long, version: Int): ByteArray = if (version == 1) u32(n.toInt()) else u64(n)

    private fun str(s: String, version: Int): ByteArray {
        val b = s.toByteArray(Charsets.UTF_8)
        return len(b.size.toLong(), version) + b
    }

    private fun metaString(k: String, v: String, ver: Int): ByteArray = str(k, ver) + u32(8) + str(v, ver)
    private fun metaU32(k: String, v: Int, ver: Int): ByteArray = str(k, ver) + u32(4) + u32(v)
    private fun metaI32(k: String, v: Int, ver: Int): ByteArray = str(k, ver) + u32(5) + u32(v)
    private fun metaU64(k: String, v: Long, ver: Int): ByteArray = str(k, ver) + u32(10) + u64(v)
    private fun metaF32(k: String, v: Float, ver: Int): ByteArray = str(k, ver) + u32(6) + u32(v.toRawBits())

    private fun metaStringArray(k: String, items: List<String>, ver: Int): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(str(k, ver))
        out.write(u32(9))
        out.write(u32(8))
        out.write(len(items.size.toLong(), ver))
        for (it in items) out.write(str(it, ver))
        return out.toByteArray()
    }

    private fun metaArrayArray(k: String, inner: List<List<Int>>, ver: Int): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(str(k, ver))
        out.write(u32(9))          // array
        out.write(u32(9))          // of arrays
        out.write(len(inner.size.toLong(), ver))
        for (row in inner) {
            out.write(u32(4))      // element of inner array: uint32
            out.write(len(row.size.toLong(), ver))
            for (v in row) out.write(u32(v))
        }
        return out.toByteArray()
    }

    private fun gguf(version: Int, tensorCount: Long, kvCount: Long, meta: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        out.write("GGUF".toByteArray(Charsets.US_ASCII))
        out.write(u32(version))
        if (version == 1) {
            out.write(u32(tensorCount.toInt()))
            out.write(u32(kvCount.toInt()))
        } else {
            out.write(u64(tensorCount))
            out.write(u64(kvCount))
        }
        out.write(meta)
        while (out.size() < 32) out.write(0)
        return out.toByteArray()
    }

    private fun parse(bytes: ByteArray, filename: String = "model.gguf"): GgufInfo.Info {
        val dir = Files.createTempDirectory("gguf-test").toFile()
        val file = File(dir, filename)
        try {
            file.writeBytes(bytes)
            return GgufInfo.read(file)
        } finally {
            file.delete()
            dir.delete()
        }
    }

    private fun parseRealQwen(): GgufInfo.Info {
        val dir = Files.createTempDirectory("gguf-qwen").toFile()
        val file = File(dir, "qwen2.5-0.5b-instruct-q4_k_m.gguf")
        try {
            file.writeBytes(Base64.getDecoder().decode(realQwenHeaderB64))
            return GgufInfo.read(file)
        } finally {
            file.delete()
            dir.delete()
        }
    }

    /* ------------------------------------------------------------------ */
    /* Real Qwen header                                                    */
    /* ------------------------------------------------------------------ */

    @Test
    fun realQwenQ4KMHeaderParsesWithoutCorruptMetadata() {
        val info = parseRealQwen()
        assertTrue("Real Qwen GGUF must be valid", info.valid)
        assertEquals(3, info.version)
        assertEquals("tensor count must be little-endian 291", 291L, info.tensorCount)
        assertEquals("kv count must be little-endian 26 (not 0x1a0000..)", 26L, info.kvCount)
        assertEquals("qwen2", info.architecture)
        assertTrue(info.name.startsWith("qwen2.5-0.5b-instruct"))
        assertEquals("Q4_K_M", info.quantization)
        assertTrue("qwen2 must be a supported architecture", info.compatible)
    }

    /* ------------------------------------------------------------------ */
    /* Counts / endianness                                                 */
    /* ------------------------------------------------------------------ */

    @Test
    fun v3CountsAreLittleEndianAndNotCorrupt() {
        val meta = metaString("general.architecture", "qwen2", 3)
        val info = parse(gguf(3, tensorCount = 291, kvCount = 1, meta = meta))
        assertTrue(info.valid)
        assertEquals(291L, info.tensorCount)
        assertEquals(1L, info.kvCount)
        assertEquals("qwen2", info.architecture)
    }

    @Test
    fun v2CountsAreLittleEndian() {
        val meta = metaString("general.architecture", "llama", 2) + metaU32("llama.context_length", 4096, 2)
        val info = parse(gguf(2, tensorCount = 7, kvCount = 2, meta = meta))
        assertTrue(info.valid)
        assertEquals(2, info.version)
        assertEquals(7L, info.tensorCount)
        assertEquals(2L, info.kvCount)
        assertEquals("llama", info.architecture)
        assertEquals(4096, info.contextLength)
    }

    @Test
    fun v1Uses32BitLittleEndianCountsAndLengths() {
        val meta = metaString("general.architecture", "smollm", 1) + metaU32("smollm.context_length", 2048, 1)
        val info = parse(gguf(1, tensorCount = 3, kvCount = 2, meta = meta))
        assertTrue(info.valid)
        assertEquals(1, info.version)
        assertEquals(3L, info.tensorCount)
        assertEquals(2L, info.kvCount)
        assertEquals("smollm", info.architecture)
        assertEquals(2048, info.contextLength)
    }

    @Test
    fun uint64CountWithHighBitsDecodesLittleEndian() {
        // 5_000_000_000 = 0x1_2A05F2000 needs the high 32 bits; a big-endian
        // read would produce a completely different value.
        val meta = metaString("general.architecture", "qwen2", 3)
        val info = parse(gguf(3, tensorCount = 5_000_000_000L, kvCount = 1, meta = meta))
        assertTrue(info.valid)
        assertEquals(5_000_000_000L, info.tensorCount)
    }

    @Test
    fun uint64MetadataValueDecodesLittleEndian() {
        val meta = metaString("general.architecture", "qwen2", 3) +
            metaU64("qwen2.some_counter", 0x1122334455667788L, 3)
        val info = parse(gguf(3, tensorCount = 1, kvCount = 2, meta = meta))
        assertTrue(info.valid)
        assertTrue("metadata should fully parse", info.metadataComplete)
    }

    /* ------------------------------------------------------------------ */
    /* Arrays                                                              */
    /* ------------------------------------------------------------------ */

    @Test
    fun largeStringArrayIsSkippedWithoutMaterializing() {
        // Simulate a tokenizer vocab with 20k entries, then a scalar after it.
        val vocab = (0 until 20_000).map { "tok$it" }
        val meta = metaString("general.architecture", "qwen2", 3) +
            metaStringArray("tokenizer.ggml.tokens", vocab, 3) +
            metaU32("qwen2.context_length", 32768, 3)
        val info = parse(gguf(3, tensorCount = 1, kvCount = 3, meta = meta))
        assertTrue(info.valid)
        assertTrue("all metadata incl. the array should parse", info.metadataComplete)
        assertEquals("qwen2", info.architecture)
        assertEquals("scalar after the array must still be read", 32768, info.contextLength)
    }

    @Test
    fun nestedArraysAreSkipped() {
        val meta = metaString("general.architecture", "qwen2", 3) +
            metaArrayArray("some.nested", listOf(listOf(1, 2, 3), listOf(4, 5)), 3) +
            metaU32("qwen2.context_length", 1024, 3)
        val info = parse(gguf(3, tensorCount = 1, kvCount = 3, meta = meta))
        assertTrue(info.valid)
        assertTrue(info.metadataComplete)
        assertEquals(1024, info.contextLength)
    }

    @Test
    fun missingTokenizerMetadataStillValid() {
        // A GGUF with only architecture (no tokenizer arrays) parses fine.
        val meta = metaString("general.architecture", "qwen2", 3)
        val info = parse(gguf(3, tensorCount = 291, kvCount = 1, meta = meta))
        assertTrue(info.valid)
        assertTrue(info.metadataComplete)
        assertEquals("qwen2", info.architecture)
    }

    /* ------------------------------------------------------------------ */
    /* Quantization + architecture                                         */
    /* ------------------------------------------------------------------ */

    @Test
    fun quantizationAndArchitectureFromQwenFile() {
        val meta = metaString("general.architecture", "qwen2", 3)
        val bytes = gguf(3, 291, 1, meta)
        val info = parse(bytes, "qwen2.5-0.5b-instruct-q4_k_m.gguf")
        assertEquals("qwen2", info.architecture)
        assertEquals("Q4_K_M", info.quantization)
        assertTrue(info.compatible)
    }

    @Test
    fun unsupportedArchitectureIsValidButNotCompatible() {
        val meta = metaString("general.architecture", "totallyfake", 3)
        val info = parse(gguf(3, 1, 1, meta))
        assertTrue(info.valid)
        assertFalse(info.compatible)
    }

    /* ------------------------------------------------------------------ */
    /* Corruption / truncation                                             */
    /* ------------------------------------------------------------------ */

    @Test
    fun badMagicIsInvalid() {
        val bytes = gguf(3, 1, 1, ByteArray(0))
        bytes[0] = 'X'.code.toByte()
        val info = parse(bytes)
        assertFalse(info.valid)
        assertTrue(info.error!!.contains("magic", ignoreCase = true))
    }

    @Test
    fun tooSmallFileIsInvalid() {
        val info = parse(ByteArray(10))
        assertFalse(info.valid)
        assertTrue(info.error!!.contains("small", ignoreCase = true))
    }

    @Test
    fun kvCountOverLimitIsRejectedAsCorrupt() {
        // A genuinely impossible kvCount must still be rejected.
        val info = parse(gguf(3, 1, 2_000_000, ByteArray(0)))
        assertFalse(info.valid)
        assertTrue(info.error!!.contains("Corrupt", ignoreCase = true))
    }

    @Test
    fun corruptMetadataDiagnosticIncludesExceptionTypeAndByteOffset() {
        val messages = mutableListOf<String>()
        val logger = Logger.getLogger(GgufInfo::class.java.name)
        val handler = object : Handler() {
            override fun publish(record: LogRecord) {
                messages += record.message
            }
            override fun flush() = Unit
            override fun close() = Unit
        }
        logger.addHandler(handler)
        try {
            val info = parse(gguf(3, 1, 2_000_000, ByteArray(0)))
            assertFalse(info.valid)
            assertTrue(messages.any {
                it.contains("type=IllegalArgumentException") &&
                    it.contains("offset=24") &&
                    it.contains("kvCount=2000000")
            })
        } finally {
            logger.removeHandler(handler)
        }
    }

    @Test
    fun truncatedMetadataIsBestEffortButStillValid() {
        // Header claims 50 kv pairs but supplies only one; parsing stops at EOF
        // yet the file (valid magic + version) must remain usable.
        val meta = metaString("general.architecture", "qwen2", 3)
        val info = parse(gguf(3, 1, 50, meta))
        assertTrue("magic+version are enough to be valid", info.valid)
        assertEquals("qwen2", info.architecture)
        assertFalse("metadata is incomplete", info.metadataComplete)
    }

    @Test
    fun unsupportedVersionIsInvalid() {
        val bytes = gguf(3, 1, 1, ByteArray(0))
        // overwrite version with 9 (little-endian)
        bytes[4] = 9; bytes[5] = 0; bytes[6] = 0; bytes[7] = 0
        val info = parse(bytes)
        assertFalse(info.valid)
        assertTrue(info.error!!.contains("version", ignoreCase = true))
    }
}
