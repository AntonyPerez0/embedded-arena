import type { Board } from "../circuit/board.ts";
import { layout } from "../content/layout.ts";
import type { Step } from "../content/schema.ts";
import { workKey, workOn, type State } from "./store.ts";

/**
 * What a milestone of a project starts with: the learner's own work on the one before, when that is done. Otherwise, or when they took
 * that work back, it is the model solution, so that each milestone can be tried by itself.
 */
export function startOf(state: Pick<State, "learn">, steps: Step[], index: number): { board: Board; code: string | undefined } {
  const [challenge] = steps[index].challenges;
  const model = { board: layout(challenge.bench), code: challenge.code };
  if (index === 0) return model;
  const { done, board, code } = workOn(state, workKey(steps[index - 1]));
  if (!done || (board === undefined && code === undefined)) return model;
  const before = startOf(state, steps, index - 1);
  return { board: board ?? before.board, code: code ?? before.code };
}
