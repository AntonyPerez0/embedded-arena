// Before the first run of a program in this browser, the site asks the learner to accept the terms (/terms/).
// Every program goes through `start` in src/worker/client.ts, which waits for `requireAgreement`, so no button can go around it.
// src/components/AgreementDialog.tsx is the question.

/** Which terms people accept. Raising it asks everyone again, so raise it only for changes that matter to people, not for clearer wording. */
export const TERMS_VERSION = 1;

/** The answer is saved on its own. It must stay out of the progress (store.ts), which a file can carry to another browser. */
export const AGREEMENT_KEY = "embedded-arena-agreement";

/** Whether a saved answer accepts this version of the terms, or a later one. A damaged answer does not. */
export function accepts(saved: string | null, version = TERMS_VERSION): boolean {
  try {
    const answer = JSON.parse(saved ?? "null") as { version?: unknown; date?: unknown } | null;
    return Number.isInteger(answer?.version) && (answer!.version as number) >= version && typeof answer!.date === "string" && !Number.isNaN(Date.parse(answer!.date));
  } catch {
    return false;
  }
}

/** Set when the browser cannot save the answer. It then counts until the page closes. */
let isAcceptedHere = false;

/** Reads the saved answer each time, so that one given in another tab counts here too. */
export function hasAgreed(): boolean {
  try {
    return isAcceptedHere || accepts(localStorage.getItem(AGREEMENT_KEY));
  } catch {
    return false;
  }
}

function saveAgreement() {
  try {
    localStorage.setItem(AGREEMENT_KEY, JSON.stringify({ version: TERMS_VERSION, date: new Date().toISOString() }));
  } catch {
    // Storage is full or blocked.
  }
  isAcceptedHere = !hasAgreed();
}

let showQuestion: (() => void) | null = null;
let waiting: ((agreed: boolean) => void) | null = null;

/** The dialog that asks. There is one, on every page. It calls `answerAgreement` once the learner has chosen. */
export function setQuestion(show: (() => void) | null) {
  showQuestion = show;
}

/**
 * Whether a program may run, after asking if the terms are not accepted yet. While the question is on the screen, anything else that
 * wants to run gets a no, so there is one dialog, and "I agree" starts one program.
 */
export async function requireAgreement(): Promise<boolean> {
  if (hasAgreed()) return true;
  if (!showQuestion || waiting) return false;
  const answer = new Promise<boolean>((resolve) => (waiting = resolve));
  showQuestion();
  return answer;
}

/** The learner's choice. It does nothing when no program waits for it. */
export function answerAgreement(agreed: boolean) {
  if (!waiting) return;
  if (agreed) saveAgreement();
  waiting(agreed);
  waiting = null;
}
