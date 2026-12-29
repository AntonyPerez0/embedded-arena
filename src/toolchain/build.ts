// Compiles C and C++ to a real Cortex-M0+ firmware image with Clang and LLD 22, which run here as WebAssembly.
// It needs nothing from the DOM, so the same code runs in a web worker, in Node and in the tests.
import { ConsoleStdout, Directory, File, OpenFile, PreopenDirectory, WASI, type Inode } from "@bjorn3/browser_wasi_shim";
import { flashImage } from "./elf.ts";
import { readTar } from "./tar.ts";

/** Where the Pico's flash starts. */
export const FLASH = 0x10000000;

export type Toolchain = {
  llvm: WebAssembly.Module;
  /** The SDK's files (headers, libraries, linker script), as a folder that every run can read. */
  sdk: Map<string, Inode>;
  defines: string[];
  wraps: string[];
};

export type Build = {
  ok: boolean;
  /** What the compiler and linker printed, warnings included. */
  messages: string;
  /** The linked program with its debug information. Empty when the build failed. */
  elf: Uint8Array;
  /** The bytes to put in flash at 0x10000000. Empty when the build failed. */
  image: Uint8Array;
};

export type ToolRun = { code: number; stdout: string; stderr: string; files: Map<string, Uint8Array> };

/** Unpack the two downloads: the LLVM tools as a compiled module, and the SDK as an uncompressed tar. */
export function openToolchain(llvm: WebAssembly.Module, sdkTar: Uint8Array): Toolchain {
  const root = new Map<string, Inode>();
  const files = readTar(sdkTar);
  for (const [path, bytes] of files) {
    const parts = path.split("/");
    const name = parts.pop()!;
    let folder = root;
    for (const part of parts) {
      let next = folder.get(part);
      if (!(next instanceof Directory)) folder.set(part, (next = new Directory(new Map())));
      folder = (next as Directory).contents;
    }
    folder.set(name, new File(bytes, { readonly: true }));
  }
  const flags = JSON.parse(new TextDecoder().decode(files.get("flags.json"))) as { defines: string[]; wraps: string[] };
  return { llvm, sdk: root, ...flags };
}

/**
 * Run one LLVM tool in a folder that holds `input`: clang, ld.lld, llvm-objdump, llvm-size, llvm-nm, llvm-readelf or llvm-symbolizer.
 * The SDK is at /sdk. `files` in the result is that folder afterwards.
 */
export function runTool(tc: Toolchain, args: string[], input: Map<string, Uint8Array>): ToolRun {
  const folder = new Map<string, Inode>([["sdk", new Directory(tc.sdk)], ["tmp", new Directory(new Map())]]);
  for (const [name, bytes] of input) folder.set(name, new File(bytes));
  const out = { stdout: "", stderr: "" };
  const sink = (key: "stdout" | "stderr") => {
    const decoder = new TextDecoder();
    return new ConsoleStdout((bytes) => void (out[key] += decoder.decode(bytes, { stream: true })));
  };
  const wasi = new WASI(
    args,
    ["PWD=/", "TMPDIR=/tmp"],
    [new OpenFile(new File([])), sink("stdout"), sink("stderr"), new PreopenDirectory("/", folder)],
    { debug: false },
  );
  const instance = new WebAssembly.Instance(tc.llvm, { wasi_snapshot_preview1: wasi.wasiImport });
  let code: number;
  try {
    code = wasi.start(instance as Parameters<WASI["start"]>[0]);
  } catch (error) {
    code = 134;
    out.stderr += `${args[0]} crashed: ${String(error)}\n`;
  }
  const files = new Map<string, Uint8Array>();
  for (const [name, node] of folder) if (node instanceof File) files.set(name, node.data);
  return { code, ...out, files };
}

const COMMON = [
  "--target=thumbv6m-none-eabi", "-mcpu=cortex-m0plus", "-mfloat-abi=soft", "-nostdinc",
  // The debugger's own reader (src/debugger/dwarf.ts) knows this version.
  "-gdwarf-4", "-Wall", "-Wextra", "-ffunction-sections", "-fdata-sections", "-fno-color-diagnostics",
];
const C = ["-xc", "-std=gnu17"];
const CPP = ["-xc++", "-std=gnu++20", "-fno-exceptions", "-fno-rtti", "-fno-threadsafe-statics", "-isystem", "/sdk/include-c++"];
const HEADERS = ["-isystem", "/sdk/include-clang", "-isystem", "/sdk/include-c", "-isystem", "/sdk/include"];

/** A text file of the SDK, such as "include/hardware/regs/uart.h". */
export function readSdk(tc: Toolchain, path: string): string {
  let node: Inode | undefined = new Directory(tc.sdk);
  for (const part of path.split("/")) node = node instanceof Directory ? node.contents.get(part) : undefined;
  if (!(node instanceof File)) throw new Error(`the SDK has no ${path}`);
  return new TextDecoder().decode(node.data);
}

/**
 * Compile and link a program. `sources` maps file names to text; .c and .cpp files are compiled, and headers are there to include.
 * For the debugger the code is not optimized, so that every line, function and variable of the source is still there to look at.
 */
export function buildFirmware(tc: Toolchain, sources: Record<string, string>, { debug = false } = {}): Build {
  const encoder = new TextEncoder();
  const files = new Map(Object.entries(sources).map(([name, text]) => [name, encoder.encode(text)]));
  const units = Object.keys(sources).filter((name) => /\.(c|cpp)$/.test(name));
  const failed = (messages: string): Build => ({ ok: false, messages, elf: new Uint8Array(), image: new Uint8Array() });
  let messages = "";
  const objects = new Map<string, Uint8Array>();
  for (const unit of units) {
    const language = unit.endsWith(".cpp") ? CPP : C;
    const run = runTool(tc, ["clang", ...COMMON, debug ? "-O0" : "-Og", ...language, ...HEADERS, ...tc.defines.map((d) => `-D${d}`), "-I/", "-c", unit, "-o", `${unit}.o`], files);
    messages += run.stderr;
    const object = run.files.get(`${unit}.o`);
    if (run.code !== 0 || !object) return failed(messages);
    objects.set(`${unit}.o`, object);
  }
  const lib = (name: string) => `/sdk/lib/${name}`;
  const link = runTool(tc, [
    "ld.lld", "-T", lib("memmap.ld"), "-z", "max-page-size=4096", "--gc-sections", ...tc.wraps, ...objects.keys(),
    lib("crt0.o"), lib("boot2.o"),
    // The board's start-up functions are found through a linker section, not by name, so all of the archive is needed.
    "--whole-archive", lib("libpico.a"), "--no-whole-archive",
    "--start-group", ...["libstdc++_nano.a", "libsupc++_nano.a", "libc_nano.a", "libm.a", "libnosys.a", "libgcc.a"].map(lib), "--end-group",
    "-o", "firmware.elf",
  ], objects);
  messages += link.stderr;
  const elf = link.files.get("firmware.elf");
  if (link.code !== 0 || !elf) return failed(messages);
  return { ok: true, messages, elf, image: flashImage(elf, FLASH) };
}
