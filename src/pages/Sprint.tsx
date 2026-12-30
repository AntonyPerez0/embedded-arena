import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import { Burndown } from "../components/Burndown";
import { DAYS, SCALE, SPRINTS, YOU, type Option, type Story } from "../content/sprint.ts";
import { html } from "../lib/markdown.ts";
import { useTitle } from "../lib/title";
import { SLOTS, SLOTS_PER_POINT, WIP, asked, backlog, canWork, capacity, inFlight, matrix, nextStory, onBoard, presence, replay, waiting, type Asked, type Card, type Choice, type Entry, type Game, type Phase, type Stage } from "../state/sprint.ts";
import { update, useStore } from "../state/store";
import { PROJECT, nameOf } from "./sprint.ts";

const STEPS: [Phase, string][] = [["refine", "Refine"], ["estimate", "Estimate"], ["plan", "Plan"], ["board", "Board"], ["retro", "Retrospective"], ["lesson", "Look wider"]];
const COLUMNS: [Stage | "todo", string][] = [["todo", "To do"], ["build", "In progress"], ["review", "Review"], ["test", "Test"], ["done", "Done"]];
const points = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;
const slots = (n: number) => `${n} ${n === 1 ? "slot" : "slots"}`;

type Make = (choice: Choice) => void;

export default function Sprint() {
  useTitle("Sprint");
  const choices = useStore((s) => s.sprint);
  const { game, made } = useMemo(() => replay(PROJECT, choices), [choices]);
  const make: Make = (choice) => update((s) => ({ ...s, sprint: [...made, choice] }));
  const focus = useRef<HTMLHeadingElement>(null);
  const question = asked(PROJECT, game);
  /** Changes when something new is on the page that the learner has to read first. */
  const scene = game.said ? made.length : `${game.sprint} ${game.phase} ${question?.kind}`;
  const seen = useRef({ scene, choices: made.length });
  useEffect(() => {
    const before = seen.current;
    seen.current = { scene, choices: made.length };
    if (before.choices === made.length) return;
    // A button that was pressed and is gone takes the focus with it, so it goes to the heading too.
    if (before.scene !== scene || document.activeElement === document.body) focus.current?.focus({ preventScroll: true });
    if (before.scene !== scene) focus.current?.scrollIntoView({ block: "start" });
  }, [scene, made.length]);

  if (game.phase === "start") return <Lobby heading={focus} onJoin={() => make({ do: "join" })} />;
  const { goal } = PROJECT.sprints[game.sprint];
  return (
    <div className="sprint">
      <div className="sprint-head">
        <h1>Sprint</h1>
        {game.phase !== "over" && (
          <>
            <p><b>Sprint {game.sprint + 1} of {SPRINTS}.</b> Goal: {goal}</p>
            <ol className="sprint-steps">
              {STEPS.map(([phase, name]) => <li key={phase} aria-current={phase === game.phase ? "step" : undefined}>{name}</li>)}
            </ol>
          </>
        )}
      </div>
      {game.said && (
        <section className={game.said.good ? "sprint-said verdict-right" : "sprint-said"} aria-labelledby="said">
          <h2 id="said" ref={focus} tabIndex={-1}>
            {game.said.good ? <Check className="icon" aria-hidden="true" /> : <X className="icon" aria-hidden="true" />}
            {made.at(-1)!.do === "lesson" ? (game.said.good ? "Right" : "Not right") : game.said.good ? "A good choice" : "That has a price"}
          </h2>
          <div className="md" dangerouslySetInnerHTML={html(game.said.text)} />
          {game.said.code && <><p>With the bug repaired:</p><pre className="codeblock" tabIndex={0}><code>{game.said.code}</code></pre></>}
        </section>
      )}
      <Scene key={`${game.sprint} ${game.phase}`} game={game} question={question} make={make} heading={game.said ? undefined : focus} />
      <StartOver />
    </div>
  );
}

