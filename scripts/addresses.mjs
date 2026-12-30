// The address of every page. The site is one page that draws them all, but a host such as GitHub Pages only answers for files that exist.
// vite.config.ts therefore puts a copy of index.html at each address, and one in 404.html for all others.
// A new kind of page (`routes` in src/App.tsx) needs a line here. The journey "addresses" in scripts/e2e.mjs fails without it.
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "yaml";

const content = new URL("../content/", import.meta.url);
/** The ids in one list, such as `steps`, of all the files in a folder of content/. */
const ids = (folder, list) => readdirSync(new URL(folder, content))
  .filter((name) => name.endsWith(".yaml"))
  .flatMap((name) => {
    const all = parse(readFileSync(new URL(folder + name, content), "utf8"))[list];
    if (!all) throw new Error(`content/${folder}${name} has no "${list}"`);
    return all.map(({ id }) => id);
  });

/** Without the first slash and with the last one: "learn/first-led/". The home page is not in it, because it is index.html itself. */
export const addresses = () => [
  ...["learn", "projects", "deathmatch", "sprint", "office", "career", "profile", "terms", "bench"],
  ...ids("./", "steps").map((id) => `learn/${id}`),
  ...ids("projects/", "milestones").map((id) => `projects/${id}`),
  ...ids("office/", "tasks").map((id) => `office/${id}`),
].map((path) => `${path}/`);
