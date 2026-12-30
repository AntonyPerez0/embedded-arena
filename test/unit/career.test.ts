import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { readCareer, type Skill } from "../../src/content/career.ts";
import { readUnit } from "../../src/content/office.ts";
import { readModule, readProject } from "../../src/content/schema.ts";
import { evidence, isFinished, itemsOf, readAd, sentences, termPattern } from "../../src/state/career.ts";
import type { State } from "../../src/state/store.ts";

const files = (folder: string) => readdirSync(folder).filter((name) => name.endsWith(".yaml")).sort().map((name) => parse(readFileSync(`${folder}/${name}`, "utf8")) as unknown);
const SITE = { modules: files("content").map(readModule), projects: files("content/projects").map(readProject), units: files("content/office").map(readUnit) };
const NOTHING: Pick<State, "learn" | "office"> = { learn: {}, office: { done: [], sheets: {} } };
const none = itemsOf(SITE, NOTHING, 0);
const text = readFileSync("content/career/career.yaml", "utf8");
const CAREER = readCareer(parse(text), new Set(none.keys()));

describe("the page's content", () => {
  test("everything that can be finished stands in one line of the job-ad table", () => {
    const parts = [...none.keys()].filter((ref) => !ref.startsWith("step ")).sort();
    expect(CAREER.lines.flatMap(({ by }) => by).sort()).toEqual(parts);
    expect(CAREER.lines).toHaveLength(4);
  });

  test("no skill has the name or a term of another, each term finds itself, and nothing shouts", () => {
    for (const all of [CAREER.skills.map(({ name }) => name), CAREER.skills.flatMap(({ terms }) => terms)]) expect(new Set(all).size).toBe(all.length);
    for (const term of CAREER.skills.flatMap(({ terms }) => terms)) expect(`with ${term.replace("*", "")}, and`, term).toMatch(termPattern(term));
    expect(text).not.toContain("!");
  });

  test("a line for a resume says that its hardware was simulated", () => {
    for (const { needs, text } of CAREER.resume) if (needs.some((ref) => ref.startsWith("project "))) expect(text).toContain("emulated");
  });
});

const small = () => ({
  lines: [{ ad: "A", where: "W", by: ["module 1"] }],
  skills: [{ name: "S", terms: ["s"], not: ["n"], by: ["module 1"], note: "N" }, { name: "T", terms: ["t"] }],
  resume: [{ needs: ["module 1"], text: "R" }],
  questions: [{ id: "q", prompt: "P", points: ["one"], by: [] as string[] }],
});
type Small = ReturnType<typeof small>;
const read = (change: (data: Small) => void = () => {}) => () => {
  const data = small();
  change(data);
  return readCareer(data, new Set(["module 1"]));
};

test("the file is checked, and says where it is wrong", () => {
  expect(read()()).toEqual({ ...small(), skills: [small().skills[0], { name: "T", terms: ["t"], by: [], note: undefined }] });
  expect(() => readCareer(null, new Set())).toThrow("career: is not an object");
  const wrong: [(data: Small) => void, string][] = [
    [(d) => (d.lines = []), "career: needs 1 to Infinity lines"],
    [(d) => (d.lines[0].by = []), "career line A: needs 1 to Infinity proofs"],
    [(d) => (d.lines[0].by = ["module 2"]), 'career line A: there is no "module 2"'],
    [(d) => (d.lines[0].where = ""), "career line: needs where"],
    [(d) => (d.skills[0].name = ""), "career skill: needs name"],
    [(d) => (d.skills[0].terms = []), "career skill S: needs 1 to Infinity terms"],
    [(d) => (d.skills[0].terms = ["a", ""]), "career skill S: has terms that are not text"],
    [(d) => Object.assign(d.skills[0], { not: [] }), "career skill S: needs 1 to Infinity phrases under not"],
    [(d) => Object.assign(d.skills[0], { not: [""] }), "career skill S: has phrases under not that are not text"],
    [(d) => (d.skills[0].note = ""), "career skill S: has a note that is not text"],
    [(d) => (d.skills[0].by = ["x"]), 'career skill S: there is no "x"'],
    [(d) => (d.resume[0].needs = []), "career resume R: needs 1 to Infinity proofs"],
    [(d) => (d.resume[0].text = ""), "career resume: needs text"],
    [(d) => (d.questions[0].points = []), "career question q: needs 1 to Infinity points"],
    [(d) => (d.questions[0].prompt = ""), "career question: needs prompt"],
    [(d) => (d.questions[0].by = ["x"]), 'career question q: there is no "x"'],
    [(d) => d.questions.push(d.questions[0]), "career questions: uses an id twice"],
  ];
  for (const [change, message] of wrong) expect(read(change), message).toThrow(message);
});

