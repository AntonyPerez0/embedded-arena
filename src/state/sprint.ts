// The simulated team of the Sprint page. The learner's choices are all that is saved: `replay` plays them from the start, so the same choices always give the same sprints.
import { repaired } from "../content/drills.ts";
import { DAYS, SCALE, SPRINTS, YOU, type Effect, type Option, type Person, type Project, type Question, type Story } from "../content/sprint.ts";

/** `pick` is the place of an option in its list. In a code review it is the number of a line, and 0 approves the code. */
export type Choice =
  | { do: "join" }
  | { do: "refine" | "answer" | "retro" | "lesson"; pick: number }
  | { do: "estimate"; points: number }
  | { do: "plan"; stories: string[]; wip: number }
  | { do: "pull"; story: string }
  /** Finish the day. The learner spends it on a card, or on none. */
  | { do: "day"; on: string | null };

export type Phase = "start" | "refine" | "estimate" | "plan" | "board" | "retro" | "lesson" | "over";
export type Stage = "build" | "review" | "test" | "done";
export type Card = {
  id: string;
  title: string;
  /** The learner's estimate, and what it is really worth. */
  points: number;
  size: number;
  must: boolean;
  pulled: boolean;
  stage: Stage;
  /** Slots of work left in this stage. */
  left: number;
  builders: string[];
  reviewed: boolean;
  tested: boolean;
  /** The criterion cannot be tested, or a bug got through the review. The tester will notice both. */
  weak: boolean;
  missed: boolean;
  /** The learner decided what to do about its defect, and whether it shipped with it. */
  handled: boolean;
  shipped: boolean;
};
/** Something that followed from a decision, on some days of a sprint, and the slots of work it cost. */
export type Entry = { sprint: number; days: number[]; from: string; text: string; cost: number; good: boolean };
export type Result = { committed: number; capacity: number; done: number; unfinished: string[]; goal: boolean; burndown: number[] };
export type Game = {
  phase: Phase;
  /** Which sprint it is, counted from 0, and the day that is about to be worked, counted from 1. */
  sprint: number;
  day: number;
  /** The option that was picked for each story. */
  picks: Record<string, number>;
  /** Every story that was estimated, and every defect that came back. */
  cards: Card[];
  /** The cards of this sprint, in the order of the plan. */
  board: string[];
  wip: number;
  /** The last day whose question was answered. */
  heard: number;
  /** Slots that somebody still loses. */
  owed: Record<string, number>;
  /** Points left at the start of the sprint and after each day. */
  burndown: number[];
  habits: number[];
  log: Entry[];
  results: Result[];
  /** What the last choice led to, and what happened on the last day. */
  said: { good: boolean; text: string; code?: string } | null;
  news: string[];
};

/** A working day has so many slots of about two hours that are free for work on cards. */
export const SLOTS = 3;
/** Before the team knows its velocity, it plans with so many slots for a point. */
export const SLOTS_PER_POINT = 6;
export const WIP = { min: 1, max: 6 };
const BUILD_PER_POINT = 3;
const REVIEW = 2;
/** Slots to look at a small change again, in review or in test. */
const AGAIN = 1;
/** Slots to repair what a reviewer saw, what a tester saw, a criterion that nobody can test, and a defect that came back from the customer. */
const REPAIR = { reviewer: 2, tester: 6, criterion: 4, customer: 12 };

export const start = (): Game => ({ phase: "start", sprint: 0, day: 1, picks: {}, cards: [], board: [], wip: 0, heard: 0, owed: {}, burndown: [], habits: [], log: [], results: [], said: null, news: [] });

export const storyOf = (project: Project, id: string): Story | undefined => [...project.sprints.flatMap(({ stories }) => stories), ...project.extras].find((story) => story.id === id);
const cardOf = (game: Game, id: string) => game.cards.find((card) => card.id === id);
export const onBoard = (game: Game): Card[] => game.board.map((id) => cardOf(game, id)!);
export const inFlight = (game: Game) => onBoard(game).filter(({ pulled, stage }) => pulled && stage !== "done");
export const waiting = (game: Game) => onBoard(game).filter(({ pulled, stage }) => !pulled && stage !== "done");
export const backlog = (game: Game) => game.cards.filter(({ stage }) => stage !== "done");
const pointsOf = (cards: Card[]) => cards.reduce((sum, { points }) => sum + points, 0);
/** The story of this sprint that has to be refined or estimated next. */
export const nextStory = (project: Project, game: Game): Story | undefined =>
  project.sprints[game.sprint].stories.find(({ id }) => (game.phase === "refine" ? game.picks[id] === undefined : !cardOf(game, id)));
