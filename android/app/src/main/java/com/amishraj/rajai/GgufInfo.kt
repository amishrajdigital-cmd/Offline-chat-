package com.amishraj.rajai

import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.RandomAccessFile

/**
 * Minimal, dependency-free GGUF header/metadata reader.
 *
 * It parses the magic, version and key/value metadata block only (tensor info
 * is skipped), which is all we need for compatibility and memory estimates.
 * Supports GGUF v1 (32-bit lengths) and v2/v3 (64-bit lengths).
 */
object GgufInfo {

    const val MAGIC = "GGUF"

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
        if (file.length() < 32) return Info(false, error = "File too small to be a GGUF model")

        try {
            FileInputStream(file).use { raw ->
                val input = DataInputStream(BufferedInputStream(raw, 1 shl 16))
                val magic = ByteArray(4)
                input.readFully(magic)
                if (String(magic, Charsets.US_ASCII) != MAGIC) {
                    return Info(false, error = "Not a GGUF file (bad magic)")
                }
                val version = readUInt32(input)
                if (version !in 1..3) {
                    return Info(false, error = "Unsupported GGUF version $version")
                }
                val tensorCount = readCount(input, version)
                val kvCount = readCount(input, version)
                if (kvCount < 0 || kvCount > 1_000_000) {
                    return Info(false, version, tensorCount, kvCount, error = "Corrupt metadata")
                }

                val values = HashMap<String, Any?>()
                for (i in 0 until kvCount) {
                    val key = readString(input, version)
                    val type = readUInt32(input)
                    values[key] = readValue(input, version, type)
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
                )
            }
        } catch (e: IOException) {
            return Info(false, error = "Failed to read GGUF header: ${e.message}")
        } catch (e: Exception) {
            return Info(false, error = "Invalid GGUF file: ${e.message}")
        }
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

    private fun readValue(input: DataInputStream, version: Int, type: Int): Any? = when (type) {
        0 -> input.readUnsignedByte().toLong()
        1 -> input.readByte().toLong()
        2 -> input.readUnsignedShort().toLong()
        3 -> input.readShort().toLong()
        4 -> readUInt32(input).toLong()
        5 -> input.readInt().toLong()
        6 -> input.readFloat()
        7 -> input.readUnsignedByte() != 0
        8 -> readString(input, version)
        9 -> {
            val elementType = readUInt32(input)
            val length = readCount(input, version)
            if (length < 0 || length > 10_000_000) throw IOException("Invalid array length")
            for (i in 0 until length) readValue(input, version, elementType)
            null
        }
        10 -> input.readLong()
        11 -> input.readLong()
        12 -> input.readDouble()
        else -> throw IOException("Unknown GGUF value type $type")
    }

    private fun readString(input: DataInputStream, version: Int): String {
        val length = readCount(input, version)
        if (length < 0 || length > 16_000_000) throw IOException("Invalid string length")
        val bytes = ByteArray(length.toInt())
        input.readFully(bytes)
        return String(bytes, Charsets.UTF_8)
    }

    private fun readCount(input: DataInputStream, version: Int): Long =
        if (version == 1) readUInt32(input).toLong() else input.readLong()

    private fun readUInt32(input: DataInputStream): Int {
        val b0 = input.readUnsignedByte()
        val b1 = input.readUnsignedByte()
        val b2 = input.readUnsignedByte()
        val b3 = input.readUnsignedByte()
        return (b0) or (b1 shl 8) or (b2 shl 16) or (b3 shl 24)
    }
}
