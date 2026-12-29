// Puts the vendored toolchain where the site serves it: public/toolchain/, with a manifest of hashes for cache busting.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";

const from = new URL("../vendor/toolchain/", import.meta.url);
const to = new URL("../public/toolchain/", import.meta.url);
mkdirSync(to, { recursive: true });
const manifest = {};
for (const name of ["llvm.wasm.gz", "sdk.tar.gz"]) {
  // Served as .bin: many hosts add "Content-Encoding: gzip" to .gz files, and the browser would then unpack them twice.
  const served = name.replace(/\.gz$/, ".bin");
  copyFileSync(new URL(name, from), new URL(served, to));
  manifest[served] = { hash: createHash("sha256").update(readFileSync(new URL(name, from))).digest("hex").slice(0, 16), bytes: statSync(new URL(name, from)).size };
}
writeFileSync(new URL("manifest.json", to), JSON.stringify(manifest, null, 2) + "\n");
