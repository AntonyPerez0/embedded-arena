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

/** Opens the Bench and waits until its 3D view stands. */
async function openBench(page, url) {
  await page.goto(`${url}/bench/`);
  await page.waitForFunction(() => window.bench && !document.querySelector('[aria-busy="true"]'));
}

/** Fills in the form of the connections panel and sends it with the Enter key. */
async function connect(page, part, detail, ...holes) {
  const panel = page.getByRole("region", { name: "Parts and connections" });
  await panel.getByRole("combobox", { name: "Part" }).selectOption({ label: part });
  if (detail) await panel.getByRole("combobox", { name: part === "Resistor" ? "Value" : "Colour" }).selectOption({ label: detail });
  const fields = panel.getByRole("textbox");
  for (const [i, hole] of holes.entries()) await fields.nth(i).fill(hole);
  await (holes.length ? fields.first() : panel.getByRole("button", { name: "Put on the mat" })).press("Enter");
}

/** What a pointer does in the 3D view. The software renderer is slow, so the window is small. */
async function hand(page, url) {
  await page.setViewportSize({ width: 1040, height: 660 });
  await openBench(page, url);
  const at = (name) => page.evaluate((name) => window.bench.locate(name), name);
  const settle = () => page.evaluate(() => window.bench.settle());
  const drag = async (from, to) => {
    const [a, b] = [await at(from), typeof to === "string" ? await at(to) : to];
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.move(b.x, b.y);
    await page.mouse.up();
    await settle();
  };
  /** The middle between two holes, which is where the middle of a part goes. */
  const between = async (a, b) => {
    const [p, q] = [await at(a), await at(b)];
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  };
  const where = (name, text) => page.getByRole("row", { name: new RegExp(name) }).getByText(text, { exact: true }).waitFor();
  return { at, settle, drag, between, where };
}

