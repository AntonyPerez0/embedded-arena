import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, FileUp, RotateCcw, X } from "lucide-react";
import { useParams } from "react-router-dom";
import { PrivacyLink } from "../components/PrivacyLink";
import { Spreadsheet } from "../components/Spreadsheet";
import type { OfficeTask as Task, OfficeUnit } from "../content/office.ts";
import { gradeFile, gradeSheet, type Judged } from "../grader/office.ts";
import { html } from "../lib/markdown.ts";
import { Link } from "../lib/router";
import { save } from "../lib/save.ts";
import { useTitle } from "../lib/title";
import { FileProblem, FILE_KINDS, MAX_FILE } from "../office/package.ts";
import { calculate } from "../office/sheet.ts";
import { finish, keepSheet } from "../state/office.ts";
import { patchOffice, useStore } from "../state/store";
import NotFound from "./NotFound";
import { entriesOf, TASKS } from "./office.ts";

/** What a check said about the work, or why a file could not be opened. */
type Outcome = { judged: Judged[] } | { refused: string };

export default function OfficeTask() {
  const { task: id } = useParams();
  const at = TASKS.findIndex(({ task }) => task.id === id);
  return at < 0 ? <NotFound /> : <TaskPage key={id} at={at} />;
}

function TaskPage({ at }: { at: number }) {
  const { unit, task, n } = TASKS[at];
  useTitle(task.title);
  const done = useStore((s) => s.office.done.includes(task.id));
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [hints, setHints] = useState(0);
  const [before, after] = [TASKS[at - 1]?.task, TASKS[at + 1]?.task];
  const show = (outcome: Outcome | null) => {
    setOutcome(outcome);
    if (outcome && "judged" in outcome && outcome.judged.every(({ problems }) => problems.length === 0)) patchOffice((office) => finish(office, task.id));
  };
  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb"><Link to="/office">Office</Link><span aria-hidden="true">/</span><span>{unit.title}</span></nav>
      <div className="step-grid office-task">
        <article className="step-text">
          <div className="step-count">
            Task {n + 1} of {unit.tasks.length}
            {done && <span className="done-chip"><Check className="icon" aria-hidden="true" /> Done</span>}
          </div>
          <h1>{task.title}</h1>
          <div className="md" dangerouslySetInnerHTML={html(task.lesson)} />
        </article>
        <div className="office-work">
          <section className="task-card" aria-labelledby="task">
            <h2 id="task" className="task-title">Your task</h2>
            <div className="md task-body" dangerouslySetInnerHTML={html(task.steps.map((step) => `1. ${step}`).join("\n"))} />
          </section>
          {unit.file ? <FileWork task={task} file={unit.file} onOutcome={show} /> : <SheetWork task={task} onOutcome={show} />}
          <Result outcome={outcome} next={after} />
          <section className="hints" aria-label="Hints">
            <ol className="hint-list">{task.hints.slice(0, hints).map((hint) => <li key={hint} dangerouslySetInnerHTML={html(hint)} />)}</ol>
            {hints < task.hints.length && <button className="btn btn-sm btn-hint" onClick={() => setHints(hints + 1)}>Show a hint ({hints + 1} of {task.hints.length})</button>}
          </section>
          <nav className="step-nav" aria-label="Tasks">
            {before ? <Link className="btn btn-sm" to={`/office/${before.id}`}>Back: {before.title}</Link> : <span />}
            {after && <Link className="btn btn-sm" to={`/office/${after.id}`}>Next: {after.title}</Link>}
          </nav>
        </div>
      </div>
    </>
  );
}

type WorkProps = { task: Task; onOutcome: (outcome: Outcome | null) => void };

function SheetWork({ task, onOutcome }: WorkProps) {
  const start = useMemo(() => entriesOf(task.sheet!), [task]);
  const entries = useStore((s) => s.office.sheets[task.id]) ?? start;
  const [rows, columns] = [Math.max(task.sheet!.length + 1, 8), Math.max(...task.sheet!.map((row) => row.length)) + 1];
  return (
    <>
      <Spreadsheet name="Sheet1" entries={entries} rows={rows} columns={Math.max(columns, 5)} onChange={(cells) => {
        patchOffice((office) => keepSheet(office, task.id, cells));
        onOutcome(null);
      }} />
      <div className="actions">
        <button className="btn btn-primary" onClick={() => onOutcome({ judged: gradeSheet(task, calculate("Sheet1", entries).sheet) })}>Check</button>
        <button className="btn btn-ghost" onClick={() => {
          patchOffice((office) => keepSheet(office, task.id));
          onOutcome(null);
        }}><RotateCcw className="icon" aria-hidden="true" /> Start again</button>
      </div>
    </>
  );
}

