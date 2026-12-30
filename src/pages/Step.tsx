import { useParams } from "react-router-dom";
import { StepPage } from "../components/StepPage";
import { Link } from "../lib/router";
import { STEPS } from "./course";
import NotFound from "./NotFound";

export default function Step() {
  const { step: id } = useParams();
  const index = STEPS.findIndex(({ step }) => step.id === id);
  if (index < 0) return <NotFound />;
  const { module, step } = STEPS[index];
  const [previous, next] = [STEPS[index - 1], STEPS[index + 1]];
  return (
    <StepPage
      key={id}
      step={step}
      language={module.language}
      crumbs={<><Link to="/learn">Learn</Link> <span aria-hidden="true">/</span> {module.number}. {module.title}</>}
      count={`Step ${module.steps.indexOf(step) + 1} of ${module.steps.length}`}
      nav={
        <>
          {previous ? <Link to={`/learn/${previous.step.id}`} className="btn btn-sm">Previous step</Link> : <span />}
          {next ? <Link to={`/learn/${next.step.id}`} className="btn btn-sm">Next step</Link> : <Link to="/learn" className="btn btn-sm">All modules</Link>}
        </>
      }
    />
  );
}
