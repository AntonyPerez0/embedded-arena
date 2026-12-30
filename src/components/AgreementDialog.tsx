import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { useLocation } from "react-router-dom";
import { SITE } from "../lib/page-titles.js";
import { answerAgreement, setQuestion } from "../state/agreement.ts";

/** Asks for the terms before the first run (src/state/agreement.ts). It is on every page, closed until then. */
export function AgreementDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    setQuestion(() => {
      dialog.current!.showModal();
      // The title, not a button: the Enter that asked for the run, held down, must not answer too.
      title.current!.focus();
    });
    return () => setQuestion(null);
  }, []);

  /** Closes first, so that focus is back where it was before the program starts. */
  const answer = (agreed: boolean) => {
    dialog.current?.close();
    answerAgreement(agreed);
  };

  // Leaving the page (the Back button) is a no to the run that it asked for. A layout effect, so that the dialog is closed by the
  // time that RouteChange in App.tsx moves focus to the new page.
  useLayoutEffect(() => answer(false), [pathname]);

  // The second click of a double click on Run lands here, on whatever is under the pointer. It is no answer.
  const pick = (agreed: boolean) => (event: MouseEvent) => {
    if (event.detail < 2) answer(agreed);
  };

  return (
    <dialog ref={dialog} className="agree" aria-labelledby="agree-title" aria-describedby="agree-text" onClose={() => !dialog.current?.open && answerAgreement(false)}>
      <h2 id="agree-title" ref={title} tabIndex={-1}>Before you run code</h2>
      <div id="agree-text">
        <ul>
          <li>You are responsible for the code you run and for what it does.</li>
          <li>The Bench is a simulation. Check the datasheets before you build the real circuit.</li>
          <li>Don't use {SITE} to attack, harm or deceive anyone, or to break the law.</li>
          <li>{SITE} comes without warranty, and its author's liability is limited as far as the law allows.</li>
        </ul>
        <p>
          By choosing "I agree", you accept the{" "}
          <a href={`${import.meta.env.BASE_URL}terms/`} target="_blank" rel="noopener noreferrer">
            Terms<span className="visually-hidden"> (opens in a new tab)</span>
          </a>
          .
        </p>
      </div>
      <div className="actions">
        <button className="btn btn-primary" onClick={pick(true)}>I agree</button>
        <button className="btn" onClick={pick(false)}>Not now</button>
      </div>
    </dialog>
  );
}