const effects = (project: Project, game: Game) => game.habits.map((habit) => project.habits[habit].effect);

const isAway = (project: Project, sprint: number, person: string, day: number) => (project.sprints[sprint].away[person] ?? []).includes(day);
/** The days that each person is there, and the learner first. */
export const presence = (project: Project, sprint: number) => [YOU, ...project.people.map(({ id }) => id)].map((id) => ({ id, days: DAYS - (project.sprints[sprint].away[id] ?? []).length }));
const slotsIn = (project: Project, sprint: number) => presence(project, sprint).reduce((sum, { days }) => sum + days * SLOTS, 0);
/** The points that fit in the sprint: by what the team finished in the last one, if it finished anything. */
export function capacity(project: Project, game: Game): number {
  const last = game.results[game.sprint - 1];
  const slots = slotsIn(project, game.sprint);
  return Math.floor(last?.done ? (slots * last.done) / slotsIn(project, game.sprint - 1) : slots / SLOTS_PER_POINT);
}

/** What the learner has to answer before the day goes on. */
export type Asked = ({ kind: "moment"; title: string } & Question) | { kind: "review"; card: Card; story: Story } | ({ kind: "defect"; card: Card } & Question);
export function asked(project: Project, game: Game): Asked | null {
  if (game.phase !== "board") return null;
  const moment = project.sprints[game.sprint].moments.find(({ day }) => day === game.day);
  if (moment && game.heard !== game.day) return { kind: "moment", ...moment };
  for (const card of inFlight(game)) {
    const story = storyOf(project, card.id);
    if (story?.review && card.stage === "review" && !card.reviewed) return { kind: "review", card, story };
    // A card in progress has no work left only when its test found the defect.
    if (story?.defect && card.left === 0) return { kind: "defect", card, ...story.defect };
  }
  return null;
}

/** Whether somebody may work on a card now. Nobody reviews or tests what they built. */
export function canWork(project: Project, card: Card, person: string): boolean {
  if (!card.pulled || card.stage === "done" || card.left === 0) return false;
  const story = storyOf(project, card.id);
  if (card.stage === "build") return story?.owner === undefined || story.owner === person;
  return !card.builders.includes(person) && !(card.stage === "review" && story?.review && !card.reviewed);
}

function note(game: Game, from: string, text: string, cost: number, good = false) {
  const same = game.log.find((entry) => entry.sprint === game.sprint && entry.from === from && entry.text === text);
  if (!same) return void game.log.push({ sprint: game.sprint, days: [game.day], from, text, cost, good });
  same.cost += cost;
  if (!same.days.includes(game.day)) same.days.push(game.day);
}

function newCard(story: Story, points: number, weak: boolean): Card {
  const { id, title, size, must } = story;
  return { id, title, points, size, must, pulled: false, stage: "build", left: size * BUILD_PER_POINT, builders: [], reviewed: false, tested: false, weak, missed: false, handled: false, shipped: false };
}

/** Sends a card back to be repaired. Gives the slots that this costs, with another look by a reviewer and a tester. */
function sendBack(project: Project, game: Game, card: Card, slots: number): number {
  card.stage = "build";
  card.left = effects(project, game).reduce((sum, { rework = 0 }) => Math.max(AGAIN, sum - rework), slots);
  return card.left + 2 * AGAIN;
}

