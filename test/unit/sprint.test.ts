import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { DAYS, SCALE, SPRINTS, YOU, readSprintProject, type Project } from "../../src/content/sprint.ts";
import { asked, backlog, canWork, capacity, inFlight, matrix, nextStory, onBoard, presence, readChoices, replay, start, waiting, type Card, type Choice, type Game } from "../../src/state/sprint.ts";

const REAL = readSprintProject(parse(readFileSync("content/sprint/project.yaml", "utf8")));

/** Plays the project to its end the way a learner would who always decides well, or always badly. */
function playThrough(project: Project, { good = true, wip = 3, fill = 1 } = {}) {
  const choices: Choice[] = [{ do: "join" }];
  const kinds = new Set<string>();
  const best = (options: { good: boolean }[]) => options.findIndex((option) => option.good === good);
  for (;;) {
    const { game, made } = replay(project, choices);
    expect(made).toHaveLength(choices.length);
    if (game.phase === "over") return { game, choices, kinds };
    const question = asked(project, game);
    if (question) {
      kinds.add(question.kind);
      choices.push({ do: "answer", pick: question.kind === "review" ? (good ? question.story.review!.lines[0] : 0) : best(question.options) });
    } else if (game.phase === "refine") choices.push({ do: "refine", pick: best(nextStory(project, game)!.criteria) });
    else if (game.phase === "estimate") choices.push({ do: "estimate", points: nextStory(project, game)!.size });
    else if (game.phase === "plan") {
      let sum = 0;
      const cards = backlog(game).sort((a, b) => Number(b.must) - Number(a.must)).filter(({ must, points }) => (must || sum + points <= capacity(project, game) * fill) && (sum += points) >= 0);
      choices.push({ do: "plan", stories: cards.map(({ id }) => id), wip });
    } else if (game.phase === "retro") choices.push({ do: "retro", pick: Math.max(0, project.habits.findIndex((habit, i) => habit.good === good && !game.habits.includes(i))) });
    else if (game.phase === "lesson") choices.push({ do: "lesson", pick: best(project.sprints[game.sprint].lesson.options) });
    else if (waiting(game).length > 0 && inFlight(game).length < wip) choices.push({ do: "pull", story: waiting(game)[0].id });
    else {
      const open = onBoard(game).filter((card) => canWork(project, card, YOU));
      choices.push({ do: "day", on: (open.find(({ stage }) => stage !== "build") ?? open.find(({ builders }) => builders.includes(YOU)) ?? open.find(({ builders }) => builders.length === 0))?.id ?? null });
    }
  }
}
const lost = (game: Game) => game.log.filter(({ good }) => !good).reduce((sum, { cost }) => sum + cost, 0);
const doneIn = (game: Game) => game.results.reduce((sum, { done }) => sum + done, 0);

describe("the project in content/", () => {
  const good = playThrough(REAL);

  test("the same choices give the same sprints, every time, and leave the choices alone", () => {
    const frozen = JSON.stringify(good.choices);
    const once = replay(REAL, good.choices);
    expect(replay(REAL, JSON.parse(frozen))).toEqual(once);
    expect(replay(REAL, good.choices)).toEqual(once);
    expect(JSON.stringify(good.choices)).toBe(frozen);
  });

  test("good decisions reach all three goals, and the learner meets stand-ups, reviews and defects on the way", () => {
    expect(good.game.results.map(({ goal }) => goal)).toEqual([true, true, true]);
    expect([...good.kinds].sort()).toEqual(["defect", "moment", "review"]);
  });

  test("the goal of sprint 1 needs the temperature measured and shown, and not only measured", () => {
    /** Sprint 1 with all its stories planned, of which only some are ever pulled. */
    const finishing = (...stories: string[]) => {
      const choices = opening(REAL, { picks: REAL.sprints[0].stories.map(({ criteria }) => criteria.findIndex(({ good }) => good)) });
      choices.push(...stories.map(pull));
      for (;;) {
        const game = after(REAL, ...choices);
        if (game.phase === "retro") return { done: onBoard(game).filter(({ stage }) => stage === "done").map(({ id }) => id), goal: game.results[0].goal };
        const question = asked(REAL, game);
        choices.push(!question ? day() : pick(question.kind === "review" ? question.story.review!.lines[0] : question.options.findIndex(({ good }) => good)));
      }
    };
    expect(finishing("read-sensor")).toEqual({ done: ["read-sensor"], goal: false });
    expect(finishing("read-sensor", "show-temperature")).toEqual({ done: ["read-sensor", "show-temperature"], goal: true });
  });

  test("bad decisions finish less, cost more time, and are named as the cause", () => {
    const { game } = playThrough(REAL, { good: false });
    expect(doneIn(game)).toBeLessThan(doneIn(good.game) / 1.5);
    expect(lost(game)).toBeGreaterThan(5 * lost(good.game));
    for (const cause of ["Refining", "Reviewing", "Stand-up", "The defect", "The retrospective"]) expect(game.log.some(({ from, good }) => !good && from.startsWith(cause)), cause).toBe(true);
  });

  test("both a WIP limit that is too low and one that is too high finish less of a full plan", () => {
    const done = (wip: number) => playThrough(REAL, { wip, fill: 1.5 }).game.results[0].done;
    expect(done(1)).toBeLessThan(done(3));
    expect(done(6)).toBeLessThan(done(3));
  });

  test("its three lessons are on traceability, the V-model, and regulated and defense work", () => {
    expect(REAL.sprints.map(({ lesson }) => lesson.title)).toEqual(["Requirements traceability", "The V-model", "Agile in regulated and defense work"]);
    expect(new Set(REAL.sprints.flatMap(({ stories }) => stories).map(({ req }) => req)).size).toBe(15);
  });
});