function FileWork({ task, file: { kind, starter }, onOutcome }: WorkProps & { file: NonNullable<OfficeUnit["file"]> }) {
  const [over, setOver] = useState(false);
  const [name, setName] = useState("");
  /** Counts the files, so that a slow one does not answer for the one after it. */
  const latest = useRef(0);
  const { app } = FILE_KINDS[kind];
  const url = `${import.meta.env.BASE_URL}office/${starter}`;

  const check = async (file: File | undefined) => {
    if (!file) return;
    const turn = ++latest.current;
    setName(file.name);
    onOutcome(null);
    let outcome: Outcome;
    try {
      // The reader refuses a file of this size. Read no more of it than it needs to say so.
      const own = new Uint8Array(await file.slice(0, MAX_FILE + 1).arrayBuffer());
      const response = await fetch(url);
      if (!response.ok) throw new FileProblem("The starter file could not be loaded to compare with yours. Check your connection and drop the file again.");
      outcome = { judged: await gradeFile(task, kind, own, new Uint8Array(await response.arrayBuffer())) };
    } catch (error) {
      if (!(error instanceof FileProblem)) console.warn(error);
      outcome = { refused: error instanceof FileProblem ? error.message : `This file could not be read. Close it in ${app}, save a new copy, and drop that.` };
    }
    if (turn === latest.current) onOutcome(outcome);
  };

  /** A download that the browser makes itself does not pass the service worker, and so fails without a connection. */
  const download = async () => {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${starter}: ${response.status}`);
      save(starter, await response.blob());
    } catch (error) {
      console.warn(error);
      onOutcome({ refused: "The starter file could not be loaded. Check your connection and try again." });
    }
  };

  useEffect(() => {
    // A file that lands beside the box would otherwise open in place of the page.
    const hold = (event: DragEvent) => event.preventDefault();
    window.addEventListener("dragover", hold);
    window.addEventListener("drop", hold);
    return () => {
      window.removeEventListener("dragover", hold);
      window.removeEventListener("drop", hold);
    };
  }, []);

  return (
    <div className="office-file">
      <button className="btn" onClick={() => void download()}><Download className="icon" aria-hidden="true" /> Download {starter}</button>
      <label className={over ? "office-drop office-drop-over" : "office-drop"} onDragEnter={() => setOver(true)} onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void check(event.dataTransfer.files[0]);
      }}>
        <FileUp className="icon" aria-hidden="true" />
        <span><b>Drop your .{kind} file here</b>, or choose it</span>
        <span className="small muted">{name ? `Last file: ${name}. After a change, save it and drop it again.` : "It is opened in your browser and never leaves it."}</span>
        <input className="visually-hidden" type="file" accept={`.${kind}`} aria-label={`Your ${app} file`} onChange={(event) => {
          void check(event.target.files?.[0]);
          // The same file can be chosen again after a change.
          event.target.value = "";
        }} />
      </label>
      <PrivacyLink />
    </div>
  );
}

function Result({ outcome, next }: { outcome: Outcome | null; next?: Task }) {
  const judged = outcome && "judged" in outcome ? outcome.judged : [];
  const passed = judged.filter(({ problems }) => problems.length === 0).length;
  return (
    <div className="office-result" role="status" aria-label="Result of the check">
      {outcome && "refused" in outcome && <p className="banner banner-fail">{outcome.refused}</p>}
      {judged.length > 0 && (
        <>
          <div className={passed === judged.length ? "banner banner-pass" : "banner banner-fail"}>
            <span>{passed === judged.length ? "Everything is there. This task is done." : `${passed} of ${judged.length} right. Look at the rest below.`}</span>
            {passed === judged.length && next && <Link className="btn btn-sm btn-primary" to={`/office/${next.id}`}>Next task</Link>}
          </div>
          <ul className="tests">
            {judged.map(({ name, problems }) => (
              <li key={name} className={problems.length ? "t-fail" : "t-pass"}>
                <span className="t-icon">{problems.length ? <X className="icon" role="img" aria-label="Not yet" /> : <Check className="icon" role="img" aria-label="Right" />}</span>
                <div className="t-body">
                  <div className="t-name">{name}</div>
                  {problems.length === 1 && <p>{problems[0]}</p>}
                  {problems.length > 1 && <ul>{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
