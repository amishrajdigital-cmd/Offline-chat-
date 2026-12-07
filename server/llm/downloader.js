import { createWriteStream } from "node:fs";
import { rename, unlink, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { modelsDir, ensureModelsDir, fileIdFromName, inspectModelFile } from "./models.js";
import { isAllowedDownloadUrl, MAX_DOWNLOAD_BYTES } from "./catalog.js";

let current = null;

export function getDownloadState() {
  if (!current) return null;
  const { received, total, startedAt } = current;
  const elapsed = Math.max((Date.now() - startedAt) / 1000, 0.001);
  return {
    id: current.id,
    filename: current.filename,
    status: current.status,
    received,
    total,
    percent: total ? Math.min(100, Math.round((received / total) * 1000) / 10) : null,
    bytesPerSecond: Math.round(received / elapsed),
    error: current.error || null,
  };
}

export function cancelDownload() {
  if (!current || current.status !== "downloading") return false;
  current.controller.abort();
  return true;
}

export async function startDownload({ id, url, filename }) {
  if (current && current.status === "downloading") {
    throw new Error("Another download is already in progress.");
  }
  if (!isAllowedDownloadUrl(url)) {
    throw new Error(
      "Download URL is not allowed. Use HTTPS URLs from Hugging Face or GitHub."
    );
  }

  const safeId = fileIdFromName(filename || id || `model-${Date.now()}`);
  await ensureModelsDir();
  const target = join(modelsDir(), `${safeId}.gguf`);
  const partial = `${target}.part`;
  const controller = new AbortController();

  current = {
    id: safeId,
    filename: `${safeId}.gguf`,
    status: "downloading",
    received: 0,
    total: 0,
    startedAt: Date.now(),
    controller,
    error: null,
  };

  // Kick off the transfer and return immediately; the UI polls progress.
  runDownload({ url, target, partial, controller }).catch((err) => {
    if (current) {
      current.status = "error";
      current.error = err?.message || "Download failed";
    }
  });

  return getDownloadState();
}

async function runDownload({ url, target, partial, controller }) {
  const response = await fetch(url, {
    signal: controller.signal,
    redirect: "follow",
    headers: { "User-Agent": "RAJ-AI/0.2 (+local-model-download)" },
  });

  if (!response.ok || !response.body) {
    throw new Error(`Download failed with HTTP ${response.status}.`);
  }

  const declared = Number(response.headers.get("content-length")) || 0;
  if (declared > MAX_DOWNLOAD_BYTES) {
    throw new Error("Model file exceeds the 8 GB limit.");
  }
  if (current) current.total = declared;

  let received = 0;
  const source = Readable.fromWeb(response.body);
  source.on("data", (chunk) => {
    received += chunk.length;
    if (current) current.received = received;
    if (received > MAX_DOWNLOAD_BYTES) controller.abort();
  });

  try {
    await pipeline(source, createWriteStream(partial), { signal: controller.signal });
  } catch (err) {
    await unlink(partial).catch(() => {});
    throw controller.signal.aborted ? new Error("Download cancelled.") : err;
  }

  const info = await inspectModelFile(partial);
  if (!info.valid) {
    await unlink(partial).catch(() => {});
    throw new Error(info.error || "Downloaded file is not a valid GGUF model.");
  }

  await rename(partial, target);
  const size = (await stat(target)).size;
  if (current) {
    current.received = size;
    current.total = size;
    current.status = "complete";
  }
}

export async function clearDownloadState() {
  if (current && current.status !== "downloading") current = null;
}
