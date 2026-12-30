import { Check } from "lucide-react";
import type { Step } from "../content/schema.ts";
import { Link } from "../lib/router";

/** The steps of a module or the milestones of a project, with a tick at each that is done. */
export function StepList({ steps, finished, to }: { steps: Step[]; finished: ReadonlySet<string>; to: string }) {
  return (
    <ol className="steplist">
      {steps.map((step, n) => (
        <li key={step.id} className={finished.has(step.id) ? "done" : undefined}>
          <Link to={`${to}/${step.id}`}>
            <span className="step-check">{finished.has(step.id) ? <Check className="icon" aria-label="Done" /> : n + 1}</span>
            <span className="step-title">{step.title}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}
