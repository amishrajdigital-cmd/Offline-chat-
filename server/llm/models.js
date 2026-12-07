import { readdir, stat, unlink, mkdir, open } from "node:fs/promises";
import { join, basename, resolve, extname } from "node:path";
import os from "node:os";
import { readGgufInfo, estimateMemory, SUPPORTED_ARCHITECTURES } from "./gguf.js";

export function modelsDir() {
  return resolve(process.env.RAJ_MODELS_DIR || join(process.cwd(), "models"));
}

export async function ensureModelsDir() {
  const dir = modelsDir();
  await mkdir(dir, { recursive: true });
  return dir;
}

export function systemMemory() {
  return {
    totalBytes: os.totalmem(),
    freeBytes: os.freemem(),
    totalMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeMb: Math.round(os.freemem() / (1024 * 1024)),
    cpus: os.cpus().length,
  };
}

function sanitizeId(value) {
  return String(value || "")
    .split(/[/\\]/)
    .pop()
    .replace(/\.gguf$/i, "")
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .slice(0, 120);
}

export function fileIdFromName(name) {
  return sanitizeId(basename(name));
}

export function safeModelPath(id) {
  const clean = sanitizeId(id);
  if (!clean) throw new Error("Invalid model id");
  const dir = modelsDir();
  const full = join(dir, `${clean}.gguf`);
  if (!full.startsWith(dir)) throw new Error("Invalid model path");
  return full;
}

export async function listModelFiles() {
  const dir = await ensureModelsDir();
  const entries = await readdir(dir);
  return entries.filter((name) => extname(name).toLowerCase() === ".gguf");
}

export async function buildCompatibility(info, { contextSize = 2048 } = {}) {
  const issues = [];
  const warnings = [];
  const mem = systemMemory();

  if (!info.valid) {
    issues.push(info.error || "Invalid GGUF file.");
  } else {
    if (!SUPPORTED_ARCHITECTURES.has(info.architecture)) {
      warnings.push(
        `Architecture "${info.architecture}" is not in the verified list; it may fail to load.`
      );
    }
    if (!info.quantization || info.quantization === "unknown") {
      warnings.push("Quantization could not be detected from metadata.");
    }
  }

  const estimate = info.valid
    ? estimateMemory(info, contextSize)
    : { weights: 0, kvCache: 0, overhead: 0, total: 0 };

  if (info.valid) {
    const availableBytes = Math.max(mem.freeBytes, 0);
    if (estimate.total > availableBytes * 0.95) {
      issues.push(
        `Needs ~${Math.round(estimate.total / (1024 * 1024))} MB RAM but only ${mem.freeMb} MB is free. Close other apps or pick a smaller model.`
      );
    } else if (estimate.total > availableBytes * 0.7) {
      warnings.push(
        `Uses ~${Math.round(estimate.total / (1024 * 1024))} MB of ${mem.freeMb} MB free RAM. The device may swap.`
      );
    }
  }

  return {
    compatible: issues.length === 0,
    issues,
    warnings,
    memory: {
      ...estimate,
      totalMb: Math.round(estimate.total / (1024 * 1024)),
      systemFreeMb: mem.freeMb,
      systemTotalMb: mem.totalMb,
    },
  };
}

export async function inspectModelFile(filePath, { contextSize = 2048 } = {}) {
  const info = await readGgufInfo(filePath);
  const compat = await buildCompatibility(info, { contextSize });
  let fileSize = info.fileSize || 0;
  if (!fileSize) {
    try {
      fileSize = (await stat(filePath)).size;
    } catch {
      /* ignore */
    }
  }
  return {
    id: fileIdFromName(filePath),
    filename: basename(filePath),
    path: filePath,
    fileSize,
    ...info,
    ...compat,
  };
}

export async function listModels({ contextSize = 2048 } = {}) {
  const files = await listModelFiles();
  const models = [];
  for (const name of files) {
    const full = join(modelsDir(), name);
    try {
      models.push(await inspectModelFile(full, { contextSize }));
    } catch (err) {
      models.push({
        id: fileIdFromName(name),
        filename: name,
        fileSize: 0,
        valid: false,
        error: err.message,
        compatible: false,
        issues: [err.message],
        warnings: [],
        memory: { totalMb: 0 },
      });
    }
  }
  return models.sort((a, b) => a.filename.localeCompare(b.filename));
}

export async function findModel(id, options = {}) {
  const path = safeModelPath(id);
  try {
    await stat(path);
  } catch {
    return null;
  }
  return inspectModelFile(path, options);
}

export async function deleteModel(id, { loadedId = null } = {}) {
  if (loadedId && fileIdFromName(loadedId) === fileIdFromName(id)) {
    throw new Error("Unload the model before deleting it.");
  }
  const path = safeModelPath(id);
  await unlink(path);
  return true;
}

export async function availableDiskBytes() {
  try {
    const info = await stat(modelsDir());
    return info.size;
  } catch {
    return null;
  }
}

/**
 * Write a stream of bytes to a model file, validating the GGUF header at the
 * end. Used for imports from the device.
 */
export async function importModelFromStream(stream, { filename, maxBytes = 8 * 1024 * 1024 * 1024 }) {
  await ensureModelsDir();
  const id = sanitizeId(filename || `imported-${Date.now()}`);
  if (!id) throw new Error("A filename is required.");
  const target = join(modelsDir(), `${id}.gguf`);
  const partial = `${target}.part`;

  const handle = await open(partial, "w");
  let written = 0;
  try {
    for await (const chunk of stream) {
      written += chunk.length;
      if (written > maxBytes) throw new Error("File exceeds the 8 GB import limit.");
      await handle.write(chunk);
    }
    await handle.close();

    const info = await readGgufInfo(partial);
    if (!info.valid) {
      await unlink(partial).catch(() => {});
      throw new Error(info.error || "Imported file is not a valid GGUF model.");
    }
    const { rename } = await import("node:fs/promises");
    await rename(partial, target);
    return inspectModelFile(target);
  } catch (err) {
    await handle.close().catch(() => {});
    await unlink(partial).catch(() => {});
    throw err;
  }
}
