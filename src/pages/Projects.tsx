import { StepList } from "../components/StepList";
import { Link } from "../lib/router";
import { useTitle } from "../lib/title";
import { isDone, useStore } from "../state/store";
import { PROJECTS } from "./course";

export default function Projects() {
  useTitle("Projects");
  const done = useStore((s) => PROJECTS.flatMap(({ steps }) => steps).filter((step) => isDone(s, step)).map(({ id }) => id).join());
  const finished = new Set(done.split(","));
  return (
    <div className="learn-index">
      <div className="page-head">
        <h1>Projects</h1>
        <p>Build something whole, one milestone at a time. Each milestone goes on from your own circuit and program, and a check watches what the hardware does.</p>
        <p className="muted">Every program can be saved as a UF2 file for a real Raspberry Pi Pico. Printed text does not come over USB: reading it needs a 3.3 V USB-to-serial adapter on GP0/GP1. Nobody has tested such a file on a real board yet.</p>
      </div>
      <div className="modules">
        {PROJECTS.map(({ id, title, summary, steps }) => {
          const next = steps.find((step) => !finished.has(step.id));
          return (
            <section key={id} aria-labelledby={id} className={next ? "module" : "module module-done"}>
              <div className="module-body">
                <h2 id={id} className="h3">{title}</h2>
                <p className="muted small">{summary}</p>
                <StepList steps={steps} finished={finished} to="/projects" />
                {next ? (
                  <Link to={`/projects/${next.id}`} className="btn btn-sm btn-primary">{next === steps[0] ? "Start" : "Continue"}: {next.title}</Link>
                ) : <p className="small">All milestones done.</p>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
