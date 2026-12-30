// What the legal texts say about the repository, as far as a test can hold it.
import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { CONTACT_EMAIL, REPO_URL } from "../../src/lib/page-titles.js";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const TERMS = read("src/pages/terms.md");
const NOTICES = read("THIRD_PARTY_NOTICES.md");
const sources = readdirSync(new URL("src/", root), { recursive: true, encoding: "utf8" }).filter((path) => /\.(tsx?|js|md)$/.test(path)).map((path) => `src/${path}`);

test("the author's address and the repository are the same everywhere", () => {
  for (const path of ["SECURITY.md", "README.md", "THIRD_PARTY_NOTICES.md", "index.html", ...sources]) {
    const text = read(path);
    for (const [address] of text.matchAll(/[\w.+-]+@[\w-]+\.[a-z]{2,}\b/gi)) expect(address, path).toBe(CONTACT_EMAIL);
    for (const [address] of text.matchAll(/https:\/\/github\.com\/AntonyPerez0\/(?!cpp-arena)[\w.-]+/g)) expect(address, path).toBe(REPO_URL);
  }
  expect(read("SECURITY.md")).toContain(CONTACT_EMAIL);
  // The site itself takes them from one place.
  for (const path of sources.filter((path) => path !== "src/lib/page-titles.js")) {
    expect(read(path), path).not.toContain(CONTACT_EMAIL);
    expect(read(path), path).not.toContain(REPO_URL);
  }
});

test("only one file opens the worker, so that nothing runs around the agreement", () => {
  expect(sources.filter((path) => /new (Shared)?Worker\(/.test(read(path)))).toEqual(["src/worker/client.ts"]);
});

test("the terms and the notices name every license text once, and no other", () => {
  const texts = readdirSync(new URL("public/licenses/", root)).sort();
  const linked = [...TERMS.matchAll(/\]\(\/licenses\/([^)]+)\)/g)].map(([, name]) => name).sort();
  expect(linked).toEqual([...texts, "npm-packages.txt", "third-party-notices.txt"].sort());
  const named = new Set([...NOTICES.matchAll(/`([\w.+-]+\.txt)`/g)].map(([, name]) => name));
  expect([...named].sort()).toEqual(texts);
});

test("the notices name the versions that are in the firmware's archive", () => {
  const archive = gunzipSync(readFileSync(new URL("vendor/toolchain/sdk.tar.gz", root)));
  const compilers = new Set([...archive.toString("latin1").matchAll(/GCC: \(([^)]+)\) ([\d.]+ \d+)/g)].map(([, distribution, version]) => `${distribution}, ${version}`));
  expect([...compilers]).toEqual(["15:13.2.rel1-2, 13.2.1 20231009"]);
  for (const version of ["`gcc-arm-none-eabi` 15:13.2.rel1-2", "GCC 13.2.1 20231009"]) expect(NOTICES).toContain(version);
  for (const [line, version] of [['#define _NEWLIB_VERSION "4.4.0"', "| 4.4.0.20231231"], ['#define PICO_SDK_VERSION_STRING   "2.2.0"', "[2.2.0]"], ['"V11.1.0+"', "after V11.1.0"]]) {
    expect(archive.includes(line), line).toBe(true);
    expect(NOTICES).toContain(version);
  }
});