type SceneProps = { game: Game; make: Make; heading?: React.Ref<HTMLHeadingElement> };
function Scene({ question, ...props }: SceneProps & { question: Asked | null }) {
  const story = nextStory(PROJECT, props.game);
  switch (props.game.phase) {
    case "refine": return <Refine {...props} story={story!} />;
    case "estimate": return <Estimate key={story!.id} {...props} story={story!} />;
    case "plan": return <Plan {...props} />;
    case "board": return question ? <QuestionPanel {...props} question={question} /> : <Board {...props} />;
    case "retro": return <Retro {...props} />;
    case "lesson": return <LessonPage {...props} />;
    default: return <Over {...props} />;
  }
}

function Lobby({ onJoin, heading }: { onJoin: () => void; heading: React.Ref<HTMLHeadingElement> }) {
  return (
    <div className="learn-index">
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>Sprint</h1>
        <p>Many firmware teams work in <b>sprints</b>: short periods, here of two weeks, in which the team finishes a few things completely. You join such a team for three sprints. What you decide on the first day shows on the last one.</p>
      </div>
      <h2 className="h3">The product</h2>
      <p>A small box that travels with vaccines. It measures the temperature, keeps the readings, and raises an alarm above 8 °C. It is built around a Raspberry Pi Pico. The product, the people and the customer are invented.</p>
      <h2 className="h3">The team</h2>
      <ul className="sprint-team">
        <li><b>You</b><span>Firmware. You build, review and test.</span></li>
        {PROJECT.people.map(({ id, name, about }) => <li key={id}><b>{name}</b><span>{about}</span></li>)}
        <li><b>Tomas</b><span>Product owner. Speaks for the customer and decides what matters most.</span></li>
      </ul>
      <h2 className="h3">What a sprint is made of</h2>
      <ol className="sprint-what">
        <li><b>Refine</b> the stories: agree how one can tell that each is finished.</li>
        <li><b>Estimate</b> them together, in points.</li>
        <li><b>Plan</b> as many as fit in the days that the team has.</li>
        <li>Work through ten days on the <b>board</b>, with stand-ups, reviews and what the tester finds.</li>
        <li>Look back in the <b>retrospective</b>, and change one thing.</li>
        <li><b>Look wider</b>: requirements traceability, the V-model, and Agile in regulated and defense work.</li>
      </ol>
      <p className="muted">Nothing here is left to chance: the same choices always lead to the same result. Your choices are saved in this browser, so you can stop at any time.</p>
      <div className="actions"><button className="btn btn-lg btn-brand" onClick={onJoin}>Join the team</button></div>
    </div>
  );
}

function StartOver() {
  const [sure, setSure] = useState(false);
  const reset = () => update((s) => ({ ...s, sprint: [] }));
  if (!sure) return <p className="sprint-reset"><button className="btn btn-sm btn-ghost" onClick={() => setSure(true)}>Start over</button></p>;
  return (
    <div className="sprint-reset" role="group" aria-label="Start over">
      <span>This deletes all your choices in the three sprints.</span>
      <button className="btn btn-sm btn-danger" onClick={reset}>Delete and start over</button>
      <button className="btn btn-sm" autoFocus onClick={() => setSure(false)}>Go on playing</button>
    </div>
  );
}

function Options({ options, label, onPick, used = [] }: { options: Option[]; label: string; onPick: (pick: number) => void; used?: number[] }) {
  return (
    <div className="choices" role="group" aria-label={label}>
      {options.map(({ text }, i) => !used.includes(i) && <button key={text} className="choice" onClick={() => onPick(i)}><span>{text}</span></button>)}
    </div>
  );
}

function StoryText({ story }: { story: Story }) {
  return (
    <div className="sprint-story">
      <h3>{story.title}</h3>
      <p className="muted small">{story.req}{story.must && ", needed for the goal"}</p>
      <p>{story.want}</p>
    </div>
  );
}

