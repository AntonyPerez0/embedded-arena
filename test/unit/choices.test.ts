// A learner must not find the right answer of a multiple choice by its length.
import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { readDrills } from "../../src/content/drills.ts";
import { readSprintProject, type Option } from "../../src/content/sprint.ts";

type Choice = { kind: string; where: string; right: string[]; wrong: string[] };

const load = (path: string) => parse(readFileSync(`content/${path}`, "utf8"));

/** Every multiple choice on the site. Drills and Sprint have them; Office and Career ask none. */
function allChoices(): Choice[] {
  const drills = readdirSync("content/drills")
    .filter((file) => file.endsWith(".yaml"))
    .flatMap((file) => readDrills(load(`drills/${file}`)))
    .flatMap((drill) => (drill.asks === "choice" ? [{ kind: drill.kind, where: drill.id, right: [drill.answer], wrong: drill.wrong }] : []));

  const { sprints, extras, habits } = readSprintProject(load("sprint/project.yaml"));
  const ask = (kind: string, where: string, options: Option[]): Choice => ({
    kind,
    where,
    right: options.filter(({ good }) => good).map(({ text }) => text),
    wrong: options.filter(({ good }) => !good).map(({ text }) => text),
  });
  const stories = [...sprints.flatMap((sprint) => sprint.stories), ...extras];
  return [
    ...drills,
    ...stories.map((story) => ask("criteria", story.id, story.criteria)),
    ...stories.flatMap((story) => (story.defect ? [ask("defect", story.id, story.defect.options)] : [])),
    ...sprints.flatMap((sprint) => sprint.moments.map((moment) => ask("stand-up", moment.title, moment.options))),
    ...sprints.map(({ lesson }) => ask("lesson", lesson.title, lesson.options)),
    ask("improvement", "retrospective", habits),
  ];
}

const longest = (texts: string[]) => Math.max(...texts.map((text) => text.length));

test("in each kind of multiple choice, the right answer is the longest in at most a third of the questions", () => {
  const byKind = new Map<string, Choice[]>();
  for (const choice of allChoices()) byKind.set(choice.kind, [...(byKind.get(choice.kind) ?? []), choice]);
  expect([...byKind.keys()]).toEqual(expect.arrayContaining(["interview", "scope", "resistor", "criteria", "defect", "stand-up", "lesson", "improvement"]));
  for (const [kind, choices] of byKind) {
    // A tie counts: the answer is still one of the longest.
    const given = choices.filter(({ right, wrong }) => longest(right) >= longest(wrong)).map(({ where }) => where);
    expect.soft(given.length * 3, `${kind}: the right answer is the longest in ${given.length} of ${choices.length} (${given.join(", ")})`).toBeLessThanOrEqual(choices.length);
  }
});
