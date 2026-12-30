// How far the learner is with everything on the site, for the pages that look at all of it.
import { useMemo } from "react";
import { itemsOf } from "../state/career.ts";
import { replay } from "../state/sprint.ts";
import { useStore, type State } from "../state/store";
import { MODULES, PROJECTS } from "./course";
import { UNITS } from "./office.ts";
import { PROJECT } from "./sprint.ts";

export const sprintsOver = (choices: State["sprint"]) => replay(PROJECT, choices).game.results.length;

const SITE = { modules: MODULES, projects: PROJECTS, units: UNITS };
export const itemsIn = ({ learn, office, sprint }: Pick<State, "learn" | "office" | "sprint">) => itemsOf(SITE, { learn, office }, sprintsOver(sprint));

export function useItems() {
  const learn = useStore((s) => s.learn);
  const office = useStore((s) => s.office);
  const sprint = useStore((s) => s.sprint);
  return useMemo(() => itemsIn({ learn, office, sprint }), [learn, office, sprint]);
}
