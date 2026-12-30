import { Check } from "lucide-react";
import { Link } from "../lib/router";

/** The steps of a module, the milestones of a project or the tasks of the Office page, with a tick at each that is done. */
export function StepList({ steps, finished, to }: { steps: { id: string; title: string }[]; finished: ReadonlySet<string>; to: string }) {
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