// A small project whose numbers can be worked out by hand.
const three = (effects: object[] = [], good = 0) => ["A", "B", "C"].map((text, i) => ({ text, result: `${text} happened`, ...(i === good && { good: true }), effect: effects[i] ?? {} }));
const story = (id: string, more: object = {}) => ({ id, req: `REQ-${id}`, title: id.toUpperCase(), want: "w", reason: "r", size: 1, votes: { ann: 1, bob: 1, tom: 1 }, criteria: three(), ...more });
const moment = (day: number, effects: object[] = []) => ({ day, title: `M${day}`, prompt: "p", options: three(effects) });
const CODE = "one\ntwo //!\nthree //-\nfour";
const review = { prompt: "p", code: CODE, fix: "fixed\n", why: "because" };
const defect = { prompt: "p", options: three([{ fix: 4 }, { ships: true }, { fix: 1 }]) };
const lesson = { title: "L", text: "t", prompt: "p", options: three() };
type Raw = { people: object[]; habits: object[]; extras: object[]; sprints: { goal: string; away?: object; stories: object[]; moments: object[]; lesson: object }[] };
const sprintOf = (stories: object[], more: object = {}) => ({ goal: "g", stories, moments: [moment(10)], lesson, ...more });
const raw = (first: object, more: Partial<Raw> = {}): Raw => ({
  people: [{ id: "tom", name: "Tom", role: "tester", about: "" }, { id: "ann", name: "Ann", role: "developer", about: "" }, { id: "bob", name: "Bob", role: "developer", about: "" }],
  habits: [
    { text: "H0", result: "h0", good: true, effect: { reviewFirst: true } },
    { text: "H1", result: "h1", good: true, effect: { test: 2 } },
    { text: "H2", result: "h2", good: true, effect: { rework: 2 } },
    { text: "H3", result: "h3", effect: { team: 3 } },
  ],
  extras: [story("x", { size: 2 })],
  sprints: [first as Raw["sprints"][0], sprintOf([story("s2")]), sprintOf([story("s3")])],
  ...more,
});
const small = (stories: object[], more: object = {}, rest: Partial<Raw> = {}) => readSprintProject(raw(sprintOf(stories, more), rest));

const day = (on: string | null = null): Choice => ({ do: "day", on });
const pull = (story: string): Choice => ({ do: "pull", story });
const pick = (pick: number): Choice => ({ do: "answer", pick });
const days = (n: number) => Array.from({ length: n }, () => day());
/** Everything up to the board of the first sprint, with all its stories on it. */
function opening(project: Project, { picks = [] as number[], points = [] as number[], wip = 6 } = {}): Choice[] {
  const { stories } = project.sprints[0];
  return [{ do: "join" }, ...stories.map((_, i): Choice => ({ do: "refine", pick: picks[i] ?? 0 })), ...stories.map(({ size }, i): Choice => ({ do: "estimate", points: points[i] ?? size })), { do: "plan", stories: stories.map(({ id }) => id), wip }];
}
/** The game after choices that can all be made. */
function after(project: Project, ...choices: Choice[]): Game {
  const { game, made } = replay(project, choices);
  expect(made.length, `choice ${made.length} is ${JSON.stringify(choices[made.length])}`).toBe(choices.length);
  return game;
}
const card = (game: Game, id: string) => game.cards.find((card) => card.id === id) as Card;
/** Whether a choice is refused, and leaves everything as it was. */
function refused(project: Project, before: Choice[], choice: unknown) {
  const { game, made } = replay(project, [...before, choice as Choice]);
  expect(made).toEqual(before);
  expect(game).toEqual(replay(project, before).game);
}

describe("from the first story to the plan", () => {
  const project = small([story("a"), story("b", { must: true, size: 3 })]);

  test("a new game waits for the learner to join, and joins once", () => {
    expect(replay(project, []).game).toEqual(start());
    expect(start()).toMatchObject({ phase: "start", sprint: 0, day: 1, heard: 0, wip: 0 });
    expect(after(project, { do: "join" }).phase).toBe("refine");
    refused(project, [{ do: "join" }], { do: "join" });
    refused(project, [], { do: "refine", pick: 0 });
    refused(project, [], { do: "nonsense" });
  });

  test("the stories are refined one by one, then estimated one by one", () => {
    const refined: Choice[] = [{ do: "join" }, { do: "refine", pick: 1 }];
    const game = after(project, ...refined);
    expect(game).toMatchObject({ phase: "refine", picks: { a: 1 }, said: { good: false, text: "B happened" } });
    expect(nextStory(project, game)!.id).toBe("b");
    refused(project, refined, { do: "refine", pick: 3 });
    refused(project, refined, { do: "estimate", points: 1 });
    const all: Choice[] = [...refined, { do: "refine", pick: 0 }];
    expect(after(project, ...all)).toMatchObject({ phase: "estimate", said: { good: true, text: "A happened" } });
    refused(project, all, { do: "refine", pick: 0 });
    refused(project, all, { do: "estimate", points: 4 });
    const one = after(project, ...all, { do: "estimate", points: 2 });
    expect(one).toMatchObject({ phase: "estimate", said: null });
    expect(one.cards).toEqual([{ id: "a", title: "A", points: 2, size: 1, must: false, pulled: false, stage: "build", left: 3, builders: [], reviewed: false, tested: false, weak: true, missed: false, handled: false, shipped: false }]);
    const both = after(project, ...all, { do: "estimate", points: 2 }, { do: "estimate", points: 3 });
    expect(both.phase).toBe("plan");
    expect(card(both, "b")).toMatchObject({ left: 9, weak: false, must: true });
  });

  test("a plan holds what the goal needs, each card once, and a WIP limit from 1 to 6", () => {
    const before = opening(project).slice(0, -1);
    for (const stories of [[], ["a"], ["b", "b"], ["b", "c"]]) refused(project, before, { do: "plan", stories, wip: 3 });
    for (const wip of [0, 7, 1.5]) refused(project, before, { do: "plan", stories: ["b"], wip });
    for (const wip of [1, 6]) expect(after(project, ...before, { do: "plan", stories: ["b"], wip })).toMatchObject({ phase: "board", wip, board: ["b"], burndown: [3], day: 1 });
    refused(project, opening(project), { do: "plan", stories: ["b"], wip: 3 });
    // Without a card that is needed, a plan still needs one.
    const free = small([story("a")]);
    refused(free, opening(free).slice(0, -1), { do: "plan", stories: [], wip: 3 });
  });

  test("the first sprint counts six slots for a point, and a later one goes by what the last one finished", () => {
    const away = small([story("a", { size: 5 }), story("b", { size: 5 })], { away: { ann: [1, 2], you: [3] } });
    expect(presence(away, 0)).toEqual([{ id: "you", days: 9 }, { id: "tom", days: 10 }, { id: "ann", days: 8 }, { id: "bob", days: 10 }]);
    // 37 days of 3 slots are 111.
    expect(capacity(away, start())).toBe(18);
    const result = (done: number) => ({ ...start(), sprint: 1, results: [{ committed: 9, capacity: 9, done, unfinished: [], goal: true, burndown: [] }] });
    expect(capacity(away, result(10))).toBe(10);
    expect(capacity(away, result(13))).toBe(14);
    expect(capacity(away, result(1))).toBe(1);
    expect(capacity(away, result(0))).toBe(20);
    const fewer = readSprintProject(raw(sprintOf([story("a")]), { sprints: [sprintOf([story("a")]), sprintOf([story("s2")], { away: { ann: [1, 2], you: [3] } }), sprintOf([story("s3")])] as Raw["sprints"] }));
    // 111 slots after 120: 61.975 points, which is not quite 62.
    expect(capacity(fewer, result(67))).toBe(61);
  });
});

