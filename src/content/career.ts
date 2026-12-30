// What the Career page knows, from content/career/career.yaml: the table of job ads, what ads ask for, resume lines and interview questions.
import { isText, list, need, object, texts, unique } from "./schema.ts";

/** What proves a skill: "module 10", "step traceability", "project thermostat", "sprint 1" or "office excel". */
export type Ref = string;
/** A line of the job-ad table. */
export type Line = { ad: string; where: string; by: Ref[] };
/** Something that an ad can ask for, and the words that it uses for it. `not` are phrases that have such a word and mean something else. A skill that nothing proves is not taught here. */
export type Skill = { name: string; terms: string[]; not?: string[]; by: Ref[]; note?: string };
export type ResumeLine = { needs: Ref[]; text: string };
/** `points` are what a good answer has in it, and `by` is where to read up on it. */
export type Question = { id: string; prompt: string; points: string[]; by: Ref[] };
export type Career = { lines: Line[]; skills: Skill[]; resume: ResumeLine[]; questions: Question[] };

const MANY = { min: 1, max: Infinity };

/** The data of the file. `known` has everything that can prove a skill. Throws with the place and what is wrong. */
export function readCareer(data: unknown, known: ReadonlySet<Ref>): Career {
  const raw = object(data, "career");
  const items = (key: string) => list(raw[key], MANY, "career", key).map((item) => object(item, `career ${key}`));
  const refs = (value: unknown, where: string, min = 1) =>
    list(value, { min, max: Infinity }, where, "proofs").map((ref) => {
      need(known.has(ref as Ref), where, `there is no "${String(ref)}"`);
      return ref as Ref;
    });
  const words = (value: unknown, where: string, what: string) => {
    const all = list(value, MANY, where, what);
    need(all.every(isText), where, `has ${what} that are not text`);
    return all as string[];
  };
  const questions = items("questions").map((item) => {
    texts(item, ["id", "prompt"], "career question");
    const where = `career question ${item.id as string}`;
    return { id: item.id, prompt: item.prompt, points: words(item.points, where, "points"), by: refs(item.by, where, 0) } as Question;
  });
  unique(questions, "career questions");
  return {
    lines: items("lines").map((item) => {
      texts(item, ["ad", "where"], "career line");
      return { ad: item.ad, where: item.where, by: refs(item.by, `career line ${item.ad as string}`) } as Line;
    }),
    skills: items("skills").map((item) => {
      texts(item, ["name"], "career skill");
      const where = `career skill ${item.name as string}`;
      need(item.note === undefined || isText(item.note), where, "has a note that is not text");
      return { name: item.name, terms: words(item.terms, where, "terms"), not: item.not === undefined ? undefined : words(item.not, where, "phrases under not"), by: refs(item.by ?? [], where, 0), note: item.note } as Skill;
    }),
    resume: items("resume").map((item) => {
      texts(item, ["text"], "career resume");
      return { text: item.text, needs: refs(item.needs, `career resume ${item.text as string}`) } as ResumeLine;
    }),
    questions,
  };
}