/** Which story of the sprint this is, for the phases that go through them one by one. */
const place = (game: Game, story: Story) => {
  const { stories } = PROJECT.sprints[game.sprint];
  return `Story ${stories.indexOf(story) + 1} of ${stories.length}`;
};

function Refine({ game, make, heading, story }: SceneProps & { story: Story }) {
  return (
    <section className="card">
      <h2 ref={heading} tabIndex={-1}>Refine: when is it finished?</h2>
      <p>A <b>user story</b> says who wants what, and why. An <b>acceptance criterion</b> says how one can tell that it works. Choose the criterion that Priya can test and that leaves the design open.</p>
      <p className="step-count">{place(game, story)}</p>
      <StoryText story={story} />
      <Options label="Acceptance criteria" options={story.criteria} onPick={(pick) => make({ do: "refine", pick })} />
    </section>
  );
}

function Scale({ label, chosen, onPick }: { label: string; chosen: number | null; onPick: (points: number) => void }) {
  return (
    <div className="sprint-scale" role="group" aria-label={label}>
      {SCALE.map((n) => <button key={n} className="btn" aria-pressed={n === chosen} onClick={() => onPick(n)}>{n}</button>)}
    </div>
  );
}

function Estimate({ game, make, heading, story }: SceneProps & { story: Story }) {
  const [vote, setVote] = useState<number | null>(null);
  const [final, setFinal] = useState<number | null>(null);
  return (
    <section className="card">
      <h2 ref={heading} tabIndex={-1}>Estimate: how big is it?</h2>
      <p><b>Points</b> compare stories with each other: work, risk and what nobody knows yet. A 2 is a small, clear change. An 8 is so big that it fills most of a sprint for one person. Everybody votes at the same time, so that nobody follows the first number.</p>
      <p className="step-count">{place(game, story)}</p>
      <StoryText story={story} />
      <p><b>Agreed criterion:</b> {story.criteria[game.picks[story.id]].text}</p>
      {vote === null ? (
        <><p>Your vote:</p><Scale label="Your vote, in points" chosen={null} onPick={(n) => { setVote(n); setFinal(n); }} /></>
      ) : (
        <div role="status">
          <ul className="sprint-votes" aria-label="Votes">
            <li><b>{vote}</b>You</li>
            {PROJECT.people.map(({ id, name }) => <li key={id}><b>{story.votes[id]}</b>{name}</li>)}
          </ul>
          <p className="sprint-quote">{story.reason}</p>
        </div>
      )}
      {vote !== null && (
        <>
          <p>What do you write on the card? You can stay with your vote or change it.</p>
          <Scale label="Estimate, in points" chosen={final} onPick={setFinal} />
          <div className="actions"><button className="btn btn-primary" onClick={() => make({ do: "estimate", points: final! })}>Write {final} on the card</button></div>
        </>
      )}
    </section>
  );
}

