// Starts the built site for a script, and stops it afterwards. Chromium and Playwright are installed on the machine, not in this project.
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { preview } from "vite";

const require = createRequire(import.meta.url);
export const { chromium, devices } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");

export async function withSite(use) {
  if (!existsSync(new URL("../dist/index.html", import.meta.url))) throw new Error("run `npm run build` first");
  const server = await preview({ preview: { port: 0, host: "127.0.0.1" }, logLevel: "error" });
  // SwiftShader draws WebGL on a machine without a GPU. It is slow, so never judge frame rate here.
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    return await use(server.resolvedUrls.local[0].replace(/\/$/, ""), browser);
  } finally {
    await browser.close();
    await new Promise((done) => server.httpServer.close(done));
  }
}