function finishStage(project: Project, game: Game, card: Card, name: string) {
  if (card.stage === "build") {
    card.stage = "review";
    card.left = card.reviewed ? AGAIN : REVIEW;
    game.news.push(`${name} finished building "${card.title}". It waits for a review.`);
  } else if (card.stage === "review") {
    card.stage = "test";
    card.reviewed = true;
    card.left = card.tested ? AGAIN : effects(project, game).reduce((sum, { test = 0 }) => Math.max(AGAIN, sum - test), card.size);
    game.news.push(`${name} reviewed "${card.title}". It waits for its test.`);
  } else {
    card.tested = true;
    if (card.weak) {
      card.weak = false;
      const cost = sendBack(project, game, card, REPAIR.criterion);
      note(game, `Refining "${card.title}"`, "The criterion could not be tested. The tester had to ask what was meant, and part of the story was built again.", cost);
      game.news.push(`${name} could not decide whether "${card.title}" passes, because its criterion does not say so. It goes back.`);
    } else if (card.missed) {
      card.missed = false;
      const cost = sendBack(project, game, card, REPAIR.tester);
      note(game, `Reviewing "${card.title}"`, "The bug that the review let through was found in test. By then it took longer to find and to repair.", cost);
      game.news.push(`${name} found a bug in "${card.title}" that the review did not see. It goes back.`);
    } else if (storyOf(project, card.id)?.defect && !card.handled) {
      game.news.push(`${name} found a defect in "${card.title}".`);
    } else {
      card.stage = "done";
      game.news.push(`${name} tested "${card.title}". It is done.`);
    }
  }
}

/** Works on a card for at most so many slots, and gives how many it took. */
function work(project: Project, game: Game, person: string, name: string, card: Card, slots: number): number {
  const spent = Math.min(slots, card.left);
  card.left -= spent;
  if (card.stage === "build" && !card.builders.includes(person)) card.builders.push(person);
  if (card.left === 0) finishStage(project, game, card, name);
  return spent;
}

/** The card that a teammate takes: a developer goes on with what they began, then takes a free one, then reviews. */
function choose(project: Project, game: Game, { id, role }: Person): Card | undefined {
  const open = inFlight(game).filter((card) => canWork(project, card, id));
  if (role === "tester") return open.find(({ stage }) => stage === "test");
  const building = open.filter(({ stage }) => stage === "build");
  const own = building.find(({ builders }) => builders.includes(id)) ?? building.find(({ builders }) => builders.length === 0);
  const review = open.find(({ stage }) => stage === "review");
  return effects(project, game).some(({ reviewFirst }) => reviewFirst) ? (review ?? own) : (own ?? review);
}

/** Writes down why a developer or the learner had no work, when a decision of the learner is the cause. */
function noteIdle(game: Game, slots: number) {
  if (waiting(game).length > 0) {
    if (inFlight(game).length >= game.wip) note(game, `The WIP limit of ${game.wip}`, "Somebody had nothing to do: the board was full, and no new card could start.", slots);
    else note(game, "Pulling cards", "Somebody had nothing to do: there was room on the board, but no new card was pulled.", slots);
  } else if (inFlight(game).length === 0) note(game, "The size of the plan", "The planned work was finished, and somebody had nothing left to do.", slots);
}

function workDay(project: Project, game: Game, on: Card | undefined) {
  game.news = [];
  const heads = project.people.length + 1;
  const flying = inFlight(game).length;
  /** Everybody loses a slot for each card that is in progress past one for each person. */
  const switching = Math.max(0, flying - heads);
  if (switching > 0) note(game, `The WIP limit of ${game.wip}`, "There were more cards in progress than people. Everybody lost time by switching between them.", switching * heads);
  const free = (person: string) => {
    const slots = isAway(project, game.sprint, person, game.day) ? 0 : SLOTS - switching;
    const lost = Math.min(slots, game.owed[person] ?? 0);
    game.owed[person] = (game.owed[person] ?? 0) - lost;
    return slots - lost;
  };
  const mine = free(YOU);
  if (mine > 0) {
    if (on) work(project, game, YOU, "You", on, mine);
    else noteIdle(game, mine);
  }
  // Developers come first, so that the tester can go on with what they hand over the same day.
  for (const person of [...project.people].sort((a, b) => a.role.localeCompare(b.role))) {
    let slots = free(person.id);
    while (slots > 0) {
      const card = choose(project, game, person);
      if (!card) {
        if (person.role === "developer") noteIdle(game, slots);
        break;
      }
      slots -= work(project, game, person.id, person.name, card, slots);
    }
  }
  game.burndown.push(pointsOf(onBoard(game).filter(({ stage }) => stage !== "done")));
  if (game.day === DAYS) endSprint(project, game);
  else game.day++;
}

