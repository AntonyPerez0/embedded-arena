// The site's name and addresses, and the browser-tab title of every page. One edit here changes them everywhere on the site.
// SECURITY.md, README.md and THIRD_PARTY_NOTICES.md name them too: test/unit/legal.test.ts fails when those say something else.
export const SITE = "Embedded Arena";
/** Where the site is published, at the root of its domain. */
export const SITE_URL = "https://embeddedarena.com";
/** Where people write about misuse, copyright, privacy and security. Mistakes in lessons go to GitHub. */
export const CONTACT_EMAIL = "contact@cpparena.com";
export const REPO_URL = "https://github.com/AntonyPerez0/embedded-arena";
/** Null is the home page. */
export const fullTitle = (title) => (title ? `${title} | ${SITE}` : `${SITE}: learn embedded C and C++ on a realistic bench`);
