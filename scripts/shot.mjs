// Saves a picture of a page of the built site, so that you can look at what you made:
//   npm run build && npm run shot -- /some/page out.png [--light] [--phone] [--wait 3000] [--eval "js to run in the page first"]
import { devices, withSite } from "./serve.mjs";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
const flag = (name) => args.includes(name) && !!args.splice(args.indexOf(name), 1);
const wait = Number(option("--wait") ?? 1000);
const script = option("--eval");
const colorScheme = flag("--light") ? "light" : "dark";
const phone = flag("--phone");
const [path = "/", out = "shot.png"] = args;

await withSite(async (url, browser) => {
  const page = await browser.newPage({ ...(phone ? devices["iPhone 15"] : { viewport: { width: 1440, height: 900 } }), colorScheme });
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await page.goto(url + path);
  // Pages load their own code after the first load. One that is still setting something up says so with aria-busy.
  await page.waitForFunction(() => document.querySelector("#main h1") && !document.querySelector('[aria-busy="true"]'), null, { timeout: 120_000 });
  if (script) await page.evaluate(script);
  await page.waitForTimeout(wait);
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
});
