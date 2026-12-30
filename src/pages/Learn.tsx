import { StepList } from "../components/StepList";
import { PHASES } from "../content/schema.ts";
import { Link } from "../lib/router";
import { useTitle } from "../lib/title";
import { isDone, useStore } from "../state/store";
import { MODULES, STEPS } from "./course";

export default function Learn() {
  useTitle("Learn");
  const done = useStore((s) => STEPS.filter(({ step }) => isDone(s, step)).map(({ step }) => step.id).join());
  const finished = new Set(done.split(",").filter(Boolean));
  const next = STEPS.find(({ step }) => !finished.has(step.id));
  return (
    <div className="learn-index">
      <div className="page-head">
        <h1>Learn</h1>
        <p>Read a short lesson, then write the code or wire the circuit on the bench. A check watches what the hardware does.</p>
        <p className="muted">{finished.size} of {STEPS.length} steps done.</p>
        {next && <Link to={`/learn/${next.step.id}`} className="btn btn-primary">{finished.size === 0 ? "Start" : "Continue"}: {next.step.title}</Link>}
      </div>
      {PHASES.map((phase, i) => (
        <section key={phase} className="phase">
          <h2 className="phase-title">Phase {i + 1}: {phase}</h2>
          <div className="modules">
            {MODULES.filter((module) => module.phase === i + 1).map((module) => (
              <div key={module.number} className={module.steps.every((step) => finished.has(step.id)) ? "module module-done" : "module"}>
                <div className="module-body">
                  <h3>{module.number}. {module.title}</h3>
                  <p className="muted small">{module.summary}</p>
                  <StepList steps={module.steps} finished={finished} to="/learn" />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