describe("a day on the board", () => {
  test("cards are pulled up to the WIP limit, and only from To do", () => {
    const project = small([story("a"), story("b"), story("c")]);
    const before = opening(project, { wip: 2 });
    refused(project, before, day("a"));
    refused(project, before, pull("z"));
    refused(project, [...before, pull("a")], pull("a"));
    refused(project, [...before, pull("a"), pull("b")], pull("c"));
    refused(project, before.slice(0, -1), pull("a"));
    refused(project, before.slice(0, -1), day());
    const game = after(project, ...before, pull("a"));
    expect(inFlight(game).map(({ id }) => id)).toEqual(["a"]);
    expect(waiting(game).map(({ id }) => id)).toEqual(["b", "c"]);
  });

  test("a card is built, reviewed by somebody else, and tested, and the burndown falls when it is done", () => {
    const project = small([story("a", { size: 2 })]);
    const board = [...opening(project), pull("a")];
    // Ann has 3 slots a day for the 6 that it takes. Bob has nothing to do.
    const one = after(project, ...board, day());
    expect(card(one, "a")).toMatchObject({ stage: "build", left: 3, builders: ["ann"] });
    expect(one).toMatchObject({ day: 2, burndown: [2, 2], news: [] });
    // Ann finishes, Bob reviews with 2 of his 3 slots, and Tom tests the same day.
    const two = after(project, ...board, day(), day());
    expect(card(two, "a")).toMatchObject({ stage: "done", left: 0, reviewed: true, tested: true, builders: ["ann"] });
    expect(two.burndown).toEqual([2, 2, 0]);
    expect(two.news).toEqual(['Ann finished building "A". It waits for a review.', 'Bob reviewed "A". It waits for its test.', 'Tom tested "A". It is done.']);
    expect(waiting(two)).toEqual([]);
    expect(backlog(two)).toEqual([]);
    refused(project, [...board, day(), day()], day("a"));
  });

  test("the review takes two slots, and the test one for each point", () => {
    const alone = small([story("a", { size: 5 })], { away: { ann: [1, 2, 3, 4, 5, 6], bob: [1, 2, 3, 4, 5, 6], tom: [6] } });
    const built = after(alone, ...opening(alone), pull("a"), ...Array.from({ length: 5 }, () => day("a")));
    expect(card(built, "a")).toMatchObject({ stage: "review", left: 2, builders: ["you"] });
    expect(canWork(alone, card(built, "a"), YOU)).toBe(false);
    expect(canWork(alone, card(built, "a"), "ann")).toBe(true);
    const seen = after(alone, ...opening(alone), pull("a"), ...Array.from({ length: 5 }, () => day("a")), day(), day());
    // On day 7 Ann reviews, and Tom tests 3 of its 5 points.
    expect(card(seen, "a")).toMatchObject({ stage: "test", left: 2, reviewed: true, tested: false });
  });

  test("the learner may review and test what others built, but does not build what is somebody's own", () => {
    const project = small([story("a", { owner: "ann", size: 1 })], { away: { bob: [1, 2, 3], tom: [1, 2, 3] } });
    const board = [...opening(project), pull("a")];
    refused(project, board, day("a"));
    const built = after(project, ...board, day());
    expect(card(built, "a")).toMatchObject({ stage: "review", left: 2 });
    const reviewed = after(project, ...board, day(), day("a"));
    expect(card(reviewed, "a")).toMatchObject({ stage: "test", left: 1 });
    expect(reviewed.news).toEqual(['You reviewed "A". It waits for its test.']);
    expect(after(project, ...board, day(), day("a"), day("a")).news).toEqual(['You tested "A". It is done.']);
  });

  test("a card that is owned is left alone by other developers, and nobody takes over a card that another began", () => {
    const project = small([story("a", { owner: "bob", size: 2 }), story("b", { size: 8 })]);
    const game = after(project, ...opening(project), pull("a"), pull("b"), day());
    expect(card(game, "a").builders).toEqual(["bob"]);
    expect(card(game, "b").builders).toEqual(["ann"]);
    const begun = small([story("b", { size: 8 }), story("a", { size: 8 })]);
    const later = after(begun, ...opening(begun), pull("a"), day(), pull("b"), day());
    // Ann stays with A although B stands first.
    expect(card(later, "a").builders).toEqual(["ann"]);
    expect(card(later, "b").builders).toEqual(["bob"]);
  });

  test("who is away does nothing", () => {
    const project = small([story("a", { size: 8 })], { away: { ann: [1], bob: [1] } });
    const game = after(project, ...opening(project), pull("a"), day());
    expect(card(game, "a").left).toBe(24);
    expect(card(after(project, ...opening(project), pull("a"), day(), day()), "a").left).toBe(21);
  });

  test("one slot is lost by everybody for each card past one for each person", () => {
    const project = small("abcdef".split("").map((id) => story(id, { size: 5 })));
    const board = (n: number) => after(project, ...opening(project), ..."abcdef".slice(0, n).split("").map(pull), day("d"));
    expect(card(board(4), "a").left).toBe(12);
    expect(board(4).log).toEqual([]);
    expect(card(board(5), "a").left).toBe(13);
    expect(board(5).log).toEqual([{ sprint: 0, days: [1], from: "The WIP limit of 6", text: expect.stringContaining("more cards in progress than people"), cost: 4, good: false }]);
    expect(card(board(6), "a").left).toBe(14);
    expect(board(6).log[0].cost).toBe(8);
  });
});

