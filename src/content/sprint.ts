// What the simulated project of the Sprint page looks like in content/sprint/project.yaml, and the check that the file holds one.
import { readLines } from "./drills.ts";
import { isText, list, need, object, texts, unique } from "./schema.ts";

/** The sizes that a story can have, in points. */
export const SCALE = [1, 2, 3, 5, 8, 13];
export const SPRINTS = 3;
/** Working days in a sprint of two weeks. */
export const DAYS = 10;
export const YOU = "you";

/** What an option does to the sprint. Slots are pieces of a working day. */
export type Effect = {
  /** Slots that the learner loses, and that everybody loses. */
  you?: number;
  team?: number;
  /** A defect is repaired now, with so many slots of work, or the story ships with it. */
  fix?: number;
  ships?: boolean;
  /** A story that comes onto the board in the middle of the sprint, and whether another one leaves for it. */
  adds?: string;
  swap?: boolean;
  /** From the next sprint on: reviews come before new code, and tests and rework take fewer slots. */
  reviewFirst?: boolean;
  test?: number;
  rework?: number;
};
/** `result` says what follows from the choice, and why. */
export type Option = { text: string; good: boolean; result: string; effect: Effect };
export type Question = { prompt: string; options: Option[] };
export type CodeReview = { prompt: string; code: string; lines: number[]; fix: string; from: number; to: number; why: string };
export type Story = {
  id: string;
  /** The requirement that it answers, such as REQ-03. */
  req: string;
  title: string;
  want: string;
  criteria: Option[];
  size: number;
  votes: Record<string, number>;
  /** What the teammate says whose vote is furthest from the others. */
  reason: string;
  /** The sprint's goal needs it. */
  must: boolean;
  /** Who builds it. Without one, whoever is free. */
  owner?: string;
  review?: CodeReview;
  defect?: Question;
};
export type Moment = Question & { day: number; title: string };
export type Lesson = Question & { title: string; text: string };
export type Sprint = { goal: string; away: Record<string, number[]>; stories: Story[]; moments: Moment[]; lesson: Lesson };
export type Person = { id: string; name: string; role: "developer" | "tester"; about: string };
/** `extras` are the stories that turn up in the middle of a sprint. */
export type Project = { people: Person[]; sprints: Sprint[]; extras: Story[]; habits: Option[] };

const MANY = { min: 1, max: Infinity };
const ANSWERS = { min: 3, max: 4 };

function readOptions(value: unknown, where: string): Option[] {
  const options = list(value, ANSWERS, where, "options").map((item) => {
    const raw = object(item, where);
    texts(raw, ["text", "result"], where);
    return { good: false, effect: {}, ...raw } as Option;
  });
  need(options.filter(({ good }) => good).length === 1, where, "needs exactly one good option");
  return options;
}

function readQuestion(value: unknown, where: string): Question {
  const raw = object(value, where);
  texts(raw, ["prompt"], where);
  return { ...raw, options: readOptions(raw.options, where) } as Question;
}

function readReview(value: unknown, where: string): CodeReview {
  const raw = object(value, where);
  texts(raw, ["prompt", "code", "fix", "why"], where);
  const { prompt, why, code, fix } = raw as Record<string, string>;
  return { prompt, why, ...readLines(code, fix.trimEnd(), where) };
}

function readStory(item: unknown, people: Person[]): Story {
  const raw = object(item, "sprint story");
  texts(raw, ["id", "req", "title", "want", "reason"], "sprint story");
  const where = `sprint story ${raw.id as string}`;
  const votes = object(raw.votes, where);
  need(SCALE.includes(raw.size as number) && people.every(({ id }) => SCALE.includes(votes[id] as number)), where, "needs a size and a vote of everybody, in points");
  need(raw.owner === undefined || people.some(({ id, role }) => id === raw.owner && role === "developer"), where, "belongs to nobody who builds");
  // A learner who had built the story could not review it.
  need(raw.review === undefined || raw.owner !== undefined, where, "needs an owner, because the learner reviews it");
  const defect = raw.defect === undefined ? undefined : readQuestion(raw.defect, `${where} defect`);
  need(!defect || defect.options.every(({ effect }) => effect.ships || effect.fix), where, "has a defect that is neither repaired nor shipped");
  return {
    ...(raw as Story),
    must: raw.must === true,
    criteria: readOptions(raw.criteria, `${where} criteria`),
    ...(raw.review !== undefined && { review: readReview(raw.review, `${where} review`) }),
    ...(defect && { defect }),
  };
}

function readSprint(item: unknown, people: Person[], extras: Story[]): Sprint {
  const raw = object(item, "sprint");
  texts(raw, ["goal"], "sprint");
  const moments = list(raw.moments, MANY, "sprint", "moments").map((moment) => readQuestion(moment, "sprint moment") as Moment);
  for (const { day, title, options } of moments) {
    need(isText(title) && day >= 1 && day <= DAYS, "sprint moment", "needs a title and a day of the sprint");
    need(options.every(({ effect }) => effect.adds === undefined || extras.some(({ id }) => id === effect.adds)), `sprint moment ${title}`, "adds a story that is not there");
  }
  const lesson = readQuestion(raw.lesson, "sprint lesson") as Lesson;
  texts(lesson, ["title", "text"], "sprint lesson");
  return { goal: raw.goal as string, away: (raw.away ?? {}) as Sprint["away"], moments, lesson, stories: list(raw.stories, MANY, "sprint", "stories").map((story) => readStory(story, people)) };
}

/** The project. Throws with the place and what is wrong. */
export function readSprintProject(data: unknown): Project {
  const raw = object(data, "sprint project");
  const people = list(raw.people, MANY, "sprint project", "people") as Person[];
  const extras = list(raw.extras, MANY, "sprint project", "extras").map((story) => readStory(story, people));
  const sprints = list(raw.sprints, { min: SPRINTS, max: SPRINTS }, "sprint project", "sprints").map((sprint) => readSprint(sprint, people, extras));
  unique([...sprints.flatMap(({ stories }) => stories), ...extras], "sprint project");
  const habits = list(raw.habits, { min: SPRINTS, max: Infinity }, "sprint project", "habits").map((habit) => {
    texts(object(habit, "sprint habit"), ["text", "result"], "sprint habit");
    return { good: false, effect: {}, ...(habit as object) } as Option;
  });
  return { people, sprints, extras, habits };
}
