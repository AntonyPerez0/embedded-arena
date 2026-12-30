import { ArrowRight, BriefcaseBusiness, CircuitBoard, FileSpreadsheet, GraduationCap, Hammer, KanbanSquare, Swords, UserRound, type LucideIcon } from "lucide-react";
import { PHASES } from "../content/schema.ts";
import { Link } from "../lib/router";
import { useTitle } from "../lib/title";
import { useStore } from "../state/store";

/** Every part of the site, with what one does there. */
const PARTS: [to: string, title: string, icon: LucideIcon, text: string][] = [
  ["/learn", "Learn", GraduationCap, "Short lessons in C and C++, from a first LED to several tasks on FreeRTOS. After each one you wire or program something, and a check watches what the hardware does."],
  ["/bench", "Bench", CircuitBoard, "The free workbench: parts, jumper wires, a multimeter, an oscilloscope, a logic analyzer, a bench supply and a debugger."],
  ["/projects", "Projects", Hammer, "Build something whole in milestones, such as a thermostat, a motor speed controller or a sensor hub."],
  ["/deathmatch", "Deathmatch", Swords, "Quick drills with three lives. What you miss comes back at once, and what you know comes back later."],
  ["/sprint", "Sprint", KanbanSquare, "Join a simulated team for three two-week sprints, and see what your decisions lead to."],
  ["/office", "Office", FileSpreadsheet, "Engineering work in Excel, Word and PowerPoint, on real files that are checked in your browser."],
  ["/career", "Career", BriefcaseBusiness, "Compare a job ad with what you have finished, take lines for your resume, and practise for the interview."],
  ["/profile", "Profile", UserRound, "Your progress, your settings, and a file to keep both safe or take them to another browser."],
];

const QUESTIONS: [question: string, answer: string][] = [
  ["What do I need to know before I start?", "Nothing. The course begins with voltage, current and one LED, and explains each term when it first appears. If you know some C already, start at a later module."],
  ["Do I have to install anything?", "No. The site runs in your browser. The compiler is a download of about 24 MB that is made once, and only when you first run a program."],
  ["Do I need real hardware?", "No. If you have a Raspberry Pi Pico, you can save each program as a file and copy it to the board."],
  ["Does it work on a phone, or without a connection?", "Lessons, drills, Sprint, Office and Career work on a phone. On the Bench you can look around, tap parts, and wire from a list. After the first visit the site also opens offline."],
  ["What does it cost, and who sees my work?", "It is free, and there is no account. Your programs, files and progress stay in your browser."],
];

export default function Home() {
  useTitle(null);
  const hasBegun = useStore((s) => Object.values(s.learn).some(({ done }) => done));
  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-bg" aria-hidden="true" />
        <div className="container hero-grid">
          <div>
            <h1>Learn embedded C and C++ <span className="hero-accent">at a workbench</span></h1>
            <p className="hero-lead">Wire a circuit, write the firmware, and measure what happens. Everything runs in your browser: a real C and C++ compiler, an emulated Raspberry Pi Pico, and a circuit that is solved for every voltage and current.</p>
            <div className="hero-actions">
              <Link to="/learn" className="btn btn-lg btn-brand">{hasBegun ? "Continue learning" : "Start learning"} <ArrowRight className="icon" aria-hidden="true" /></Link>
              <Link to="/bench" className="btn btn-lg">Open the Bench</Link>
            </div>
          </div>
          <figure className="shot home-shot">
            <img src={`${import.meta.env.BASE_URL}home/bench-1440.webp`} srcSet={`${import.meta.env.BASE_URL}home/bench-720.webp 720w, ${import.meta.env.BASE_URL}home/bench-1440.webp 1440w`} sizes="(max-width: 1100px) 94vw, 38rem" width={1440} height={720} alt="A breadboard with a Raspberry Pi Pico, a red temperature sensor, a button, and a green and a red LED that are lit, joined by jumper wires." />
            <figcaption>The Bench, as your browser draws it. The LEDs are as bright as the current through them.</figcaption>
          </figure>
        </div>
      </section>

      <section className="section" aria-labelledby="parts">
        <div className="container">
          <div className="section-head">
            <h2 id="parts">Everything on the site</h2>
            <p className="section-lead">Built around what ads for a first job in embedded software ask for: real-time C and C++, hardware, Agile teamwork and Microsoft Office.</p>
          </div>
          <div className="features home-parts">
            {PARTS.map(([to, title, Icon, text]) => (
              <Link key={to} to={to} className="feature">
                <span className="feature-icon"><Icon className="icon" aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{text}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="section section-alt" aria-labelledby="real">
        <div className="container">
          <div className="section-head">
            <h2 id="real">What is real, and what is simulated</h2>
          </div>
          <ul className="how">
            <li><h3>The compiler is real</h3><p>Clang builds your program into machine code for the Pico's processor, with the official pico-sdk and FreeRTOS.</p></li>
            <li><h3>The board is simulated</h3><p>An emulator runs that machine code one instruction after the other, and its pins drive a circuit that is worked out from your wiring. A wrong resistor burns the LED.</p></li>
            <li><h3>The program is yours</h3><p>The same code runs on a real Raspberry Pi Pico. Save it as a UF2 file and copy it to the board.</p></li>
          </ul>
        </div>
      </section>

      <section className="section" aria-labelledby="course">
        <div className="container">
          <div className="section-head">
            <h2 id="course">The course</h2>
            <p className="section-lead">Eight phases that build on each other.</p>
          </div>
          <ol className="tracks">
            {PHASES.map((phase, i) => <li key={phase} className="track"><span className="track-n" aria-hidden="true">{i + 1}</span><span className="track-name">{phase}</span></li>)}
          </ol>
        </div>
      </section>

      <section className="section section-alt" aria-labelledby="questions">
        <div className="container faq-wrap">
          <div className="section-head"><h2 id="questions">Questions</h2></div>
          <div className="faq">
            {QUESTIONS.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
          </div>
        </div>
      </section>
    </div>
  );
}
