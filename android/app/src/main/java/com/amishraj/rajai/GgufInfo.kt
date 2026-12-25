package com.amishraj.rajai

import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.FilterInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.util.logging.Logger

/**
 * Minimal, dependency-free GGUF header/metadata reader.
 *
 * It parses the magic, version and key/value metadata block only (tensor info
 * is skipped), which is all we need for compatibility and memory estimates.
 *
 * IMPORTANT: the GGUF format is entirely LITTLE-ENDIAN. Java's
 * [DataInputStream] readers (readLong/readInt/readShort/readFloat/...) are
 * BIG-ENDIAN, so we never use them for multi-byte values. Every integer is
 * decoded little-endian here. Using readLong() for the v2/v3 counts misreads
 * e.g. a kvCount of 26 as 0x1a00000000000000 and reports "Corrupt metadata".
 *
 * Supported: GGUF v1 (32-bit lengths) and v2/v3 (64-bit lengths).
 */
object GgufInfo {

    const val MAGIC = "GGUF"
    private val logger = Logger.getLogger(GgufInfo::class.java.name)

    data class Info(
        val valid: Boolean,
        val version: Int = 0,
        val tensorCount: Long = 0,
        val kvCount: Long = 0,
        val architecture: String = "",
        val name: String = "",
        val quantization: String = "",
        val contextLength: Int = 0,
        val blockCount: Int = 0,
        val embeddingLength: Int = 0,
        val headCount: Int = 0,
        val headCountKv: Int = 0,
        val metadataComplete: Boolean = true,
        val error: String? = null,
    ) {
        val supportedArchitectures = setOf(
            "llama", "qwen2", "qwen2vl", "qwen3", "qwen3moe", "phi2", "phi3",
            "gemma", "gemma2", "gemma3", "mistral", "mixtral", "falcon", "mamba",
            "rwkv", "stablelm", "starcoder", "starcoder2", "gpt2", "gptneox",
            "bloom", "baichuan", "internlm2", "minicpm", "smollm", "deepseek2",
            "olmo", "olmo2", "granite", "command-r", "cohere2", "glm4", "exaone"
        )

        val compatible: Boolean
            get() = valid && architecture.isNotEmpty() && supportedArchitectures.contains(architecture.lowercase())
    }

