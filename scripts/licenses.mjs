// The licenses of the software that the site is built from, which have to come with each copy. vite.config.ts publishes them at each
// build, next to the texts in public/licenses/.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const LINE = "=".repeat(78);

/** Name, version and license text of every npm package that the site needs to run, fonts included. */
function npmPackages() {
  const tree = JSON.parse(execFileSync("npm", ["ls", "--omit=dev", "--all", "--json", "--long"], { encoding: "utf8", maxBuffer: 32 << 20 }));
  const packages = new Map();
  const walk = (dependencies = {}) => {
    for (const found of Object.values(dependencies)) {
      if (found.path) packages.set(`${found.name} ${found.version}`, found);
      walk(found.dependencies);
    }
  };
  walk(tree.dependencies);
  const texts = [...packages].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, { path, license }]) => {
    // A package can have several, such as LICENSE-MIT and LICENSE-APACHE.
    const files = readdirSync(path).filter((file) => /^(licen[cs]e|copying|notice)([-.].*)?$/i.test(file)).sort();
    if (files.length === 0) throw new Error(`${name} has no license file: find its text, or do without the package`);
    return `${LINE}\n${name} (${license})\nhttps://www.npmjs.com/package/${name.replace(/ .*/, "")}\n${LINE}\n\n${files.map((file) => readFileSync(join(path, file), "utf8").trim()).join(`\n\n${"-".repeat(78)}\n\n`)}\n`;
  });
  if (texts.length === 0) throw new Error("npm ls found no packages");
  return `The npm packages in this site's pages, with the Inter and JetBrains Mono fonts.\nthird-party-notices.txt lists the parts of the compiler and of the firmware.\n\n${texts.join("\n")}`;
}

/** The files that the build writes, by their path in the site. */
export const licenseFiles = () => ({
  "licenses/npm-packages.txt": npmPackages(),
  "licenses/third-party-notices.txt": readFileSync("THIRD_PARTY_NOTICES.md", "utf8"),
});
