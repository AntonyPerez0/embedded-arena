import { useMemo, useState, type ReactNode } from "react";
import { marked } from "marked";
import { Check, RotateCcw } from "lucide-react";
import { CATALOG, KINDS, formatFarads, formatOhms, type Board } from "../circuit/board.ts";
import { layout } from "../content/layout.ts";
import type { Challenge, Language, Step } from "../content/schema.ts";
import { Workbench } from "./Workbench";
import { useTitle } from "../lib/title";
import { patchWork, useStore, workKey, workOn } from "../state/store";

/** The course's own text, which may scroll sideways in its code blocks, so those take the keyboard's focus. */
const html = (text: string) => ({ __html: marked.parse(text, { async: false }).replaceAll("<pre>", '<pre tabindex="0">') });
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/** A line of a bench file (src/content/layout.ts) in words. */
function inWords(line: string): string {
  const [kind, a, b, c, d] = line.trim().split(/\s+/);
  switch (kind) {
    case "wire": return `${capital(a)} jumper wire from ${b} to ${c}`;
    case "resistor": return `${formatOhms(Number(a))} resistor from ${b} to ${c}`;
    case "led": return `${capital(a)} LED, long leg in ${b}, short leg in ${c}`;
    case "button": return `Button with its first leg in ${a}`;
    case "probe": return `${a.replace(/^scope\.(\d)/, "Oscilloscope channel $1").replace(/^logic\.(\d)/, "Logic analyzer D$1")} on ${b}`;
    case "supply": return `Bench supply on, set to ${a} V and at most ${b} A, red lead on ${c}, black lead on ${d}`;
    case "meter": return `Multimeter on ${a}, red probe on ${b}, black probe on ${c}`;
    default: {
      const { title, legs, turns } = CATALOG[KINDS.find((known) => known === kind)!];
      if (turns) return `${title} with its ${legs[0].name} in ${a}${b ? `, turned ${Number(b) === 2 ? "round" : `by ${b} quarter turn${b === "1" ? "" : "s"}`}` : ""}`;
      return kind === "diode" || kind === "ceramic" || kind === "electrolytic"
        ? `${title} ${kind === "diode" ? a : formatFarads(Number(a))}, ${legs[0].name} in ${b}, ${legs[1].name} in ${c}`
        : `${title}, ${legs[0].name} in ${a}, ${legs[1].name} in ${b}`;
    }
  }
}

type Props = {
  step: Step;
  language: Language;
  /** Which module or project this belongs to. */
  crumbs: ReactNode;
  /** "Step 2 of 4". */
  count: string;
  /** What is on the bench at first, when that is not what the challenge says. */
  start?: { board: Board; code: string | undefined };
  /** Links to the steps around this one. */
  nav: ReactNode;
};

/** A step of the course or a milestone of a project: its text beside a bench that judges it. */
export function StepPage({ step, language, crumbs, count, start: given, nav }: Props) {
  useTitle(step.title);
  const [chosen, setChosen] = useState(0);
  const challenge = step.challenges[chosen];
  const key = workKey(step, challenge);
  const work = useStore((s) => workOn(s, key));
  const done = useStore((s) => step.challenges.map((c) => (workOn(s, workKey(step, c)).done ? "1" : "0")).join(""));
  const start = useMemo(() => given ?? { board: layout(challenge.bench), code: challenge.code }, [given, challenge]);
  /** Counts "Start again", which gives a bench on which nothing was ever destroyed. */
  const [again, setAgain] = useState(0);

  return (
    <Workbench
      id={`${key}/${again}`}
      board={work.board ?? start.board}
      code={start.code === undefined ? undefined : (work.code ?? start.code)}
      language={language}
      close
      onBoard={(board) => patchWork(key, { board })}
      onCode={(code) => patchWork(key, { code })}
      task={{ checks: challenge.check, onGraded: (result) => result.passed && patchWork(key, { done: true }) }}
      header={<h2 className="h3">Your bench</h2>}
      actions={
        <button className="btn btn-sm btn-ghost" onClick={() => { patchWork(key, { board: undefined, code: undefined }); setAgain((n) => n + 1); }}>
          <RotateCcw className="icon" aria-hidden="true" />Start again
        </button>
      }
      lesson={
        <article className="step-text" aria-label="Lesson">
          <p className="crumbs">{crumbs}</p>
          <p className="step-count">
            {count}
            {!done.includes("0") && <span className="done-chip"><Check className="icon" aria-hidden="true" />Done</span>}
          </p>
          <h1>{step.title}</h1>
          <div className="md" dangerouslySetInnerHTML={html(step.lesson)} />
          {step.challenges.length > 1 && (
            <div className="challenges" role="group" aria-label="Challenges">
              {step.challenges.map((c, i) => (
                <button key={c.id} className={`challenge-tab${i === chosen ? " challenge-cur" : ""}${done[i] === "1" ? " challenge-done" : ""}`} aria-pressed={i === chosen} onClick={() => setChosen(i)}>
                  {done[i] === "1" ? <Check className="icon" aria-label="Done" /> : <span className="challenge-n">{i + 1}</span>}
                  Challenge {i + 1}
                </button>
              ))}
            </div>
          )}
          <Task key={key} challenge={challenge} taskKey={key} hints={work.hints} />
          <nav className="step-nav" aria-label="Steps">
            {nav}
          </nav>
        </article>
      }
    />
  );
}

/** What to do, the hints one at a time, and the solution. */
function Task({ challenge, taskKey, hints }: { challenge: Challenge; taskKey: string; hints: number }) {
  const [shown, setShown] = useState(false);
  const { solution } = challenge;
  return (
    <>
      <section className="task-card" aria-labelledby="task-title">
        <h2 id="task-title" className="task-title">Your task</h2>
        <div className="task-body md" dangerouslySetInnerHTML={html(challenge.task)} />
        <p className="task-note">Set it up on the bench, then press Check.</p>
      </section>
      <ol className="hint-list" aria-label="Hints" aria-live="polite">
        {challenge.hints.slice(0, hints).map((hint) => <li key={hint}>{hint}</li>)}
      </ol>
      <div className="actions">
        {hints < challenge.hints.length && <button className="btn btn-sm btn-hint" onClick={() => patchWork(taskKey, { hints: hints + 1 })}>Show a hint ({hints + 1} of {challenge.hints.length})</button>}
        <button className="btn btn-sm btn-ghost" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? "Hide the solution" : "Show the solution"}</button>
      </div>
      {shown && (
        <section className="md" aria-label="Solution">
          {solution.bench.length > 0 && <ul>{solution.bench.map((line) => <li key={line}>{inWords(line)}</li>)}</ul>}
          {solution.code !== undefined && <pre tabIndex={0}><code>{solution.code}</code></pre>}
        </section>
      )}
    </>
  );
}