    fun read(file: File): Info {
        if (!file.exists() || !file.isFile) return Info(false, error = "File not found")
        if (file.length() < 32) {
            logFailure(file, 0, IOException("File too small to be a GGUF model"))
            return Info(false, error = "File too small to be a GGUF model")
        }

        var counting: CountingInputStream? = null
        try {
            FileInputStream(file).use { raw ->
                val stream = CountingInputStream(BufferedInputStream(raw, 1 shl 16))
                counting = stream
                val input = DataInputStream(stream)
                val magic = ByteArray(4)
                input.readFully(magic)
                if (String(magic, Charsets.US_ASCII) != MAGIC) {
                    logFailure(file, stream.position, IOException("Not a GGUF file (bad magic)"))
                    return Info(false, error = "Not a GGUF file (bad magic)")
                }
                val version = readUInt32(input)
                if (version !in 1..3) {
                    logFailure(file, stream.position, IOException("Unsupported GGUF version $version"))
                    return Info(false, error = "Unsupported GGUF version $version")
                }
                // v1 uses 32-bit counts; v2/v3 use 64-bit counts (all little-endian).
                val tensorCount = readCount(input, version)
                val kvCount = readCount(input, version)
                logger.info(
                    "GGUF header file=${file.name} magic=$MAGIC version=$version tensors=$tensorCount " +
                        "metadataCount=$kvCount offset=${stream.position} size=${file.length()}"
                )
                if (kvCount < 0 || kvCount > 1_000_000) {
                    logFailure(
                        file,
                        stream.position,
                        IllegalArgumentException("Corrupt metadata: kvCount=$kvCount, tensorCount=$tensorCount, version=$version")
                    )
                    return Info(false, version, tensorCount, kvCount, error = "Corrupt metadata")
                }

                // Metadata is best-effort: it only drives UI hints (architecture,
                // context, RAM estimate). The magic + version above are what make
                // the file a valid GGUF. A parse failure must NEVER discard a good
                // model, so we keep whatever we could read and still return valid.
                val values = HashMap<String, Any?>()
                var parsedAll = true
                for (i in 0 until kvCount) {
                    try {
                        val key = readString(input, version)
                        val type = readUInt32(input)
                        values[key] = readValue(input, version, type)
                    } catch (e: Throwable) {
                        // Truncated / exotic metadata: stop reading but stay valid.
                        logFailure(file, stream.position, e)
                        parsedAll = false
                        break
                    }
                }

                val arch = (values["general.architecture"] as? String).orEmpty()
                val name = (values["general.name"] as? String).orEmpty()
                val ctxKey = if (arch.isNotEmpty()) "$arch.context_length" else null
                val ctx = (ctxKey?.let { values[it] } as? Number)?.toInt() ?: 0
                val blocks = (values["$arch.block_count"] as? Number)?.toInt() ?: 0
                val embd = (values["$arch.embedding_length"] as? Number)?.toInt() ?: 0
                val heads = (values["$arch.attention.head_count"] as? Number)?.toInt() ?: 0
                val kvHeads = (values["$arch.attention.head_count_kv"] as? Number)?.toInt() ?: heads

                return Info(
                    valid = true,
                    version = version,
                    tensorCount = tensorCount,
                    kvCount = kvCount,
                    architecture = arch,
                    name = name,
                    quantization = quantizationFromName(file.name),
                    contextLength = ctx,
                    blockCount = blocks,
                    embeddingLength = embd,
                    headCount = heads,
                    headCountKv = kvHeads,
                    metadataComplete = parsedAll,
                )
            }
        } catch (e: IOException) {
            logFailure(file, counting?.position ?: 0, e)
            return Info(false, error = "Failed to read GGUF header: ${e.message}")
        } catch (e: Throwable) {
            // Includes OutOfMemoryError / StackOverflowError: never let a metadata
            // problem crash model listing or discard a valid model.
            logFailure(file, counting?.position ?: 0, e)
            return Info(false, error = "Could not read GGUF metadata: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    private fun logFailure(file: File, offset: Long, error: Throwable) {
        logger.warning(
            "GGUF parse failure file=${file.name} offset=$offset size=${file.length()} " +
                "type=${error.javaClass.simpleName} message=${error.message ?: "(no message)"}"
        )
    }

    /** Rough peak-RAM estimate in bytes for loading this model at [contextSize]. */
    fun estimateMemoryBytes(info: Info, fileSize: Long, contextSize: Int): Long {
        val headDim = if (info.headCount > 0) info.embeddingLength / info.headCount else 0
        val kvHeads = if (info.headCountKv > 0) info.headCountKv else info.headCount
        // K and V caches, f16 (2 bytes each), per layer.
        val kvPerLayer = contextSize.toLong() * kvHeads.coerceAtLeast(1) * headDim.coerceAtLeast(1) * 2L * 2L
        val kvTotal = kvPerLayer * info.blockCount.coerceAtLeast(1)
        val overhead = 64L * 1024 * 1024
        return fileSize + kvTotal + overhead
    }

    fun quantizationFromName(name: String): String {
        val upper = name.uppercase()
        val patterns = listOf(
            "Q8_0", "Q6_K", "Q5_K_M", "Q5_K_S", "Q5_1", "Q5_0",
            "Q4_K_M", "Q4_K_S", "Q4_1", "Q4_0", "Q3_K_L", "Q3_K_M", "Q3_K_S",
            "Q2_K", "IQ4_XS", "IQ4_NL", "IQ3_M", "IQ3_XS", "IQ2_M", "F16", "BF16", "F32"
        )
        for (p in patterns) if (upper.contains(p)) return p
        return "unknown"
    }

    fun isGgufFile(file: File): Boolean {
        if (!file.exists() || file.length() < 4) return false
        return try {
            RandomAccessFile(file, "r").use { raf ->
                val magic = ByteArray(4)
                raf.readFully(magic)
                String(magic, Charsets.US_ASCII) == MAGIC
            }
        } catch (e: Exception) {
            false
        }
    }

    /* ------------------------------------------------------------------ */
    /* Little-endian value decoding                                       */
    /* ------------------------------------------------------------------ */

    private fun readValue(input: DataInputStream, version: Int, type: Int): Any? = when (type) {
        0 -> input.readUnsignedByte().toLong()
        1 -> input.readByte().toLong()
        2 -> readUInt16(input).toLong()
        3 -> readInt16(input).toLong()
        4 -> readUInt32(input).toLong() and 0xffffffffL
        5 -> readUInt32(input).toLong() // int32, sign-extended
        6 -> Float.fromBits(readUInt32(input))
        7 -> input.readUnsignedByte() != 0
        8 -> readString(input, version)
        9 -> {
            val elementType = readUInt32(input)
            val length = readCount(input, version)
            if (length < 0 || length > 10_000_000) throw IOException("Invalid array length")
            // Arrays (e.g. the tokenizer vocab, which can hold 150k+ strings) are
            // never used by the UI, so skip their contents without allocating.
            // Materialising them is what exhausted memory on low-RAM devices.
            for (i in 0 until length) skipValue(input, version, elementType)
            null
        }
        10 -> readUInt64(input)  // uint64
        11 -> readUInt64(input)  // int64 (same bit pattern)
        12 -> Double.fromBits(readUInt64(input))
        else -> throw IOException("Unknown GGUF value type $type")
    }

    /**
     * Advances the stream past a value of [type] without materialising it.
     * Used for array elements (and nested arrays) so large vocabularies do not
     * allocate hundreds of thousands of strings. Fixed-width skips are
     * endian-agnostic.
     */
    private fun skipValue(input: DataInputStream, version: Int, type: Int) {
        when (type) {
            0, 1, 7 -> skipFully(input, 1)
            2, 3 -> skipFully(input, 2)
            4, 5, 6 -> skipFully(input, 4)
            10, 11, 12 -> skipFully(input, 8)
            8 -> {
                val len = readCount(input, version)
                if (len < 0 || len > 16_000_000) throw IOException("Invalid string length")
                skipFully(input, len)
            }
            9 -> {
                val et = readUInt32(input)
                val n = readCount(input, version)
                if (n < 0 || n > 10_000_000) throw IOException("Invalid array length")
                for (i in 0 until n) skipValue(input, version, et)
            }
            else -> throw IOException("Unknown GGUF value type $type")
        }
    }

    private fun skipFully(input: DataInputStream, count: Long) {
        var remaining = count
        while (remaining > 0) {
            val skipped = input.skipBytes(minOf(remaining, 1L shl 20).toInt())
            if (skipped <= 0) {
                if (input.read() < 0) throw IOException("Unexpected end of file")
                remaining -= 1
            } else {
                remaining -= skipped
            }
        }
    }

    private fun readString(input: DataInputStream, version: Int): String {
        val length = readCount(input, version)
        if (length < 0 || length > 16_000_000) throw IOException("Invalid string length")
        val bytes = ByteArray(length.toInt())
        input.readFully(bytes)
        return String(bytes, Charsets.UTF_8)
    }

    /** v1 counts/lengths are uint32; v2/v3 are uint64. All little-endian. */
    private fun readCount(input: DataInputStream, version: Int): Long =
        if (version == 1) (readUInt32(input).toLong() and 0xffffffffL) else readUInt64(input)

    private fun readUInt16(input: DataInputStream): Int {
        val b0 = input.readUnsignedByte()
        val b1 = input.readUnsignedByte()
        return b0 or (b1 shl 8)
    }

    private fun readInt16(input: DataInputStream): Short = readUInt16(input).toShort()

    private fun readUInt32(input: DataInputStream): Int {
        val b0 = input.readUnsignedByte()
        val b1 = input.readUnsignedByte()
        val b2 = input.readUnsignedByte()
        val b3 = input.readUnsignedByte()
        return (b0) or (b1 shl 8) or (b2 shl 16) or (b3 shl 24)
    }

    private fun readUInt64(input: DataInputStream): Long {
        val low = readUInt32(input).toLong() and 0xffffffffL
        val high = readUInt32(input).toLong() and 0xffffffffL
        return low or (high shl 32)
    }

    private class CountingInputStream(input: InputStream) : FilterInputStream(input) {
        var position: Long = 0
            private set

        override fun read(): Int {
            val value = super.read()
            if (value >= 0) position++
            return value
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            val read = super.read(buffer, offset, length)
            if (read > 0) position += read
            return read
        }

        override fun skip(count: Long): Long {
            val skipped = super.skip(count)
            if (skipped > 0) position += skipped
            return skipped
        }
    }
}
