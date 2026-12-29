import { useTitle } from "../lib/title";

export default function Home() {
  useTitle(null);
  return (
    <div className="container">
      <h1>Embedded Arena</h1>
      <p>Learn embedded and real-time C and C++ on a realistic simulated electronics bench.</p>
    </div>
  );
}
