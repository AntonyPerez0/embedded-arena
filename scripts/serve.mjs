// Starts the built site for a script, and stops it afterwards. Chromium and Playwright are installed on the machine, not in this project.
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { preview } from "vite";

const require = createRequire(import.meta.url);
export const { chromium, devices } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");

/** Serves the built site. `close` takes it off the network, also for the connections that are still open. */
export async function serve() {
  if (!existsSync(new URL("../dist/index.html", import.meta.url))) throw new Error("run `npm run build` first");
  const { httpServer, resolvedUrls } = await preview({ preview: { port: 0, host: "127.0.0.1" }, logLevel: "error" });
  return {
    url: resolvedUrls.local[0].replace(/\/$/, ""),
    close: () => new Promise((done) => {
      httpServer.close(done);
      httpServer.closeAllConnections();
    }),
  };
}

export async function withSite(use) {
  const site = await serve();
  // SwiftShader draws WebGL on a machine without a GPU. It is slow, so never judge frame rate here.
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    return await use(site.url, browser);
  } finally {
    await browser.close();
    await site.close();
  }
}
