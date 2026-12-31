// What the build tells search engines.
import { expect, test } from "vitest";
import { addresses, searchFiles } from "../../scripts/addresses.mjs";

const files = searchFiles();

test("the sitemap lists the home page and every other page once, at the site's domain", () => {
  const listed = [...files["sitemap.xml"].matchAll(/<url><loc>([^<]*)<\/loc><\/url>/g)].map(([, address]) => address);
  expect(listed).toEqual(["https://embeddedarena.com/", ...addresses().map((path) => `https://embeddedarena.com/${path}`)]);
  expect(new Set(listed).size).toBe(listed.length);
  // Such addresses need no escaping in XML, and end in the slash that the host would otherwise redirect to.
  for (const address of listed) expect(address).toMatch(/^https:\/\/embeddedarena\.com\/([a-z0-9-]+\/)*$/);
});

test("robots.txt allows everything and names the sitemap", () => {
  expect(files["robots.txt"]).toBe("User-agent: *\nAllow: /\n\nSitemap: https://embeddedarena.com/sitemap.xml\n");
});