describe("why somebody has nothing to do", () => {
  const project = small([story("a", { size: 5 }), story("b", { size: 5 })]);
  const idle = (...choices: Choice[]) => after(project, ...choices).log.map(({ from, cost, days }) => ({ from, cost, days }));

  test("nobody pulled a card, or the limit is reached, on so many days", () => {
    // The learner, Ann and Bob lose 3 slots each.
    expect(idle(...opening(project), day())).toEqual([{ from: "Pulling cards", cost: 9, days: [1] }]);
    expect(idle(...opening(project), day(), day())).toEqual([{ from: "Pulling cards", cost: 18, days: [1, 2] }]);
    expect(idle(...opening(project, { wip: 1 }), pull("a"), day())).toEqual([{ from: "The WIP limit of 1", cost: 6, days: [1] }]);
    expect(idle(...opening(project, { wip: 2 }), pull("a"), day())).toEqual([{ from: "Pulling cards", cost: 6, days: [1] }]);
  });

  test("nothing is said while the rest is in progress, and the plan is the cause once everything is done", () => {
    const tiny = small([story("a", { size: 1 })]);
    const board = [...opening(tiny), pull("a")];
    expect(after(tiny, ...board, day()).log).toEqual([]);
    expect(card(after(tiny, ...board, day()), "a").stage).toBe("done");
    expect(after(tiny, ...board, day(), day()).log).toMatchObject([{ from: "The size of the plan", cost: 9, days: [2] }]);
  });

  test("a learner who still pays for a mistake is not idle", () => {
    const late = small([story("a"), story("b")], { moments: [moment(1, [{}, { you: 4 }])], away: { ann: [1, 2], bob: [1, 2] } });
    const board = [...opening(late), pick(1)];
    expect(after(late, ...board, day()).log.map(({ from }) => from)).toEqual(["M1"]);
    expect(after(late, ...board, day(), day()).log.at(-1)).toMatchObject({ from: "Pulling cards", cost: 2 });
  });
});

