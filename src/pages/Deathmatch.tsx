import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Check, Heart, X } from "lucide-react";
import { withUnit } from "../components/fields";
import { TRACE, drawScope } from "../components/screens.ts";
import { DRILL_KINDS, isRight, readNumber, repaired, unpack, type Drill, type DrillKind, type Picture, type Screen } from "../content/drills.ts";
import { html } from "../lib/markdown.ts";
import { useTitle } from "../lib/title";
import { LIVES, isDue, isOver, judged, lineUp, next, noted, shuffled, startRun, type Run } from "../state/drills.ts";
import { getState, update, useStore } from "../state/store";
import { DRILLS, KINDS, PICTURES } from "./drills.ts";

const times = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function Deathmatch() {
  useTitle("Deathmatch");
  const [run, setRun] = useState<Run | null>(null);
  const [chosen, setChosen] = useState<DrillKind[]>(KINDS);
  const picked = DRILLS.filter(({ kind }) => chosen.includes(kind));
  const start = (review: boolean) => {
    const { cards } = getState().drills;
    const drills = review ? picked.filter(({ id }) => isDue(cards[id], Date.now())) : picked;
    setRun(startRun(lineUp(drills, cards, Date.now(), Math.random), review ? Infinity : LIVES));
  };
  if (!run) return <Lobby chosen={chosen} onChosen={setChosen} onStart={start} />;
  if (isOver(run)) return <Results run={run} onAgain={() => start(false)} onLeave={() => setRun(null)} />;
  return (
    <Round
      key={run.at}
      run={run}
      onAnswer={(right) => {
        const after = judged(run, right);
        update((state) => noted(state, run.queue[run.at].id, right, after, Date.now()));
        return after;
      }}
      onNext={(after) => setRun(next(after))}
      onLeave={() => setRun(null)}
    />
  );
}

function Lobby({ chosen, onChosen, onStart }: { chosen: DrillKind[]; onChosen: (kinds: DrillKind[]) => void; onStart: (review: boolean) => void }) {
  const { cards, best } = useStore((s) => s.drills);
  const count = (kinds: DrillKind[]) => {
    const drills = DRILLS.filter(({ kind }) => kinds.includes(kind));
    return { all: drills.length, seen: drills.filter(({ id }) => cards[id]).length, due: drills.filter(({ id }) => isDue(cards[id], Date.now())).length };
  };
  const total = count(KINDS);
  const { due } = count(chosen);
  return (
    <div className="learn-index">
      <div className="page-head">
        <h1>Deathmatch</h1>
        <p>Quick drills in a row. A wrong answer costs one of your {LIVES} lives, and every answer is explained. What you get right comes back for review after a day, then after longer and longer breaks. What you miss comes back at once.</p>
        <p className="muted small">The register values, races, volatile bugs, circuits and scope pictures are not made up: each answer was checked by building the code with the site's compiler and running it on the emulated Pico, or by solving the circuit.</p>
      </div>
      <dl className="dm-stats">
        <div><dt>Longest streak</dt><dd>{best}</dd></div>
        <div><dt>Drills seen</dt><dd>{total.seen} of {total.all}</dd></div>
        <div><dt>Due for review</dt><dd>{total.due}</dd></div>
      </dl>
      <h2 className="h3" id="kinds">What to practise</h2>
      <div className="dm-kinds" role="group" aria-labelledby="kinds">
        {KINDS.map((kind) => {
          const { all, seen, due } = count([kind]);
          return (
            <label key={kind} className="dm-kind">
              <input type="checkbox" checked={chosen.includes(kind)} onChange={(e) => onChosen(e.target.checked ? [...chosen, kind] : chosen.filter((other) => other !== kind))} />
              <span>
                <b>{DRILL_KINDS[kind].title}</b>
                <span className="muted small">{seen} of {all} seen{due > 0 && `, ${due} due`}</span>
              </span>
            </label>
          );
        })}
      </div>
      <div className="actions">
        <button className="btn btn-lg btn-brand" disabled={chosen.length === 0} onClick={() => onStart(false)}>Start</button>
        {due > 0 && <button className="btn btn-lg" onClick={() => onStart(true)}>Review only what is due ({due})</button>}
      </div>
      {chosen.length === 0 && <p className="muted">Choose at least one kind.</p>}
    </div>
  );
}