describe("what is finished", () => {
  const keysOf = (steps: { id: string; challenges: { id: string }[] }[]) => steps.flatMap(({ id, challenges }) => challenges.map((challenge) => `${id}/${challenge.id}`));
  const done = (...keys: string[]) => Object.fromEntries(keys.map((key) => [key, { done: true, hints: 0 }]));
  const [first] = SITE.modules;

  test("a module goes on at its first step that is not done, and is finished with its last", () => {
    expect(none.get("module 1")).toEqual({ ref: "module 1", title: first.title, to: `/learn/${first.steps[0].id}`, done: 0, of: 5 });
    const keys = keysOf(first.steps);
    const almost = itemsOf(SITE, { ...NOTHING, learn: done(...keys.slice(0, -1)) }, 0);
    expect(almost.get("module 1")).toMatchObject({ to: `/learn/${first.steps[4].id}`, done: 4, of: 5 });
    expect(isFinished(almost.get("module 1")!)).toBe(false);
    expect(almost.get("step closed-loop")).toEqual({ ref: "step closed-loop", title: "A loop for the current", to: "/learn/closed-loop", done: 1, of: 1 });
    const all = itemsOf(SITE, { ...NOTHING, learn: done(...keys) }, 0).get("module 1")!;
    expect(all).toMatchObject({ to: `/learn/${first.steps[0].id}`, done: 5 });
    expect(isFinished(all)).toBe(true);
  });

  test("projects, files and sprints count too", () => {
    const [project] = SITE.projects;
    const items = itemsOf(SITE, { learn: done(...keysOf(project.steps)), office: { done: ["word-headings", "word-contents", "word-changes", "excel-chart"], sheets: {} } }, 2);
    expect(items.get("project reaction-timer")).toEqual({ ref: "project reaction-timer", title: "Reaction timer", to: "/projects/reaction-light", done: 4, of: 4 });
    expect(items.get("office word")).toMatchObject({ to: "/office/word-headings", done: 3, of: 3 });
    expect(items.get("office excel")).toMatchObject({ to: "/office/excel-formulas", done: 1, of: 4 });
    expect([1, 2, 3].map((n) => items.get(`sprint ${n}`))).toEqual([1, 2, 3].map((n) => ({ ref: `sprint ${n}`, title: `Sprint ${n}`, to: "/sprint", done: n < 3 ? 1 : 0, of: 1 })));
    expect(items.has("sprint 4")).toBe(false);
    const { finished, open } = evidence(items, ["office excel", "sprint 3", "sprint 1", "office word"]);
    expect([finished, open].map((list) => list.map(({ ref }) => ref))).toEqual([["sprint 1", "office word"], ["office excel", "sprint 3"]]);
  });
});

test("a term fits whole words, with its signs, and in capitals only when it is written so", () => {
  const cases: [term: string, fits: string[], not: string[]][] = [
    ["C", ["C", "C/C++", "in C.", "(C)"], ["C++", "C#", "c", "CAN", "ABC", "C99", "_C", "C_", "I²C", "C²", "éC", "Cé", "e\u0301C", "C\u0327a", "85 °C"]],
    ["I^2C", ["I^2C"], ["I2C"]],
    ["C++*", ["C++", "C++17", "C/C++,"], ["C", "XC++"]],
    ["C#", ["C#"], ["C", "C##"]],
    [".NET", [".NET 8"], ["xNET"]],
    ["B.S.", ["a B.S. in physics"], ["BXSX"]],
    ["CAN", ["CAN bus"], ["you can"]],
    ["git", ["Git", "git"], ["digital", "GitHub"]],
    ["real-time", ["real-time", "Real time", "realtime"], ["really timed"]],
    ["low power", ["low power", "Low-power", "low  power"], ["lowpower"]],
    ["debug*", ["debug", "Debugging", "debug_it", "debugs2", "débug, debugué", "debugue\u0301"], ["re_debug"]],
    ["years' experience", ["2 years' experience", "2 years’ experience"], ["years experience"]],
    ["TCP/IP", ["TCP/IP"], ["TCP IP"]],
    ["CI/CD", ["CI/CD"], ["CI", "CI/CDs"]],
  ];
  for (const [term, fits, not] of cases) {
    for (const words of fits) expect(words, term).toMatch(termPattern(term));
    for (const words of not) expect(words, term).not.toMatch(termPattern(term));
  }
});

