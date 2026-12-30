// The simulated project as the Sprint page uses it, checked.
import { readSprintProject } from "../content/sprint.ts";

const files = import.meta.glob("../../content/sprint/project.yaml", { eager: true, import: "default" });
export const PROJECT = readSprintProject(Object.values(files)[0]);
export const nameOf = (person: string) => PROJECT.people.find(({ id }) => id === person)?.name ?? "You";