describe("questions on the way", () => {
  test("a stand-up comes on its day, stops everything until it is answered, and comes once", () => {
    const project = small([story("a", { size: 5 })], { moments: [moment(2, [{}, { you: 4, team: 1 }])] });
    const second = [...opening(project), pull("a"), day()];
    expect(asked(project, after(project, ...second.slice(0, -1)))).toBeNull();
    refused(project, second.slice(0, -1), pick(0));
    expect(asked(project, after(project, ...second))).toMatchObject({ kind: "moment", title: "M2" });
    refused(project, second, day());
    refused(project, second, pick(3));
    const fine = after(project, ...second, pick(0));
    expect(asked(project, fine)).toBeNull();
    expect(fine.said).toEqual({ good: true, text: "A happened" });
    expect(fine.log).toEqual([{ sprint: 0, days: [2], from: "M2", text: "A happened", cost: 0, good: true }]);
    const bad = after(project, ...second, pick(1));
    expect(bad.owed).toEqual({ you: 5, tom: 1, ann: 1, bob: 1 });
    expect(bad.log).toMatchObject([{ cost: 8, good: false }]);
    // Ann pays one slot, and works with two.
    const next = after(project, ...second, pick(1), day("a"));
    expect(card(next, "a")).toMatchObject({ left: 10, builders: ["ann"] });
    expect(next.owed).toEqual({ you: 2, tom: 0, ann: 0, bob: 0 });
    // The learner has one slot left the day after.
    expect(card(after(project, ...second, pick(1), day("a"), day("a")), "a").left).toBe(6);
  });

  test("nothing can be pulled while a question is open", () => {
    const project = small([story("a")], { moments: [moment(1)] });
    refused(project, opening(project), pull("a"));
  });

  test("a new story goes on top, or takes the place of the last one that is not needed", () => {
    const project = small([story("a"), story("b"), story("c", { must: true })], { moments: [moment(1, [{ adds: "x" }, { adds: "x", swap: true }])] });
    const top = after(project, ...opening(project), pick(0));
    expect(top.board).toEqual(["a", "b", "c", "x"]);
    expect(card(top, "x")).toMatchObject({ points: 2, size: 2, weak: false, left: 6 });
    expect(after(project, ...opening(project), pick(0), day()).burndown).toEqual([3, 5]);
    const swapped = after(project, ...opening(project), pick(1));
    expect(swapped.board).toEqual(["a", "c", "x"]);
    expect(backlog(swapped).map(({ id }) => id)).toEqual(["a", "b", "c", "x"]);
    const loose = small([story("a"), story("b"), story("c")], { moments: [moment(1, [{ adds: "x", swap: true }])] });
    expect(after(loose, ...opening(loose), pick(0)).board).toEqual(["a", "b", "x"]);
    const needed = small([story("c", { must: true })], { moments: [moment(1, [{ adds: "x", swap: true }])] });
    expect(after(needed, ...opening(needed), pick(0)).board).toEqual(["c", "x"]);
    expect(matrix(project, top).at(-1)).toEqual({ req: "REQ-x", title: "X", criterion: "A", test: "TEST-x", state: "Not finished" });
  });

  describe("a review by the learner", () => {
    const project = small([story("a", { owner: "ann", size: 2, review })]);
    const before = [...opening(project), pull("a"), day(), day()];

    test("waits for the learner, who has to name a line of the code or approve it", () => {
      const game = after(project, ...before);
      expect(asked(project, game)).toMatchObject({ kind: "review", card: { id: "a", stage: "review", left: 2 }, story: { id: "a" } });
      expect(canWork(project, card(game, "a"), "bob")).toBe(false);
      for (const line of [-1, 5, 1.5, "2"]) refused(project, before, pick(line as number));
      expect(after(project, ...before, pick(4)).said!.good).toBe(false);
      expect(after(project, ...before, pick(1)).said!.text).toMatch(/correct/);
    });

    test("that finds the bug sends the card back for two slots, and its test is still a whole one", () => {
      const game = after(project, ...before, pick(2));
      expect(game.said).toEqual({ good: true, text: "because", code: "one\nfixed\nfour" });
      expect(card(game, "a")).toMatchObject({ stage: "build", left: 2, reviewed: true, missed: false });
      expect(game.owed.you).toBe(2);
      expect(game.log).toMatchObject([{ from: 'Reviewing "A"', cost: 2, good: true }]);
      // Ann repairs it, Bob looks again for one slot, and Tom tests both points.
      expect(card(after(project, ...before, pick(2), day()), "a")).toMatchObject({ stage: "done" });
      const slow = small([story("a", { owner: "ann", size: 5, review })], { away: { bob: [1, 2, 3, 4, 5, 6] } });
      const fixed = after(slow, ...opening(slow), pull("a"), ...days(5), pick(2), day());
      expect(card(fixed, "a")).toMatchObject({ stage: "review", left: 1 });
      expect(asked(slow, fixed)).toBeNull();
      expect(card(after(slow, ...opening(slow), pull("a"), ...days(5), pick(2), day(), day()), "a")).toMatchObject({ stage: "test", left: 2 });
    });

    test("that misses the bug leaves it to the tester, and then it costs more", () => {
      const game = after(project, ...before, pick(0));
      expect(game.said).toMatchObject({ good: false, text: expect.stringContaining("You approved") });
      expect(card(game, "a")).toMatchObject({ stage: "test", left: 2, reviewed: true, missed: true });
      expect(game.log).toEqual([]);
      const found = after(project, ...before, pick(0), day());
      expect(card(found, "a")).toMatchObject({ stage: "build", left: 6, missed: false, tested: true });
      expect(found.log).toMatchObject([{ from: 'Reviewing "A"', cost: 8, good: false }]);
      expect(found.news).toEqual(['Tom found a bug in "A" that the review did not see. It goes back.']);
    });
  });

  test("a criterion that cannot be tested sends the card back once, for a short look afterwards", () => {
    const project = small([story("a", { size: 3 })], { away: { bob: [1, 2, 3] } });
    const choices = [...opening(project, { picks: [1] }), pull("a"), ...days(3), day("a")];
    const back = after(project, ...choices);
    expect(card(back, "a")).toMatchObject({ stage: "build", left: 4, weak: false, tested: true });
    expect(back.log).toMatchObject([{ from: 'Refining "A"', cost: 6, good: false }]);
    // Ann needs two days for the 4 slots. Bob and Tom then need one slot each.
    const done = after(project, ...choices, day(), day());
    expect(card(done, "a").stage).toBe("done");
    expect(done.log.filter(({ from }) => from.startsWith("Refining"))).toHaveLength(1);
  });

  describe("a defect that the tester finds", () => {
    const project = small([story("a", { must: true, defect })]);
    const before = [...opening(project), pull("a"), day()];

    test("waits for a decision", () => {
      const game = after(project, ...before);
      expect(game.news.at(-1)).toBe('Tom found a defect in "A".');
      expect(asked(project, game)).toMatchObject({ kind: "defect", card: { id: "a", stage: "test", left: 0 }, prompt: "p" });
      expect(canWork(project, card(game, "a"), YOU)).toBe(false);
      refused(project, before, pick(3));
    });

    test("is repaired now, at a price, and is over", () => {
      const game = after(project, ...before, pick(0));
      expect(card(game, "a")).toMatchObject({ stage: "build", left: 4, handled: true, shipped: false });
      expect(game.log).toMatchObject([{ from: 'The defect in "A"', cost: 6, good: true }]);
      expect(game.said).toEqual({ good: true, text: "A happened" });
      const done = after(project, ...before, pick(0), day(), day());
      expect(card(done, "a").stage).toBe("done");
      expect(matrix(project, done)[0].state).toBe("Passed");
    });

    test("or ships, and comes back from the customer in the next sprint as work that is needed", () => {
      const shipped = after(project, ...before, pick(1));
      expect(card(shipped, "a")).toMatchObject({ stage: "done", shipped: true });
      expect(shipped.log).toMatchObject([{ cost: 0, good: false }]);
      expect(matrix(project, shipped)).toEqual([{ req: "REQ-a", title: "A", criterion: "A", test: "TEST-a", state: "Shipped with a known defect" }]);
      const rest: Choice[] = [...days(8), pick(0), day(), { do: "retro", pick: 0 }, { do: "lesson", pick: 0 }];
      const next = after(project, ...before, pick(1), ...rest);
      expect(next).toMatchObject({ sprint: 1, phase: "refine" });
      expect(card(next, "a-defect")).toMatchObject({ points: 0, must: true, stage: "build", left: 12, builders: [], shipped: false, title: "Defect from the customer: A" });
      expect(next.log.at(-1)).toMatchObject({ sprint: 1, from: 'The defect in "A"', cost: 14, good: false });
      // It comes back once, and not again after the second sprint.
      const second: Choice[] = [{ do: "refine", pick: 0 }, { do: "estimate", points: 1 }, { do: "plan", stories: ["a-defect", "s2"], wip: 3 }];
      refused(project, [...before, pick(1), ...rest, ...second.slice(0, 2)], { do: "plan", stories: ["s2"], wip: 3 });
      const third = after(project, ...before, pick(1), ...rest, ...second, pull("a-defect"), ...days(9), pick(0), day(), { do: "retro", pick: 1 }, { do: "lesson", pick: 0 });
      expect(third.cards.filter(({ id }) => id.startsWith("a"))).toHaveLength(2);
      expect(card(third, "a-defect").stage).toBe("done");
    });
  });
});

