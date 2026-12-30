// The bench as a page shows it: the Bench page has it to itself, and a step of the course puts its lesson beside it.
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Bug, Check, Download, Play, RotateCcw, Square } from "lucide-react";
import type { BenchScene } from "../bench/scene.ts";
import { HOLES, isPlaced, readBoard, remove, replacePart, turnPart, BoardError, describe, type Board, type Lead, type Part } from "../circuit/board.ts";
import { buzz } from "../bench/click.ts";
import { save } from "../lib/save.ts";
import { CodeEditor } from "./CodeEditor";
import { DebugPanel, type Stopped } from "./DebugPanel";
import { Connections } from "./Connections";
import { LOGIC_START, LogicPanel, Meter, SCOPE_START, ScopePanel, SupplyPanel } from "./Instruments";
import { drawScope } from "./screens.ts";
import type { View, Watch } from "../debugger/debugger.ts";
import { deadPin } from "../emulator/damage.ts";
import type { Readings } from "../emulator/simulation.ts";
import type { LogicFrame } from "../instruments/logic.ts";
import type { ScopeFrame } from "../instruments/scope.ts";
import type { Diagnostic } from "../toolchain/messages.ts";
import { openWorker, type BenchWorker, type Start } from "../worker/client.ts";
import type { Language, Phase } from "../worker/protocol.ts";
import type { Check as TaskCheck } from "../content/schema.ts";
import type { Result } from "../grader/grade.ts";

/** For pictures and tests (`npm run shot -- /bench out.png --eval "..."`): puts the 3D view in a known state. Every call resolves once it is drawn. */
type BenchControl = {
  /** Look from one point to another. Millimetres from the middle of the breadboard: x right, y up, z towards the learner. */
  camera: (from: [number, number, number], to: [number, number, number], fieldOfView?: number) => Promise<void>;
  /** Replace what is on the bench, in the layout's own format (src/circuit/board.ts). */
  board: (board: unknown) => Promise<void>;
  /** Draw LEDs as if they carried these currents, in amps, until the next reading. */
  light: (leds: Record<string, number>) => Promise<void>;
  press: (id: string, down: boolean) => Promise<void>;
  /** Bring all wires to rest at once. */
  settle: () => Promise<void>;
  /** Destroy a part, as too much current does. */
  burn: (id: string) => Promise<void>;
  /** Show pictures on the instruments and displays, and what motors, servos and sensors do, until the next reading. */
  values: (values: Record<string, number>) => Promise<void>;
  screen: (id: string, pixels: number[]) => Promise<void>;
  /** Where a hole, a part or a wire's end ("wire1.0") is on the page, in pixels. */
  locate: (name: string) => { x: number; y: number } | null;
};
declare global {
  interface Window {
    bench?: BenchControl;
  }
}

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);
const CONSOLE_LIMIT = 20_000;
/** What a learner has to know about a UF2 file before they rely on it. The firmware prints on the UART only (toolchain/sdk/CMakeLists.txt). */
const UF2_LIMITS = "Printed text does not come over USB: reading it needs a 3.3 V USB-to-serial adapter on GP0/GP1, at 115200 baud. Nobody has tested a UF2 file from this site on a real board yet.";
const NO_READINGS: Readings = { leds: {}, faults: [], hardFault: false, values: {}, meter: null, supply: null };
const TABS = { parts: "Parts", meter: "Multimeter", scope: "Oscilloscope", logic: "Logic analyzer", supply: "Bench supply" } as const;
type Tab = keyof typeof TABS;