function endSprint(project: Project, game: Game) {
  const cards = onBoard(game);
  const left = cards.filter(({ stage }) => stage !== "done");
  const room = capacity(project, game);
  const committed = game.burndown[0];
  for (const { title, points, size } of cards) {
    // One step on the scale is as near as an estimate gets.
    if (Math.abs(SCALE.indexOf(points) - SCALE.indexOf(size)) > 1 && points > 0) {
      note(game, `Estimating "${title}"`, `You wrote ${points} on the card, and it was as much work as other cards that are worth ${size}. The plan was ${Math.abs(size - points)} points ${points < size ? "fuller" : "emptier"} than it looked.`, 0);
    }
  }
  if (committed > room && left.length > 0) note(game, "The size of the plan", `You planned ${committed} points where about ${room} fit. Not everything was finished.`, 0);
  if (left.length === 0) note(game, "The size of the plan", "Everything that was planned was finished.", 0, true);
  game.results.push({ committed, capacity: room, done: pointsOf(cards) - pointsOf(left), unfinished: left.map(({ title }) => title), goal: !left.some(({ must }) => must), burndown: game.burndown });
  game.owed = {};
  game.phase = "retro";
}

function lose(project: Project, game: Game, { you = 0, team = 0 }: Effect): number {
  const everybody = [YOU, ...project.people.map(({ id }) => id)];
  for (const id of everybody) game.owed[id] = (game.owed[id] ?? 0) + team + (id === YOU ? you : 0);
  return you + team * everybody.length;
}

/** An answer to a question about the whole sprint. */
function answerMoment(project: Project, game: Game, title: string, { effect, result, good }: Option) {
  game.heard = game.day;
  note(game, title, result, lose(project, game, effect), good);
  if (!effect.adds) return;
  const story = storyOf(project, effect.adds)!;
  const out = waiting(game).filter(({ must }) => !must).at(-1);
  if (effect.swap && out) game.board = game.board.filter((id) => id !== out.id);
  game.cards.push(newCard(story, story.size, false));
  game.board.push(story.id);
}

function answerReview(project: Project, game: Game, card: Card, { review, title }: Story, line: number): boolean {
  const { lines, why, code } = review!;
  if (!Number.isInteger(line) || line < 0 || line > code.split("\n").length) return false;
  const good = lines.includes(line);
  card.reviewed = true;
  lose(project, game, { you: REVIEW });
  if (good) {
    card.stage = "build";
    card.left = REPAIR.reviewer;
    note(game, `Reviewing "${title}"`, "You saw the bug in the review, where it was cheap to repair.", REPAIR.reviewer, true);
  } else {
    card.missed = true;
    card.stage = "test";
    card.left = card.size;
  }
  // A learner who missed the bug finds out from the tester, as in a real team.
  game.said = good ? { good, text: why, code: repaired(review!) } : { good, text: line === 0 ? "You approved the code, and it goes on to the test." : "The author looks at that line with you, and it is correct. The code goes on to the test." };
  return true;
}

function answerDefect(project: Project, game: Game, card: Card, { effect, result, good }: Option) {
  card.handled = true;
  let cost = 0;
  if (effect.ships) {
    card.stage = "done";
    card.shipped = true;
  } else cost = sendBack(project, game, card, effect.fix!);
  note(game, `The defect in "${card.title}"`, result, cost, good);
}

function answer(project: Project, game: Game, pick: number): boolean {
  const question = asked(project, game);
  if (!question) return false;
  if (question.kind === "review") return answerReview(project, game, question.card, question.story, pick);
  const option = question.options[pick];
  if (!option) return false;
  if (question.kind === "moment") answerMoment(project, game, question.title, option);
  else answerDefect(project, game, question.card, option);
  game.said = { good: option.good, text: option.result };
  return true;
}

function nextSprint(game: Game) {
  game.sprint++;
  game.phase = "refine";
  // What shipped with a defect comes back from the customer.
  for (const card of game.cards.filter(({ shipped }) => shipped)) {
    const id = `${card.id}-defect`;
    if (cardOf(game, id)) continue;
    note(game, `The defect in "${card.title}"`, "It came back from the customer as work that nobody had planned, and cost more than a repair before the release.", REPAIR.customer + 2 * AGAIN);
    game.cards.push({ ...card, id, title: `Defect from the customer: ${card.title}`, points: 0, must: true, stage: "build", left: REPAIR.customer, builders: [], shipped: false });
  }
}

