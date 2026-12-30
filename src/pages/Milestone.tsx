import { useMemo } from "react";
import { useParams } from "react-router-dom";
import { StepPage } from "../components/StepPage";
import type { Project } from "../content/schema.ts";
import { Link } from "../lib/router";
import { startOf } from "../state/projects";
import { useStore } from "../state/store";
import { PROJECTS } from "./course";
import NotFound from "./NotFound";

export default function Milestone() {
  const { step: id } = useParams();
  const project = PROJECTS.find(({ steps }) => steps.some((step) => step.id === id));
  return project ? <MilestonePage key={id} project={project} index={project.steps.findIndex((step) => step.id === id)} /> : <NotFound />;
}

function MilestonePage({ project: { title, language, steps }, index }: { project: Project; index: number }) {
  const learn = useStore((s) => s.learn);
  const start = useMemo(() => startOf({ learn }, steps, index), [learn, steps, index]);
  const [previous, next] = [steps[index - 1], steps[index + 1]];
  return (
    <StepPage
      step={steps[index]}
      language={language}
      crumbs={<><Link to="/projects">Projects</Link> <span aria-hidden="true">/</span> {title}</>}
      count={`Milestone ${index + 1} of ${steps.length}`}
      start={start}
      nav={
        <>
          {previous ? <Link to={`/projects/${previous.id}`} className="btn btn-sm">Previous milestone</Link> : <span />}
          {next ? <Link to={`/projects/${next.id}`} className="btn btn-sm">Next milestone</Link> : <Link to="/projects" className="btn btn-sm">All projects</Link>}
        </>
      }
    />
  );
}
