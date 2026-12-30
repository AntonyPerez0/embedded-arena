// What the learner can show: everything on the site that can be finished, how far each is, and what a job ad asks for beside it.
import type { Ref, Skill } from "../content/career.ts";
import type { OfficeUnit } from "../content/office.ts";
import type { Module, Project, Step } from "../content/schema.ts";
import { SPRINTS } from "../content/sprint.ts";
import { isDone, type State } from "./store.ts";

/** Something that the learner can finish. `to` is the page where it goes on. */
export type Item = { ref: Ref; title: string; to: string; done: number; of: number };
export type Site = { modules: Module[]; projects: Project[]; units: OfficeUnit[] };

export const isFinished = ({ done, of }: Item) => done === of;

/** Everything that can be finished, by its name in content/career/career.yaml. `sprints` counts the simulated sprints that are over. */
export function itemsOf({ modules, projects, units }: Site, state: Pick<State, "learn" | "office">, sprints: number): Map<Ref, Item> {
  const group = (ref: Ref, title: string, folder: string, parts: { id: string }[], isPartDone: (part: { id: string }) => boolean): Item => {
    const next = parts.find((part) => !isPartDone(part)) ?? parts[0];
    return { ref, title, to: `${folder}/${next.id}`, done: parts.filter(isPartDone).length, of: parts.length };
  };
  const stepDone = (step: { id: string }) => isDone(state, step as Step);
  const items = [
    ...modules.flatMap(({ number, title, steps }) => [
      group(`module ${number}`, title, "/learn", steps, stepDone),
      ...steps.map((step) => group(`step ${step.id}`, step.title, "/learn", [step], stepDone)),
    ]),
    ...projects.map(({ id, title, steps }) => group(`project ${id}`, title, "/projects", steps, stepDone)),
    ...units.map(({ id, title, tasks }) => group(`office ${id}`, title, "/office", tasks, (task) => state.office.done.includes(task.id))),
    ...Array.from({ length: SPRINTS }, (_, i): Item => ({ ref: `sprint ${i + 1}`, title: `Sprint ${i + 1}`, to: "/sprint", done: i < sprints ? 1 : 0, of: 1 })),
  ];
  return new Map(items.map((item) => [item.ref, item]));
}

/** What is behind some proofs, the finished ones apart from the rest. */
export function evidence(items: ReadonlyMap<Ref, Item>, by: Ref[]): { finished: Item[]; open: Item[] } {
  const all = by.map((ref) => items.get(ref)!);
  return { finished: all.filter(isFinished), open: all.filter((item) => !isFinished(item)) };
}

/** What a word is made of, as the inside of a character class. The ² of "I²C" and an accent that is a character of its own are in it. */
const WORD = "\\p{L}\\p{M}\\p{N}_";

/** A term as career.yaml writes it, as a pattern. The file says what the signs in it mean. */
export function termPattern(term: string): RegExp {
  const isOpen = term.endsWith("*");
  const source = (isOpen ? term.slice(0, -1) : term)
    .replace(/[.+/^?()]/g, "\\$&")
    .replaceAll("-", "[\\s-]?")
    .replaceAll(" ", "[\\s-]+")
    .replaceAll("'", "['’]");
  // "C" is not in "C++" or "85 °C", and "C#" is another language.
  return new RegExp(`(?<![${WORD}°])${source}${isOpen ? `[${WORD}]*` : ""}(?![${WORD}+#])`, term === term.toLowerCase() ? "iu" : "u");
}

/** The lines and sentences of an ad, without their bullets. */
export const sentences = (ad: string): string[] =>
  ad.split(/\n|(?<=[.;!?])(?<!\b(?:e\.g|i\.e|etc|vs|B\.S|M\.S)\.)\s+(?=[A-Z])|[•·▪●]/).map((piece) => piece.replace(/^[\s*–—-]+/, "").trim()).filter((piece) => /\w/.test(piece));

/** A requirement that the ad seems to have, and the sentences that say so. */
export type Asked = { skill: Skill; quotes: string[] };
/** What an ad asks for, as far as its words show. `unknown` are the longer sentences in which nothing was recognized. */
export type Reading = { taught: Asked[]; missing: Asked[]; unknown: string[] };

/** Shorter pieces are headings and names, not requirements. */
const WORDS = 4;

export function readAd(skills: Skill[], ad: string): Reading {
  const pieces = [...new Set(sentences(ad))];
  const asked = skills.map((skill) => {
    const patterns = skill.terms.map(termPattern);
    const others = (skill.not ?? []).map(termPattern);
    const without = (piece: string) => others.reduce((rest, other) => rest.split(other).join(" "), piece);
    return { skill, quotes: pieces.filter((piece) => patterns.some((pattern) => pattern.test(without(piece)))) };
  }).filter(({ quotes }) => quotes.length > 0);
  const known = new Set(asked.flatMap(({ quotes }) => quotes));
  return {
    taught: asked.filter(({ skill }) => skill.by.length > 0),
    missing: asked.filter(({ skill }) => skill.by.length === 0),
    unknown: pieces.filter((piece) => !known.has(piece) && piece.split(/\s+/).length >= WORDS),
  };
}
