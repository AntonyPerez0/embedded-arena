import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { Line, Question, Ref } from "../content/career.ts";
import { PrivacyLink } from "../components/PrivacyLink";
import { Link } from "../lib/router";
import { useTitle } from "../lib/title";
import { evidence, readAd, type Asked, type Item } from "../state/career.ts";
import { update, useStore } from "../state/store";
import { CAREER } from "./career.ts";
import { useItems } from "./site.ts";

type Items = ReadonlyMap<Ref, Item>;

export default function Career() {
  useTitle("Career");
  const items = useItems();
  return (
    <div className="career">
      <div className="page-head">
        <h1>Career</h1>
        <p>What job ads ask for, and what you have done about it here. Everything on this page is worked out from the steps, projects, sprints and files that you finished.</p>
        <p className="muted">The site is practice. It gives no certificate, and it cannot promise you a job.</p>
      </div>
      <Table items={items} />
      <Ad items={items} />
      <Resume items={items} />
      <Interview items={items} />
    </div>
  );
}

const Links = ({ items }: { items: Item[] }) => (
  <ul className="career-links">
    {items.map(({ ref, title, to }) => <li key={ref}><Link to={to}>{title}</Link></li>)}
  </ul>
);

/** On a phone each row stands as a block, and the roles keep it a table for a screen reader. */
function Table({ items }: { items: Items }) {
  return (
    <section aria-labelledby="ads">
      <h2 id="ads">What the ads ask for</h2>
      <table className="career-table" role="table" aria-labelledby="ads">
        <thead role="rowgroup">
          <tr role="row"><th role="columnheader" scope="col">The ad says</th><th role="columnheader" scope="col">Where you learn it</th><th role="columnheader" scope="col">Your evidence</th></tr>
        </thead>
        <tbody role="rowgroup">{CAREER.lines.map((line) => <Row key={line.ad} line={line} items={items} />)}</tbody>
      </table>
    </section>
  );
}

function Row({ line: { ad, where, by }, items }: { line: Line; items: Items }) {
  const { finished, open } = evidence(items, by);
  // What was begun comes before what was never touched.
  const next = open.find(({ done }) => done > 0) ?? open[0];
  return (
    <tr role="row">
      <th role="rowheader" scope="row">{ad}</th>
      <td role="cell">{where}</td>
      <td role="cell">
        <div className="bar" aria-hidden="true"><span style={{ width: `${(finished.length / by.length) * 100}%` }} /></div>
        <p><b>{finished.length} of {by.length} finished</b></p>
        {finished.length > 0 && <Links items={finished} />}
        {next && <p>{finished.length === 0 ? "Start with" : "Next"}: <Link to={next.to}>{next.title}</Link></p>}
      </td>
    </tr>
  );
}