function plan(game: Game, stories: string[], wip: number): boolean {
  const cards = backlog(game);
  const known = stories.every((id) => cards.some((card) => card.id === id)) && new Set(stories).size === stories.length;
  if (!known || stories.length === 0 || !cards.every(({ id, must }) => !must || stories.includes(id))) return false;
  if (!Number.isInteger(wip) || wip < WIP.min || wip > WIP.max) return false;
  for (const card of cards) card.pulled = false;
  Object.assign(game, { board: [...stories], wip, day: 1, heard: 0, news: [], phase: "board" });
  game.burndown = [pointsOf(onBoard(game))];
  return true;
}

/** Makes a choice. Gives false, and changes nothing, when it cannot be made now. */
function make(project: Project, game: Game, choice: Choice): boolean {
  const now = project.sprints[game.sprint];
  switch (choice.do) {
    case "join":
      if (game.phase !== "start") return false;
      game.phase = "refine";
      return true;
    case "refine": {
      const story = nextStory(project, game);
      const option = story?.criteria[choice.pick];
      if (game.phase !== "refine" || !option) return false;
      game.picks[story!.id] = choice.pick;
      game.said = { good: option.good, text: option.result };
      if (!nextStory(project, game)) game.phase = "estimate";
      return true;
    }
    case "estimate": {
      if (game.phase !== "estimate" || !SCALE.includes(choice.points)) return false;
      const story = nextStory(project, game)!;
      game.cards.push(newCard(story, choice.points, !story.criteria[game.picks[story.id]].good));
      if (!nextStory(project, game)) game.phase = "plan";
      return true;
    }
    case "plan":
      return game.phase === "plan" && plan(game, choice.stories, choice.wip);
    case "pull": {
      const card = waiting(game).find(({ id }) => id === choice.story);
      if (game.phase !== "board" || asked(project, game) || !card || inFlight(game).length >= game.wip) return false;
      card.pulled = true;
      return true;
    }
    case "answer":
      return answer(project, game, choice.pick);
    case "day": {
      const card = onBoard(game).find(({ id }) => id === choice.on);
      if (game.phase !== "board" || asked(project, game) || (choice.on !== null && !(card && canWork(project, card, YOU)))) return false;
      workDay(project, game, card);
      return true;
    }
    case "retro": {
      const habit = project.habits[choice.pick];
      if (game.phase !== "retro" || !habit || game.habits.includes(choice.pick)) return false;
      game.habits.push(choice.pick);
      note(game, "The retrospective", habit.result, lose(project, game, habit.effect), habit.good);
      game.said = { good: habit.good, text: habit.result };
      game.phase = "lesson";
      return true;
    }
    case "lesson": {
      const option = now.lesson.options[choice.pick];
      if (game.phase !== "lesson" || !option) return false;
      game.said = { good: option.good, text: option.result };
      if (game.sprint + 1 === SPRINTS) game.phase = "over";
      else nextSprint(game);
      return true;
    }
    default:
      return false;
  }
}

/** The game after some choices, and those of them that could be made. The first that could not ends it. */
export function replay(project: Project, choices: Choice[]): { game: Game; made: Choice[] } {
  const game = start();
  const made: Choice[] = [];
  for (const choice of choices) {
    const { said } = game;
    game.said = null;
    if (!make(project, game, choice)) {
      game.said = said;
      break;
    }
    made.push(choice);
  }
  return { game, made };
}

/** Saved choices. A damaged list counts from its start to the first thing that is no choice. */
export function readChoices(saved: unknown): Choice[] {
  if (!Array.isArray(saved)) return [];
  const damaged = saved.findIndex((item) => typeof item?.do !== "string" || (item.do === "plan" && !Array.isArray(item.stories)));
  return damaged === -1 ? saved : saved.slice(0, damaged);
}

export type Trace = { req: string; title: string; criterion: string; test: string; state: "Passed" | "Not finished" | "Shipped with a known defect" };
/** The traceability matrix so far: each requirement with its story, its criterion, its test and how that went. An extra story comes with its first criterion. */
export function matrix(project: Project, game: Game): Trace[] {
  return [...project.sprints.flatMap(({ stories }) => stories), ...project.extras].flatMap(({ id, req, title, criteria }) => {
    const card = cardOf(game, id);
    if (!card) return [];
    const state = card.shipped ? "Shipped with a known defect" : card.stage === "done" ? "Passed" : "Not finished";
    return [{ req, title, criterion: criteria[game.picks[id] ?? 0].text, test: req.replace("REQ", "TEST"), state }];
  });
}