describe("the end of a sprint", () => {
  const project = small([story("a", { must: true }), story("b", { size: 8 })]);
  const ending = (choices: Choice[]) => [...choices, ...days(9), pick(0), day()];

  test("comes after ten days, with a burndown of eleven points", () => {
    const board = [...opening(project), pull("a")];
    expect(after(project, ...ending(board).slice(0, -1))).toMatchObject({ phase: "board", day: DAYS });
    const game = after(project, ...ending(board));
    expect(game).toMatchObject({ phase: "retro", owed: {} });
    expect(game.results).toEqual([{ committed: 9, capacity: 20, done: 1, unfinished: ["B"], goal: true, burndown: [9, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8] }]);
    expect(game.log.some(({ from }) => from === "The size of the plan")).toBe(false);
    refused(project, ending(board), day());
  });

  test("misses the goal when a card that it needs is not done", () => {
    expect(after(project, ...ending(opening(project))).results[0]).toMatchObject({ done: 0, unfinished: ["A", "B"], goal: false });
  });

  test("says whether the plan was too full, and stays silent when it was just full", () => {
    const sized = (last: number) => small([story("a", { size: 13 }), story("b", { size: 5 }), story("c", { size: last })]);
    const plan = (p: Project) => after(p, ...ending(opening(p))).log.filter(({ from }) => from === "The size of the plan");
    expect(plan(sized(2))).toEqual([]);
    expect(plan(sized(3))).toMatchObject([{ text: "You planned 21 points where about 20 fit. Not everything was finished.", cost: 0, good: false }]);
    const done = small([story("a")]);
    expect(after(done, ...ending([...opening(done), pull("a")])).log.at(-1)).toMatchObject({ text: "Everything that was planned was finished.", good: true, cost: 0 });
    // Too much on paper, but all of it done.
    const heavy = after(done, ...ending([...opening(done, { points: [13] }), pull("a")]));
    expect(heavy.results[0]).toMatchObject({ committed: 13, done: 13 });
    const full = small([story("a"), story("b")]);
    const one = after(full, ...ending([...opening(full, { points: [13, 13] }), pull("a")]));
    expect(one.results[0].unfinished).toEqual(["B"]);
    expect(one.log.filter(({ text }) => text.startsWith("You planned"))).toHaveLength(1);
    const both = after(full, ...ending([...opening(full, { points: [13, 13] }), pull("a"), pull("b")]));
    expect(both.log.filter(({ text }) => text.startsWith("You planned"))).toEqual([]);
  });

  test("names an estimate that was more than one step off, and says which way", () => {
    const said = (points: number) => after(project, ...ending(opening(project, { points: [1, points] }))).log.filter(({ from }) => from === 'Estimating "B"');
    expect([5, 8, 13].flatMap(said)).toEqual([]);
    expect(said(3)).toMatchObject([{ text: "You wrote 3 on the card, and it was as much work as other cards that are worth 8. The plan was 5 points fuller than it looked.", cost: 0, good: false }]);
    const under = small([story("a", { size: 5 })]);
    expect(after(under, ...ending(opening(under, { points: [1] }))).log.some(({ from }) => from === 'Estimating "A"')).toBe(true);
    const light = small([story("a", { size: 1 })]);
    const over = after(light, ...ending(opening(light, { points: [5] }))).log.filter(({ from }) => from.startsWith("Estimating"));
    expect(over[0].text).toContain("The plan was 4 points emptier");
  });

  test("an unfinished card keeps its progress, and goes back to To do", () => {
    const next: Choice[] = [{ do: "retro", pick: 0 }, { do: "lesson", pick: 0 }, { do: "refine", pick: 0 }, { do: "estimate", points: 1 }];
    const short = [...opening(project), pull("a"), ...days(8), pull("b"), day(), pick(0), day(), ...next];
    const planned = after(project, ...short, { do: "plan", stories: ["b", "s2"], wip: 2 });
    // Two days of Ann's work are done.
    expect(card(planned, "b")).toMatchObject({ left: 18, pulled: false, builders: ["ann"] });
    expect(planned).toMatchObject({ day: 1, heard: 0, news: [], burndown: [9], board: ["b", "s2"] });
  });
});

