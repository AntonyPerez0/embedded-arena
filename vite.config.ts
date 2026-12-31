import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { parse } from "yaml";
import type { Plugin } from "vite";
import { addresses, searchFiles } from "./scripts/addresses.mjs";
import { licenseFiles } from "./scripts/licenses.mjs";

/** The course files in content/ become modules that hold their data. */
const yaml: Plugin = {
  name: "yaml",
  transform: (text, id) => (id.endsWith(".yaml") ? { code: `export default ${JSON.stringify(parse(text))}`, map: null, moduleType: "js" } : null),
};

/** Publishes the licenses that are not in public/licenses/. */
const licenses: Plugin = {
  name: "licenses",
  apply: "build",
  generateBundle() {
    for (const [fileName, source] of Object.entries(licenseFiles())) this.emitFile({ type: "asset", fileName, source });
  },
};

/** Publishes sitemap.xml and robots.txt. */
const SEARCH = searchFiles();
const search: Plugin = {
  name: "search",
  apply: "build",
  generateBundle() {
    for (const [fileName, source] of Object.entries(SEARCH)) this.emitFile({ type: "asset", fileName, source });
  },
};

/** Copies of index.html, so that a host of plain files answers for every address: a page's own with success, any other with "not found". */
const COPIES = new Set(["404.html", ...addresses().map((path) => `${path}index.html`)]);
const copies: Plugin = {
  name: "copies",
  apply: "build",
  writeBundle({ dir }) {
    const page = readFileSync(join(dir!, "index.html"));
    for (const path of COPIES) {
      mkdirSync(dirname(join(dir!, path)), { recursive: true });
      writeFileSync(join(dir!, path), page);
    }
  },
};

/** Writes the service worker (src/sw.js) with the files of this build, each with the hash of what is in it. */
const offline: Plugin = {
  name: "offline",
  apply: "build",
  writeBundle({ dir }) {
    const lists: Record<"FIRST" | "LATER", Record<string, string>> = { FIRST: {}, LATER: {} };
    for (const entry of readdirSync(dir!, { recursive: true, withFileTypes: true })) {
      const file = join(entry.parentPath, entry.name);
      const path = relative(dir!, file).split(sep).join("/");
      if (!entry.isFile() || path.startsWith("toolchain/") || path === "sw.js" || path in SEARCH || COPIES.has(path)) continue;
      const isLater = path.startsWith("bench/") || path.startsWith("licenses/") || /^assets\/scene-[^/]+\.js$/.test(path);
      lists[isLater ? "LATER" : "FIRST"][path] = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12);
    }
    writeFileSync(join(dir!, "sw.js"), `const FIRST = ${JSON.stringify(lists.FIRST)};\nconst LATER = ${JSON.stringify(lists.LATER)};\n${readFileSync("src/sw.js", "utf8")}`);
  },
};

export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  plugins: [react(), yaml, licenses, search, copies, offline],
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
  test: {
    projects: [
      // Fast and pure: circuit, physics, content and state logic. The factory plants bugs in src/ and runs this one.
      { test: { name: "unit", include: ["test/unit/**/*.test.ts"] } },
      // Compiles real firmware and runs it on the emulated board.
      { test: { name: "firmware", include: ["test/firmware/**/*.test.ts"], testTimeout: 120_000, hookTimeout: 120_000 } },
    ],
  },
});
