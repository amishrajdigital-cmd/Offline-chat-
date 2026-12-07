/**
 * Curated, verified GGUF models that are practical on low-memory Android
 * devices. Sizes are the actual file sizes served by Hugging Face.
 * Downloads are explicit user actions; inference itself runs offline.
 */
export const MODEL_CATALOG = [
  {
    id: "smollm2-135m-instruct-q4_k_m",
    name: "SmolLM2 135M Instruct",
    description: "Tiny instruct model. Best fit for low-memory phones; fast, basic answers.",
    parameters: "135M",
    quantization: "Q4_K_M",
    sizeBytes: 105454432,
    minRamMb: 320,
    license: "Apache-2.0",
    family: "SmolLM2",
    url: "https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/main/SmolLM2-135M-Instruct-Q4_K_M.gguf",
  },
  {
    id: "smollm2-360m-instruct-q4_k_m",
    name: "SmolLM2 360M Instruct",
    description: "Small instruct model with better coherence than 135M, still phone-friendly.",
    parameters: "360M",
    quantization: "Q4_K_M",
    sizeBytes: 270590880,
    minRamMb: 512,
    license: "Apache-2.0",
    family: "SmolLM2",
    url: "https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF/resolve/main/SmolLM2-360M-Instruct-Q4_K_M.gguf",
  },
  {
    id: "qwen2.5-0.5b-instruct-q4_k_m",
    name: "Qwen2.5 0.5B Instruct",
    description: "Compact multilingual instruct model. Good quality for its size.",
    parameters: "0.5B",
    quantization: "Q4_K_M",
    sizeBytes: 397808192,
    minRamMb: 768,
    license: "Apache-2.0",
    family: "Qwen2.5",
    url: "https://huggingface.co/bartowski/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/Qwen2.5-0.5B-Instruct-Q4_K_M.gguf",
  },
  {
    id: "tinyllama-1.1b-chat-q2_k",
    name: "TinyLlama 1.1B Chat",
    description: "Larger 1.1B chat model quantized to Q2_K to fit mid-range devices.",
    parameters: "1.1B",
    quantization: "Q2_K",
    sizeBytes: 483116416,
    minRamMb: 1100,
    license: "Apache-2.0",
    family: "TinyLlama",
    url: "https://huggingface.co/TheBloke/TinyLlama-1.1B-Chat-v1.0-GGUF/resolve/main/tinyllama-1.1b-chat-v1.0.Q2_K.gguf",
  },
  {
    id: "qwen2.5-1.5b-instruct-q2_k",
    name: "Qwen2.5 1.5B Instruct (Q2_K)",
    description: "Highest-quality option here; needs a device with ~2 GB free RAM.",
    parameters: "1.5B",
    quantization: "Q2_K",
    sizeBytes: 676304992,
    minRamMb: 1800,
    license: "Apache-2.0",
    family: "Qwen2.5",
    url: "https://huggingface.co/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/Qwen2.5-1.5B-Instruct-Q2_K.gguf",
  },
];

export const DOWNLOAD_HOST_ALLOWLIST = [
  "huggingface.co",
  "cdn-lfs.huggingface.co",
  "cdn-lfs-us-1.huggingface.co",
  "us.gcp.cdn.hf.co",
  "cas-bridge.xethub.hf.co",
  "hf.co",
  "github.com",
  "objects.githubusercontent.com",
  "raw.githubusercontent.com",
];

export const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024 * 1024;

export function getCatalogEntry(id) {
  return MODEL_CATALOG.find((entry) => entry.id === id) || null;
}

export function isAllowedDownloadUrl(urlString) {
  try {
    const url = new URL(urlString);
    if (url.protocol !== "https:") return false;
    return DOWNLOAD_HOST_ALLOWLIST.some(
      (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
    );
  } catch {
    return false;
  }
}
