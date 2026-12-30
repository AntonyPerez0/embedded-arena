import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Menu, Moon, Sun, X } from "lucide-react";
import { AgreementDialog } from "./components/AgreementDialog";
import { ArenaFamily, ArenaMenuLinks, ArenaSwitcher } from "./components/Arenas";
import { BrandWordmark } from "./components/Brand";
import { useAppearance, useResolvedTheme } from "./lib/appearance";
import { lazyPage } from "./lib/lazyPage";
import { CONTACT_EMAIL, REPO_URL, SITE } from "./lib/page-titles.js";
import { Link, NavLink } from "./lib/router";
import { patchSettings } from "./state/store";

// Each page's code loads when the page is first opened.
const routes = [
  { path: "/", page: lazyPage(() => import("./pages/Home")) },
  { path: "/learn", page: lazyPage(() => import("./pages/Learn")) },
  { path: "/learn/:step", page: lazyPage(() => import("./pages/Step")) },
  { path: "/projects", page: lazyPage(() => import("./pages/Projects")) },
  { path: "/projects/:step", page: lazyPage(() => import("./pages/Milestone")) },
  { path: "/deathmatch", page: lazyPage(() => import("./pages/Deathmatch")) },
  { path: "/sprint", page: lazyPage(() => import("./pages/Sprint")) },
  { path: "/office", page: lazyPage(() => import("./pages/Office")) },
  { path: "/office/:task", page: lazyPage(() => import("./pages/OfficeTask")) },
  { path: "/career", page: lazyPage(() => import("./pages/Career")) },
  { path: "/profile", page: lazyPage(() => import("./pages/Profile")) },
  { path: "/terms", page: lazyPage(() => import("./pages/Terms")) },
  { path: "/bench", page: lazyPage(() => import("./pages/Bench")) },
  { path: "*", page: lazyPage(() => import("./pages/NotFound")) },
];

/** The main navigation. */
const NAV: [to: string, label: string][] = [["/learn", "Learn"], ["/projects", "Projects"], ["/deathmatch", "Deathmatch"], ["/sprint", "Sprint"], ["/office", "Office"], ["/bench", "Bench"], ["/career", "Career"], ["/profile", "Profile"]];

/** On navigation: scroll to the top and move keyboard and screen-reader focus to the new page's heading. */
function RouteChange() {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (first.current) {
      first.current = false;
      return;
    }
    const target = document.querySelector<HTMLElement>("#main h1") ?? document.getElementById("main");
    if (target && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target?.focus({ preventScroll: true });
  }, [pathname]);
  return null;
}

function ThemeToggle() {
  const next = useResolvedTheme() === "dark" ? "light" : "dark";
  const Icon = next === "light" ? Sun : Moon;
  return (
    <button className="theme-toggle" onClick={() => patchSettings({ theme: next })} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      <Icon className="icon" aria-hidden="true" />
    </button>
  );
}

function Header() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const menu = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      menu.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <header className="topbar">
      <Link to="/" className="brand" aria-label={`${SITE} home`}>
        <BrandWordmark />
      </Link>
      <nav id="main-nav" className={open ? "nav nav-open" : "nav"} aria-label="Main">
        {NAV.map(([to, label]) => (
          <NavLink key={to} to={to}>{label}</NavLink>
        ))}
        <div className="nav-extra">
          <ArenaMenuLinks />
          <div className="nav-theme">
            <span>Theme</span>
            <ThemeToggle />
          </div>
        </div>
      </nav>
      <div className="topbar-right">
        <ArenaSwitcher onOpen={() => setOpen(false)} />
        <ThemeToggle />
        <button ref={menu} className="icon-btn menu-btn" aria-expanded={open} aria-controls="main-nav" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen((o) => !o)}>
          {open ? <X className="icon" aria-hidden="true" /> : <Menu className="icon" aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
}

function Shell() {
  const { pathname } = useLocation();
  /** Pages that have a bench fill the window. */
  const isBench = /^\/(bench|(learn|projects)\/[^/]+)\/?$/.test(pathname);
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Header />
      <main className={pathname === "/" || isBench ? "main main-full" : "main"} id="main" tabIndex={-1}>
        <Suspense fallback={<p className="muted">Loading…</p>}>
          <Routes>
            {routes.map(({ path, page: Page }) => (
              <Route key={path} path={path} element={<Page />} />
            ))}
          </Routes>
        </Suspense>
      </main>
      <Footer />
      <AgreementDialog />
    </>
  );
}

const OutsideLink = ({ to, note, children }: { to: string; note: string; children: ReactNode }) => (
  <a href={to} target="_blank" rel="noopener noreferrer">{children}<span className="visually-hidden"> ({note})</span></a>
);

function Footer() {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-about">
          <div className="footer-brand">
            <Link to="/" className="brand" aria-label={`${SITE} home`}><BrandWordmark /></Link>
            <p>Learn embedded C and C++ on a simulated electronics bench, in your browser.</p>
          </div>
          <div className="footer-col">
            <h2>Project</h2>
            <ul>
              <li><OutsideLink to={REPO_URL} note="opens in a new tab">Source on GitHub</OutsideLink></li>
              <li><OutsideLink to={`${REPO_URL}/issues/new`} note="opens GitHub in a new tab">Report a problem</OutsideLink></li>
              <li><a href={`mailto:${CONTACT_EMAIL}`}>Contact</a></li>
              <li><Link to="/terms">Terms and privacy</Link></li>
            </ul>
          </div>
        </div>
        <ArenaFamily />
        <div className="footer-bottom">
          <p>Your progress stays in your browser.</p>
          <p>Raspberry Pi is a trademark of Raspberry Pi Ltd. Excel, PowerPoint and Word are trademarks of Microsoft. {SITE} is not affiliated with either.</p>
        </div>
      </div>
    </footer>
  );
}

export default function App() {
  useAppearance();
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <RouteChange />
      <Shell />
    </BrowserRouter>
  );
}
