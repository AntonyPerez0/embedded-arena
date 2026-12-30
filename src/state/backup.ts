// Progress as a file, to keep it safe or to take it to another browser.
import { readState, type State } from "./store.ts";

/** Marks a file as ours. */
const SITE = "embedded-arena";

export const writeBackup = (state: State): string => JSON.stringify({ site: SITE, ...state });

/** The progress in a file, or null when the text is not a file of this site. */
export function readBackup(text: string): State | null {
  try {
    const data = JSON.parse(text) as { site?: unknown; version?: unknown } | null;
    return data?.site === SITE && data.version === 1 ? readState(data) : null;
  } catch {
    return null;
  }
}
