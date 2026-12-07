import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { modelsDir } from "./models.js";

const CONFIG_NAME = ".raj-local.json";

export const DEFAULT_LOCAL_CONFIG = {
  modelId: null,
  contextSize: 2048,
  threads: 2,
  autoLoad: false,
};

export function configPath() {
  return join(modelsDir(), CONFIG_NAME);
}

export async function readLocalConfig() {
  try {
    const raw = await readFile(configPath(), "utf8");
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_LOCAL_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_LOCAL_CONFIG };
  }
}

export async function writeLocalConfig(patch) {
  const current = await readLocalConfig();
  const next = { ...current, ...patch };
  await mkdir(modelsDir(), { recursive: true });
  await writeFile(configPath(), JSON.stringify(next, null, 2), "utf8");
  return next;
}