function Plan({ game, make, heading }: SceneProps) {
  const cards = [...backlog(game)].sort((a, b) => Number(b.must) - Number(a.must));
  const [chosen, setChosen] = useState<string[]>(cards.filter(({ must }) => must).map(({ id }) => id));
  const [wip, setWip] = useState(3);
  const room = capacity(PROJECT, game);
  const sum = cards.filter(({ id }) => chosen.includes(id)).reduce((all, card) => all + card.points, 0);
  const there = presence(PROJECT, game.sprint);
  const days = there.reduce((all, person) => all + person.days, 0);
  const last = game.results[game.sprint - 1];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    make({ do: "plan", stories: chosen, wip });
  };
  return (
    <form className="card" onSubmit={submit}>
      <h2 ref={heading} tabIndex={-1}>Plan: what fits?</h2>
      <h3>Capacity</h3>
      <p>Of a day, about {SLOTS} pieces of two hours are free for work on cards. We call one a <b>slot</b>. The rest goes to mail, talks and meetings.</p>
      <ul className="sprint-votes" aria-label="Working days of each person">
        {there.map(({ id, days }) => <li key={id}><b>{days}</b>{nameOf(id)}</li>)}
      </ul>
      <p>
        That is {days} days, or {slots(days * SLOTS)}.{" "}
        {last?.done
          ? <>In the last sprint the team finished {points(last.done)}. That is its <b>velocity</b>. For the days it has now, about <b>{points(room)}</b> fit.</>
          : <>The team has no velocity yet, so it plans with {SLOTS_PER_POINT} slots for a point, with waiting and surprises in them. About <b>{points(room)}</b> fit.</>}
      </p>
      <h3 id="stories">Stories for this sprint</h3>
      <p>Take what the goal needs, and then what fits. Those that are ticked for you are needed.</p>
      <div className="sprint-pick" role="group" aria-labelledby="stories">
        {cards.map(({ id, title, points: worth, must, stage, left }) => (
          <label key={id} className="dm-kind">
            <input type="checkbox" checked={chosen.includes(id)} disabled={must} onChange={(e) => setChosen(e.target.checked ? [...chosen, id] : chosen.filter((other) => other !== id))} />
            <span>
              <b>{title}</b>
              <span className="muted small">{points(worth)}{must && ", needed"}{stage !== "build" && `, already in ${stage === "review" ? "Review" : "Test"}`}{worth === 0 && `, not planned: ${slots(left)} to build`}</span>
            </span>
          </label>
        ))}
      </div>
      <p className={sum > room ? "sprint-sum sprint-over" : "sprint-sum"} role="status">
        <b>{sum} of about {points(room)}.</b> {sum > room ? "This is more than fits. Something will probably not be finished." : "This fits."}
      </p>
      <h3><label htmlFor="wip">WIP limit</label></h3>
      <p id="wip-about">WIP is work in progress: the cards in In progress, Review and Test together. A <b>limit</b> makes the team finish cards before it starts new ones. You are {there.length} people. With too few cards somebody waits, and with more cards than people everybody loses time by switching.</p>
      <select id="wip" className="sprint-select" aria-describedby="wip-about" value={wip} onChange={(e) => setWip(Number(e.target.value))}>
        {Array.from({ length: WIP.max - WIP.min + 1 }, (_, i) => WIP.min + i).map((n) => <option key={n} value={n}>{n} {n === 1 ? "card" : "cards"}</option>)}
      </select>
      <div className="actions"><button className="btn btn-primary" disabled={chosen.length === 0}>Start the sprint</button></div>
      {chosen.length === 0 && <p className="muted">Choose at least one story.</p>}
    </form>
  );
}

function CardView({ card, game, on, onWork, onPull }: { card: Card; game: Game; on: boolean; onWork: () => void; onPull: () => void }) {
  const { title, stage, left, builders, must } = card;
  const mine = canWork(PROJECT, card, YOU);
  const full = inFlight(game).length >= game.wip;
  const verb = { build: "Build", review: "Review", test: "Test", done: "" }[stage];
  const owner = PROJECT.sprints.flatMap(({ stories }) => stories).find(({ id }) => id === card.id)?.owner;
  const about = stage === "done" ? "Tested" : [!card.pulled && stage !== "build" ? `Waits for its ${stage}` : null, `${slots(left)} left`].filter(Boolean).join(", ");
  return (
    <li className={must ? "sprint-card sprint-must" : "sprint-card"}>
      <div className="sprint-card-top"><b>{title}</b><span className="badge">{points(card.points)}</span></div>
      <p>{about}{builders.length > 0 ? `. Built by ${builders.map((id) => (id === YOU ? "you" : nameOf(id))).join(" and ")}` : owner ? `. ${nameOf(owner)} builds it` : ""}{must && ". Needed for the goal"}.</p>
      {!card.pulled && stage !== "done" && <button className="btn btn-sm" disabled={full} onClick={onPull}>Pull<span className="visually-hidden"> {title}</span></button>}
      {mine && <button className="btn btn-sm" aria-pressed={on} onClick={onWork}>{on && <Check className="icon" aria-hidden="true" />}{verb} it today<span className="visually-hidden">: {title}</span></button>}
    </li>
  );
}