function Ad({ items }: { items: Items }) {
  const ad = useStore((s) => s.ad);
  // Reading a long ad may take longer than a key press.
  const text = useDeferredValue(ad);
  const { taught, missing, unknown } = useMemo(() => readAd(CAREER.skills, text), [text]);
  const isDone = ({ skill }: Asked) => evidence(items, skill.by).open.length === 0;
  const done = taught.filter(isDone);
  const open = taught.filter((asked) => !isDone(asked));
  return (
    <section aria-labelledby="your-ad">
      <h2 id="your-ad">Check a job ad</h2>
      <label htmlFor="ad">Paste the text of an ad. It stays in this browser.</label>
      <PrivacyLink />
      <textarea id="ad" className="stdin career-ad" rows={8} value={ad} spellCheck={false} onChange={(e) => update((s) => ({ ...s, ad: e.target.value }))} />
      <p role="status">
        {text.trim() !== "" && (taught.length + missing.length === 0
          ? "No requirement was recognized in this text."
          : `${taught.length + missing.length} requirements recognized: ${done.length} done, ${open.length} covered but not finished, ${missing.length} not taught here.`)}
      </p>
      {text.trim() !== "" && <p className="muted small">This looks for words and does not understand the ad, so it can miss a requirement or take one for another. The quotes show what it went by.</p>}
      <Group title="Done" asked={done} items={items} />
      <Group title="Covered, not finished yet" asked={open} items={items} />
      <Group title="Not taught here" asked={missing} items={items} />
      {unknown.length > 0 && (
        <details className="card">
          <summary>Lines in which nothing was recognized ({unknown.length})</summary>
          <ul>{unknown.map((line) => <li key={line}>{line}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

function Group({ title, asked, items }: { title: string; asked: Asked[]; items: Items }) {
  if (asked.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3>{title} ({asked.length})</h3>
      <ul className="career-asked">
        {asked.map(({ skill: { name, by, note }, quotes }) => {
          const { finished, open } = evidence(items, by);
          return (
            <li key={name} className="card">
              <h4>{name}</h4>
              {quotes.map((quote) => <blockquote key={quote}>{quote}</blockquote>)}
              {note && <p className="small">{note}</p>}
              {finished.length > 0 && <div className="career-proof"><span>Finished</span><Links items={finished} /></div>}
              {open.length > 0 && <div className="career-proof"><span>To do</span><Links items={open} /></div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Resume({ items }: { items: Items }) {
  const [copied, setCopied] = useState("");
  const lines = CAREER.resume.filter(({ needs }) => evidence(items, needs).open.length === 0).map(({ text }) => text);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.map((line) => `- ${line}`).join("\n"));
      setCopied("Copied.");
    } catch {
      setCopied("The browser did not allow copying. Select the lines and copy them yourself.");
    }
  };
  return (
    <section aria-labelledby="resume">
      <h2 id="resume">Lines for your resume</h2>
      {lines.length === 0 ? <p>Nothing to show yet. A line appears here when you finish a project, a group of modules, all three sprints, or the tasks for one Office program.</p> : (
        <>
          <p>These are samples, made only from what you finished here. Put them in your own words, and keep only what you can explain. If you also ran a project on a real Pico, say so.</p>
          <ul className="career-resume" aria-labelledby="resume">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
          <div className="actions">
            <button className="btn" onClick={() => void copy()}><Copy className="icon" aria-hidden="true" /> Copy the lines</button>
            <span role="status">{copied}</span>
          </div>
        </>
      )}
    </section>
  );
}

function Interview({ items }: { items: Items }) {
  const { questions } = CAREER;
  const [at, setAt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) heading.current!.focus();
  }, [at]);
  const go = (to: number) => {
    moved.current = true;
    setAt(to);
  };
  return (
    <section aria-labelledby="interview">
      <h2 id="interview">Interview practice</h2>
      <p>Answer out loud, as you would in the room, or write it down. Then compare. For short questions with one right answer, play the interview questions in <Link to="/deathmatch">Deathmatch</Link>.</p>
      <div className="card">
        <p className="muted small">Question {at + 1} of {questions.length}</p>
        <h3 ref={heading} tabIndex={-1}>{questions[at].prompt}</h3>
        <Answer key={questions[at].id} question={questions[at]} items={items} />
        <div className="actions">
          <button className="btn btn-sm" disabled={at === 0} onClick={() => go(at - 1)}>Previous question</button>
          <button className="btn btn-sm" disabled={at === questions.length - 1} onClick={() => go(at + 1)}>Next question</button>
        </div>
      </div>
    </section>
  );
}

function Answer({ question: { points, by }, items }: { question: Question; items: Items }) {
  const [shown, setShown] = useState(false);
  const [said, setSaid] = useState<string[]>([]);
  const list = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (shown) list.current!.focus();
  }, [shown]);
  return (
    <>
      <label className="career-answer">Your answer, if you want to write it. It is not kept.<textarea className="stdin" rows={4} /></label>
      {!shown ? <button className="btn btn-primary" onClick={() => setShown(true)}>Show what a good answer has in it</button> : (
        <>
          <fieldset ref={list} tabIndex={-1} className="career-points">
            <legend>Tick what you said</legend>
            {points.map((point) => (
              <label key={point}>
                <input type="checkbox" checked={said.includes(point)} onChange={(e) => setSaid(e.target.checked ? [...said, point] : said.filter((other) => other !== point))} />
                <span>{point}</span>
              </label>
            ))}
          </fieldset>
          <p role="status">{said.length === points.length ? <><Check className="icon ic-good" aria-hidden="true" /> You had all {points.length} points.</> : `${said.length} of ${points.length} points.`}</p>
          {by.length > 0 && <div className="career-proof"><span>Read up on it</span><Links items={by.map((ref) => items.get(ref)!)} /></div>}
        </>
      )}
    </>
  );
}
