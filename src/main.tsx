import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { goOffline } from "./lib/offline.ts";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// After the first page, which does not have to share the connection.
if (import.meta.env.PROD) window.addEventListener("load", () => void goOffline());