function Hud({ run, onLeave }: { run: Run; onLeave: () => void }) {
  return (
    <div className="hud">
      <div className="hud-streak">
        <div className="hud-n" data-streak>{run.streak}</div>
        <div className="hud-l">Streak</div>
      </div>
      <div className="hud-mid">
        <h1 className="hud-mode">Deathmatch</h1>
        {run.lives === Infinity ? <span className="hud-sub">Review, no lives to lose</span> : (
          <span className="hud-lives" role="img" aria-label={`${times(run.lives, "life", "lives")} left`}>
            {Array.from({ length: LIVES }, (_, i) => <Heart key={i} className={i < run.lives ? "icon" : "icon life-lost"} aria-hidden="true" />)}
          </span>
        )}
        <div className="hud-sub">Drill {run.at + 1} of {run.queue.length}</div>
      </div>
      <button className="btn btn-sm btn-ghost hud-quit" onClick={onLeave}>Leave</button>
    </div>
  );
}

function Round({ run, onAnswer, onNext, onLeave }: { run: Run; onAnswer: (right: boolean) => Run; onNext: (after: Run) => void; onLeave: () => void }) {
  const drill = run.queue[run.at];
  const [given, setGiven] = useState<string | null>(null);
  const [after, setAfter] = useState(run);
  const title = useRef<HTMLHeadingElement>(null);
  const verdict = useRef<HTMLHeadingElement>(null);
  const answer = (text: string) => {
    if (given !== null) return;
    setGiven(text);
    setAfter(onAnswer(isRight(drill, text)));
  };
  // What is new on the page gets the focus, so that the keyboard and a screen reader go on from there.
  useEffect(() => {
    window.scrollTo(0, 0);
    title.current!.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (given === null) return;
    verdict.current!.focus({ preventScroll: true });
    verdict.current!.parentElement!.scrollIntoView({ block: "nearest" });
  }, [given]);
  const right = given !== null && isRight(drill, given);
  return (
    <div className="learn-index">
      <Hud run={after} onLeave={onLeave} />
      <section className="rep" aria-labelledby="drill">
        <h2 id="drill" ref={title} tabIndex={-1} className="rep-type">{DRILL_KINDS[drill.kind].title}</h2>
        <div className="rep-prompt md" dangerouslySetInnerHTML={html(drill.prompt)} />
        <Question drill={drill} given={given} onAnswer={answer} />
        {given !== null && (
          <div className={right ? "verdict verdict-right" : "verdict"}>
            <h3 ref={verdict} tabIndex={-1}>{right ? "Right" : "Not right"}</h3>
            {!right && <p><Solution drill={drill} /></p>}
            {drill.asks === "line" && <><p>With the bug repaired:</p><pre tabIndex={0}><code>{repaired(drill)}</code></pre></>}
            <div className="md" dangerouslySetInnerHTML={html(drill.why)} />
            <button className="btn btn-primary" onClick={() => onNext(after)}>{isOver(next(after)) ? "See the result" : "Next drill"}</button>
          </div>
        )}
      </section>
    </div>
  );
}

const inHex = (n: number) => (n < 10 ? String(n) : `0x${n.toString(16).toUpperCase()}, which is ${n}`);

function Solution({ drill }: { drill: Drill }) {
  if (drill.asks === "number") return <>The answer is <b>{inHex(drill.answer)}</b>.</>;
  if (drill.asks === "line") return <>The answer is <b>{drill.lines.map((line) => `line ${line}`).join(" or ")}</b>.</>;
  return <>The answer is: <b>{drill.answer}</b></>;
}

function Question({ drill, given, onAnswer }: { drill: Drill; given: string | null; onAnswer: (text: string) => void }) {
  const code = drill.code !== undefined && <pre className="codeblock" tabIndex={0}><code>{drill.code}</code></pre>;
  if (drill.asks === "number") return <>{code}<NumberField given={given} onAnswer={onAnswer} /></>;
  if (drill.asks === "line") return <Lines drill={drill} given={given} onAnswer={onAnswer} />;
  return (
    <>
      {code}
      {drill.scope && <ScopePicture scope={drill.scope} picture={PICTURES[drill.id]} />}
      <Choices drill={drill} given={given} onAnswer={onAnswer} />
    </>
  );
}