const reading = (page, led, pattern) => page.waitForFunction(
  ([led, source]) => new RegExp(source).test(document.querySelector(`[data-led="${led}"]`)?.textContent ?? ""), [led, pattern.source], { timeout: 60_000 });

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
  async "bench panel: wire an LED with the keyboard, run the blink and see it lit"(page, url) {
    await page.goto(`${url}/`);
    await page.getByRole("link", { name: "Bench" }).click();
    await page.waitForFunction(() => window.bench && !document.querySelector('[aria-busy="true"]'));
    await connect(page, "Resistor", "330 Ω", "e25", "e29");
    await connect(page, "LED", "Red", "d29", "d30");
    await connect(page, "Jumper wire", "Yellow", "GP15", "a25");
    await connect(page, "Jumper wire", "Black", "a30", "a99");
    await page.getByRole("alert").getByText('There is no hole "a99"').waitFor();
    await connect(page, "Jumper wire", "Black", "a30", "GND");
    await reading(page, "led1", /^Dark$/);
    await accessible(page, "bench, dark");

    // The size is there before anything is downloaded.
    await page.getByRole("button", { name: /^Download the compiler \(\d+\.\d MB\) and run$/ }).click();
    await page.getByRole("progressbar", { name: "Compiler download" }).waitFor();
    await reading(page, "led1", /^Lit clearly, 4\.\d mA$/);
    await reading(page, "led1", /^Dark$/);
    await reading(page, "led1", /^Lit clearly/);
    await page.getByLabel("Serial output").getByText("off").waitFor();
    await page.getByRole("button", { name: "Read out the LEDs" }).click();
    await page.getByRole("status").getByText("Red LED led1:").waitFor({ state: "attached" });
    await page.getByRole("button", { name: "Stop" }).click();
    await reading(page, "led1", /^Dark$/);

    // Layout, program and compiler are still there after a reload.
    await page.reload();
    await page.getByRole("button", { name: "Run", exact: true }).waitFor();
    await page.getByRole("rowheader", { name: "Red LED led1" }).waitFor();
    assert.equal(await page.getByRole("row").count(), 5);
    await page.getByRole("button", { name: "Remove 330 Ω resistor r1" }).press("Enter");
    await page.getByRole("rowheader", { name: /resistor/ }).waitFor({ state: "detached" });
  },
  async "bench editor: a mistake is shown at its line, and the console goes both ways"(page, url) {
    await openBench(page, url);
    await page.getByRole("button", { name: "Switch to light theme" }).first().click();
    const type = async (text) => {
      await page.getByRole("textbox", { name: "Program" }).click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.insertText(text);
    };
    await type("int main(void) {\n    return x;\n}\n");
    await page.getByRole("button", { name: /and run$/ }).click();
    const messages = page.getByRole("list", { name: "Compiler messages" });
    await messages.getByText("use of undeclared identifier 'x'").waitFor({ timeout: 60_000 });
    await page.getByText("The program has 1 error.").waitFor();
    await page.locator(".cm-lint-marker-error").waitFor();
    await accessible(page, "bench, light");
    await messages.getByRole("button", { name: "Line 2" }).click();
    assert.match(await page.locator(".cm-activeLine").textContent(), /return x;/);

    await type('#include <iostream>\n#include "pico/stdlib.h"\nint main() {\n    stdio_init_all();\n    puts("ready");\n    while (true) {\n        int c = getchar();\n        putchar(c == \'a\' ? \'Z\' : c);\n    }\n}\n');
    await page.getByLabel("Language").selectOption({ label: "C++" });
    await page.getByRole("button", { name: "Run", exact: true }).click();
    const output = page.getByLabel("Serial output");
    await output.getByText("ready").waitFor({ timeout: 60_000 });
    await page.getByLabel("Text to send to the Pico").fill("banana");
    await page.getByRole("button", { name: "Send" }).click();
    await output.getByText("bZnZnZ").waitFor();
    await page.getByRole("button", { name: "Reset" }).click();
    await page.waitForFunction(() => document.querySelector(".console").textContent.trim() === "ready");
  },
  async "bench 3D: wire an LED with the pointer"(page, url) {
    const { settle, drag, between, where } = await hand(page, url);
    await connect(page, "Resistor", "330 Ω");
    await settle();
    await drag("r1", await between("e25", "e29"));
    await where("resistor r1", "e25 to e29");
    await connect(page, "LED", "Green");
    await settle();
    await drag("led1", await between("d29", "d30"));
    await where("LED led1", "long leg in d29, short leg in d30");
    // Row 5 on the far side is the 3.3 V pin and row 18 is ground, so the LED lights without any program.
    for (const [id, color, from, to] of [["wire1", "Red", "j5", "a25"], ["wire2", "Black", "a30", "a18"]]) {
      await connect(page, "Jumper wire", color);
      await settle();
      await drag(`${id}.0`, from);
      await drag(`${id}.1`, to);
      await where(`wire ${id}`, `${from} to ${to}`);
    }
    await reading(page, "led1", /^Lit clearly, 3\.\d mA$/);
  },
  async "bench 3D: press a button, take a part off, and draw nothing when nothing moves"(page, url) {
    const { at, settle } = await hand(page, url);
    await connect(page, "Resistor", "330 Ω", "e25", "e29");
    await connect(page, "LED", "Green", "d29", "d30");
    await connect(page, "Button", null, "e30");
    await connect(page, "Jumper wire", "Red", "3V3", "a25");
    await connect(page, "Jumper wire", "Black", "j32", "i18");
    await settle();
    await page.evaluate(() => window.bench.camera([-2, 170, 24], [-2, 8, 0]));
    await reading(page, "led1", /^Dark$/);
    const button = await at("button1");
    await page.mouse.move(button.x, button.y);
    await page.mouse.down();
    await reading(page, "led1", /^Lit clearly/);
    await page.mouse.up();
    await reading(page, "led1", /^Dark$/);

    const led = await at("led1");
    await page.mouse.click(led.x, led.y);
    await page.getByRole("button", { name: "Remove Del" }).waitFor();
    await page.keyboard.press("Delete");
    await page.getByRole("rowheader", { name: /LED led1/ }).waitFor({ state: "detached" });

    await settle();
    const frames = () => page.evaluate(() => document.querySelector("canvas").dataset.frames);
    const before = await frames();
    await page.waitForTimeout(1500);
    assert.equal(await frames(), before);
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