type Props = {
  /** Which bench this is. Another one starts afresh: nothing runs, and what was printed and found is forgotten. */
  id: string;
  board: Board;
  /** The program. A bench without one has no editor and no console. */
  code: string | undefined;
  language: Language;
  onBoard: (board: Board) => void;
  onCode: (code: string) => void;
  /** What stands above the run buttons. */
  header: ReactNode;
  /** More buttons beside them. */
  actions?: ReactNode;
  /** A column of its own before the bench. */
  lesson?: ReactNode;
  /** Look closely at what is on the board at the start, not at the whole bench. */
  close?: boolean;
  /** With this there is a button that judges what is on the bench. */
  task?: { checks: TaskCheck[]; onGraded: (result: Result) => void };
};

/** A bench with its parts, its instruments, an editor and a console, and the thread that runs them. */
export function Workbench({ id: benchId, board, code, language, onBoard, onCode, header, actions, lesson, close, task }: Props) {
  const worker = useRef<BenchWorker>(null);
  const scene = useRef<BenchScene>(null);
  const [phase, setPhase] = useState<Phase>("stopped");
  const [compiler, setCompiler] = useState<{ bytes: number; cached: boolean } | null>(null);
  const [progress, setProgress] = useState({ loaded: 0, total: 1 });
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [failure, setFailure] = useState("");
  /** The file that was saved last, until something else is done. */
  const [saved, setSaved] = useState("");
  const [serial, setSerial] = useState("");
  const [speed, setSpeed] = useState(1);
  const [readings, setReadings] = useState(NO_READINGS);
  const [pressed, setPressed] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  /** The 3D view opens after the page, and then has to be told what it shows. */
  const [opened, setOpened] = useState(false);
  const [tab, setTab] = useState<Tab>("parts");
  const [scopeState, setScopeState] = useState(SCOPE_START);
  const [scopeFrame, setScopeFrame] = useState<ScopeFrame | null>(null);
  const [logicSettings, setLogicSettings] = useState(LOGIC_START);
  const [logicFrame, setLogicFrame] = useState<LogicFrame | null>(null);
  const [pixels, setPixels] = useState<Record<string, number>>({});
  const [goTo, setGoTo] = useState<{ line: number; column: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [breakpoints, setBreakpoints] = useState<number[]>([]);
  /** The text that runs under the debugger, or that a hard fault ended. Null while there is nothing for a debugger to say. */
  const [debugged, setDebugged] = useState<string | null>(null);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const [view, setView] = useState<View>({ frame: null, memory: 0x20000000, peripheral: null });
  const [watch, setWatch] = useState<Watch | null>(null);
  const built = useRef("");
  /** The newest board and callbacks, for the worker's messages. */
  const latest = useRef({ benchId, board, code, onBoard, task });
  latest.current = { benchId, board, code, onBoard, task };

  const send = useCallback<BenchWorker["send"]>((request) => worker.current?.send(request), []);
  const change = useCallback((next: Board) => {
    setProblem("");
    setResult(null);
    latest.current.board = next;
    latest.current.onBoard(next);
  }, []);
  const press = useCallback((id: string, down: boolean) => {
    send({ type: "press", id, down });
    scene.current?.setPressed(id, down);
    setPressed((before) => {
      const after = new Set(before);
      if (down) after.add(id);
      else after.delete(id);
      return after;
    });
  }, [send]);

  useEffect(() => {
    const made = openWorker((data) => {
      switch (data.type) {
        case "compiler": return setCompiler(data);
        case "progress": return setProgress(data);
        case "phase":
          setSpeed(1);
          if (data.phase === "stopped") setDebugged(null);
          if (data.phase !== "halted") setStopped(null);
          return setPhase(data.phase);
        case "built": return setDiagnostics(data.diagnostics);
        case "graded":
          // An answer for a bench that the learner has left since counts for nothing.
          if (data.id !== latest.current.benchId) return;
          setResult(data.result);
          return latest.current.task?.onGraded(data.result);
        // They are lines of the text that was built, which the learner may have changed since.
        case "breakpoints": return latest.current.code === built.current ? setBreakpoints(data.lines) : undefined;
        case "halted":
          setDebugged(built.current);
          return setStopped(data);
        case "exported": {
          const name = `${latest.current.benchId.split("/")[0]}.uf2`;
          save(name, data.uf2);
          return setSaved(name);
        }
        case "failed": return setFailure(data.text);
        case "serial": return setSerial((before) => (before + data.text.replaceAll("\r\n", "\n")).slice(-CONSOLE_LIMIT));
        case "speed": return setSpeed(data.speed);
        case "readings": return setReadings(data.readings);
        case "scope": return setScopeFrame(data.frame);
        case "logic": return setLogicFrame(data.frame);
        case "screen":
          scene.current?.setScreen(data.id, data.pixels);
          return setPixels(({ [data.id]: _, ...others }) => (data.pixels ? { ...others, [data.id]: data.pixels.reduce((sum, byte) => sum + byte.toString(2).replaceAll("0", "").length, 0) } : others));
        case "damage": {
          const { id, why, pin } = data.damage;
          const now = latest.current.board;
          const hurt = (part: Part): Part => (pin === undefined ? { ...part, broken: why } : { ...part, dead: [...(part.dead ?? []), pin] });
          return change({ ...now, parts: now.parts.map((part) => (part.id === id ? hurt(part) : part)) });
        }
      }
    });
    worker.current = made;
    return () => made.close();
  }, []);

  const benchShown = useRef("");
  useEffect(() => {
    const fresh = benchShown.current !== benchId;
    benchShown.current = benchId;
    if (fresh) {
      setSerial("");
      setSaved("");
      setFailure("");
      setDiagnostics([]);
      setResult(null);
      setReadings(NO_READINGS);
      setPixels({});
      setPressed(new Set());
      setSelected(null);
      setBreakpoints([]);
      setWatch(null);
    }
    send({ type: "board", board, fresh });
    scene.current?.setBoard(board);
    setPressed((before) => ([...before].every((id) => board.parts.some((part) => part.id === id)) ? before : new Set([...before].filter((id) => board.parts.some((part) => part.id === id)))));
  }, [board, benchId, send]);
  useEffect(() => scene.current?.setReadings(readings), [readings, opened]);
  // Once for each bench, when its 3D view stands. After that the learner moves the camera.
  useEffect(() => {
    if (close && scene.current) frame(scene.current, latest.current.board);
  }, [close, benchId, opened]);
  useEffect(() => buzz(readings.values, board), [readings, board]);
  useEffect(() => () => buzz({}, null), []);
  const has = (start: string) => (Object.keys(board.leads) as Lead[]).some((lead) => lead.startsWith(start));
  const shows = { meter: tab === "meter" || board.meter !== "off" || has("meter"), scope: tab === "scope" || has("scope"), logic: tab === "logic" || has("logic"), supply: tab === "supply" || board.supply.on || has("supply") };
  const shown = Object.entries(shows).filter(([, isShown]) => isShown).map(([name]) => name).join();
  useEffect(() => scene.current?.showInstruments(shown.split(",")), [shown, opened]);
  useEffect(() => send({ type: "scope", settings: shows.scope ? scopeState.settings : null }), [send, shows.scope, scopeState.settings]);
  useEffect(() => send({ type: "logic", settings: shows.logic ? logicSettings : null }), [send, shows.logic, logicSettings]);
  // The scope on the bench shows its picture whether or not its panel is open.
  const [screen] = useState(() => Object.assign(document.createElement("canvas"), { width: 800, height: 640 }));
  useEffect(() => {
    if (!shows.scope) return;
    drawScope(screen, scopeFrame, scopeState.view);
    scene.current?.setScope(screen);
  }, [screen, shows.scope, scopeFrame, scopeState.view, opened]);
  const replace = (id: string) => {
    send({ type: "replace", id });
    change(replacePart(latest.current.board, id));
  };
  useEffect(() => scene.current?.select(selected), [selected]);

  const start = (request: Start) => worker.current!.start(request, () => {
    setSerial("");
    setSaved("");
    setFailure("");
    setDiagnostics([]);
    setResult(null);
    if (request.type !== "run") return;
    built.current = request.code;
    setDebugged(request.debug ? request.code : null);
    setWatch(null);
  });
  const run = (debug: boolean) => void start({ type: "run", code: code!, language, debug, breakpoints });
  const isOld = debugged !== null && debugged !== code;
  const breakAt = (lines: number[]) => {
    setBreakpoints(lines);
    // The lines of a text that was changed are not those of the program that runs.
    if (!isOld) send({ type: "breakpoints", lines });
  };
  const look = (next: View) => {
    setView(next);
    send({ type: "view", view: next });
  };
  const standsAt = !stopped || isOld ? null : stopped.halt.frames[stopped.halt.frame].line;
  const check = () => void start({ type: "check", id: benchId, board, code, language, checks: task!.checks });
  const busy = phase === "downloading" || phase === "compiling" || phase === "checking";
  const download = compiler && !compiler.cached && phase === "stopped" ? `Download the compiler (${megabytes(compiler.bytes)} MB) and ` : "";
  const errors = diagnostics.filter((d) => d.severity === "error").length;

  return (
    <div className={`bench-page${lesson ? " with-lesson" : ""}${code === undefined ? " no-code" : ""}`}>
      {lesson}
      <div className="bench-left">
        <SceneView scene={scene} events={{ onBoard: change, onPress: press, onSelect: setSelected, onProblem: setProblem }} onOpen={() => setOpened(true)} selected={selected} board={board} onChange={change} onProblem={setProblem} />
        <div className="bench-notes" aria-live="polite" role="region" aria-label="Messages" tabIndex={0}>
          {problem && <p className="bench-problem">{problem}</p>}
          {board.parts.flatMap((part) => [
            ...(part.broken === undefined ? [] : [{ id: part.id, why: part.broken, offer: "Put in a new one" }]),
            ...(part.dead ?? []).map((pin, i) => ({ id: part.id, why: deadPin(pin), offer: i === 0 ? "Put in a new Pico" : null })),
          ]).map(({ id, why, offer }) => (
            <div key={why} className="bench-problem bench-damage">
              <p>{why}</p>
              {offer && <button className="btn btn-sm" onClick={() => replace(id)}>{offer}</button>}
            </div>
          ))}
          {readings.faults.map((fault) => <p key={fault} className="bench-problem bench-fault">{fault}</p>)}
        </div>
        <div className="bench-panel">
          <Tabs tab={tab} onTab={setTab} />
          <div role="tabpanel" id="bench-tool" aria-labelledby={`tab-${tab}`} className="bench-tool">
            {tab === "parts" && <Connections board={board} readings={readings} pixels={pixels} pressed={pressed} selected={selected} onBoard={change} onPress={press} onSelect={setSelected} onReplace={replace} />}
            {tab === "meter" && <Meter board={board} readings={readings} onBoard={change} />}
            {tab === "scope" && <ScopePanel board={board} onBoard={change} frame={scopeFrame} state={scopeState} onState={setScopeState} onArm={() => send({ type: "arm" })} />}
            {tab === "logic" && <LogicPanel board={board} onBoard={change} frame={logicFrame} settings={logicSettings} onSettings={setLogicSettings} />}
            {tab === "supply" && <SupplyPanel board={board} readings={readings} onBoard={change} />}
          </div>
        </div>
      </div>
      <div className="bench-right">
        {header}
        <div className="actions">
          {task && (
            <button className="btn btn-primary btn-sm" onClick={check} disabled={busy}>
              <Check className="icon" aria-hidden="true" />
              {code !== undefined && download ? `${download}check` : "Check"}
            </button>
          )}
          {code !== undefined && (
            <>
              <button className={task ? "btn btn-sm" : "btn btn-primary btn-sm"} onClick={() => run(false)} disabled={busy}>
                <Play className="icon" aria-hidden="true" />
                {download && !task ? `${download}run` : "Run"}
              </button>
              <button className="btn btn-sm" onClick={() => run(true)} disabled={busy} title="Builds the program without optimization, and stops at breakpoints"><Bug className="icon" aria-hidden="true" />Debug</button>
              <button className="btn btn-sm" onClick={() => send({ type: "stop" })} disabled={phase === "stopped"}><Square className="icon" aria-hidden="true" />Stop</button>
              <button className="btn btn-sm" onClick={() => { setSerial(""); send({ type: "reset" }); }} disabled={phase !== "running" && phase !== "halted"}><RotateCcw className="icon" aria-hidden="true" />Reset</button>
              <button className="btn btn-sm" onClick={() => void start({ type: "export", code, language })} disabled={busy} title={`A file for a real Raspberry Pi Pico. ${UF2_LIMITS}`}><Download className="icon" aria-hidden="true" />Download UF2</button>
            </>
          )}
          {actions}
        </div>
        {task && (
          <div role="status" aria-label="Result of the check">
            {result && <p className={result.passed ? "banner-pass" : "bench-problem"}>{result.passed ? "Passed. The bench did what the task asks." : `Not yet. ${result.reason}`}</p>}
          </div>
        )}
        {phase === "downloading" && (
          <div className="bench-download">
            <progress aria-label="Compiler download" value={progress.loaded} max={progress.total} />
            <span className="small">{megabytes(progress.loaded)} of {megabytes(progress.total)} MB. {progress.loaded >= progress.total ? "Opening the compiler." : "Your browser keeps it for next time."}</span>
          </div>
        )}
        <p className="small bench-status" role="status">
          {phase === "checking" && "Checking what the bench does."}
          {phase === "stopped" && code !== undefined && (errors > 0 ? `The program has ${errors} ${errors === 1 ? "error" : "errors"}.` : saved ? `Saved ${saved}. Hold BOOTSEL on a real Pico while you plug it in, then copy the file to the drive that appears. ${UF2_LIMITS}` : "Stopped.")}
          {phase === "downloading" && "Downloading the compiler."}
          {phase === "compiling" && "Compiling."}
          {phase === "halted" && !readings.hardFault && "Halted by the debugger."}
          {(phase === "running" || phase === "halted") && readings.hardFault && "The program stopped with a hard fault."}
          {phase === "running" && !readings.hardFault && (speed < 0.95 ? `Running at ${Math.round(speed * 100)} % of real speed. This computer cannot keep up.` : "Running in real time.")}
        </p>
        {failure && <p className="bench-problem" role="alert">{failure}</p>}
        {code !== undefined && (
          <>
            <CodeEditor key={benchId} code={code} breakpoints={breakpoints} here={standsAt} onBreakpoints={breakAt} diagnostics={diagnostics} goTo={goTo} onChange={(text) => { setResult(null); onCode(text); }} />
            {debugged !== null && (phase === "running" || phase === "halted") && (
              <DebugPanel
                stopped={stopped} isRunning={phase === "running" && !stopped} source={debugged} isOld={isOld} breakpoints={breakpoints} watch={watch} view={view}
                onView={look} onGo={(how) => send({ type: "go", how })} onPause={() => send({ type: "pause" })}
                onWatch={(next) => { setWatch(next); send({ type: "watch", watch: next }); }} onBreakpoints={breakAt} onLine={(line) => setGoTo({ line, column: 1 })}
              />
            )}
            {diagnostics.length > 0 && (
              <ul className="diags bench-diags" aria-label="Compiler messages">
                {diagnostics.map((d, i) => (
                  <li key={i} className={`diag diag-${d.severity}`}>
                    <button className="linkish" onClick={() => setGoTo({ line: d.line, column: d.column })}>Line {d.line}</button> <strong className="diag-sev">{d.severity}</strong>: {d.message}
                  </li>
                ))}
              </ul>
            )}
            <SerialConsole text={serial} running={phase === "running"} onSend={(text) => send({ type: "serial", text })} onClear={() => setSerial("")} />
          </>
        )}
      </div>
    </div>
  );
}

/** Point the camera at the parts and wires, the Pico's own pins included, from the front and above. */
function frame(scene: BenchScene, board: Board) {
  const holes = [
    ...board.parts.filter(isPlaced).flatMap((part) => part.at),
    ...board.wires.flatMap((wire) => wire.ends.flatMap((end) => ("hole" in end ? [end.hole] : []))),
  ].map((hole) => HOLES.get(hole)!.x);
  const [left, right] = [Math.min(...holes), Math.max(...holes)];
  const middle = (left + right) / 2;
  const far = Math.max(210, (right - left + 30) * 1.9);
  scene.view([middle + 0.12 * far, 0.68 * far, 0.72 * far], [middle, 8, 0]);
}

/** One tab stop for all tabs, and the arrow keys to move between them. */
function Tabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const names = Object.keys(TABS) as Tab[];
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = names[(names.indexOf(tab) + step + names.length) % names.length];
    onTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Bench tools" className="bench-tabs" onKeyDown={onKey}>
      {names.map((name) => (
        <button key={name} role="tab" id={`tab-${name}`} aria-selected={name === tab} aria-controls="bench-tool" tabIndex={name === tab ? 0 : -1} className="btn btn-sm btn-ghost" onClick={() => onTab(name)}>{TABS[name]}</button>
      ))}
    </div>
  );
}

