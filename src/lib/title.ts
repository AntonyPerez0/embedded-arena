import { useEffect } from "react";
import { fullTitle } from "./page-titles.js";

/** Sets the browser-tab title, which screen readers read first on navigation. Null is the home page. */
export function useTitle(title: string | null) {
  useEffect(() => {
    document.title = fullTitle(title);
  }, [title]);
}
