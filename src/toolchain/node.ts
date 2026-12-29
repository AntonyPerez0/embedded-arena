// Opens the vendored toolchain in Node, for the tests and the content check.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { openToolchain, type Toolchain } from "./build.ts";

const vendored = (name: string) => gunzipSync(readFileSync(new URL(`../../vendor/toolchain/${name}`, import.meta.url)));

export function loadToolchain(): Toolchain {
  return openToolchain(new WebAssembly.Module(vendored("llvm.wasm.gz")), vendored("sdk.tar.gz"));
}