describe("the retrospective and the lesson", () => {
  const project = small([story("a")]);
  const ended = [...opening(project), ...days(9), pick(0), day()];

  test("an improvement can be taken up once, and the lesson follows", () => {
    refused(project, ended, { do: "retro", pick: 4 });
    refused(project, ended, { do: "lesson", pick: 0 });
    refused(project, ended.slice(0, -1), { do: "retro", pick: 0 });
    const game = after(project, ...ended, { do: "retro", pick: 1 });
    expect(game).toMatchObject({ phase: "lesson", habits: [1], said: { good: true, text: "h1" } });
    expect(game.log.at(-1)).toMatchObject({ from: "The retrospective", text: "h1", cost: 0, good: true });
    refused(project, [...ended, { do: "retro", pick: 1 }], { do: "lesson", pick: 3 });
    const wrong = after(project, ...ended, { do: "retro", pick: 3 }, { do: "lesson", pick: 1 });
    expect(wrong).toMatchObject({ sprint: 1, phase: "refine", said: { good: false, text: "B happened" }, owed: { you: 3, tom: 3, ann: 3, bob: 3 } });
    expect(wrong.log.at(-1)).toMatchObject({ cost: 12, good: false });
  });

  test("nobody estimated a defect from the customer, so nothing is said about its estimate", () => {
    const big = small([story("a", { size: 5, defect })]);
    const ship: Choice[] = [...opening(big), pull("a"), ...days(6), pick(1), ...days(3), pick(0), day(), { do: "retro", pick: 0 }, { do: "lesson", pick: 0 }];
    const game = after(big, ...ship, { do: "refine", pick: 0 }, { do: "estimate", points: 1 }, { do: "plan", stories: ["a-defect"], wip: 1 }, ...days(9), pick(0), day());
    expect(game.results).toHaveLength(2);
    expect(game.log.filter(({ from }) => from.startsWith("Estimating"))).toEqual([]);
  });

  test("the game is over after the third lesson", () => {
    const round = (sprint: number, story: string): Choice[] => [{ do: "refine", pick: 0 }, { do: "estimate", points: 1 }, { do: "plan", stories: [story], wip: 3 }, ...days(9), pick(0), day(), { do: "retro", pick: sprint }, { do: "lesson", pick: 0 }];
    const all = [...ended, { do: "retro", pick: 0 } as Choice, { do: "lesson", pick: 0 } as Choice, ...round(1, "s2"), ...round(2, "s3")];
    const game = after(project, ...all);
    expect(game).toMatchObject({ phase: "over", sprint: SPRINTS - 1, habits: [0, 1, 2] });
    expect(game.results).toHaveLength(3);
    refused(project, [...ended, { do: "retro", pick: 0 }, { do: "lesson", pick: 0 }, ...round(1, "s2").slice(0, -2)], { do: "retro", pick: 0 });
    refused(project, all, { do: "lesson", pick: 0 });
  });

  /** A project whose second sprint has some stories, up to its board, after an improvement. */
  function second(habit: number, stories: object[], picks: number[] = []) {
    const project = readSprintProject(raw(sprintOf([story("a")]), { sprints: [sprintOf([story("a")]), sprintOf(stories), sprintOf([story("s3")])] as Raw["sprints"] }));
    const plan: Choice = { do: "plan", stories: project.sprints[1].stories.map(({ id }) => id), wip: 6 };
    return {
      project,
      board: [...opening(project), pull("a"), ...days(9), pick(0), day(), { do: "retro", pick: habit }, { do: "lesson", pick: 0 }, ...project.sprints[1].stories.map((_, i) => ({ do: "refine", pick: picks[i] ?? 0 })), ...project.sprints[1].stories.map(({ size }) => ({ do: "estimate", points: size })), plan, ...project.sprints[1].stories.map(({ id }) => pull(id))] as Choice[],
    };
  }

  test("reviews come first once the team agreed on it", () => {
    const stories = [story("p", { size: 1 }), story("q", { size: 8 }), story("r", { size: 8 })];
    const stage = (habit: number) => {
      const { project, board } = second(habit, stories);
      // Ann builds P on the first day, Bob is on Q, and R is free.
      return card(after(project, ...board, day(), day()), "p").stage;
    };
    expect(stage(1)).toBe("review");
    expect(stage(0)).toBe("done");
  });

  test("a test bench takes two slots off every test, down to one", () => {
    const left = (habit: number, size: number) => {
      const { project, board } = second(habit, [story("p", { size, owner: "ann" })]);
      const away = structuredClone(project);
      away.sprints[1].away = { tom: [1, 2, 3, 4] };
      return card(after(away, ...board, ...days(size)), "p");
    };
    expect(left(0, 3)).toMatchObject({ stage: "test", left: 3 });
    expect(left(1, 3)).toMatchObject({ stage: "test", left: 1 });
    expect(left(1, 2)).toMatchObject({ stage: "test", left: 1 });
  });

  test("a failing test first takes two slots off every repair", () => {
    const { project, board } = second(2, [story("p", { owner: "ann" })], [1]);
    const back = after(project, ...board, day());
    expect(card(back, "p")).toMatchObject({ stage: "build", left: 2 });
    expect(back.log.at(-1)).toMatchObject({ from: 'Refining "P"', cost: 4 });
    const other = second(0, [story("p", { owner: "ann" })], [1]);
    expect(card(after(other.project, ...other.board, day()), "p")).toMatchObject({ stage: "build", left: 4 });
    const tiny = second(2, [story("p", { defect })]);
    expect(card(after(tiny.project, ...tiny.board, day(), pick(2)), "p")).toMatchObject({ stage: "build", left: 1 });
  });
});

