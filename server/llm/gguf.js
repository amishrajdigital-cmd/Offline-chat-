import { open } from "node:fs/promises";

const MAGIC = "GGUF";
const HEADER_SIZE = 24;
const MAX_METADATA_BYTES = 16 * 1024 * 1024;

const VALUE_TYPES = {
  0: "uint8",
  1: "int8",
  2: "uint16",
  3: "int16",
  4: "uint32",
  5: "int32",
  6: "float32",
  7: "bool",
  8: "string",
  9: "array",
  10: "uint64",
  11: "int64",
  12: "float64",
};

const FTYPE = {
  0: "F32",
  1: "F16",
  2: "Q4_0",
  3: "Q4_1",
  7: "Q8_0",
  8: "Q5_0",
  9: "Q5_1",
  10: "Q2_K",
  11: "Q3_K_S",
  12: "Q3_K_M",
  13: "Q3_K_L",
  14: "Q4_K_S",
  15: "Q4_K_M",
  16: "Q5_K_S",
  17: "Q5_K_M",
  18: "Q6_K",
  19: "IQ2_XXS",
  20: "IQ2_XS",
  21: "Q2_K_S",
  22: "IQ3_XS",
  23: "IQ3_XXS",
  24: "IQ1_S",
  25: "IQ4_NL",
  26: "IQ3_S",
  27: "IQ3_M",
  28: "IQ2_S",
  29: "IQ2_M",
  30: "IQ4_XS",
  31: "IQ1_M",
  32: "BF16",
  33: "Q4_0_4_4",
  34: "Q4_0_4_8",
  35: "Q4_0_8_8",
  36: "TQ1_0",
  37: "TQ2_0",
};

/** Architectures llama.cpp / node-llama-cpp can load. */
export const SUPPORTED_ARCHITECTURES = new Set([
  "llama",
  "qwen",
  "qwen2",
  "qwen2vl",
  "qwen2moe",
  "qwen3",
  "qwen3moe",
  "phi",
  "phi2",
  "phi3",
  "phimoe",
  "gemma",
  "gemma2",
  "gemma3",
  "mistral",
  "mixtral",
  "starcoder",
  "starcoder2",
  "gpt2",
  "gptneox",
  "falcon",
  "mpt",
  "baichuan",
  "internlm2",
  "minicpm",
  "minicpm3",
  "deepseek",
  "deepseek2",
  "command-r",
  "command-r-plus",
  "olmo",
  "olmo2",
  "granite",
  "stablelm",
  "exaone",
  "glm4",
  "cohere2",
  "smollm",
  "smollm3",
  "hunyuan",
  "jamba",
  "mamba",
  "rwkv6",
  "rwkv7",
]);

class Reader {
  constructor(buffer) {
    this.buf = buffer;
    this.offset = 0;
  }

  get remaining() {
    return this.buf.length - this.offset;
  }

  need(n) {
    if (this.offset + n > this.buf.length) {
      throw new Error("Metadata truncated");
    }
  }