type SceneProps = {
  scene: { current: BenchScene | null };
  events: { onBoard: (board: Board) => void; onPress: (id: string, down: boolean) => void; onSelect: (id: string | null) => void; onProblem: (text: string) => void };
  board: Board;
  selected: string | null;
  onChange: (board: Board) => void;
  onProblem: (text: string) => void;
  onOpen: () => void;
};

/** The 3D view. The page works without it, for example when the browser has no WebGL. */
function SceneView({ scene, events, board, selected, onChange, onProblem, onOpen }: SceneProps) {
  const host = useRef<HTMLDivElement>(null);
  const shown = useRef(board);
  shown.current = board;
  const [state, setState] = useState<"loading" | "ready" | "unloaded" | "failed">("loading");
  const latest = useRef({ ...events, onOpen });
  latest.current = { ...events, onOpen };

  useEffect(() => {
    let closed = false;
    let opened: BenchScene | undefined;
    void (async () => {
      let isLoaded = false;
      try {
        const { BenchScene, loadSceneFiles } = await import("../bench/scene.ts");
        const files = await loadSceneFiles();
        isLoaded = true;
        if (closed) return;
        opened = new BenchScene(host.current!, {
          onBoard: (next) => latest.current.onBoard(next),
          onPress: (id, down) => latest.current.onPress(id, down),
          onSelect: (id) => latest.current.onSelect(id),
          onProblem: (text) => latest.current.onProblem(text),
        }, files);
        const view = opened;
        scene.current = view;
        view.setBoard(shown.current);
        latest.current.onOpen();
        const drawn = () => new Promise<void>((done) => setTimeout(() => void view.settled().then(done), 30));
        window.bench = {
          camera: (from, to, fieldOfView) => (view.view(from, to, fieldOfView), drawn()),
          board: async (next) => {
            latest.current.onBoard(readBoard(next));
            await drawn();
          },
          light: (leds) => (view.setReadings({ ...NO_READINGS, leds }), drawn()),
          values: (values) => (view.setReadings({ ...NO_READINGS, values }), drawn()),
          screen: (id, pixels) => (view.setScreen(id, Uint8Array.from(pixels)), drawn()),
          burn: (id) => {
            const now = shown.current;
            latest.current.onBoard({ ...now, parts: now.parts.map((part) => (part.id === id ? { ...part, broken: "Destroyed for a picture." } : part)) });
            return drawn();
          },
          press: (id, down) => (latest.current.onPress(id, down), drawn()),
          settle: () => (view.hurry(), drawn()),
          locate: (name) => view.locate(name),
        };
        await view.settled();
        if (!closed) setState("ready");
      } catch (error) {
        console.warn("The 3D view did not open.", error);
        // Files that did not arrive are not the browser's fault, unless it could not have drawn them either.
        if (!closed) setState(!isLoaded && document.createElement("canvas").getContext("webgl2") ? "unloaded" : "failed");
      }
    })();
    return () => {
      closed = true;
      scene.current = null;
      delete window.bench;
      opened?.dispose();
    };
  }, [scene]);

  const item = [...board.parts, ...board.wires].find(({ id }) => id === selected);
  const attempt = (action: () => Board) => {
    try {
      onChange(action());
    } catch (error) {
      if (!(error instanceof BoardError)) throw error;
      onProblem(error.message);
    }
  };
  const onKey = (event: KeyboardEvent) => {
    const view = scene.current;
    if (!view) return;
    if (event.key === "r" || event.key === "R") {
      if (!view.turnHeld() && item && "kind" in item) attempt(() => turnPart(board, item.id));
    } else if (event.key === "Escape") {
      if (!view.cancel()) events.onSelect(null);
    } else if ((event.key === "Delete" || event.key === "Backspace") && item) onChange(remove(board, item.id));
    else return;
    event.preventDefault();
  };

  return (
    <div className="bench-scene" aria-busy={state === "loading"} role="group" aria-label="3D view of the bench" tabIndex={-1} onKeyDown={onKey} onPointerDown={(e) => e.currentTarget.focus({ preventScroll: true })}>
      <div ref={host} className="bench-canvas" />
      {state === "loading" && <p className="bench-cover">Setting up the bench…</p>}
      {state === "failed" && <p className="bench-cover">The 3D view could not open in this browser. Everything on the bench also works from the list below.</p>}
      {state === "unloaded" && <p className="bench-cover">The 3D view did not load. It needs one visit with a connection: connect, then reload the page. Everything on the bench also works from the list below.</p>}
      {state === "ready" && (
        <div className="bench-hint small">
          {item ? (
            <>
              <strong>{describe(item)}</strong>
              {"kind" in item && item.kind !== "pico" && <button className="btn btn-sm" onClick={() => attempt(() => turnPart(board, item.id))}>Turn <kbd>R</kbd></button>}
              <button className="btn btn-sm" onClick={() => onChange(remove(board, item.id))}>Remove <kbd>Del</kbd></button>
            </>
          ) : <span>Drag a part or a plug to move it. Drag the table to look around.</span>}
        </div>
      )}
    </div>
  );
}

function SerialConsole({ text, running, onSend, onClear }: { text: string; running: boolean; onSend: (text: string) => void; onClear: () => void }) {
  const [line, setLine] = useState("");
  const output = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  useEffect(() => {
    if (following.current && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [text]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSend(`${line}\n`);
    setLine("");
  };
  return (
    <section className="bench-serial" aria-labelledby="serial-title">
      <div className="row-between">
        <h2 id="serial-title">Serial console</h2>
        <button className="linkish" onClick={onClear}>Clear</button>
      </div>
      <pre ref={output} className="console" role="region" tabIndex={0} aria-label="Serial output" onScroll={(e) => (following.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 24)}>{text}</pre>
      <form className="row" onSubmit={submit}>
        <input className="stdin" aria-label="Text to send to the Pico" placeholder="Send to the Pico" value={line} onChange={(e) => setLine(e.target.value)} disabled={!running} autoComplete="off" spellCheck={false} />
        <button className="btn btn-sm" disabled={!running}>Send</button>
      </form>
    </section>
  );
}
