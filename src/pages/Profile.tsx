import { useEffect, useRef, useState } from "react";
import { Download, FileUp } from "lucide-react";
import { Select } from "../components/fields";
import { PrivacyLink } from "../components/PrivacyLink";
import { SPRINTS } from "../content/sprint.ts";
import { Link } from "../lib/router";
import { save } from "../lib/save.ts";
import { useTitle } from "../lib/title";
import { readBackup, writeBackup } from "../state/backup.ts";
import { isFinished, type Item } from "../state/career.ts";
import { TEXT_SCALES, getState, isDone, patchSettings, update, useStore, type State, type Theme } from "../state/store";
import { PROJECTS, STEPS } from "./course";
import { DRILLS } from "./drills.ts";
import { TASKS } from "./office.ts";
import { sprintsOver, useItems } from "./site.ts";

type Count = { name: string; to: string; done: number; of: number; unit: string };

/** What is finished in some progress: this browser's, or that of a file. */
function countAll(state: State): Count[] {
  const milestones = PROJECTS.flatMap(({ steps }) => steps);
  return [
    { name: "Learn", to: "/learn", done: STEPS.filter(({ step }) => isDone(state, step)).length, of: STEPS.length, unit: "steps done" },
    { name: "Projects", to: "/projects", done: milestones.filter((step) => isDone(state, step)).length, of: milestones.length, unit: "milestones done" },
    { name: "Deathmatch", to: "/deathmatch", done: DRILLS.filter(({ id }) => state.drills.cards[id]).length, of: DRILLS.length, unit: "drills seen" },
    { name: "Sprint", to: "/sprint", done: sprintsOver(state.sprint), of: SPRINTS, unit: "sprints finished" },
    { name: "Office", to: "/office", done: TASKS.filter(({ task }) => state.office.done.includes(task.id)).length, of: TASKS.length, unit: "tasks done" },
  ];
}

export default function Profile() {
  useTitle("Profile");
  return (
    <div className="learn-index profile">
      <div className="page-head">
        <h1>Profile</h1>
        <p>There is no account. Your progress and your settings are kept in this browser, on this device, and nowhere else.</p>
      </div>
      <Progress />
      <Settings />
      <Backup />
      <section aria-labelledby="offline">
        <h2 id="offline">Without a connection</h2>
        <p>After your first visit the site also opens offline, with all lessons, drills, sprints and Office tasks. The compiler and the 3D view of the Bench are larger. The browser keeps them once you have used them.</p>
      </section>
    </div>
  );
}

function Progress() {
  const state = useStore((s) => s);
  const items = useItems();
  const modules = [...items.values()].filter((item: Item) => item.ref.startsWith("module "));
  return (
    <section aria-labelledby="progress">
      <h2 id="progress">Progress</h2>
      <ul className="profile-counts">
        {countAll(state).map(({ name, to, done, of, unit }) => (
          <li key={name} className="stat">
            <Link to={to}>{name}</Link>
            <p><b>{done}</b> of {of} {unit}</p>
            <div className="bar" aria-hidden="true"><span style={{ width: `${(done / of) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
      <p>{modules.filter(isFinished).length} of {modules.length} modules are finished, and your longest streak in Deathmatch is {state.drills.best}. <Link to="/career">Career</Link> shows how that answers a job ad.</p>
    </section>
  );
}

const THEME_NAMES: [Theme, string][] = [["system", "As the device"], ["dark", "Dark"], ["light", "Light"]];
const SIZE_NAMES = ["Default", "Large", "Larger", "Largest"];

function Settings() {
  const { theme, textScale } = useStore((s) => s.settings);
  return (
    <section aria-labelledby="settings">
      <h2 id="settings">Settings</h2>
      <div className="row profile-settings">
        <Select label="Theme" value={theme} options={THEME_NAMES} onChange={(theme) => patchSettings({ theme })} />
        <Select label="Text size" value={textScale} options={TEXT_SCALES.map((scale, i) => [scale, SIZE_NAMES[i]] as const)} onChange={(textScale) => patchSettings({ textScale })} />
      </div>
    </section>
  );
}

/** Each unit is a plural noun and what was done with it, so one of them drops the noun's s. */
const inWords = (counts: Count[]) => counts.map(({ done, unit }) => `${done} ${done === 1 ? unit.replace("s ", " ") : unit}`).join(", ");

function Backup() {
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  /** What a file holds, until the learner decides. */
  const [offered, setOffered] = useState<{ name: string; state: State } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const exportFile = () => {
    const name = `embedded-arena-${new Date().toISOString().slice(0, 10)}.json`;
    save(name, writeBackup(getState()));
    setMessage(`Saved ${name}.`);
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setMessage("");
    const state = readBackup(await file.text());
    setProblem(state ? "" : `${file.name} is not a progress file of this site. Nothing was changed.`);
    setOffered(state && { name: file.name, state });
    // The same file can be chosen again.
    input.current!.value = "";
  };
  const done = (text: string) => {
    setOffered(null);
    setMessage(text);
    input.current!.focus();
  };
  return (
    <section aria-labelledby="backup">
      <h2 id="backup">Your progress as a file</h2>
      <p>Save a file to keep your progress safe, or to go on in another browser. If you clear this browser's data, the file is the only copy. It holds your programs, circuits, answers and settings, and the job ad that you pasted, so be careful whom you give it to.</p>
      <div className="actions">
        <button className="btn" onClick={exportFile}><Download className="icon" aria-hidden="true" /> Export progress</button>
        <label className="btn profile-import"><FileUp className="icon" aria-hidden="true" /> Import a file
          <input ref={input} type="file" accept=".json,application/json" className="visually-hidden" onChange={(e) => void choose(e.target.files![0])} />
        </label>
      </div>
      <PrivacyLink />
      <p role="status">{message}</p>
      {problem && <p role="alert" className="bench-problem">{problem}</p>}
      {offered && <Offer {...offered} onDone={done} />}
    </section>
  );
}

function Offer({ name, state, onDone }: { name: string; state: State; onDone: (text: string) => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current!.focus(), []);
  return (
    <div className="card card-callout" role="group" aria-labelledby="replace">
      <h3 id="replace" ref={heading} tabIndex={-1}>Replace the progress in this browser?</h3>
      <p><b>In {name}:</b> {inWords(countAll(state))}.</p>
      <p><b>In this browser now:</b> {inWords(countAll(getState()))}.</p>
      <p>What is in this browser now is lost, unless you export it first.</p>
      <div className="actions">
        <button className="btn btn-danger" onClick={() => {
          update(() => state);
          onDone(`Your progress is now that of ${name}.`);
        }}>Replace</button>
        <button className="btn" onClick={() => onDone("Nothing was changed.")}>Cancel</button>
      </div>
    </div>
  );
}
