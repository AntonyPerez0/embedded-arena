import { Link } from "../lib/router";
import { useTitle } from "../lib/title";

export default function NotFound() {
  useTitle("Page not found");
  return (
    <div className="page-head">
      <h1>Page not found</h1>
      <p>There is nothing at this address. <Link to="/">Go to the home page</Link>.</p>
    </div>
  );
}
