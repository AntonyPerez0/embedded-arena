import { Link } from "../lib/router";
import { useTitle } from "../lib/title";

export default function Home() {
  useTitle(null);
  return (
    <div className="container">
      <h1>Embedded Arena</h1>
      <p>Learn embedded and real-time C and C++ on a realistic simulated electronics bench.</p>
      <p><Link to="/learn" className="btn btn-primary">Start learning</Link></p>
    </div>
  );
}