function Board({ game, make, heading }: SceneProps) {
  const cards = onBoard(game);
  const [wanted, setWanted] = useState<string | null>(null);
  const on = cards.some((card) => card.id === wanted && canWork(PROJECT, card, YOU)) ? wanted : null;
  const flying = inFlight(game).length;
  const away = PROJECT.people.filter(({ id }) => PROJECT.sprints[game.sprint].away[id]?.includes(game.day));
  return (
    <section>
      <h2 ref={heading} tabIndex={-1}>Board, day {game.day} of {DAYS}</h2>
      <p>Pull cards from To do while there is room, and choose what you do today. The others work on what is on the board. Nobody reviews or tests what they built.</p>
      <div role="status" className="sprint-news">
        {game.news.length > 0 && <><b>Yesterday</b><ul>{game.news.map((line) => <li key={line}>{line}</li>)}</ul></>}
        {game.news.length === 0 && game.day > 1 && <p>Yesterday no card moved on.</p>}
      </div>
      {away.length > 0 && <p><b>{away.map(({ name }) => name).join(" and ")}</b> is not here today.</p>}
      <p className="sprint-wip"><b>In progress: {flying} of at most {game.wip} cards.</b> {waiting(game).length > 0 && (flying >= game.wip ? "Finish something before you pull the next card." : "There is room for another card.")}</p>
      <div className="sprint-board">
        {COLUMNS.map(([column, name]) => {
          const here = cards.filter((card) => (card.stage === "done" ? "done" : card.pulled ? card.stage : "todo") === column);
          return (
            <section key={column} aria-label={name}>
              <h3>{name} <span className="muted">{here.length}</span></h3>
              <ul>
                {here.map((card) => <CardView key={card.id} card={card} game={game} on={on === card.id} onWork={() => setWanted(on === card.id ? null : card.id)} onPull={() => make({ do: "pull", story: card.id })} />)}
              </ul>
            </section>
          );
        })}
      </div>
      <div className="actions">
        <button className="btn btn-primary" onClick={() => make({ do: "day", on })}>Finish day {game.day}</button>
        <span className="muted small">{on ? `You work on "${cards.find(({ id }) => id === on)!.title}".` : "You have chosen nothing to do today."}</span>
      </div>
      <div className="sprint-below">
        <Burndown burndown={game.burndown} title="Burndown" />
        <Followed game={game} sprint={game.sprint} />
      </div>
    </section>
  );
}

function QuestionPanel({ game, make, heading, question }: SceneProps & { question: Asked }) {
  const pick = (pick: number) => make({ do: "answer", pick });
  const news = game.news.length > 0 && <div className="sprint-news"><b>Yesterday</b><ul>{game.news.map((line) => <li key={line}>{line}</li>)}</ul></div>;
  if (question.kind === "review") {
    const { title, owner, review } = question.story;
    return (
      <section className="card">
        <h2 ref={heading} tabIndex={-1}>Review: {title}</h2>
        {news}
        <p>{review!.prompt}</p>
        <p>Read the code of {nameOf(owner!)}. Choose the line that you would comment on, or approve it. The review takes you two slots of today.</p>
        <div className="buglines" role="group" aria-label="Lines of the program">
          {review!.code.split("\n").map((line, i) => {
            const inside = <><span className="ln"><span className="visually-hidden">Line </span>{i + 1}</span><code>{line}</code></>;
            return line.trim() === "" ? <div key={i} className="bugline bugline-off">{inside}</div> : <button key={i} className="bugline" onClick={() => pick(i + 1)}>{inside}</button>;
          })}
        </div>
        <div className="actions"><button className="btn" onClick={() => pick(0)}>Approve the code</button></div>
      </section>
    );
  }
  const defect = question.kind === "defect";
  return (
    <section className="card">
      <h2 ref={heading} tabIndex={-1}>{defect ? `A defect: ${question.card.title}` : question.title}</h2>
      {news}
      <p>{question.prompt}</p>
      {!defect && <details><summary>Look at the board and the burndown</summary><BoardList game={game} /><Burndown burndown={game.burndown} title="Burndown" /></details>}
      <Options label="What you do" options={question.options} onPick={pick} />
    </section>
  );
}

