// Drives the built site in Chromium the way a learner would. Each journey is an async function that throws when something is wrong.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { parse } from "yaml";
import { CONTACT_EMAIL, REPO_URL, SITE_URL } from "../src/lib/page-titles.js";
import { AGREEMENT_KEY, TERMS_VERSION } from "../src/state/agreement.ts";
import { serve, withSite } from "./serve.mjs";

const AxeBuilder = createRequire(import.meta.url)("@axe-core/playwright").default;

/** Fails on any WCAG A or AA problem on the page as it is now. */
async function accessible(page, where) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  assert.deepEqual(violations.map((v) => `${where}: ${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`), []);
}

/** A browser of its own. All its pages wait long enough for the Bench to open in software on a busy machine. */
async function newContext(browser, options) {
  const context = await browser.newContext(options);
  context.setDefaultTimeout(90_000);
  return context;
}

/** Opens the Bench and waits until its 3D view stands. */
async function openBench(page, url) {
  await page.goto(`${url}/bench/`);
  await page.waitForFunction(() => window.bench && !document.querySelector('[aria-busy="true"]'));
}

/** Takes WebGL away from the pages that this opens from now on. */
const withoutWebGL = (page) => page.addInitScript(() => {
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    return /webgl/.test(kind) ? null : getContext.call(this, kind, ...rest);
  };
});

/** Opens the Bench in a browser without WebGL. Everything has to work there too, and it is much quicker. */
async function openFlat(page, url) {
  await withoutWebGL(page);
  await page.goto(`${url}/bench/`);
  await page.getByText("The 3D view could not open in this browser.").waitFor();
}

