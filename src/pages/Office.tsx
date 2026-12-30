import { StepList } from "../components/StepList";
import { Link } from "../lib/router";
import { useTitle } from "../lib/title";
import { useStore } from "../state/store";
import { UNITS } from "./office.ts";

export default function Office() {
  useTitle("Office");
  const done = useStore((s) => s.office.done);
  const finished = new Set(done);
  return (
    <div className="learn-index">
      <div className="page-head">
        <h1>Office</h1>
        <p>Engineers write formulas, documents and slides as well as code. Here you analyse a test log, repair a requirements document, and build a deck for a design review.</p>
        <p>You download a real file, work on it in your own Excel, Word or PowerPoint, and drop it on the page. The page says exactly what is missing. <b>Your file is opened in your browser and never leaves it.</b></p>
        <p className="muted">LibreOffice is free, and you can do every task with it too. Its menus have other names here and there.</p>
      </div>
      <div className="modules">
        {UNITS.map(({ id, title, summary, tasks }) => {
          const next = tasks.find((task) => !finished.has(task.id));
          return (
            <section key={id} aria-labelledby={id} className={next ? "module" : "module module-done"}>
              <div className="module-body">
                <h2 id={id} className="h3">{title}</h2>
                <p className="muted small">{summary}</p>
                <StepList steps={tasks} finished={finished} to="/office" />
                {next ? (
                  <Link to={`/office/${next.id}`} className="btn btn-sm btn-primary">{next === tasks[0] ? "Start" : "Continue"}: {next.title}</Link>
                ) : <p className="small">All done.</p>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