  u32() {
    this.need(4);
    const v = this.buf.readUInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  i32() {
    this.need(4);
    const v = this.buf.readInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  u64() {
    this.need(8);
    const v = Number(this.buf.readBigUInt64LE(this.offset));
    this.offset += 8;
    return v;
  }

  i64() {
    this.need(8);
    const v = Number(this.buf.readBigInt64LE(this.offset));
    this.offset += 8;
    return v;
  }

  f32() {
    this.need(4);
    const v = this.buf.readFloatLE(this.offset);
    this.offset += 4;
    return v;
  }

  f64() {
    this.need(8);
    const v = this.buf.readDoubleLE(this.offset);
    this.offset += 8;
    return v;
  }

  bool() {
    this.need(1);
    const v = this.buf.readUInt8(this.offset) !== 0;
    this.offset += 1;
    return v;
  }

  string() {
    const len = this.u64();
    if (len > this.remaining || len > MAX_METADATA_BYTES) {
      throw new Error("Invalid metadata string length");
    }
    this.need(len);
    const v = this.buf.toString("utf8", this.offset, this.offset + len);
    this.offset += len;
    return v;
  }

  value(type) {
    switch (type) {
      case 0:
        return this.u8();
      case 1:
        return this.i8();
      case 2:
        return this.u16();
      case 3:
        return this.i16();
      case 4:
        return this.u32();
      case 5:
        return this.i32();
      case 6:
        return this.f32();
      case 7:
        return this.bool();
      case 8:
        return this.string();
      case 10:
        return this.u64();
      case 11:
        return this.i64();
      case 12:
        return this.f64();
      case 9: {
        const itemType = this.u32();
        const count = this.u64();
        if (count > 1000000) {
          // Large arrays (e.g. tokenizer vocab) are irrelevant to us; skip cheaply.
          for (let i = 0; i < count; i++) this.skipValue(itemType);
          return null;
        }
        const out = [];
        for (let i = 0; i < count; i++) out.push(this.value(itemType));
        return out;
      }
      default:
        throw new Error(`Unknown metadata value type ${type}`);
    }
  }

  skipValue(type) {
    switch (type) {
      case 0:
      case 1:
        this.offset += 1;
        break;
      case 2:
      case 3:
        this.offset += 2;
        break;
      case 4:
      case 5:
      case 6:
        this.offset += 4;
        break;
      case 7:
        this.offset += 1;
        break;
      case 8: {
        const len = this.u64();
        this.offset += len;
        break;
      }
      case 10:
      case 11:
      case 12:
        this.offset += 8;
        break;
      case 9: {
        const itemType = this.u32();
        const count = this.u64();
        for (let i = 0; i < count; i++) this.skipValue(itemType);
        break;
      }
      default:
        throw new Error(`Unknown metadata value type ${type}`);
    }
    if (this.offset > this.buf.length) throw new Error("Metadata truncated");
  }

  u8() {
    this.need(1);
    const v = this.buf.readUInt8(this.offset);
    this.offset += 1;
    return v;
  }

  i8() {
    this.need(1);
    const v = this.buf.readInt8(this.offset);
    this.offset += 1;
    return v;
  }

  u16() {
    this.need(2);
    const v = this.buf.readUInt16LE(this.offset);
    this.offset += 2;
    return v;
  }

  i16() {
    this.need(2);
    const v = this.buf.readInt16LE(this.offset);
    this.offset += 2;
    return v;
  }
}

/**
 * Parse the GGUF header + metadata without loading the model.
 * Reads at most 16 MB from the start of the file.
 */
export async function readGgufInfo(filePath) {
  let handle;
  try {
    handle = await open(filePath, "r");
    const stats = await handle.stat();
    if (stats.size < HEADER_SIZE) {
      return { valid: false, error: "File is too small to be a GGUF model." };
    }

    const readSize = Math.min(stats.size, MAX_METADATA_BYTES);
    const buffer = Buffer.allocUnsafe(readSize);
    const { bytesRead } = await handle.read(buffer, 0, readSize, 0);
    const data = buffer.subarray(0, bytesRead);

    if (data.toString("ascii", 0, 4) !== MAGIC) {
      return { valid: false, error: "Not a GGUF file (missing GGUF magic header)." };
    }

    const reader = new Reader(data);
    reader.offset = 4;
    const version = reader.u32();
    if (version < 1 || version > 3) {
      return { valid: false, error: `Unsupported GGUF version ${version}.` };
    }
    const tensorCount = reader.u64();
    const kvCount = reader.u64();

    const meta = {};
    let parsed = 0;
    for (let i = 0; i < kvCount; i++) {
      try {
        const key = reader.string();
        const type = reader.u32();
        const value = reader.value(type);
        if (value !== null && typeof value !== "object") meta[key] = value;
        else if (Array.isArray(value) && value.length <= 64) meta[key] = value;
        parsed += 1;
      } catch {
        break;
      }
    }

    const architecture = String(meta["general.architecture"] || "").toLowerCase();
    const prefix = architecture || "llama";
    const num = (key) => {
      const v = meta[`${prefix}.${key}`];
      return typeof v === "number" ? v : undefined;
    };

    const fileType = typeof meta["general.file_type"] === "number" ? meta["general.file_type"] : null;
    const quant = fileType != null ? FTYPE[fileType] || `file_type_${fileType}` : quantFromFilename(filePath);

    return {
      valid: true,
      version,
      tensorCount,
      kvCount,
      parsedKvCount: parsed,
      metadataTruncated: parsed < kvCount,
      fileSize: stats.size,
      architecture: architecture || "unknown",
      name: meta["general.name"] || null,
      basename: meta["general.basename"] || null,
      sizeLabel: meta["general.size_label"] || null,
      quantization: quant,
      fileType,
      contextLength: num("context_length") ?? num("n_ctx_train") ?? null,
      blockCount: num("block_count") ?? null,
      headCount: num("attention.head_count") ?? null,
      headCountKv: num("attention.head_count_kv") ?? null,
      embeddingLength: num("embedding_length") ?? null,
      parameterCount: num("parameter_count") ?? null,
      tokenizerModel: meta["tokenizer.ggml.model"] || null,
      chatTemplate: meta["tokenizer.chat_template"] ? true : false,
    };
  } catch (err) {
    return { valid: false, error: `Could not read GGUF header: ${err.message}` };
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

export function quantFromFilename(filePath) {
  const name = String(filePath).split(/[/\\]/).pop() || "";
  const match = name.match(/(?:^|[.\-_])((?:IQ|Q|TQ)\d+(?:_[A-Z0-9]+)+|F16|F32|BF16)(?=[.\-_]|$)/i);
  if (match) return match[1].toUpperCase().replace(/-/g, "_");
  return "unknown";
}

/**
 * Estimate RAM required to run a model with the given context size.
 * weights (mmap'd but still resident) + KV cache (f16) + runtime overhead.
 */
export function estimateMemory(info, contextSize = 2048) {
  const weights = Math.round((info.fileSize || 0) * 1.08);
  const layers = info.blockCount || 0;
  const heads = info.headCount || 0;
  const headsKv = info.headCountKv || heads;
  const embed = info.embeddingLength || 0;
  const headDim = heads > 0 && embed > 0 ? embed / heads : 128;
  const kvBytes =
    layers > 0
      ? Math.round(contextSize * layers * headsKv * headDim * 2 * 2)
      : Math.round(contextSize * 1024 * 1024 * 0.02);
  const overhead = 64 * 1024 * 1024;
  return {
    weights,
    kvCache: kvBytes,
    overhead,
    total: weights + kvBytes + overhead,
  };
}