/** Fills in the form of the connections panel and sends it with the Enter key. */
async function connect(page, part, detail, ...holes) {
  const panel = page.getByRole("region", { name: "Parts and connections" });
  await panel.getByRole("combobox", { name: "Part" }).selectOption({ label: part });
  if (detail) await panel.getByRole("combobox", { name: /^(Value|Colour|Type)$/ }).selectOption({ label: detail });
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

/** Opens one of the tabs below the 3D view. */
const tool = (page, name) => page.getByRole("tab", { name }).click();

/** The mean colour of the page, as red, green and blue, in a square of 7 pixels around each spot. */
async function colorsAt(page, spots) {
  const shot = (await page.screenshot()).toString("base64");
  return page.evaluate(async ({ shot, spots }) => {
    const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
    const g = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
    g.drawImage(picture, 0, 0);
    return Object.fromEntries(Object.entries(spots).map(([name, { x, y }]) => {
      const { data } = g.getImageData(Math.round(x) - 3, Math.round(y) - 3, 7, 7);
      return [name, [0, 1, 2].map((c) => Math.round(data.filter((_, i) => i % 4 === c).reduce((sum, v) => sum + v, 0) / 49))];
    }));
  }, { shot, spots });
}

/** Touches a point with an instrument's lead, from the keyboard. */
async function touch(page, label, point) {
  await page.getByRole("textbox", { name: label }).fill(point);
  await page.getByRole("textbox", { name: label }).press("Enter");
}

/** Waits until the text of an element fits a pattern. */
async function shows(page, selector, pattern) {
  try {
    await page.waitForFunction(([selector, source]) => new RegExp(source).test(document.querySelector(selector)?.textContent ?? ""), [selector, pattern.source]);
  } catch {
    throw new Error(`${selector} says "${await page.locator(selector).first().textContent({ timeout: 1000 }).catch(() => "nothing")}", not ${pattern}`);
  }
}

/** Puts a program in the editor and runs it. */
async function runProgram(page, text) {
  await page.getByRole("textbox", { name: "Program" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
  await page.getByRole("button", { name: /run$/i }).click();
}

/** Puts the solution's program, as the page shows it, in the editor. */
async function takeSolution(page) {
  await page.getByRole("button", { name: "Show the solution" }).click();
  const text = await page.getByRole("region", { name: "Solution" }).locator("pre").textContent();
  await page.getByRole("textbox", { name: "Program" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

const reading = (page, led, pattern) => page.waitForFunction(
  ([led, source]) => new RegExp(source).test(document.querySelector(`[data-led="${led}"]`)?.textContent ?? ""), [led, pattern.source], { timeout: 60_000 });

/** Opens a page from the main navigation. */
const goTo = (page, name) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).click();

/** One address for each kind of page. */
const KINDS = ["", "learn/", "learn/closed-loop/", "learn/priority-inversion/", "learn/spi-modes/", "projects/", "projects/hub-watchdog/", "deathmatch/", "sprint/", "office/", "office/sheet-lookup/", "office/excel-pivot/", "career/", "profile/", "bench/", "terms/", "nowhere/"];
const isNarrow = async (page, where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360), `${where} is wider than the phone`);

/** Progress in which everything on the lists is done, as the store saves it. */
async function seed(page, { steps = [], office = [] }) {
  const all = Object.fromEntries(readdirSync(new URL("../content", import.meta.url), { recursive: true }).filter((name) => /^(projects\/)?\d.*\.yaml$/.test(name)).flatMap((name) => {
    const { steps, milestones } = parse(readFileSync(new URL(`../content/${name}`, import.meta.url), "utf8"));
    return steps ? steps.map(({ id, challenges }) => [id, challenges.map((challenge) => `${id}/${challenge.id}`)]) : milestones.map(({ id }) => [id, [`${id}/build`]]);
  }));
  const learn = Object.fromEntries(steps.flatMap((id) => all[id]).map((key) => [key, { done: true, hints: 0 }]));
  await page.addInitScript((saved) => localStorage.getItem("embedded-arena-v1") ?? localStorage.setItem("embedded-arena-v1", saved), JSON.stringify({ version: 1, learn, office: { done: office, sheets: {} } }));
}

/** Presses Check and waits for what it says. */
async function check(page, pattern) {
  await page.getByRole("button", { name: /(^Check$|and check$)/ }).click();
  await page.getByRole("status", { name: "Result of the check" }).getByText(pattern).waitFor({ timeout: 90_000 });
}

/** The journeys start with the terms accepted, but for those that are named "agreement". */
const ACCEPTED = { version: TERMS_VERSION, date: "2026-12-30T01:02:03.456Z" };

/** A learner who was not asked yet. `started` lists what the page gave its worker to compile, run or judge since it was opened. */
async function newVisitor(page) {
  await page.addInitScript(() => {
    const { postMessage } = Worker.prototype;
    window.started = [];
    Worker.prototype.postMessage = function (request, ...rest) {
      if (["run", "check", "export"].includes(request.type)) window.started.push(request.type);
      return postMessage.call(this, request, ...rest);
    };
  });
  const dialog = page.getByRole("dialog", { name: "Before you run code" });
  return { dialog, started: () => page.evaluate(() => window.started), agree: dialog.getByRole("button", { name: "I agree" }), notNow: dialog.getByRole("button", { name: "Not now" }) };
}

/** Waits until the heading of the terms on privacy stands just below the sticky header. */
const atPrivacy = (page) => page.waitForFunction(() => {
  const top = document.getElementById("privacy")?.getBoundingClientRect().top;
  return top >= document.querySelector(".topbar").getBoundingClientRect().bottom && top < 200;
});

/** Waits until the service worker is at work and has kept a file for each pattern. */
async function keepsFiles(page, patterns) {
  // Not with waitForFunction: it takes the promise of an async function for a yes.
  for (const end = Date.now() + 60_000; ; await page.waitForTimeout(250)) {
    const { state, kept } = await page.evaluate(async () => {
      const active = (await navigator.serviceWorker.getRegistration())?.active;
      if (!active) return { state: "missing", kept: [] };
      const root = new URL("./", active.scriptURL).href;
      return { state: active.state, kept: (await (await caches.open("embedded-arena-site")).keys()).map(({ url }) => url.replace(root, "").replace(/\?.*/, "")) };
    });
    const missing = patterns.filter((pattern) => !kept.some((path) => pattern.test(path)));
    if (state === "activated" && missing.length === 0) return;
    assert.ok(Date.now() < end, `the service worker is ${state}, and has not kept ${missing.join(", ")}`);
  }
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
  // The server of these tests answers every address with the site. GitHub Pages only does it for the files that exist.
  async "addresses: every page that the site links to is a file of its own"(page, url) {
    const dist = new URL("../dist/", import.meta.url);
    const read = (name) => readFileSync(new URL(name, dist), "utf8");
    const linked = new Set();
    for (const path of ["", "learn/", "projects/", "office/", "career/"]) {
      await page.goto(`${url}/${path}`);
      await page.locator("main h1").waitFor();
      for (const href of await page.locator("a[href]").evaluateAll((all) => all.map((a) => a.href.replace(/[?#].*/, "")))) if (href.startsWith(`${url}/`) && href.endsWith("/")) linked.add(href.slice(url.length + 1));
    }
    assert.ok(linked.size > 150, `only ${linked.size} links were found`);
    for (const path of [...linked, ...KINDS.filter((kind) => kind !== "nowhere/")]) assert.equal(read(`${path}index.html`), read("index.html"), path);
    assert.equal(read("404.html"), read("index.html"));
    // Search engines hear of the same pages, at the site's own domain.
    const listed = [...read("sitemap.xml").matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, address]) => address);
    for (const path of ["", ...linked]) assert.ok(listed.includes(`${SITE_URL}/${path}`), `the sitemap lacks /${path}`);
    for (const address of listed) assert.equal(read(`${address.slice(SITE_URL.length + 1)}index.html`), read("index.html"), address);
    assert.match(read("robots.txt"), new RegExp(`^Sitemap: ${SITE_URL}/sitemap\\.xml$`, "m"));
    // The copies and the files for search engines are not part of what the first visit downloads.
    assert.doesNotMatch(read("sw.js").split("\n", 2).join(), /\/index\.html"|"404\.html"|"sitemap\.xml"|"robots\.txt"/);
  },
  async "home: it leads to every part of the site, and needs little code"(page, url) {
    const code = [];
    const note = (response) => response.request().resourceType() === "script" && code.push(response.body());
    page.on("response", note);
    await page.goto(`${url}/`, { waitUntil: "networkidle" });
    page.off("response", note);
    const bytes = (await Promise.all(code)).reduce((sum, body) => sum + gzipSync(body).length, 0);
    assert.ok(bytes > 50_000 && bytes < 250_000, `the first page loads ${bytes} bytes of compressed JavaScript`);
    for (const name of ["Learn", "Bench", "Projects", "Deathmatch", "Sprint", "Office", "Career", "Profile"]) {
      await page.goto(`${url}/`);
      await page.locator("main").getByRole("link").filter({ has: page.getByRole("heading", { level: 3, name, exact: true }) }).click();
      await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
    }
  },
  async "phone: every kind of page fits 360 pixels"(page, url) {
    await page.setViewportSize({ width: 360, height: 740 });
    await withoutWebGL(page);
    for (const path of KINDS) {
      await page.goto(`${url}/${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      await isNarrow(page, `/${path}`);
    }
    await page.goto(`${url}/bench/`);
    for (const name of ["Multimeter", "Oscilloscope", "Logic analyzer", "Bench supply"]) {
      await tool(page, name);
      await isNarrow(page, name);
    }
  },
  // In two halves, so that they can run side by side.
  ...Object.fromEntries(["first", "second"].map((name, half) => [`axe: every kind of page in both themes, on a desk and on a phone (${name} half)`, async (page, url) => {
    // The theme changes on the open page, and axe must not measure colours that are still fading.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await withoutWebGL(page);
    for (const path of KINDS.filter((_, i) => i % 2 === half)) {
      await page.goto(`${url}/${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
      for (const width of [1440, 360]) {
        await page.setViewportSize({ width, height: 900 });
        for (const colorScheme of ["dark", "light"]) {
          await page.emulateMedia({ colorScheme });
          // Until the new size and colours are painted, axe can compare a text in one theme with a background in the other.
          await page.evaluate(async () => {
            for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
            await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
          });
          await accessible(page, `/${path}, ${colorScheme}, ${width} px`);
        }
      }
    }
  }])),
  async "career: evidence, a pasted ad, resume lines and an interview question, on a phone"(page, url) {
    await page.setViewportSize({ width: 360, height: 740 });
    // All of the module on testing but one step, and everything that the word "safety" and one project need.
    await seed(page, { steps: ["good-tests", "fake-time", "hardware-in-the-loop", "logger-commands", "logger-read", "logger-ring", "logger-stats", "closed-loop"], office: ["word-headings", "word-contents", "word-changes"] });
    await page.goto(`${url}/career/`);
    const row = page.getByRole("row", { name: /^Microsoft Office applications/ });
    await row.getByText("1 of 4 finished").waitFor();
    await row.getByRole("link", { name: "Word" }).waitFor();
    assert.equal(await page.getByRole("table").getByRole("row").count(), 5);
    await page.getByRole("row", { name: /^Embedded software and hardware/ }).getByRole("link", { name: "Your first circuit" }).waitFor();

    const resume = page.getByRole("region", { name: "Lines for your resume" });
    assert.equal(await resume.getByRole("listitem").count(), 2);
    await resume.getByText(/^Built a data logger in C on an emulated RP2040/).waitFor();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await resume.getByRole("button", { name: "Copy the lines" }).click();
    await resume.getByText("Copied.").waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^- Built a data logger[^\n]+\n- Revised a requirements document[^\n]+$/);

    await page.getByLabel("Paste the text of an ad.").fill("- Technical writing\n- Unit testing in C\n- Embedded Linux\n- Free coffee and a friendly team");
    await page.getByText("4 requirements recognized: 1 done, 2 covered but not finished, 1 not taught here.").waitFor();
    await page.getByRole("region", { name: "Done", exact: true }).getByText("Technical writing", { exact: true }).waitFor();
    const open = page.getByRole("region", { name: "Covered, not finished yet" });
    await open.getByRole("listitem").filter({ hasText: "Unit testing in C" }).getByRole("link", { name: "Testing firmware" }).waitFor();
    await page.getByRole("region", { name: "Not taught here" }).getByText("Embedded Linux", { exact: true }).first().waitFor();
    await page.getByText("Lines in which nothing was recognized (1)").click();
    await page.getByText("Free coffee and a friendly team").last().waitFor();
    await isNarrow(page, "career");
    await accessible(page, "career, dark");

    const interview = page.getByRole("region", { name: "Interview practice" });
    await interview.getByRole("button", { name: "Show what a good answer has in it" }).press("Enter");
    for (const box of await interview.getByRole("checkbox").all()) await box.check();
    await interview.getByText("You had all 5 points.").waitFor();
    await interview.getByRole("button", { name: "Next question" }).press("Enter");
    await interview.getByText("Question 2 of 11").waitFor();
    assert.match(await page.evaluate(() => document.activeElement.textContent), /^A board that worked yesterday/);

    // The ad is still there after a reload, and its links lead on.
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    await page.getByText("4 requirements recognized").waitFor();
    await accessible(page, "career, light");
    await open.getByRole("link", { name: "Testing firmware" }).click();
    await page.getByRole("heading", { level: 1, name: "Assertions" }).waitFor();
  },
  async "profile: progress goes into a file, and another browser goes on from it"(page, url) {
    await seed(page, { steps: ["closed-loop"], office: ["sheet-if"] });
    // The theme changes on the open page, and axe must not measure colours that are still fading.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${url}/profile/`);
    await page.getByText("1 of 128 steps done").waitFor();
    await accessible(page, "profile, dark");
    await page.getByRole("combobox", { name: "Theme" }).selectOption({ label: "Light" });
    await page.getByRole("combobox", { name: "Text size" }).selectOption({ label: "Largest" });
    assert.equal(await page.evaluate(() => `${document.documentElement.dataset.theme} ${document.documentElement.style.getPropertyValue("--scale")}`), "light 1.4");
    await accessible(page, "profile, light");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export progress" }).click()]);
    assert.match(download.suggestedFilename(), /^embedded-arena-\d{4}-\d\d-\d\d\.json$/);
    const buffer = readFileSync(await download.path());

    const context = await newContext(page.context().browser(), { viewport: { width: 360, height: 740 }, colorScheme: "dark" });
    const other = await context.newPage();
    await other.goto(`${url}/profile/`);
    await other.getByText("0 of 128 steps done").waitFor();
    const input = other.getByLabel("Import a file");
    await input.setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await other.getByRole("alert").getByText("notes.json is not a progress file of this site. Nothing was changed.").waitFor();
    const file = { name: "mine.json", mimeType: "application/json", buffer };
    await input.setInputFiles(file);
    const offer = other.getByRole("group", { name: "Replace the progress in this browser?" });
    await offer.getByText("1 step done, 0 milestones done, 0 drills seen, 0 sprints finished, 1 task done").waitFor();
    await accessible(other, "profile, an import");
    await offer.getByRole("button", { name: "Cancel" }).click();
    await other.getByText("Nothing was changed.").waitFor();
    await other.getByText("0 of 128 steps done").waitFor();
    await input.setInputFiles(file);
    await offer.getByRole("button", { name: "Replace" }).click();
    await other.getByText("1 of 128 steps done").waitFor();
    assert.equal(await other.locator("html").getAttribute("data-theme"), "light");
    await isNarrow(other, "profile with the largest text");
    await other.reload();
    await other.getByText("1 of 128 steps done").waitFor();
    await context.close();
  },
  async "offline: the site, the compiler and the 3D view open again without a server"(page, _, problems) {
    const site = await serve();
    try {
      // The Bench is the first page here, so it asks for files before there is a service worker. The 3D view's code is asked for just
      // before the worker is registered, and arrives when the worker has long been at work.
      await page.addInitScript(() => {
        const { register } = ServiceWorkerContainer.prototype;
        const asked = new Promise((done) => (window.letWorkerStart = done));
        ServiceWorkerContainer.prototype.register = async function (...rest) {
          await asked;
          return register.apply(this, rest);
        };
      });
      await page.route("**/assets/scene-*.js", async (route) => {
        await page.evaluate(() => window.letWorkerStart());
        await page.waitForFunction(() => navigator.serviceWorker.controller);
        await page.waitForTimeout(500);
        await route.continue();
      });
      await openBench(page, site.url);
      await page.getByRole("button", { name: /and run$/ }).click();
      await page.getByText("Running in real time.").or(page.getByText(/of real speed/)).waitFor({ timeout: 90_000 });
      await keepsFiles(page, [/^bench\/studio\.hdr$/, /^bench\/wood_diff\.jpg$/, /^index\.html$/, /^assets\/scene-/]);
    } finally {
      await site.close();
    }
    await assert.rejects(fetch(site.url));
    await openBench(page, site.url);
    // The question before the first run works offline too.
    await page.evaluate((key) => localStorage.removeItem(key), AGREEMENT_KEY);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "I agree" }).click();
    await page.getByLabel("Serial output").getByText("off").first().waitFor({ timeout: 90_000 });

    // Pages that were never opened, by their links and by their addresses.
    for (const name of ["Learn", "Projects", "Deathmatch", "Sprint", "Office", "Career", "Profile"]) {
      await goTo(page, name);
      await page.getByRole("heading", { level: 1, name }).waitFor();
    }
    await page.goto(`${site.url}/terms/#privacy`);
    await atPrivacy(page);
    await page.goto(`${site.url}/office/excel-lookups/`);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download test-log.xlsx" }).click()]);
    assert.ok(readFileSync(await download.path()).equals(readFileSync(new URL("../public/office/test-log.xlsx", import.meta.url))));
    await page.goto(`${site.url}/`);
    assert.ok(await page.getByRole("img", { name: /^A breadboard/ }).evaluate((img) => img.decode().then(() => img.naturalWidth > 0)));
    // The browser notes each address that it could not reach, and nothing else may be wrong.
    const others = problems.filter((text) => !/^Failed to load resource: net::ERR_CONNECTION_REFUSED/.test(text));
    problems.splice(0, problems.length, ...others);
  },
  async "phone: look at the Bench, tap a part and a button, and wire from the panel"(desk, url, problems) {
    const context = await newContext(desk.context().browser(), { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, colorScheme: "dark" });
    const page = await context.newPage();
    page.on("pageerror", (e) => problems.push(e.message));
    await openBench(page, url);
    const panel = page.getByRole("region", { name: "Parts and connections" });
    const add = async (part, detail, ...holes) => {
      await panel.getByRole("combobox", { name: "Part" }).selectOption({ label: part });
      if (detail) await panel.getByRole("combobox", { name: /^(Value|Colour)$/ }).selectOption({ label: detail });
      for (const [i, hole] of holes.entries()) await panel.getByRole("textbox").nth(i).fill(hole);
      await panel.getByRole("button", { name: "Add" }).tap();
    };
    // 3.3 V through the button, the resistor and the LED to ground.
    await add("Button", null, "e40");
    await add("Resistor", "330 Ω", "b42", "b46");
    await add("LED", "Red", "c46", "c47");
    await add("Jumper wire", "Red", "3V3", "a40");
    await add("Jumper wire", "Black", "e47", "GND");
    await reading(page, "led1", /^Dark$/);
    await isNarrow(page, "the bench with parts");
    await accessible(page, "bench on a phone");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => window.bench.settle());
    const at = (name) => page.evaluate((name) => window.bench.locate(name), name);
    const led = await at("led1");
    await page.touchscreen.tap(led.x, led.y);
    await page.getByRole("group", { name: "3D view of the bench" }).getByRole("strong").getByText("red LED led1").waitFor();
    // A finger that rests on the button lights the LED.
    const button = await at("button1");
    const session = await context.newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [button] });
    await reading(page, "led1", /^Lit/);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await reading(page, "led1", /^Dark$/);
    await context.close();
  },
  async "learn: a wrong wiring is rejected with a reason, a hint helps, and the finished step is remembered"(page, url) {
    await openFlat(page, url);
    await page.getByRole("link", { name: "Learn" }).first().click();
    await page.getByRole("heading", { level: 1, name: "Learn" }).waitFor();
    await accessible(page, "learn, dark");
    await page.getByRole("link", { name: "Start: A loop for the current" }).click();
    await page.getByRole("heading", { level: 1, name: "A loop for the current" }).waitFor();
    await check(page, "Nothing else is connected to the short leg of the red LED, in hole d30.");
    await page.getByRole("button", { name: "Challenge 2" }).click();
    await check(page, /The red LED is in backwards\./);
    await accessible(page, "step with a rejected wiring");

    await page.getByRole("button", { name: "Show a hint (1 of 2)" }).click();
    await page.getByRole("list", { name: "Hints" }).getByText("Look at which row holds the long leg.").waitFor();
    assert.equal(await page.getByRole("list", { name: "Hints" }).getByRole("listitem").count(), 1);
    await page.getByRole("button", { name: "Show the solution" }).click();
    await page.getByRole("region", { name: "Solution" }).getByText("Red LED, long leg in d29, short leg in d30").waitFor();
    await page.getByRole("button", { name: "Remove red LED led1" }).press("Enter");
    await connect(page, "LED", "Red", "d29", "d30");
    await check(page, /^Passed\./);

    await page.getByRole("button", { name: "Challenge 1", exact: false }).first().click();
    await connect(page, "Jumper wire", "Red", "3V3", "a25");
    await connect(page, "Jumper wire", "Black", "a30", "GND");
    await check(page, /^Passed\./);
    await page.getByText("Done", { exact: true }).waitFor();

    // The work, the hint and the tick are still there after a reload.
    await page.reload();
    await page.getByText("Done", { exact: true }).waitFor();
    await page.getByRole("rowheader", { name: "Red wire wire1" }).waitFor();
    await page.getByRole("button", { name: /Challenge 2/ }).click();
    await page.getByRole("list", { name: "Hints" }).getByRole("listitem").waitFor();
    await page.getByRole("link", { name: "Learn" }).first().click();
    await page.getByText("1 of 128 steps done.").waitFor();
  },
  async "learn: write a program, have it judged, and do it on a phone in the light theme"(page, url) {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return /webgl/.test(kind) ? null : getContext.call(this, kind, ...rest);
      };
    });
    await page.goto(`${url}/learn/first-program/`);
    await page.getByRole("heading", { level: 1, name: "Your first program" }).waitFor();
    await check(page, /No current flows through the red LED\./);
    await page.getByRole("textbox", { name: "Program" }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText('#include "pico/stdlib.h"\nint main(void) {\n    gpio_init(15);\n    gpio_set_dir(15, GPIO_OUT);\n    gpio_put(15, 1);\n    while (true) {}\n}\n');
    await check(page, /^Passed\./);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360), "the page is wider than the phone");
    await accessible(page, "step on a phone, light");
    await page.goto(`${url}/learn/`);
    await page.getByText("1 of 128 steps done.").waitFor();
    await accessible(page, "learn, light");
    await page.goto(`${url}/learn/no-such-step/`);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
  },
  async "learn: a C++ step is compiled as C++, and passes"(page, url) {
    await openFlat(page, url);
    await page.goto(`${url}/learn/references/`);
    await check(page, /^Not yet\. The program printed "average 0"\./);
    await takeSolution(page);
    await check(page, /^Passed\./);
  },
  async "learn: priority inversion shows on the scope, and a mutex takes it away"(page, url) {
    await openFlat(page, url);
    await page.goto(`${url}/learn/priority-inversion/`);
    await tool(page, "Oscilloscope");
    await page.getByLabel("Time per division").selectOption({ label: "10 ms" });
    await page.getByLabel("Mode").selectOption({ label: "Normal" });
    await page.getByRole("button", { name: /^Run$/ }).click();
    await shows(page, "[data-trigger]", /^Triggered$/);
    await shows(page, '[data-channel="2"]', /peak to peak/);
    await accessible(page, "priority inversion on the scope");
    await check(page, /^Not yet\. GP2 was high for 4\d\.\d ms at one time\./);
    await takeSolution(page);
    await check(page, /^Passed\./);
  },
  async "offline: a Bench that was never opened says that its 3D view needs a connection"(page, _, problems) {
    const site = await serve();
    try {
      await page.goto(`${site.url}/`);
      await keepsFiles(page, [/^index\.html$/]);
    } finally {
      await site.close();
    }
    await page.goto(`${site.url}/bench/`);
    await page.getByText("The 3D view did not load. It needs one visit with a connection").waitFor();
    assert.equal(await page.getByText("could not open in this browser").count(), 0);
    // The browser logs each file that it could not get.
    problems.splice(0, problems.length, ...problems.filter((text) => !text.includes("Failed to load resource")));
  },
  async "projects: a milestone goes on from the learner's own work, and its firmware is saved for a real Pico"(page, url) {
    await openFlat(page, url);
    await page.getByRole("link", { name: "Projects" }).first().click();
    await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
    await page.getByText(/USB-to-serial adapter on GP0\/GP1\. Nobody has tested such a file on a real board/).waitFor();
    assert.equal(await page.locator("main h2").count(), 5);
    await accessible(page, "projects, dark");
    await page.getByRole("link", { name: "Start: A light at a random time" }).click();
    await page.getByText("Milestone 1 of 4").waitFor();
    await check(page, "There is no red LED on the bench. Add one.");
    await connect(page, "Resistor", "330 Ω", "e45", "e49");
    await connect(page, "LED", "Red", "d49", "d50");
    await connect(page, "Jumper wire", "Purple", "GP15", "a45");
    await connect(page, "Jumper wire", "Black", "a50", "GND");
    await takeSolution(page);
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.insertText("// my own line\n");
    await check(page, /^Passed\./);
    await page.getByText("Done", { exact: true }).waitFor();
    await accessible(page, "milestone");

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download UF2" }).click()]);
    assert.equal(download.suggestedFilename(), "reaction-light.uf2");
    const file = readFileSync(await download.path());
    assert.equal(file.length % 512, 0);
    assert.deepEqual([0, 4, 12, 28, 508].map((at) => file.readUInt32LE(at)), [0x0a324655, 0x9e5d5157, 0x10000000, 0xe48bff56, 0x0ab16f30]);
    assert.equal(file.readUInt32LE(24), file.length / 512);
    await page.getByText(/Saved reaction-light\.uf2\. Hold BOOTSEL.*USB-to-serial adapter on GP0\/GP1.*Nobody has tested/).waitFor();
    assert.match(await page.getByRole("button", { name: "Download UF2" }).getAttribute("title"), /USB-to-serial adapter on GP0\/GP1.*Nobody has tested/);

    await page.getByRole("link", { name: "Next milestone" }).click();
    await page.getByRole("heading", { level: 1, name: "Measure the reaction" }).waitFor();
    await page.getByRole("rowheader", { name: "Purple wire wire1" }).waitFor();
    await page.locator(".cm-line").getByText("// my own line").waitFor();
    // Another milestone, without the one before it, starts from the model solution.
    await page.goto(`${url}/projects/motor-pid/`);
    await page.getByRole("rowheader", { name: /motor1/ }).waitFor();
    await page.getByRole("link", { name: "Projects" }).first().click();
    await page.getByRole("link", { name: "Continue: Measure the reaction" }).waitFor();
    await page.goto(`${url}/learn/release/`);
    await page.getByText(/USB-to-serial adapter for 3\.3 V/).waitFor();
    await page.getByText(/Nobody has tested a UF2 file from this site on a real board/).waitFor();
    await page.goto(`${url}/projects/no-such-milestone/`);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
  },
  async "bench panel: wire an LED with the keyboard, run the blink and see it lit"(page, url) {
    await page.goto(`${url}/`);
    await goTo(page, "Bench");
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
    await page.getByRole("button", { name: "Read everything out" }).click();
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
  async "bench 3D: a probe leans away from the LED beside its hole"(page, url) {
    const { at, settle } = await hand(page, url);
    await connect(page, "LED", "Red", "c30", "c31");
    await tool(page, "Multimeter");
    await touch(page, "Red probe", "d30");
    await touch(page, "Black probe", "d31");
    await settle();
    // From above, 20 mm up the probe, where its guard is wider than the LED.
    await page.evaluate(() => window.bench.camera([-4, 300, 8], [-4, 0, 7.9], 20));
    const [from, to, led] = [await at("a30"), await at("a40"), await at("led1")];
    const mm = 25.4 / (to.x - from.x);
    for (const lead of ["meter.red", "meter.black"]) {
      const probe = await at(lead);
      const apart = Math.hypot(probe.x - led.x, probe.y - led.y) * mm;
      assert.ok(apart > 7, `${lead} stands ${apart.toFixed(1)} mm from the middle of the LED`);
    }
  },
  async "bench 3D: the lens makes the mat soft, and nothing that lies on it"(page, url) {
    const { at } = await hand(page, url);
    const loose = (id, x, part) => ({ id, at: { x, z: 148.6, turn: 1 }, ...part });
    // One can see the mat through each of these. They lie across the white line that is printed on it.
    await page.evaluate((parts) => window.bench.board({ parts, wires: [], leads: {}, meter: "off", supply: { volts: 5, amps: 0.5, on: false }, room: { lux: 300, celsius: 21 } }), [
      loose("glass", 14, { kind: "diode", model: "1N4148" }),
      loose("burnt", 0, { kind: "diode", model: "1N4148", broken: "Destroyed for a picture." }),
      loose("led", -14, { kind: "led", color: "green" }),
    ]);
    await page.addStyleTag({ content: ".bench-hint { visibility: hidden; }" });
    await page.evaluate(() => window.bench.settle());
    // The same view twice. Only the distance that is in focus differs: first that of the parts, then one right before the camera.
    const [from, to] = [[0, 62, 57], [0, 2, 145]];
    const near = from.map((v, i) => v + (to[i] - v) * 0.3);
    const shots = [];
    for (const focus of [to, near]) {
      await page.evaluate(([from, focus]) => window.bench.camera(from, focus, 10), [from, focus]);
      shots.push((await page.locator("canvas").first().screenshot()).toString("base64"));
    }
    const box = await page.locator("canvas").first().boundingBox();
    const spots = {};
    for (const id of ["glass", "burnt", "led"]) spots[id] = await at(id);
    /** The largest change of a colour inside each part, how many pixels that is, and how much of the whole picture changed. */
    const { inside, changed } = await page.evaluate(async ({ shots, spots, box }) => {
      const [a, b] = await Promise.all(shots.map(async (shot) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
        const g = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
        g.drawImage(picture, 0, 0);
        return g.getImageData(0, 0, picture.width, picture.height);
      }));
      const change = (i) => Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[i + c] - b.data[i + c])));
      // Each part has a colour that nothing around it has.
      const isPart = { glass: (r, g, b) => r > b + 45, burnt: (r, g, b) => r + g + b < 150, led: (r, g, b) => g > Math.max(r, b) + 50 };
      const inside = Object.fromEntries(Object.entries(spots).map(([id, spot]) => {
        const [x, y] = [Math.round(spot.x - box.x), Math.round(spot.y - box.y)];
        const part = (x, y) => isPart[id](...a.data.subarray(4 * (y * a.width + x), 4 * (y * a.width + x) + 3));
        const changes = [];
        for (let dy = -42; dy <= 42; dy++) {
          for (let dx = -42; dx <= 42; dx++) {
            const [px, py] = [x + dx, y + dy];
            if (part(px, py) && part(px - 1, py) && part(px + 1, py) && part(px, py - 1) && part(px, py + 1)) changes.push(change(4 * (py * a.width + px)));
          }
        }
        return [id, { pixels: changes.length, most: Math.max(...changes) }];
      }));
      let changed = 0;
      for (let i = 0; i < a.data.length; i += 4) if (change(i) > 6) changed++;
      return { inside, changed: changed / (a.width * a.height) };
    }, { shots, spots, box });
    assert.ok(changed > 0.003, `only ${(changed * 100).toFixed(2)} % of the picture got softer, so the mat does not`);
    for (const [id, { pixels, most }] of Object.entries(inside)) {
      assert.ok(pixels > 20, `only ${pixels} pixels of ${id} are in the picture`);
      assert.ok(most <= 5, `${id} got softer with the mat: a colour changed by ${most} of 255`);
    }
  },
  async "bench 3D: clips throw soft grey shadows on the board, and the scope's grid can be seen"(page, url) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openBench(page, url);
    await page.addStyleTag({ content: ".bench-hint { visibility: hidden; }" });
    // All at once, so that the cables have little time to swing before they are brought to rest.
    await page.evaluate(async () => {
      await window.bench.board({
        parts: [{ id: "r1", kind: "resistor", ohms: 330, at: ["e25", "e29"] }, { id: "led1", kind: "led", color: "red", at: ["d29", "d30"] }],
        wires: [], leads: { "scope.1": "c25", "scope.ground": "c30", "supply.plus": "a25", "supply.minus": "a30" }, meter: "off", supply: { volts: 5, amps: 0.5, on: false }, room: { lux: 300, celsius: 21 },
      });
      await window.bench.settle();
    });
    await page.evaluate(() => window.bench.camera([55, 60, 100], [10, 8, 0], 28));
    const at = (name) => page.evaluate((name) => window.bench.locate(name), name);
    const [a25, a30, front, back] = [await at("a25"), await at("a30"), await at("bottom+25"), await at("bottom-25")];
    // Along the bare white strip between the rail and the row numbers, right under the clips.
    const strip = {};
    for (let row = -5; row <= 8; row += 0.5) {
      const point = (c) => back[c] + 1.6 * (back[c] - front[c]) + (row / 5) * (a30[c] - a25[c]);
      strip[row] = { x: point("x"), y: point("y") };
    }
    const colors = Object.entries(await colorsAt(page, strip)).sort(([a], [b]) => a - b);
    const said = colors.map(([row, color]) => `${row}: ${color}`).join("; ");
    for (const [i, [row, color]] of colors.entries()) {
      // The white plastic itself is up to 12 levels warmer in red than in blue, where nothing covers it.
      assert.ok(Math.max(...color) - Math.min(...color) <= 16, `the board under the clips has a colour cast at ${row}: ${said}`);
      if (i > 0) assert.ok(Math.abs(color[1] - colors[i - 1][1][1]) <= 18, `a shadow has a sharp edge at ${row}: ${said}`);
    }
    const greens = colors.map(([, color]) => color[1]);
    assert.ok(Math.max(...greens) - Math.min(...greens) >= 12, `the clips throw no shadow: ${said}`);

    // From close by and from the other side: between the holes at the feet of the clips, where the soft occlusion is strongest.
    await page.evaluate(() => window.bench.camera([-40, 70, 60], [4, 8, 10], 10));
    const feet = {};
    for (const [from, to] of [["b29", "c30"], ["c29", "d30"]]) {
      const [p, q] = [await at(from), await at(to)];
      feet[from] = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    }
    for (const [spot, color] of Object.entries(await colorsAt(page, feet))) {
      assert.ok(Math.min(...color) > 150, `something covers the board at ${spot}: rgb(${color})`);
      // 15 for warm white plastic, and 22 when only the cool light of the sky is dimmed.
      assert.ok(Math.max(...color) - Math.min(...color) <= 18, `the board at the foot of a clip is brown at ${spot}: rgb(${color})`);
    }

    await page.evaluate(() => window.bench.camera([60, 190, 330], [20, 30, -40], 42));
    const shot = (await page.locator("canvas").first().screenshot()).toString("base64");
    /** How bright each pixel is on a line across the scope's screen, between two grid lines, and on a line down it. */
    const lines = await page.evaluate(async (shot) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
      const g = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
      g.drawImage(picture, 0, 0);
      // From the middle of the picture, in parts of its height, which is what the camera's angle covers.
      const bright = (x, y, wide, high) => {
        const { data } = g.getImageData(Math.round(picture.width / 2 + x * picture.height), Math.round((0.5 + y) * picture.height), Math.round(wide * picture.height) || 1, Math.round(high * picture.height) || 1);
        return Array.from({ length: data.length / 4 }, (_, i) => Math.max(data[4 * i], data[4 * i + 1], data[4 * i + 2]));
      };
      return { across: bright(-0.59, -0.262, 0.33, 0), down: bright(-0.551, -0.375, 0, 0.25) };
    }, shot);
    for (const [name, { atLeast }] of Object.entries({ across: { atLeast: 8 }, down: { atLeast: 6 } })) {
      const line = lines[name];
      const background = [...line].sort((a, b) => a - b)[Math.floor(line.length / 2)];
      const found = line.filter((v, i) => v >= background + 25 && v >= (line[i - 1] ?? 0) && v > (line[i + 1] ?? 0)).length;
      assert.ok(found >= atLeast, `${found} grid lines stand out from the screen ${name}: ${line}`);
    }
  },
  async "bench 3D: a graphics card that cannot draw into bright pictures shows the bench all the same"(page, url) {
    // Without these extensions the browser refuses to draw into a picture of half floats, as it does on some older phones.
    await page.addInitScript(() => {
      const card = WebGL2RenderingContext.prototype;
      const { getExtension, getSupportedExtensions } = card;
      const isGone = (name) => name.startsWith("EXT_color_buffer");
      card.getExtension = function (name) {
        return isGone(name) ? null : getExtension.call(this, name);
      };
      card.getSupportedExtensions = function () {
        return getSupportedExtensions.call(this).filter((name) => !isGone(name));
      };
    });
    const { at, settle } = await hand(page, url);
    await connect(page, "LED", "Red", "g40", "g41");
    await settle();
    await page.evaluate(() => window.bench.light({ led1: 0.01 }));
    await page.evaluate(() => window.bench.camera([40, 60, 110], [15, 4, 0], 30));
    // Only the canvas of a bench without the lens smooths edges itself.
    assert.equal(await page.evaluate(() => document.querySelector("canvas").getContext("webgl2").getContextAttributes().antialias), true, "the bench did not take the way without the lens");
    const [led, hole] = [await at("led1"), await at("bottom+25")];
    const colors = await colorsAt(page, { led, board: { x: hole.x, y: hole.y + 22 }, mat: { x: hole.x, y: hole.y + 60 } });
    // The colours that the same spots have with the lens. An LED that is off has a red of 146 there.
    for (const [name, wanted] of Object.entries({ led: [195, 120, 116], board: [186, 182, 176], mat: [73, 92, 110] })) {
      assert.ok(colors[name].every((v, i) => Math.abs(v - wanted[i]) <= 25), `${name} is rgb(${colors[name]}), not about rgb(${wanted})`);
    }
  },
  async "bench 3D: the bench comes back by itself, in the same light, after the browser took the graphics card away"(page, url) {
    const { settle } = await hand(page, url);
    await connect(page, "LED", "Red", "g40", "g41");
    await settle();
    const box = await page.locator("canvas").first().boundingBox();
    const spots = {};
    for (let x = 10; x < box.width - 10; x += 20) for (let y = 10; y < box.height - 10; y += 20) spots[`${x}, ${y}`] = { x: box.x + x, y: box.y + y };
    const before = await colorsAt(page, spots);
    await page.evaluate(async () => {
      const canvas = document.querySelector("canvas");
      const card = canvas.getContext("webgl2").getExtension("WEBGL_lose_context");
      const lost = new Promise((done) => canvas.addEventListener("webglcontextlost", done, { once: true }));
      card.loseContext();
      await lost;
      // The browser lets a page have the card back only after the event is over.
      await new Promise((done) => setTimeout(done));
      window.framesBefore = canvas.dataset.frames;
      card.restoreContext();
    });
    // No input from here on: nothing else may be what draws the bench again.
    await page.waitForFunction(() => document.querySelector("canvas").dataset.frames !== window.framesBefore);
    const after = await colorsAt(page, spots);
    const wrong = Object.keys(spots).filter((name) => before[name].some((v, i) => Math.abs(v - after[name][i]) > 4));
    assert.deepEqual(wrong.map((name) => `${name}: rgb(${before[name]}) became rgb(${after[name]})`), []);
  },
  async "bench 3D: touch a hole with a probe, and turn a knob to its stop"(page, url) {
    const { at, settle, drag } = await hand(page, url);
    await connect(page, "Potentiometer 10 kΩ", null, "e40");
    await connect(page, "Jumper wire", "Red", "3V3", "a40");
    await connect(page, "Jumper wire", "Black", "a42", "GND");
    await connect(page, "Jumper wire", "Green", "a41", "a55");
    await tool(page, "Multimeter");
    await page.getByLabel("Dial").selectOption({ label: "Volts, steady (V⎓)" });
    await page.evaluate(() => window.bench.camera([60, 230, 210], [55, 0, 25], 34));
    await settle();
    await drag("meter.black", "top-10");
    await page.waitForFunction(() => /^top-1[01]$|^top-9$/.test([...document.querySelectorAll(".lead-field input")][1].value));
    await touch(page, "Black probe on", "GND");
    await drag("meter.red", "d55");
    await page.waitForFunction(() => [...document.querySelectorAll(".lead-field input")][0].value === "d55");
    await shows(page, "[data-meter]", /^1\.6[45]\d V$/);
    // The wires in front of the knob are in the way of the hand, so look from behind.
    await page.evaluate(() => window.bench.camera([55, 150, -190], [55, 5, -10], 34));
    // The knob stops at the end of its track, however far the hand goes on.
    const knob = await at("pot1.knob");
    await page.mouse.move(knob.x, knob.y);
    await page.mouse.down();
    await page.mouse.move(knob.x + 60, knob.y);
    await page.mouse.move(knob.x + 260, knob.y);
    await page.mouse.up();
    await shows(page, "[data-meter]", /^0\.\d\d\d mV$/);
    await tool(page, "Parts");
    await shows(page, '[data-now="pot1"]', /^At 100 %$/);
  },
  async "bench failure: an LED without a resistor burns out, and a new one works"(page, url) {
    await page.setViewportSize({ width: 1040, height: 660 });
    await openBench(page, url);
    await connect(page, "LED", "Red", "d29", "d30");
    await connect(page, "Jumper wire", "Red", "3V3", "a29");
    await connect(page, "Jumper wire", "Black", "a30", "GND");
    await page.getByText(/The red LED led1 carried \d+ mA, and it is made for 20 mA\. .*burnt out/).waitFor({ timeout: 60_000 });
    await reading(page, "led1", /^Destroyed$/);
    await accessible(page, "bench with a burnt LED");
    // What is broken stays broken after a reload, and the reason with it.
    await page.reload();
    await reading(page, "led1", /^Destroyed$/);
    await page.getByRole("button", { name: "Remove red wire wire1" }).click();
    await connect(page, "Resistor", "330 Ω", "e25", "e29");
    await page.getByRole("button", { name: "Put in a new one" }).first().click();
    await reading(page, "led1", /^Dark$/);
    await connect(page, "Jumper wire", "Red", "3V3", "a25");
    await reading(page, "led1", /^Lit clearly, 4\.\d mA$/);
  },
  async "bench meter: measure a voltage, a resistance and a current with the keyboard, and a short trips the supply"(page, url) {
    await openFlat(page, url);
    await connect(page, "Resistor", "1 kΩ", "e25", "e29");
    await connect(page, "Resistor", "2.2 kΩ", "d29", "d33");
    await connect(page, "Jumper wire", "Red", "3V3", "a25");
    await connect(page, "Jumper wire", "Black", "a33", "GND");
    await tool(page, "Multimeter");
    await page.getByLabel("Dial").selectOption({ label: "Volts, steady (V⎓)" });
    await touch(page, "Red probe on", "r1 second leg");
    await touch(page, "Black probe on", "GND");
    // 3.3 V x 2200 / 3200
    await shows(page, "[data-meter]", /^2\.2[67]\d V$/);
    await accessible(page, "multimeter");
    // Take the supply away, and the two resistors in a row add up.
    await tool(page, "Parts");
    await page.getByRole("button", { name: "Remove red wire wire1" }).click();
    await tool(page, "Multimeter");
    await page.getByLabel("Dial").selectOption({ label: "Resistance (Ω)" });
    await touch(page, "Red probe on", "a25");
    await shows(page, "[data-meter]", /^3\.(19|20)\d kΩ$/);

    // An ohmmeter that is left on a live circuit draws current from it.
    await page.getByLabel("Dial").selectOption({ label: "Off" });
    await tool(page, "Bench supply");
    await touch(page, "Red (+) lead on", "b25");
    await touch(page, "Black (−) lead on", "b33");
    await page.getByRole("button", { name: "Switch output on" }).click();
    await shows(page, "[data-supply]", /^5\.00 V, 0\.002 A, steady voltage/);
    await accessible(page, "bench supply");
    await touch(page, "Red (+) lead on", "c33");
    await shows(page, "[data-supply]", /^0\.\d\d V, 0\.500 A, at its current limit/);
    await page.getByText(/The bench supply is at its current limit of 500 mA/).waitFor();
  },
  async "bench scope: trigger on a pin's square wave, and decode the console with the analyzer"(page, url) {
    await openFlat(page, url);
    await connect(page, "Resistor", "10 kΩ", "e25", "e29");
    await connect(page, "Jumper wire", "Yellow", "GP15", "a25");
    await connect(page, "Jumper wire", "Black", "a29", "GND");
    await runProgram(page, `#include <stdio.h>
#include "pico/stdlib.h"
#include "hardware/pwm.h"
int main(void) {
    stdio_init_all();
    gpio_set_function(15, GPIO_FUNC_PWM);
    uint slice = pwm_gpio_to_slice_num(15);
    pwm_set_clkdiv(slice, 24);
    pwm_set_wrap(slice, 999);
    pwm_set_gpio_level(15, 250);
    pwm_set_enabled(slice, true);
    while (true) { putchar('K'); sleep_ms(3); }
}
`);
    await page.getByText(/^Running /).waitFor({ timeout: 90_000 });
    await tool(page, "Oscilloscope");
    await page.getByRole("group", { name: "Channel 1" }).getByRole("textbox").fill("GP15");
    await page.getByRole("group", { name: "Channel 1" }).getByRole("textbox").press("Enter");
    await page.getByLabel("Time per division").selectOption({ label: "500 µs" });
    await page.getByLabel("Mode").selectOption({ label: "Normal" });
    await shows(page, "[data-trigger]", /^Triggered$/);
    await shows(page, '[data-channel="1"]', /^3\.\d+ V peak to peak, .*, 1 kHz$/);
    await page.getByRole("button", { name: "Cursors" }).click();
    await page.getByRole("slider", { name: "Time 1" }).focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
    await shows(page, "[data-cursors]", /^500 µs apart \(2 kHz\)/);
    // A level that the signal never reaches gives no trigger, and a single shot waits.
    await page.getByLabel("Trigger level").fill("8");
    await shows(page, "[data-trigger]", /^No trigger$/);
    await page.getByLabel("Trigger level").fill("1.5");
    await page.getByLabel("Mode").selectOption({ label: "Single" });
    await shows(page, "[data-trigger]", /^Single shot taken$/);
    await accessible(page, "oscilloscope");

    await tool(page, "Logic analyzer");
    await touch(page, "D0 on", "GP0");
    await page.getByRole("combobox", { name: "Decode" }).selectOption({ label: "UART" });
    await page.getByRole("list", { name: "Decoded" }).getByText("0x4B 'K'").first().waitFor();
    await accessible(page, "logic analyzer");
  },
  async "debugger: stop at a breakpoint, step into, over and out of a function, and look around"(page, url) {
    await openFlat(page, url);
    const lines = ["#include <stdio.h>", '#include "pico/stdlib.h"', "typedef struct { int x; char name[6]; } thing_t;", 'thing_t thing = {5, "left"};', "volatile int total;", "static int square(int n) {", "    int r = n * n;", "    return r;", "}",
      "int main(void) {", "    stdio_init_all();", "    for (int i = 3;; i++) {", "        total = square(i);", "        thing.x = total;", '        printf("%d\\n", total);', "        sleep_ms(20);", "    }", "}"];
    await page.getByRole("textbox", { name: "Program" }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(lines.join("\n"));
    // A breakpoint from the keyboard, on the line of the cursor: up from the end to "total = square(i);".
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowUp");
    await page.keyboard.press("F9");
    await page.getByRole("button", { name: "Debug" }).click();
    const state = page.getByRole("status", { name: "Debugger state" });
    const stopped = async (text, name, line) => {
      await state.getByText(text).waitFor({ timeout: 90_000 });
      await page.getByRole("list", { name: "Call stack" }).getByRole("button", { name: `${name} line ${line}` }).and(page.locator('[aria-current="true"]')).waitFor();
      assert.equal(await page.locator(".cm-here").textContent(), lines[line - 1]);
    };
    const value = (name, pattern) => shows(page, `[data-value="${name}"]`, pattern);
    await stopped("Breakpoint on line 13.", "main", 13);
    await value("i", /^3/);
    await accessible(page, "debugger, variables");

    // The mouse does the same with the buttons as the keys do.
    await page.getByRole("button", { name: "Step into" }).click();
    await stopped("On line 7.", "square", 7);
    await value("n", /^3/);
    await page.keyboard.press("F10");
    await stopped("On line 8.", "square", 8);
    await value("r", /^9/);
    await page.getByRole("button", { name: "Step out" }).click();
    await stopped("On line 13.", "main", 13);
    await page.getByRole("button", { name: "Step over" }).click();
    await stopped("On line 14.", "main", 14);
    await value("total", /^9/);

    // The whole bench stands still.
    const output = page.getByLabel("Serial output");
    assert.equal(await output.textContent(), "");
    await page.getByRole("button", { name: "Watch total, and stop when it changes" }).click();
    await page.getByRole("button", { name: "Remove the breakpoint on line 13" }).click();
    await page.keyboard.press("F5");
    await state.getByText("total changed from 9 to 16, on line 13.").waitFor();
    await output.getByText("9").waitFor();

    const look = async (name) => {
      await page.getByRole("tab", { name, exact: true }).click();
      await accessible(page, `debugger, ${name}`);
    };
    await look("Registers");
    await page.getByRole("row", { name: /^sp 0x20041/ }).waitFor();
    await look("Memory");
    await page.getByLabel("Address", { exact: true }).fill("0x10000000");
    await page.getByRole("button", { name: "Show", exact: true }).click();
    await page.getByRole("rowheader", { name: "0x10000000" }).waitFor();
    await look("Machine code");
    await page.locator(".debug-now").waitFor();
    await page.getByRole("button", { name: "Step one instruction" }).click();
    await state.getByText("One instruction further.").waitFor();
    await look("Peripherals");
    await page.getByRole("combobox", { name: "Peripheral" }).selectOption("UART0");
    await page.getByLabel("Find a register").fill("LCR");
    await page.getByRole("list", { name: "Registers of UART0" }).getByText("UARTLCR_H", { exact: true }).click();
    await page.getByRole("row", { name: /^4 FEN/ }).waitFor();

    await page.getByRole("button", { name: "Continue" }).click();
    await state.getByText("total changed from 16 to 25").waitFor();
    await page.getByRole("button", { name: "Do not watch it" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await output.getByText("36").waitFor();
    await page.getByRole("button", { name: "Pause" }).click();
    await state.getByText("Paused.").waitFor();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await state.waitFor({ state: "detached" });
  },
  async "debugger: a hard fault in the course shows the stacked registers, and the repaired program passes"(page, url) {
    await openFlat(page, url);
    await page.goto(`${url}/learn/hard-fault/`);
    await page.getByRole("heading", { level: 1, name: "When the chip refuses" }).waitFor();
    await page.getByRole("button", { name: "Run", exact: false }).first().click();
    const output = page.getByLabel("Serial output");
    await output.getByText("send 5 bytes").waitFor({ timeout: 90_000 });
    await page.getByLabel("Text to send to the Pico").fill("A1234");
    await page.getByRole("button", { name: "Send" }).click();
    // Without the debugger the fault is told all the same.
    const body = page.locator(".debug-fault");
    await body.getByText(/^The program read from address 0x[0-9a-f]{7}[13579bdf] as 4 bytes at once/).waitFor();
    for (const name of ["r0", "r12", "lr", "pc", "xPSR"]) await body.getByRole("rowheader", { name, exact: true }).waitFor();
    await body.getByRole("button", { name: "line 8" }).waitFor();
    const status = page.locator(".bench-status");
    await status.getByText("The program stopped with a hard fault.").waitFor();
    assert.equal(await status.innerText(), "The program stopped with a hard fault.");
    await accessible(page, "hard fault");
    // Under the debugger the chip halts at the fault, and the line says why.
    await page.getByRole("button", { name: "Debug" }).click();
    await output.getByText("send 5 bytes").waitFor({ timeout: 90_000 });
    await page.getByLabel("Text to send to the Pico").fill("A1234");
    await page.getByRole("button", { name: "Send" }).click();
    await status.getByText("The program stopped with a hard fault.").waitFor();
    assert.equal(await status.innerText(), "The program stopped with a hard fault.");
    await check(page, /^Not yet\. Hard fault\./);
    await page.getByRole("textbox", { name: "Program" }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(`#include <stdio.h>
#include "pico/stdlib.h"
static uint8_t message[5];
int main(void) {
    stdio_init_all();
    puts("send 5 bytes");
    for (int i = 0; i < 5; i++) message[i] = getchar();
    printf("type %c\\n", message[0]);
    printf("number %u\\n", message[1] | message[2] << 8 | message[3] << 16 | (uint)message[4] << 24);
    while (true) {}
}
`);
    await check(page, /^Passed\./);
  },
  async "deathmatch: a phone run from the first answer to no lives, and the review that follows"(page, url) {
    const drills = Object.fromEntries(["register", "race", "scope", "resistor"].map((kind) => [kind, parse(readFileSync(new URL(`../content/drills/${kind}.yaml`, import.meta.url), "utf8")).drills]));
    /** The drill on the page, by its prompt, which stands there without its markup. */
    const plain = (text) => text.replace(/[`*]/g, "").replace(/\s+/g, " ").trim();
    const current = async (kind) => {
      const prompt = plain(await page.locator(".rep-prompt").textContent());
      return drills[kind].filter((drill) => plain(drill.prompt) === prompt);
    };
    const only = async (name) => {
      for (const box of await page.getByRole("checkbox").all()) await box.uncheck();
      await page.getByRole("checkbox", { name }).check();
    };
    const verdict = (name) => page.getByRole("heading", { level: 3, name, exact: true }).waitFor();
    const fits = async (where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360), `${where} is wider than the phone`);

    await page.setViewportSize({ width: 360, height: 740 });
    // A drill fades in, and axe would measure its colours half way.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${url}/`);
    await page.getByRole("button", { name: "Open menu" }).click();
    await goTo(page, "Deathmatch");
    await page.getByRole("heading", { level: 1, name: "Deathmatch" }).waitFor();
    await accessible(page, "deathmatch, dark");
    await fits("the start");
    await page.getByRole("checkbox", { name: "Interview questions" }).focus();
    for (const box of await page.getByRole("checkbox").all()) await box.uncheck();
    assert.ok(await page.getByRole("button", { name: "Start", exact: true }).isDisabled());

    // A right answer, typed: what is no number costs nothing.
    await only("Predict the register value");
    await page.getByRole("button", { name: "Start", exact: true }).press("Enter");
    await page.getByRole("img", { name: "3 lives left" }).waitFor();
    const field = page.getByRole("textbox", { name: /^Your answer/ });
    await field.fill("0xZZ");
    await field.press("Enter");
    await page.getByRole("alert").getByText("That is not a whole number.").waitFor();
    const code = plain(await page.locator(".codeblock").textContent());
    const [register] = (await current("register")).filter((drill) => plain(drill.code) === code);
    await field.fill(String(register.answer));
    await field.press("Enter");
    await verdict("Right");
    assert.equal(await page.locator("[data-streak]").textContent(), "1");
    await accessible(page, "a right answer");
    await fits("a register drill");

    // Three wrong lines end the run.
    await page.getByRole("button", { name: "Leave" }).click();
    await page.getByText("1 of 22 seen").waitFor();
    await only("Spot the race");
    await page.getByRole("button", { name: "Start", exact: true }).click();
    const missed = [];
    for (const left of ["2 lives left", "1 life left", "0 lives left"]) {
      missed.push((await current("race"))[0].id);
      await accessible(page, "a race drill");
      await page.getByRole("button", { name: /^Line 1 / }).click();
      await verdict("Not right");
      await page.getByRole("img", { name: left }).waitFor();
      await page.getByText("With the bug repaired:").waitFor();
      await fits("a race drill");
      await page.getByRole("button", { name: /^(Next drill|See the result)$/ }).press("Enter");
    }
    await page.getByRole("heading", { level: 1, name: "Out of lives" }).waitFor();
    await page.getByText("0 of 3 right. Longest streak in this run: 0.").waitFor();
    await accessible(page, "no lives left");
    await fits("the result");

    // The misses are due at once, also after a reload, and a right answer takes one off the list.
    await page.reload();
    await page.getByText("3 of 13 seen, 3 due").waitFor();
    await page.getByRole("button", { name: "Review only what is due (3)" }).click();
    await page.getByText("Drill 1 of 3").waitFor();
    const [again] = await current("race");
    assert.equal(again.id, missed[0], "the drill that was missed first comes first");
    await page.locator(".bugline").nth(again.code.split("\n").findIndex((line) => line.endsWith("//!"))).click();
    await verdict("Right");
    await page.reload();
    await page.getByText("3 of 13 seen, 2 due").waitFor();

    // The scope and the resistors, in the light theme.
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await accessible(page, "deathmatch, light");
    for (const [kind, name] of [["scope", "Read the scope trace"], ["resistor", "Pick the resistor"]]) {
      await only(name);
      await page.getByRole("button", { name: "Start", exact: true }).click();
      const [drill] = await current(kind);
      const answers = page.getByRole("group", { name: "Answers" }).getByRole("button");
      assert.equal(await answers.count(), 1 + drill.wrong.length);
      if (kind === "scope") {
        const screen = page.getByRole("img", { name: /^Oscilloscope screen/ });
        assert.ok((await screen.getAttribute("aria-label")).includes(drill.scope.alt));
        assert.ok(await screen.evaluate((canvas) => {
          const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
          let lit = 0;
          // The yellow of the trace, #ffd84d. Machines round it differently: on GitHub's most of it is #fed84d.
          for (let i = 0; i < data.length; i += 4) if ([255, 216, 77].every((v, k) => Math.abs(data[i + k] - v) <= 4)) lit++;
          // The arrows at the edges alone are 84, and the shortest trace of any scope drill makes it 806.
          return lit > 500;
        }), "no trace on the screen");
        await answers.getByText(drill.answer, { exact: true }).click();
        await verdict("Right");
      } else {
        await answers.first().click();
        await page.getByRole("heading", { level: 3 }).waitFor();
      }
      await accessible(page, `${name}, light`);
      await fits(name);
      await page.getByRole("button", { name: "Leave" }).click();
    }
  },
  async "sprint: a phone plays three sprints, and what it decides shows in the burndown, the log and the matrix"(page, url) {
    const project = parse(readFileSync(new URL("../content/sprint/project.yaml", import.meta.url), "utf8"));
    const heading = (name) => page.getByRole("heading", { level: 2, name }).waitFor();
    const has = (name) => page.getByRole("heading", { level: 2, name }).isVisible();
    const press = (name, exact = true) => page.getByRole("button", { name, exact }).click();
    const checked = new Set();
    /** Looks at each kind of scene once, for its width and with axe. */
    const look = async (scene) => {
      if (checked.has(scene)) return;
      checked.add(scene);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360), `${scene} is wider than the phone`);
      await accessible(page, scene);
    };
    const goodOf = (options) => options.find(({ good }) => good).text;
    const questions = project.sprints.flatMap(({ stories, moments }) => [...moments, ...stories.flatMap(({ defect }) => defect ?? [])]);
    const met = new Set();

    await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${url}/`);
    await page.getByRole("button", { name: "Open menu" }).click();
    await goTo(page, "Sprint");
    await page.getByRole("heading", { level: 1, name: "Sprint" }).waitFor();
    await look("the start");
    await page.getByRole("button", { name: "Join the team" }).press("Enter");

    for (const [n, sprint] of project.sprints.entries()) {
      if (n === 1) await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      const theme = n === 1 ? ", light" : "";
      await heading("Refine: when is it finished?");
      for (const [i, story] of sprint.stories.entries()) {
        await page.getByText(`Story ${i + 1} of ${sprint.stories.length}`).waitFor();
        // The first criterion of the first sprint is a bad one, and the log has to say so later.
        await press(n === 0 && i === 0 ? story.criteria[0].text : goodOf(story.criteria));
        await page.getByRole("heading", { level: 2, name: n === 0 && i === 0 ? "That has a price" : "A good choice" }).waitFor();
        await look(`refining${theme}`);
      }
      await heading("Estimate: how big is it?");
      for (const [i, story] of sprint.stories.entries()) {
        await page.getByText(`Story ${i + 1} of ${sprint.stories.length}`).waitFor();
        await page.getByRole("group", { name: "Your vote, in points" }).getByRole("button", { name: "2", exact: true }).click();
        await page.getByRole("list", { name: "Votes" }).getByText("Priya").waitFor();
        await page.getByRole("group", { name: "Estimate, in points" }).getByRole("button", { name: String(story.size), exact: true }).click();
        await look(`an estimate${theme}`);
        await press(`Write ${story.size} on the card`);
      }
      await heading("Plan: what fits?");
      if (n === 0) {
        await page.getByText("20 points", { exact: true }).waitFor();
        const boxes = await page.getByRole("checkbox").all();
        assert.ok(await boxes[0].isDisabled(), "what the goal needs is in the plan");
        for (const box of boxes.slice(1)) await box.check();
        await page.getByText("This is more than fits.").waitFor();
        await boxes[3].uncheck();
        await page.getByText("16 of about 20 points.").waitFor();
      }
      await page.getByRole("combobox", { name: "WIP limit" }).selectOption("3");
      await look(`the plan${theme}`);
      await press("Start the sprint");

      while (!(await has("Retrospective: what do we change?"))) {
        if (await has(/^Review: /)) {
          met.add("review");
          await look(`a review${theme}`);
          const { review } = sprint.stories.find((story) => story.review);
          const right = review.code.split("\n").findIndex((line) => line.endsWith("//!"));
          await page.getByRole("button", { name: `Line ${right + 1} ` }).first().click();
          await page.getByText("With the bug repaired:").waitFor();
        } else if (await page.getByRole("group", { name: "What you do" }).isVisible()) {
          met.add((await has(/^A defect: /)) ? "defect" : "moment");
          await look(`a ${[...met].at(-1)}${theme}`);
          const shown = await page.getByRole("group", { name: "What you do" }).getByRole("button").first().textContent();
          await press(goodOf(questions.find(({ options }) => options[0].text === shown).options));
          await heading("A good choice");
        } else {
          const pull = page.getByRole("button", { name: /^Pull / }).first();
          if ((await pull.count()) && (await pull.isEnabled())) await pull.click();
          else {
            const work = page.getByRole("button", { name: /^(Test|Review|Build) it today/ }).last();
            // Pressing the card that is already chosen would let go of it.
            if ((await work.count()) && (await work.getAttribute("aria-pressed")) === "false") await work.click();
            await look(`the board${theme}`);
            const before = await page.getByRole("heading", { level: 2, name: /^Board, day/ }).textContent();
            await page.getByRole("button", { name: /^Finish day/ }).press("Enter");
            await page.waitForFunction((before) => ![...document.querySelectorAll("h2")].some((h) => h.textContent === before), before);
          }
        }
      }
      if (n === 0) {
        // The bad criterion is traced to what it cost, and the state is still there after a reload.
        const followed = page.getByRole("region", { name: "What followed from your decisions in sprint 1" });
        await followed.getByText(`Refining "${sprint.stories[0].title}"`).waitFor();
        const text = await followed.textContent();
        await page.reload();
        assert.equal(await followed.textContent(), text, "the same choices give the same sprint");
        await page.getByRole("img", { name: /^Burndown of sprint 1\. 16 points at the start/ }).waitFor();
        await page.getByText("As a table").click();
        assert.equal(await page.getByRole("table").getByRole("row").count(), 12);
      }
      await look(`the retrospective${theme}`);
      await press(project.habits[n].text);
      await heading(sprint.lesson.title);
      await look(`lesson ${n + 1}`);
      await press(goodOf(sprint.lesson.options));
    }
    await heading("Three sprints are over");
    assert.deepEqual([...met].sort(), ["defect", "moment", "review"]);
    await page.getByRole("heading", { name: "The traceability matrix of your project" }).waitFor();
    for (const summary of await page.locator("details.card > summary").all()) {
      if (!(await summary.evaluate((node) => node.parentElement.open))) await summary.press("Enter");
    }
    await look("the end");
    await press("Start over");
    await press("Go on playing");
    await press("Start over");
    await press("Delete and start over");
    await page.getByRole("button", { name: "Join the team" }).waitFor();
  },
  async "office: a phone fills in the spreadsheet, and hands in files that are judged without leaving the browser"(page, url) {
    const result = page.getByRole("status", { name: "Result of the check" });
    const look = async (where) => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360), `${where} is wider than the phone`);
      await accessible(page, where);
    };
    const sent = [];
    page.on("request", (request) => (request.method() !== "GET" || request.postData()) && sent.push(request.url()));
    const file = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));

    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`${url}/`);
    await page.getByRole("button", { name: "Open menu" }).click();
    await goTo(page, "Office");
    await page.getByRole("heading", { level: 1, name: "Office" }).waitFor();
    await look("office");
    await page.getByRole("link", { name: "Start: A first formula" }).click();
    await page.getByRole("heading", { level: 1, name: "A first formula" }).waitFor();

    // Only the keyboard: a wrong formula, what is wrong with it, and the right ones.
    const cell = (name) => page.locator(`[data-cell="${name}"]`);
    await cell("A1").focus();
    for (const key of ["ArrowRight", ...Array(7).fill("ArrowDown")]) await page.keyboard.press(key);
    await page.keyboard.type("=average(b2:b6");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowUp");
    await page.getByText("A ( has no ) that closes it.").waitFor();
    await look("a formula with a mistake");
    await page.keyboard.press("F2");
    await page.keyboard.type(")");
    await page.keyboard.press("Enter");
    assert.equal(await cell("B8").textContent(), "3.298");
    await page.keyboard.type("=0.05");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Check", exact: true }).click();
    await result.getByText("1 of 2 right.").waitFor();
    await result.getByText("which does not use MAX or MIN.").waitFor();
    await cell("B9").click();
    await page.keyboard.type("=MAX(B2:B6)-MIN(B2:B6)");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Check", exact: true }).click();
    await result.getByText("This task is done.").waitFor();
    await look("a finished sheet");
    // A changed reading is followed, and all of it is there after a reload.
    await cell("B2").click();
    await page.keyboard.type("4.31");
    await page.keyboard.press("Enter");
    await page.reload();
    await page.waitForFunction(() => document.querySelector('[data-cell="B8"]')?.textContent === "3.498");
    await page.getByRole("button", { name: "Start again" }).click();
    assert.equal(await cell("B8").textContent(), "");

    // A click writes a cell into the formula, a drag a range, and the copy below moves with it.
    await page.getByRole("link", { name: "Next: Fill down, and hold a cell with $" }).click();
    await cell("B4").click();
    await page.keyboard.type("=SUM(");
    const [from, to] = [await cell("A4").boundingBox(), await cell("A5").boundingBox()];
    await page.mouse.move(from.x + 20, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + 10);
    await page.mouse.up();
    const line = page.getByRole("textbox", { name: "Content of B4" });
    assert.equal(await line.inputValue(), "=SUM(A4:A5");
    await line.fill("=A4*$B$1/4096");
    await line.press("Enter");
    await cell("B4").click();
    for (let n = 0; n < 4; n++) await page.getByRole("button", { name: "Fill down" }).click();
    assert.equal(await page.getByRole("textbox", { name: "Content of B8" }).inputValue(), "=A8*$B$1/4096");
    await page.getByRole("button", { name: "Check", exact: true }).click();
    await result.getByText("This task is done.").waitFor();

    // The starter file is a real one, and handing it in unchanged says what to do.
    await page.emulateMedia({ colorScheme: "light" });
    for (const [task, title, starter] of [["excel-lookups", "Judge every reading with a lookup", "test-log.xlsx"], ["word-changes", "Propose changes that a reviewer can see", "requirements.docx"], ["powerpoint-slides", "From notes to slides", "design-review.pptx"]]) {
      await page.goto(`${url}/office/${task}/`);
      await page.getByRole("heading", { level: 1, name: title }).waitFor();
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: `Download ${starter}` }).click()]);
      assert.equal(download.suggestedFilename(), starter);
      const own = page.getByLabel(/^Your (Excel|Word|PowerPoint) file$/);
      await own.setInputFiles({ name: starter, mimeType: "", buffer: readFileSync(await download.path()) });
      await result.getByRole("img", { name: "Not yet" }).first().waitFor();
      await look(`${task} with the starter file`);
      await own.setInputFiles(file("package.json"));
      await result.getByText("This is not a").waitFor();
      await own.setInputFiles(file(`test/office/good-${starter}`));
      await result.getByText("This task is done.").waitFor();
      await look(`${task}, done`);
    }
    // The same by dropping it.
    await page.goto(`${url}/office/excel-chart/`);
    const bytes = [...readFileSync(file("test/office/good-test-log.xlsx"))];
    const dropped = await page.evaluateHandle((bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], "mine.xlsx"));
      return data;
    }, bytes);
    await page.getByText("Drop your .xlsx file here").dispatchEvent("drop", { dataTransfer: dropped });
    await result.getByText("This task is done.").waitFor();
    await page.getByText("Last file: mine.xlsx.").waitFor();
    await page.getByRole("link", { name: "Office", exact: true }).first().click();
    await page.getByRole("heading", { level: 1, name: "Office" }).waitFor();
    assert.equal(await page.getByLabel("Done").count(), 6);
    assert.deepEqual(sent, [], "nothing was sent anywhere");
  },
  async "bench parts: a knob, a sensor and a motor from the keyboard"(page, url) {
    await openFlat(page, url);
    const now = (id, pattern) => shows(page, `[data-now="${id}"]`, pattern);
    await connect(page, "Potentiometer 10 kΩ", null, "e40");
    await now("pot1", /^At 50 %$/);
    await page.getByRole("slider", { name: "Knob of pot1" }).focus();
    await page.keyboard.press("End");
    await now("pot1", /^At 100 %$/);
    await page.keyboard.press("ArrowRight");
    await now("pot1", /^At 100 %$/);
    await connect(page, "Thermistor 10 kΩ (NTC)", null, "a50", "a52");
    await now("ntc1", /^21\.0 °C$/);
    await page.getByRole("button", { name: "Warm with a finger thermistor ntc1" }).press("Enter");
    await now("ntc1", /^2[2-9]\.\d °C$/);
    await connect(page, "DC motor", null, "a56", "a57");
    await connect(page, "Jumper wire", "Red", "VBUS", "b56");
    await connect(page, "Jumper wire", "Black", "GND", "b57");
    await now("motor1", /^Turns \d{4,} times a minute$/);
    await page.getByRole("button", { name: "Read everything out" }).click();
    await page.getByRole("status").getByText(/Motor motor1: Turns/).waitFor({ state: "attached" });
    await accessible(page, "bench with many parts");
  },
  async "terms: every page leads there, a link to a section opens at it, and every license text is there"(page, url) {
    const link = (name) => page.getByRole("contentinfo").getByRole("link", { name });
    for (const path of ["", "learn/", "learn/closed-loop/", "projects/", "projects/hub-watchdog/", "deathmatch/", "sprint/", "office/", "office/excel-pivot/", "career/", "profile/", "bench/", "terms/", "nowhere/"]) {
      await page.goto(`${url}/${path}`);
      const to = Object.fromEntries(await Promise.all([["Source on GitHub"], ["Report a problem"], ["Contact"], ["Terms and privacy"]].map(async ([name]) => [name, await link(name).getAttribute("href")])));
      assert.deepEqual(to, { "Source on GitHub": REPO_URL, "Report a problem": `${REPO_URL}/issues/new`, Contact: `mailto:${CONTACT_EMAIL}`, "Terms and privacy": `${new URL(url).pathname.replace(/\/$/, "")}/terms/` }, `/${path}`);
    }
    await page.goto(`${url}/profile/`);
    await link("Terms and privacy").click();
    await page.getByRole("heading", { level: 1, name: "Terms and privacy" }).waitFor();
    await page.getByText("Last updated: 30 December 2026.").waitFor();
    const text = page.locator("main .md");
    assert.deepEqual(await text.getByRole("heading").evaluateAll((all) => all.map(({ id }) => id)), ["rules", "your-code", "hardware", "warranty", "liability", "misuse", "licenses", "privacy", "changes"]);
    assert.doesNotMatch(await text.innerText(), /[{}]/, "a name was not filled in");

    // Every published text is linked, and opens as itself. An address that does not exist would give the site's page.
    const folder = new URL("../dist/licenses/", import.meta.url);
    const linked = await text.locator('a[href*="/licenses/"]').evaluateAll((all) => all.map(({ href }) => href));
    assert.deepEqual(linked.map((href) => href.replace(`${url}/licenses/`, "")).sort(), readdirSync(folder).sort());
    for (const href of linked) {
      const response = await page.request.get(href);
      const body = await response.body();
      assert.ok(response.ok() && body.length > 500 && body.equals(readFileSync(new URL(href.split("/").pop(), folder))), href);
    }
    const packages = readFileSync(new URL("npm-packages.txt", folder), "utf8");
    for (const name of ["react", "three", "marked", "rp2040js", "@codemirror/view", "@bjorn3/browser_wasi_shim", "@fontsource-variable/inter", "@fontsource-variable/jetbrains-mono"]) assert.match(packages, new RegExp(`^${name} \\d`, "m"));
    // They are not part of what the first visit downloads.
    const [, first, later] = /^const FIRST = (.*);\nconst LATER = (.*);\n/.exec(readFileSync(new URL("../sw.js", folder), "utf8"));
    assert.doesNotMatch(first, /licenses\//);
    assert.match(later, /licenses\/GPL-3\.0\.txt/);

    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [width, colorScheme] of [[1440, "dark"], [360, "light"]]) {
      await page.setViewportSize({ width, height: 740 });
      await page.emulateMedia({ colorScheme });
      await page.goto(`${url}/`);
      await page.goto(`${url}/terms/#privacy`);
      await atPrivacy(page);
      await accessible(page, `terms, ${colorScheme}`);
      if (width === 360) await isNarrow(page, "/terms/");
      await link("Terms and privacy").click();
      await page.waitForFunction(() => window.scrollY === 0);
    }
    // The short links where a learner hands something over.
    for (const path of ["career/", "office/excel-pivot/", "profile/"]) {
      await page.goto(`${url}/${path}`);
      await page.locator("main").getByRole("link", { name: "What happens to your data" }).click();
      await atPrivacy(page);
    }
  },
  // The page says that there are no analytics, no cookies and no uploads, and what the browser keeps (src/pages/terms.md). Whoever adds
  // analytics, a new kind of storage or another host has to change that text first, and then this journey.
  async "privacy: a program, a file, a job ad and an answer stay in the browser, and nothing else is stored"(page, url) {
    const context = page.context();
    const outside = [];
    const sent = [];
    context.on("request", (request) => {
      if (request.url().startsWith("data:")) return;
      if (new URL(request.url()).origin !== new URL(url).origin) outside.push(request.url());
      if (request.method() !== "GET" || request.postData()) sent.push(request.url());
    });
    page.on("websocket", (socket) => outside.push(socket.url()));

    await openFlat(page, url);
    await page.getByRole("button", { name: /and run$/ }).click();
    await page.getByLabel("Serial output").getByText("off").first().waitFor({ timeout: 90_000 });
    await page.goto(`${url}/office/excel-chart/`);
    await page.getByLabel("Your Excel file").setInputFiles({ name: "my-secret-file.xlsx", mimeType: "", buffer: readFileSync(new URL("../test/office/good-test-log.xlsx", import.meta.url)) });
    await page.getByRole("status", { name: "Result of the check" }).getByText("This task is done.").waitFor();
    await page.goto(`${url}/career/`);
    await page.getByLabel(/^Paste the text of an ad/).fill("You write firmware in C for the company Tillerman.");
    await page.getByText(/requirements? recognized/).waitFor();
    await page.getByLabel(/^Your answer/).fill("An answer that is mine alone.");
    await page.getByRole("button", { name: "Show what a good answer has in it" }).click();
    await page.goto(`${url}/deathmatch/`);
    await page.goto(`${url}/profile/`);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export progress" }).click()]);
    const file = readFileSync(await download.path(), "utf8");
    assert.match(file, /Tillerman/);
    assert.doesNotMatch(file, /agree|terms/i);
    assert.ok(!file.includes(ACCEPTED.date), "the file holds the answer to the terms");
    await page.waitForLoadState("networkidle");

    const kept = await page.evaluate(async () => ({
      local: Object.keys(localStorage).sort(),
      session: Object.keys(sessionStorage),
      databases: (await indexedDB.databases()).length,
      caches: (await caches.keys()).sort(),
      cookie: document.cookie,
      text: JSON.stringify({ ...localStorage }),
    }));
    assert.doesNotMatch(kept.text, /my-secret-file|mine alone/);
    delete kept.text;
    assert.deepEqual(kept, { local: [AGREEMENT_KEY, "embedded-arena-v1"], session: [], databases: 0, caches: ["embedded-arena-compiler", "embedded-arena-site"], cookie: "" });
    assert.deepEqual(await context.cookies(), []);
    assert.deepEqual(outside, [], "something went to another origin");
    assert.deepEqual(sent, [], "something was sent");
  },
  async "agreement: Run, Debug, Check and the UF2 file ask first, and a no leaves everything as it was"(page, url) {
    const { dialog, started, agree, notNow } = await newVisitor(page);
    await openFlat(page, url);
    const state = async () => JSON.stringify([await started(), await page.evaluate(() => ({ ...localStorage })), await page.locator(".bench-right").innerText()]);
    const refuse = async (name) => {
      // The compiler's size arrives after the page.
      await page.getByRole("button", { name: /^(Download the compiler|Run|Check)/ }).first().waitFor();
      const before = await state();
      for (const no of [() => notNow.click(), () => page.keyboard.press("Escape")]) {
        await page.getByRole("button", { name }).click();
        await dialog.waitFor();
        await no();
        await dialog.waitFor({ state: "hidden" });
        await page.waitForTimeout(200);
        assert.equal(await state(), before, `after a no to ${name}`);
        assert.equal(await page.getByRole("alert").count(), 0);
      }
    };
    await page.getByRole("button", { name: /and run$/ }).waitFor();
    for (const name of [/run$/i, "Debug", "Download UF2"]) await refuse(name);
    for (const path of ["learn/first-program/", "projects/hub-watchdog/"]) {
      await page.goto(`${url}/${path}`);
      await page.getByRole("button", { name: /and check$/ }).waitFor();
      for (const name of [/check$/i, "Run", "Debug", "Download UF2"]) await refuse(name);
    }
    // A yes runs what was asked for, without a second click, and is saved on its own.
    await page.goto(`${url}/bench/`);
    await page.getByRole("button", { name: /and run$/ }).click();
    await agree.click();
    await page.getByLabel("Serial output").getByText("off").first().waitFor({ timeout: 90_000 });
    assert.deepEqual(await started(), ["run"]);
    const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), AGREEMENT_KEY);
    assert.deepEqual(Object.keys(saved), ["version", "date"]);
    assert.ok(saved.version === TERMS_VERSION && Math.abs(Date.now() - Date.parse(saved.date)) < 120_000, JSON.stringify(saved));
    await page.reload();
    await page.getByRole("button", { name: "Debug" }).click();
    await page.getByRole("region", { name: /debugger/i }).or(page.getByRole("button", { name: "Pause" })).first().waitFor({ timeout: 90_000 });
    assert.equal(await dialog.count(), 0);
  },
  async "agreement: wiring, measuring, reading, drills and Office tasks never ask"(page, url) {
    const { dialog, started } = await newVisitor(page);
    await openFlat(page, url);
    await connect(page, "Resistor", "330 Ω", "b42", "b46");
    await tool(page, "Multimeter");
    await touch(page, "Red probe", "3V3");
    await page.goto(`${url}/learn/closed-loop/`);
    await check(page, "Nothing else is connected to the short leg of the red LED, in hole d30.");
    assert.deepEqual(await started(), ["check"]);
    await page.goto(`${url}/deathmatch/`);
    await page.getByRole("button", { name: /^Start/ }).first().click();
    await page.locator(".rep-prompt").waitFor();
    await page.goto(`${url}/office/sheet-if/`);
    await page.getByRole("button", { name: "Check", exact: true }).click();
    await page.getByRole("status", { name: "Result of the check" }).getByText(/right\./).waitFor();
    for (const path of ["", "learn/first-program/", "sprint/", "career/", "profile/", "terms/"]) {
      await page.goto(`${url}/${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      assert.equal(await dialog.count(), 0, `/${path}`);
    }
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), AGREEMENT_KEY), null);
  },
  async "agreement: the keyboard alone, held keys, a double click, the Back button and another tab"(page, url) {
    const { dialog, started, agree, notNow } = await newVisitor(page);
    const focused = () => page.evaluate(() => document.activeElement.textContent);
    await withoutWebGL(page);
    await page.goto(`${url}/`);
    await goTo(page, "Bench");
    const run = page.getByRole("button", { name: /run$/i });
    await page.getByRole("button", { name: /and run$/ }).focus();
    // Enter held down repeats.
    for (let n = 0; n < 5; n++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.waitForTimeout(200);
    assert.equal(await page.getByRole("dialog").count(), 1);
    assert.equal(await focused(), "Before you run code");
    const stops = [];
    for (let n = 0; n < 3; n++) {
      await page.keyboard.press("Tab");
      stops.push(await focused());
    }
    assert.deepEqual(stops, ["Terms (opens in a new tab)", "I agree", "Not now"]);
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(() => !document.activeElement.closest("header, main, footer")), "Tab reaches the page behind the question");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.match(await focused(), /and run$/);

    // The second click of a double click may land on an answer.
    await run.click();
    const box = await agree.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await page.waitForTimeout(200);
    assert.ok(await dialog.isVisible(), "a double click answered");
    assert.deepEqual(await started(), []);

    // The terms open beside the question, which goes with the page that asked it.
    const [terms] = await Promise.all([page.waitForEvent("popup"), dialog.getByRole("link", { name: /^Terms/ }).click()]);
    await terms.getByRole("heading", { level: 1, name: "Terms and privacy" }).waitFor();
    assert.ok(await dialog.isVisible());
    await page.goBack();
    await page.waitForURL(`${url}/`);
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.tagName === "H1");
    assert.deepEqual(await started(), []);

    // A yes in another tab counts here.
    await goTo(page, "Bench");
    await run.click();
    await terms.goto(`${url}/bench/`);
    await terms.getByRole("button", { name: /run$/i }).click();
    await terms.getByRole("dialog").getByRole("button", { name: "I agree" }).click();
    await terms.getByLabel("Serial output").getByText("off").first().waitFor({ timeout: 90_000 });
    await terms.close();
    await notNow.click();
    await run.click();
    await page.getByLabel("Serial output").getByText("off").first().waitFor({ timeout: 90_000 });
    assert.equal(await dialog.count(), 0);
    assert.deepEqual(await started(), ["run"]);
  },
  async "agreement: the question passes axe on a phone and a desk, and a yes counts with storage blocked"(page, url) {
    const { dialog, agree } = await newVisitor(page);
    await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get: () => { throw new DOMException("blocked", "SecurityError"); } }));
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [width, colorScheme] of [[1440, "dark"], [360, "light"]]) {
      await page.setViewportSize({ width, height: 640 });
      await page.emulateMedia({ colorScheme });
      await openFlat(page, url);
      await page.getByRole("button", { name: /run$/i }).click();
      await dialog.waitFor();
      await accessible(page, `the question, ${colorScheme}`);
      const { x, y, width: wide, height } = await dialog.boundingBox();
      assert.ok(x >= 0 && y >= 0 && x + wide <= width && y + height <= 640, `the question does not fit ${width} pixels`);
    }
    await agree.click();
    await page.getByLabel("Serial output").getByText("off").first().waitFor({ timeout: 90_000 });
    // Another page of the site without a reload.
    await page.getByRole("contentinfo").getByRole("link", { name: "Embedded Arena home" }).click();
    await page.getByRole("button", { name: "Open menu" }).click();
    await goTo(page, "Bench");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.getByLabel("Serial output").getByText("off").first().waitFor({ timeout: 90_000 });
    assert.equal(await dialog.count(), 0);
    await page.reload();
    await page.getByRole("button", { name: /run$/i }).click();
    await dialog.waitFor();
  },
};

const only = process.argv[2];
const run = Object.entries(journeys).filter(([name]) => !only || name.includes(only));
/** So many journeys at a time. Each one has a page of its own, and the software renderer takes a core or two. GitHub's machines are too slow for two. */
const HANDS = process.env.CI ? 1 : Math.max(1, Math.floor(availableParallelism() / 2));
let passed = 0;
await withSite(async (url, browser) => {
  const waiting = [...run];
  const walk = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [name, journey] = next;
      const context = await newContext(browser, { viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
      if (!name.startsWith("agreement")) await context.addInitScript(([key, answer]) => localStorage.setItem(key, answer), [AGREEMENT_KEY, JSON.stringify(ACCEPTED)]);
      const page = await context.newPage();
      const problems = [];
      page.on("pageerror", (e) => problems.push(e.message));
      page.on("console", (m) => m.type() === "error" && !m.text().startsWith("THREE.WebGLRenderer: ") && problems.push(m.text()));
      try {
        await journey(page, url, problems);
        assert.deepEqual(problems, [], "the page logged errors");
        passed++;
        console.log(`ok    ${name}`);
      } catch (error) {
        console.log(`FAIL  ${name}\n${error.stack}`);
      }
      await context.close();
    }
  };
  await Promise.all(Array.from({ length: HANDS }, walk));
});
console.log(`${passed} journeys passed, ${run.length - passed} failed`);
process.exit(passed === run.length && passed > 0 ? 0 : 1);
