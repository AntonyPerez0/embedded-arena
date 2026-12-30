// Deathmatch: which drills come next, what an answer does to lives and streaks, and when a drill comes back for review.
import type { Drill } from "../content/drills.ts";
import type { State } from "./store.ts";

/** How well a drill is known: how many reviews in a row were right, and when the next one is due, in ms since 1970. */
export type Card = { box: number; due: number };
export type Drills = { cards: Record<string, Card>; /** The longest streak so far. */ best: number };

export const LIVES = 3;
const HOUR = 3_600_000;
/** After each right answer in a row the drill rests longer. The days are for the first, the second and so on, and the last one stays. */
export const REST_DAYS = [1, 3, 7, 21, 60];
/** A drill is due some hours early, so that practice at the same time each day always finds it. */
const EARLY_HOURS = 8;

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** Saved drills. What is damaged counts as never seen. */
export function readSaved(saved: unknown): Drills {
  const { cards, best } = (saved ?? {}) as Partial<Record<keyof Drills, unknown>>;
  const whole = Object.entries((cards ?? {}) as Record<string, Partial<Card> | null>).filter(([, card]) => isCount(card?.box) && isCount(card?.due));
  return { cards: Object.fromEntries(whole.map(([id, card]) => [id, { box: Math.min(card!.box!, REST_DAYS.length), due: card!.due! }])), best: isCount(best) ? best : 0 };
}

export const isDue = (card: Card | undefined, now: number) => card !== undefined && card.due <= now;

/** The card after an answer. Practice before the review is due does not count as one, but a mistake always does. */
export function review(card: Card | undefined, right: boolean, now: number): Card {
  if (!right) return { box: 0, due: now };
  if (card && !isDue(card, now)) return card;
  const box = Math.min((card?.box ?? 0) + 1, REST_DAYS.length);
  return { box, due: now + (REST_DAYS[box - 1] * 24 - EARLY_HOURS) * HOUR };
}

/** The same things in an order that `random` decides. */
export function shuffled<T>(things: readonly T[], random: () => number): T[] {
  const out = [...things];
  for (let i = out.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1));
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}

/** What is due comes first, the longest overdue at the front. Then what was never seen, in any order, and at last what rests, the soonest due first. */
export function lineUp(drills: Drill[], cards: Drills["cards"], now: number, random: () => number): Drill[] {
  const byDue = (list: Drill[]) => list.sort((a, b) => cards[a.id].due - cards[b.id].due);
  return [
    ...byDue(drills.filter(({ id }) => isDue(cards[id], now))),
    ...shuffled(drills.filter(({ id }) => cards[id] === undefined), random),
    ...byDue(drills.filter(({ id }) => cards[id] !== undefined && !isDue(cards[id], now))),
  ];
}

/** One go at some drills. A review has no end of lives. */
export type Run = { queue: Drill[]; at: number; lives: number; streak: number; longest: number; missed: Drill[] };
export const startRun = (queue: Drill[], lives: number): Run => ({ queue, at: 0, lives, streak: 0, longest: 0, missed: [] });

export function judged(run: Run, right: boolean): Run {
  const streak = right ? run.streak + 1 : 0;
  return { ...run, streak, longest: Math.max(run.longest, streak), ...(!right && { lives: run.lives - 1, missed: [...run.missed, run.queue[run.at]] }) };
}
export const next = (run: Run): Run => ({ ...run, at: run.at + 1 });
export const isOver = ({ lives, at, queue }: Run) => lives === 0 || at === queue.length;

/** The saved state after an answer in a run that now stands as `run` does. */
export const noted = (state: State, id: string, right: boolean, run: Run, now: number): State => ({
  ...state,
  drills: { cards: { ...state.drills.cards, [id]: review(state.drills.cards[id], right, now) }, best: Math.max(state.drills.best, run.longest) },
});