function NumberField({ given, onAnswer }: { given: string | null; onAnswer: (text: string) => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // A slip of the finger is no answer, and costs no life.
    if (readNumber(text) === null) setProblem(true);
    else onAnswer(text);
  };
  return (
    <form onSubmit={submit}>
      <label htmlFor="value">Your answer, such as 0x1F, 0b11111 or 31</label>
      <div className="rep-answer">
        <input id="value" className="answer-input" value={text} readOnly={given !== null} onChange={(e) => { setText(e.target.value); setProblem(false); }} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-invalid={problem} aria-describedby={problem ? "value-problem" : undefined} />
        <button className="btn btn-primary" disabled={given !== null}>Answer</button>
      </div>
      {problem && <p id="value-problem" className="bad" role="alert">That is not a whole number. Write it in hex, binary or decimal.</p>}
    </form>
  );
}

/** How an answer looks once the drill is judged. */
const mark = (isAnswer: boolean, isGiven: boolean) => (isAnswer ? " marked-right" : isGiven ? " marked-wrong" : "");

function Lines({ drill, given, onAnswer }: { drill: Extract<Drill, { asks: "line" }>; given: string | null; onAnswer: (text: string) => void }) {
  return (
    <>
      <p className="muted small">Choose the line.</p>
      <div className="buglines" role="group" aria-label="Lines of the program">
        {drill.code!.split("\n").map((line, i) => {
          const n = String(i + 1);
          const inside = <><span className="ln"><span className="visually-hidden">Line </span>{n}</span><code>{line}</code></>;
          return line.trim() === "" || given !== null
            ? <div key={n} className={`bugline bugline-off${given === null ? "" : mark(isRight(drill, n), n === given)}`}>{inside}</div>
            : <button key={n} className="bugline" onClick={() => onAnswer(n)}>{inside}</button>;
        })}
      </div>
    </>
  );
}

function Choices({ drill, given, onAnswer }: { drill: Extract<Drill, { asks: "choice" }>; given: string | null; onAnswer: (text: string) => void }) {
  // In a new order each time, so that a review asks for the answer and not for its place.
  const choices = useMemo(() => shuffled([drill.answer, ...drill.wrong], Math.random), [drill]);
  return (
    <div className="choices" role="group" aria-label="Answers">
      {choices.map((choice) => {
        const state = given === null ? "" : mark(choice === drill.answer, choice === given);
        return (
          <button key={choice} className={`choice${state}`} disabled={given !== null} onClick={() => onAnswer(choice)}>
            {state === " marked-right" && <Check className="icon ic-good" aria-label="Right answer" />}
            {state === " marked-wrong" && <X className="icon ic-bad" aria-label="Your answer" />}
            <span>{choice}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The scope's screen as it was recorded, with the settings that one needs to read it. */
function ScopePicture({ scope, picture }: { scope: Screen; picture: Picture }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { seconds, volts, shift, level, alt } = scope;
  useEffect(() => drawScope(canvas.current!, unpack(picture, seconds), { volts, shift, level, source: 1, cursors: null }), [picture, seconds, volts, shift, level]);
  return (
    <figure className="dm-scope">
      <canvas ref={canvas} width={800} height={480} className="screen" role="img" aria-label={`Oscilloscope screen, 10 divisions wide and 8 high. ${alt}`} />
      <figcaption>
        <span>{withUnit(seconds, "s")} per division</span>
        {picture.map((runs, i) => runs && <span key={i}><i style={{ background: TRACE[i] }} aria-hidden="true" />Channel {i + 1}: {withUnit(volts[i], "V")} per division</span>)}
      </figcaption>
    </figure>
  );
}

function Results({ run, onAgain, onLeave }: { run: Run; onAgain: () => void; onLeave: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    title.current!.focus({ preventScroll: true });
  }, []);
  const { missed, longest, at, lives } = run;
  return (
    <div className="learn-index">
      <section className={lives === 0 ? "death" : "death cleared"}>
        <h1 ref={title} tabIndex={-1}>{lives === 0 ? "Out of lives" : "All done"}</h1>
        <p className="death-sub">{at - missed.length} of {at} right. Longest streak in this run: {longest}.</p>
        {missed.length > 0 && (
          <>
            <h2 className="h3">What you missed</h2>
            <ul className="dm-missed">
              {missed.map((drill) => <li key={drill.id}><b>{DRILL_KINDS[drill.kind].title}</b><div className="md" dangerouslySetInnerHTML={html(drill.prompt)} /></li>)}
            </ul>
            <p className="muted">These come first in your next run.</p>
          </>
        )}
        <div className="death-actions">
          <button className="btn btn-primary" onClick={onAgain}>Play again</button>
          <button className="btn" onClick={onLeave}>Back to the start</button>
        </div>
      </section>
    </div>
  );
}