function BoardList({ game }: { game: Game }) {
  return <ul>{onBoard(game).map((card) => <li key={card.id}>{card.title}, {points(card.points)}: {COLUMNS.find(([column]) => column === (card.pulled || card.stage === "done" ? card.stage : "todo"))![1]}</li>)}</ul>;
}

function daysOf({ days }: Entry) {
  return days.length === 1 ? `Day ${days[0]}` : `Days ${days.join(", ")}`;
}

/** The decisions of a sprint, each with what followed from it. */
function Followed({ game, sprint }: { game: Game; sprint: number }) {
  const entries = game.log.filter((entry) => entry.sprint === sprint);
  const lost = entries.filter(({ good }) => !good).reduce((sum, { cost }) => sum + cost, 0);
  return (
    <section className="sprint-followed" aria-label={`What followed from your decisions in sprint ${sprint + 1}`}>
      <h3>What followed from your decisions</h3>
      {entries.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <>
          <p>{lost === 0 ? "No decision has cost the team time." : `Together they cost the team ${slots(lost)}. One person has ${SLOTS} a day.`}</p>
          <ul>
            {entries.map((entry) => (
              <li key={entry.from + entry.text} className={entry.good ? "sprint-good" : "sprint-bad"}>
                <p><b>{entry.from}</b> <span className="muted small">{daysOf(entry)}</span></p>
                <p>{entry.text}{entry.cost > 0 && <> <b>{entry.good ? "Time it took" : "Time lost"}: {slots(entry.cost)}.</b></>}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function ResultView({ game, sprint }: { game: Game; sprint: number }) {
  const { committed, capacity, done, unfinished, goal, burndown } = game.results[sprint];
  return (
    <>
      <dl className="dm-stats">
        <div><dt>Points planned</dt><dd>{committed}</dd></div>
        <div><dt>Points that fit</dt><dd>{capacity}</dd></div>
        <div><dt>Points finished</dt><dd>{done}</dd></div>
      </dl>
      <p><b>{goal ? "The goal was reached" : "The goal was not reached"}</b>: {PROJECT.sprints[sprint].goal}</p>
      {unfinished.length > 0 && <p>Not finished: {unfinished.join(", ")}. A card that is not done counts for no points.</p>}
      <div className="sprint-below">
        <Burndown burndown={burndown} title={`Burndown of sprint ${sprint + 1}`} />
        <Followed game={game} sprint={sprint} />
      </div>
    </>
  );
}

function Retro({ game, make, heading }: SceneProps) {
  return (
    <section className="card">
      <h2 ref={heading} tabIndex={-1}>Retrospective: what do we change?</h2>
      <p>The ten days are over. Look at what happened before you decide.</p>
      <ResultView game={game} sprint={game.sprint} />
      <h3>One improvement</h3>
      <p>The team takes up <b>one</b> thing. Which one fits what you see above?</p>
      <Options label="Improvements" options={PROJECT.habits} used={game.habits} onPick={(pick) => make({ do: "retro", pick })} />
    </section>
  );
}

/** Each level of the V-model for the box: what is written, what proves it, and how both look here. */
const LEVELS = [
  ["User needs", "The driver hears it in time.", "Acceptance test", "A driver tries it on a delivery."],
  ["Requirements", "Alarm above 8 °C within 60 seconds.", "System test", "The whole box, in a real fridge."],
  ["Architecture", "The sensor task hands tenths of a degree to the alarm.", "Integration test", "Both tasks together on a Pico."],
  ["Module design", "Two minutes without a break.", "Unit test", "One function, on your computer."],
];

function VModel() {
  return (
    <figure className="vmodel">
      <div className="vmodel-heads" aria-hidden="true"><b>What is written</b><b>What proves it</b></div>
      <ol>
        {LEVELS.map(([left, leftText, right, rightText], i) => (
          <li key={left} style={{ "--level": i } as React.CSSProperties}>
            <div><b>{left}</b><span>{leftText}</span></div>
            <i aria-hidden="true" />
            <span className="visually-hidden">is proven by</span>
            <div><b>{right}</b><span>{rightText}</span></div>
          </li>
        ))}
      </ol>
      <div className="vmodel-code">Code</div>
      <figcaption>The V-model of the box. The way goes down the left side to the code, and up the right side.</figcaption>
    </figure>
  );
}

function Matrix({ game }: { game: Game }) {
  const rows = matrix(PROJECT, game);
  const open = rows.filter(({ state }) => state !== "Passed").length;
  return (
    <section className="sprint-matrix" aria-labelledby="matrix">
      <h3 id="matrix">The traceability matrix of your project</h3>
      <p>{open === 0 ? "Every requirement has a test that passed." : `${open} of ${rows.length} requirements ${open === 1 ? "is" : "are"} not proven yet.`}</p>
      <ul>
        {rows.map(({ req, title, criterion, test, state }) => (
          <li key={req} className={state === "Passed" ? "sprint-good" : "sprint-bad"}>
            <p><b>{req}</b> {title}</p>
            <p className="muted small">{criterion}</p>
            <p><b>{test}</b> {state}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What a lesson says, with the picture that belongs to it. */
function LessonText({ sprint, game }: { sprint: number; game: Game }) {
  const { text } = PROJECT.sprints[sprint].lesson;
  const pictures: ReactNode[] = [<Matrix game={game} />, <VModel />];
  return <><div className="md" dangerouslySetInnerHTML={html(text)} />{pictures[sprint]}</>;
}

function LessonPage({ game, make, heading }: SceneProps) {
  const { title, prompt, options } = PROJECT.sprints[game.sprint].lesson;
  return (
    <section className="card sprint-lesson">
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      <LessonText sprint={game.sprint} game={game} />
      <h3>A question</h3>
      <p>{prompt}</p>
      <Options label="Answers" options={options} onPick={(pick) => make({ do: "lesson", pick })} />
    </section>
  );
}

function Over({ game, heading }: SceneProps) {
  return (
    <section>
      <h2 ref={heading} tabIndex={-1}>Three sprints are over</h2>
      <p>The team finished {points(game.results.reduce((sum, { done }) => sum + done, 0))} and reached {game.results.filter(({ goal }) => goal).length} of {SPRINTS} goals. Open a sprint to see which decision led to what. If you start over and decide one thing differently, you can compare.</p>
      {game.results.map(({ done, committed }, sprint) => (
        <details key={sprint} className="card" open={sprint === 0}>
          <summary><b>Sprint {sprint + 1}</b>: {done} of {points(committed)} finished</summary>
          <ResultView game={game} sprint={sprint} />
        </details>
      ))}
      <div className="card"><Matrix game={game} /></div>
      <h3>To read again</h3>
      {PROJECT.sprints.map(({ lesson }, sprint) => (
        <details key={lesson.title} className="card">
          <summary><b>{lesson.title}</b></summary>
          <div className="sprint-lesson">{sprint === 0 ? <div className="md" dangerouslySetInnerHTML={html(lesson.text)} /> : <LessonText sprint={sprint} game={game} />}</div>
        </details>
      ))}
    </section>
  );
}