test("an ad is taken apart at its lines, bullets and sentences", () => {
  expect(sentences("We build pumps. You write C; Tests too!\n- Uses e.g. FreeRTOS\n\n* 3+ years\n  – R&D\r\n---\nA • B")).toEqual(["We build pumps.", "You write C;", "Tests too!", "Uses e.g. FreeRTOS", "3+ years", "R&D", "A", "B"]);
  expect(sentences("Version 2.5 and i.e. This. then more")).toEqual(["Version 2.5 and i.e. This. then more"]);
  expect(sentences("A B.S. In physics")).toEqual(["A B.S. In physics"]);
});

describe("reading an ad", () => {
  const skills: Skill[] = [{ name: "C", terms: ["C"], by: ["module 3"] }, { name: "Testing", terms: ["unit test*", "TDD"], by: ["module 30"] }, { name: "Linux", terms: ["linux"], by: [] }];

  test("each requirement comes with the sentences that ask for it, and long sentences without any are listed", () => {
    const { taught, missing, unknown } = readAd(skills, "Write C with unit tests and TDD\nLinux\nMore C\nMore C\nThree short words\nWe have four words");
    expect(taught.map(({ skill, quotes }) => [skill.name, quotes])).toEqual([["C", ["Write C with unit tests and TDD", "More C"]], ["Testing", ["Write C with unit tests and TDD"]]]);
    expect(missing.map(({ skill, quotes }) => [skill.name, quotes])).toEqual([["Linux", ["Linux"]]]);
    expect(unknown).toEqual(["We have four words"]);
    expect(readAd(skills, " \n ")).toEqual({ taught: [], missing: [], unknown: [] });
  });

  test("a usual ad is read with the page's own list", () => {
    const { taught, missing, unknown } = readAd(CAREER.skills, `Junior Embedded Software Engineer
      - Bachelor's degree in Electrical Engineering, or equivalent experience
      - Real-time development environments and languages (C, C++)
      - Experience with FreeRTOS or VxWorks
      - You can read schematics and use an oscilloscope
      - I2C, SPI and CAN
      - Agile methodology, Jira
      - Microsoft Office applications
      - A friendly team with free coffee`);
    expect(taught.map(({ skill }) => skill.name)).toEqual(["C", "C++", "Microcontrollers and firmware", "Real-time systems", "An RTOS", "Serial buses: UART, I2C and SPI", "Lab instruments", "Agile teamwork", "Microsoft Office"]);
    expect(missing.map(({ skill }) => skill.name)).toEqual(["A degree", "Other real-time kernels", "CAN and other field buses", "Schematics and circuit boards", "Tracking tools"]);
    expect(unknown).toEqual(["A friendly team with free coffee"]);
  });

  test("C++ is found in small letters too, and is not C", () => {
    for (const ad of ["Knowledge of c++17 and templates.", "Knowledge of C++17 and templates."]) {
      expect(readAd(CAREER.skills, ad).taught.map(({ skill }) => skill.name), ad).toEqual(["C++"]);
    }
  });

  const names = (ad: string) => {
    const { taught, missing } = readAd(CAREER.skills, ad);
    return [...taught, ...missing].map(({ skill }) => skill.name);
  };

  test("I²C is a serial bus in each way to write it, and not C", () => {
    for (const bus of ["I²C", "I2C", "I^2C"]) expect(names(`Work with ${bus} devices`), bus).toEqual(["Serial buses: UART, I2C and SPI"]);
  });

  test("C is found beside signs and hyphens", () => {
    for (const ad of ["-C", "- C", "Python, C", "(C)", "C/C++", "C, C++", "Embedded-C", "ANSI-C", "C-based tools", "C-programming", "C99/C11/C17", "C17"]) expect(names(ad), ad).toContain("C");
  });

  test("C in the name of something else is not the language, and does not hide the language beside it", () => {
    for (const other of ["Objective-C", "Objective C", "USB-C", "USB Type-C", "type C plugs", "Class C", "Series C funding", "Vitamin C", "C-level", "C-suite", "Washington, D.C.", "8 U.S.C. 1324b", "22 C.F.R. 120", "-40 to 85°C"]) {
      expect(names(`We offer ${other}`), other).not.toContain("C");
      expect(names(`We offer ${other}, ${other} and C`), other).toContain("C");
    }
    expect(names("Objective-C and more Objective-C")).toEqual([]);
    expect(readAd(CAREER.skills, "Objective-C, C").taught[0].quotes).toEqual(["Objective-C, C"]);
    expect(names("World-class C skills")).toEqual(["C"]);
  });

  test("a degree is found by its short names", () => {
    for (const ad of ["Must have a B.S. in EE.", "a B.S. in EE", "BS/MS in CS"]) {
      expect(readAd(CAREER.skills, ad).missing.map(({ skill, quotes }) => [skill.name, quotes]), ad).toEqual([["A degree", [ad]]]);
    }
  });
});
