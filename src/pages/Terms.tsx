import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { html } from "../lib/markdown.ts";
import { CONTACT_EMAIL, REPO_URL, SITE } from "../lib/page-titles.js";
import { useTitle } from "../lib/title";
import source from "./terms.md?raw";

/** Change it whenever terms.md changes. */
const TERMS_UPDATED = "30 December 2026";

const text = html(
  source
    .replaceAll("{SITE}", SITE)
    .replaceAll("{EMAIL}", `[${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL})`)
    .replaceAll("{REPO}", REPO_URL)
    .replaceAll("](/", `](${import.meta.env.BASE_URL}`),
);

export default function Terms() {
  useTitle("Terms and privacy");
  const location = useLocation();
  // Links to a section, such as /terms/#privacy. The page's own link in the footer leads back to the top.
  useEffect(() => {
    const section = document.getElementById(location.hash.slice(1));
    if (section) section.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [location]);
  return (
    <div className="narrow">
      <div className="page-head">
        <h1>Terms and privacy</h1>
        <p className="muted">The rules for using {SITE}, and what happens to your data.</p>
        <p className="muted small">Last updated: {TERMS_UPDATED}.</p>
      </div>
      <div className="card md" dangerouslySetInnerHTML={text} />
    </div>
  );
}
