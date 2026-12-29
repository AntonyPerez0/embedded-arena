// The course as the pages use it: every file in content/, checked and in order.
import { readModule, type Module, type Step } from "../content/schema.ts";

const files = import.meta.glob("../../content/*.yaml", { eager: true, import: "default" });

export const MODULES: Module[] = Object.keys(files).sort().map((path) => readModule(files[path]));
export const STEPS: { module: Module; step: Step }[] = MODULES.flatMap((module) => module.steps.map((step) => ({ module, step })));
