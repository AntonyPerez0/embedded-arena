// Fetches the compiler once, keeps it in the browser's cache, and opens it.
import { openToolchain, type Toolchain } from "../toolchain/build.ts";

const FOLDER = `${import.meta.env.BASE_URL}toolchain/`;
const CACHE = "embedded-arena-compiler";
const FILES = ["llvm.wasm.bin", "sdk.tar.bin"];
type Manifest = Record<string, { hash: string; bytes: number }>;

let manifest: Promise<Manifest> | undefined;
const address = async (name: string) => `${FOLDER}${name}?v=${(await readManifest())[name].hash}`;

/** Which files there are, from the network, or from the cache when there is no network. */
function readManifest(): Promise<Manifest> {
  return (manifest ??= (async () => {
    const url = `${FOLDER}manifest.json`;
    const cache = await caches.open(CACHE);
    let response = await fetch(url).catch(() => undefined);
    if (response?.ok) await cache.put(url, response.clone());
    else response = await cache.match(url);
    if (!response) throw new Error("The compiler could not be reached.");
    return (await response.json()) as Manifest;
  })().catch((error: unknown) => {
    manifest = undefined;
    throw error;
  }));
}

/** How large the download is, and whether it was made before. */
export async function describeCompiler(): Promise<{ bytes: number; cached: boolean }> {
  const files = await readManifest();
  const cache = await caches.open(CACHE);
  const hits = await Promise.all(FILES.map(async (name) => cache.match(await address(name))));
  return { bytes: FILES.reduce((sum, name) => sum + files[name].bytes, 0), cached: hits.every(Boolean) };
}

/** Open the compiler, after downloading what the cache does not have. */
export async function loadCompiler(onProgress: (loaded: number, total: number) => void): Promise<Toolchain> {
  const files = await readManifest();
  const cache = await caches.open(CACHE);
  const total = FILES.reduce((sum, name) => sum + files[name].bytes, 0);
  const loaded = new Map<string, number>();
  const open = async (name: string): Promise<Response> => {
    const url = await address(name);
    const kept = await cache.match(url);
    if (kept) {
      loaded.set(name, files[name].bytes);
      return kept;
    }
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`The server answered ${response.status} for ${name}.`);
    const count = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, stream) {
        loaded.set(name, (loaded.get(name) ?? 0) + chunk.length);
        onProgress([...loaded.values()].reduce((a, b) => a + b, 0), total);
        stream.enqueue(chunk);
      },
    });
    const bytes = await new Response(response.body.pipeThrough(count)).arrayBuffer();
    if (bytes.byteLength !== files[name].bytes) throw new Error(`${name} arrived incomplete.`);
    // A browser that is out of space can still use what it has just downloaded.
    await cache.put(url, new Response(bytes)).catch(() => {});
    return new Response(bytes);
  };
  const [llvm, sdk] = await Promise.all(FILES.map(open));
  const unpacked = (response: Response) => response.body!.pipeThrough(new DecompressionStream("gzip"));
  const toolchain = openToolchain(
    await WebAssembly.compileStreaming(new Response(unpacked(llvm), { headers: { "Content-Type": "application/wasm" } })),
    new Uint8Array(await new Response(unpacked(sdk)).arrayBuffer()),
  );
  const current = new Set(await Promise.all([...FILES.map(address), `${FOLDER}manifest.json`]));
  for (const { url } of await cache.keys()) if (!current.has(url.slice(new URL(url).origin.length))) await cache.delete(url);
  return toolchain;
}
