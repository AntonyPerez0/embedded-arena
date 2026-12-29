// Drives the built site in Chromium the way a learner would. Each journey is an async function that throws when something is wrong.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { withSite } from "./serve.mjs";

const AxeBuilder = createRequire(import.meta.url)("@axe-core/playwright").default;

/** Fails on any WCAG A or AA problem on the page as it is now. */
async function accessible(page, where) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  assert.deepEqual(violations.map((v) => `${where}: ${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`), []);
}

const journeys = {
  async "the home page opens, and the theme choice survives a reload"(page, url) {
    await page.goto(`${url}/`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await accessible(page, "home, dark");
    await page.getByRole("button", { name: "Switch to light theme" }).first().click();
    await page.reload();
    await page.getByRole("heading", { level: 1 }).waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
    await accessible(page, "home, light");
  },
  async "an unknown address says so"(page, url) {
    await page.goto(`${url}/no-such-page/`);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
  },
};

const only = process.argv[2];
const run = Object.entries(journeys).filter(([name]) => !only || name.includes(only));
let passed = 0;
await withSite(async (url, browser) => {
  for (const [name, journey] of run) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const problems = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    try {
      await journey(page, url);
      assert.deepEqual(problems, [], "the page logged errors");
      passed++;
      console.log(`ok    ${name}`);
    } catch (error) {
      console.log(`FAIL  ${name}\n${error.stack}`);
    }
    await context.close();
  }
});
console.log(`${passed} journeys passed, ${run.length - passed} failed`);
process.exit(passed === run.length && passed > 0 ? 0 : 1);
