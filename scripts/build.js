import { cp, mkdir, rm, readdir, stat } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(root, "dist");

async function copyDir(src, dest) {
  await mkdir(dest, { recursive: true });
  for (const entry of await readdir(src)) {
    const from = join(src, entry);
    const to = join(dest, entry);
    const info = await stat(from);
    if (info.isDirectory()) await copyDir(from, to);
    else await cp(from, to);
  }
}

async function main() {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await cp(join(root, "index.html"), join(dist, "index.html"));
  await copyDir(join(root, "src"), join(dist, "src"));
  await copyDir(join(root, "public"), dist);
  console.log("Build complete: dist/ ready for production.");
}

main().catch((err) => {
  console.error("Build failed:", err);
  process.exit(1);
});