describe("saved choices", () => {
  test("count up to the first that makes no sense", () => {
    expect(readChoices(undefined)).toEqual([]);
    expect(readChoices({ do: "join" })).toEqual([]);
    const fine = [{ do: "join" }, { do: "plan", stories: [], wip: 1 }];
    expect(readChoices(fine)).toEqual(fine);
    for (const broken of [null, 3, {}, { do: 1 }, { do: "plan" }]) expect(readChoices([...fine, broken, { do: "join" }])).toEqual(fine);
    expect(readChoices([null])).toEqual([]);
  });

  test("that can no longer be made end the game there", () => {
    const { game, made } = replay(REAL, [{ do: "join" }, { do: "retro", pick: 0 }, { do: "refine", pick: 0 }]);
    expect(made).toEqual([{ do: "join" }]);
    expect(game).toEqual(replay(REAL, [{ do: "join" }]).game);
  });
});

describe("a file with a project", () => {
  const broken = (stories: object[], more: object = {}, rest: Partial<Raw> = {}) => () => small(stories, more, rest);

  test("fills in what may be left out", () => {
    const [first] = small([story("a")]).sprints;
    expect(first).toMatchObject({ goal: "g", away: {} });
    expect(first.stories[0]).not.toHaveProperty("review");
    expect(first.stories[0]).not.toHaveProperty("defect");
    expect(first.stories[0].must).toBe(false);
    const options = ["A", "B", "C"].map((text, i) => ({ text, result: "r", ...(i === 2 && { good: true }) }));
    expect(small([story("a", { criteria: options })]).sprints[0].stories[0].criteria).toEqual([{ text: "A", result: "r", good: false, effect: {} }, { text: "B", result: "r", good: false, effect: {} }, { text: "C", result: "r", good: true, effect: {} }]);
    const habits = [1, 2, 3].map((n) => ({ text: `${n}`, result: "r" }));
    expect(small([story("a")], {}, { habits }).habits[0]).toEqual({ text: "1", result: "r", good: false, effect: {} });
    expect(small([story("a", { owner: "ann", review })]).sprints[0].stories[0].review).toEqual({ prompt: "p", why: "because", code: "one\ntwo\nthree\nfour", lines: [2], fix: "fixed", from: 2, to: 3 });
  });

  test("needs three or four options, and exactly one good one", () => {
    const four = [...three(), { text: "D", result: "r" }];
    expect(broken([story("a", { criteria: four })])).not.toThrow();
    expect(broken([story("a", { criteria: [...four, { text: "E", result: "r" }] })])).toThrow("needs 3 to 4 options");
    expect(broken([story("a", { criteria: three().slice(0, 2) })])).toThrow("needs 3 to 4 options");
    expect(broken([story("a", { criteria: three([], 3) })])).toThrow("sprint story a criteria: needs exactly one good option");
    expect(broken([story("a", { criteria: [...three(), { text: "D", result: "r", good: true }] })])).toThrow("exactly one");
    expect(broken([story("a", { criteria: [{ text: "A" }, ...four.slice(1)] })])).toThrow("needs result");
  });

  test("needs sizes and votes in points, and owners who build", () => {
    expect(SCALE).toEqual([1, 2, 3, 5, 8, 13]);
    expect(broken([story("a", { size: 4 })])).toThrow("needs a size and a vote");
    expect(broken([story("a", { votes: { ann: 1, bob: 1 } })])).toThrow("needs a size and a vote");
    expect(broken([story("a", { owner: "tom" })])).toThrow("belongs to nobody who builds");
    expect(broken([story("a", { owner: "eve" })])).toThrow("belongs to nobody who builds");
    expect(broken([story("a", { review })])).toThrow("needs an owner");
    expect(broken([story("a", { owner: "ann", review: { ...review, why: "" } })])).toThrow("needs why");
    expect(broken([story("a", { defect: { prompt: "p", options: three([{ fix: 1 }, { ships: true }]) } })])).toThrow("neither repaired nor shipped");
    expect(broken([story("a", { title: "" })])).toThrow("needs title");
    expect(broken([story("a"), story("a")])).toThrow("uses an id twice");
    expect(broken([])).toThrow("stories");
  });

  test("needs moments with a title on days 1 to 10, and stories that they can add", () => {
    for (const day of [1, 10]) expect(broken([story("a")], { moments: [moment(day)] })).not.toThrow();
    for (const day of [0, 11]) expect(broken([story("a")], { moments: [moment(day)] })).toThrow("needs a title and a day");
    expect(broken([story("a")], { moments: [{ ...moment(1), title: "" }] })).toThrow("needs a title and a day");
    expect(broken([story("a")], { moments: [moment(1, [{ adds: "zz" }])] })).toThrow("sprint moment M1: adds a story that is not there");
    expect(broken([story("a")], { moments: [{ ...moment(1), prompt: "" }] })).toThrow("needs prompt");
    expect(broken([story("a")], { moments: [] })).toThrow("needs 1 to");
    expect(broken([story("a")], { goal: "" })).toThrow("needs goal");
    expect(broken([story("a")], { lesson: { ...lesson, text: "" } })).toThrow("needs text");
  });

  test("needs three sprints, and an improvement for each", () => {
    const { sprints, habits } = raw(sprintOf([story("a")]));
    expect(broken([], {}, { sprints: sprints.slice(0, 2) })).toThrow("needs 3 to 3 sprints");
    expect(broken([], {}, { sprints: [...sprints, sprintOf([story("s4")])] as Raw["sprints"] })).toThrow("needs 3 to 3 sprints");
    expect(broken([story("a")], {}, { habits: habits.slice(0, 2) })).toThrow("habits");
    expect(broken([story("a")], {}, { habits: habits.slice(0, 3) })).not.toThrow();
    expect(broken([story("a")], {}, { habits: [{ text: "x" }, ...habits] })).toThrow("needs result");
  });
});
