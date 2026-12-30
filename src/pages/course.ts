// The course and the projects as the pages use them: every file in content/, checked and in order.
import { readModule, readProject, type Module, type Project, type Step } from "../content/schema.ts";

const files = import.meta.glob("../../content/*.yaml", { eager: true, import: "default" });
const projects = import.meta.glob("../../content/projects/*.yaml", { eager: true, import: "default" });

export const MODULES: Module[] = Object.keys(files).sort().map((path) => readModule(files[path]));
export const STEPS: { module: Module; step: Step }[] = MODULES.flatMap((module) => module.steps.map((step) => ({ module, step })));
export const PROJECTS: Project[] = Object.keys(projects).sort().map((path) => readProject(projects[path]));
