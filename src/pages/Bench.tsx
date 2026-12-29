import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Play, RotateCcw, Square } from "lucide-react";
import type { BenchScene } from "../bench/scene.ts";
import { readBoard, remove, turnPart, BoardError, describe, type Board } from "../circuit/board.ts";
import { CodeEditor } from "../components/CodeEditor";
import { Connections } from "../components/Connections";
import type { Readings } from "../emulator/simulation.ts";
import { useTitle } from "../lib/title";
import { getState, patchBench, useStore } from "../state/store";
import type { Diagnostic } from "../toolchain/messages.ts";
import { EXAMPLE } from "../worker/example.ts";
import type { Event, Phase, Request } from "../worker/protocol.ts";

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
  /** Where a hole, a part or a wire's end ("wire1.0") is on the page, in pixels. */
  locate: (name: string) => { x: number; y: number } | null;
};
declare global {
  interface Window {
    bench?: BenchControl;
  }
}

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);
const LANGUAGES = { c: "C", cpp: "C++" } as const;
const CONSOLE_LIMIT = 20_000;

export default function Bench() {
  useTitle("Bench");
  const { board, code, language } = useStore((s) => s.bench);
  const worker = useRef<Worker>(null);
  const scene = useRef<BenchScene>(null);
  const [phase, setPhase] = useState<Phase>("stopped");
  const [compiler, setCompiler] = useState<{ bytes: number; cached: boolean } | null>(null);
  const [progress, setProgress] = useState({ loaded: 0, total: 1 });
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [failure, setFailure] = useState("");
  const [serial, setSerial] = useState("");
  const [speed, setSpeed] = useState(1);
  const [readings, setReadings] = useState<Readings>({ leds: {}, faults: [] });
  const [pressed, setPressed] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [goTo, setGoTo] = useState<{ line: number; column: number } | null>(null);

  const send = useCallback((request: Request) => worker.current?.postMessage(request), []);
  const change = useCallback((next: Board) => {
    setProblem("");
    patchBench({ board: next });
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
    const made = new Worker(new URL("../worker/bench.worker.ts", import.meta.url), { type: "module" });
    worker.current = made;
    made.onmessage = ({ data }: MessageEvent<Event>) => {
      switch (data.type) {
        case "compiler": return setCompiler(data);
        case "progress": return setProgress(data);
        case "phase":
          setSpeed(1);
          return setPhase(data.phase);
        case "built": return setDiagnostics(data.diagnostics);
        case "failed": return setFailure(data.text);
        case "serial": return setSerial((before) => (before + data.text.replaceAll("\r\n", "\n")).slice(-CONSOLE_LIMIT));
        case "speed": return setSpeed(data.speed);
        case "readings": return setReadings(data.readings);
      }
    };
    return () => made.terminate();
  }, []);

  useEffect(() => {
    send({ type: "board", board });
    scene.current?.setBoard(board);
    setPressed((before) => ([...before].every((id) => board.parts.some((part) => part.id === id)) ? before : new Set([...before].filter((id) => board.parts.some((part) => part.id === id)))));
  }, [board, send]);
  useEffect(() => scene.current?.setLeds(readings.leds), [readings]);
  useEffect(() => scene.current?.select(selected), [selected]);

  const run = () => {
    setSerial("");
    setFailure("");
    setDiagnostics([]);
    send({ type: "run", code, language });
  };
  const busy = phase === "downloading" || phase === "compiling";
  const errors = diagnostics.filter((d) => d.severity === "error").length;

  return (
    <div className="bench-page">
      <div className="bench-left">
        <SceneView scene={scene} events={{ onBoard: change, onPress: press, onSelect: setSelected, onProblem: setProblem }} selected={selected} board={board} onChange={change} onProblem={setProblem} />
        <div className="bench-notes" aria-live="polite">
          {problem && <p className="bench-problem">{problem}</p>}
          {readings.faults.map((fault) => <p key={fault} className="bench-problem bench-fault">{fault}</p>)}
        </div>
        <Connections board={board} readings={readings} pressed={pressed} selected={selected} onBoard={change} onPress={press} onSelect={setSelected} />
      </div>
      <div className="bench-right">
        <div className="row-between">
          <h1 className="h3">Bench</h1>
          <label className="bench-language">Language
            <select value={language} onChange={(e) => patchBench({ language: e.target.value as "c" | "cpp" })}>
              {Object.entries(LANGUAGES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        </div>
        <div className="actions">
          <button className="btn btn-primary btn-sm" onClick={run} disabled={busy}>
            <Play className="icon" aria-hidden="true" />
            {compiler && !compiler.cached && phase === "stopped" ? `Download the compiler (${megabytes(compiler.bytes)} MB) and run` : "Run"}
          </button>
          <button className="btn btn-sm" onClick={() => send({ type: "stop" })} disabled={phase === "stopped"}><Square className="icon" aria-hidden="true" />Stop</button>
          <button className="btn btn-sm" onClick={() => { setSerial(""); send({ type: "reset" }); }} disabled={phase !== "running"}><RotateCcw className="icon" aria-hidden="true" />Reset</button>
          <button className="btn btn-sm btn-ghost" onClick={() => patchBench({ code: EXAMPLE, language: "c" })} disabled={code === EXAMPLE}>Blink example</button>
        </div>
        {phase === "downloading" && (
          <div className="bench-download">
            <progress aria-label="Compiler download" value={progress.loaded} max={progress.total} />
            <span className="small">{megabytes(progress.loaded)} of {megabytes(progress.total)} MB. {progress.loaded >= progress.total ? "Opening the compiler." : "Your browser keeps it for next time."}</span>
          </div>
        )}
        <p className="small bench-status" role="status">
          {phase === "stopped" && (errors > 0 ? `The program has ${errors} ${errors === 1 ? "error" : "errors"}.` : "Stopped.")}
          {phase === "downloading" && "Downloading the compiler."}
          {phase === "compiling" && "Compiling."}
          {phase === "running" && (speed < 0.95 ? `Running at ${Math.round(speed * 100)} % of real speed. This computer cannot keep up.` : "Running in real time.")}
        </p>
        {failure && <p className="bench-problem" role="alert">{failure}</p>}
        <CodeEditor code={code} diagnostics={diagnostics} goTo={goTo} onChange={(text) => patchBench({ code: text })} />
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
      </div>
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
};

/** The 3D view. The page works without it, for example when the browser has no WebGL. */
function SceneView({ scene, events, board, selected, onChange, onProblem }: SceneProps) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const latest = useRef(events);
  latest.current = events;

  useEffect(() => {
    let closed = false;
    let opened: BenchScene | undefined;
    void (async () => {
      try {
        const { openScene } = await import("../bench/scene.ts");
        if (closed) return;
        opened = await openScene(host.current!, {
          onBoard: (next) => latest.current.onBoard(next),
          onPress: (id, down) => latest.current.onPress(id, down),
          onSelect: (id) => latest.current.onSelect(id),
          onProblem: (text) => latest.current.onProblem(text),
        });
        if (closed) return opened.dispose();
        const view = opened;
        scene.current = view;
        view.setBoard(getState().bench.board);
        const drawn = () => new Promise<void>((done) => setTimeout(() => void view.settled().then(done), 30));
        window.bench = {
          camera: (from, to, fieldOfView) => (view.view(from, to, fieldOfView), drawn()),
          board: async (next) => {
            latest.current.onBoard(readBoard(next));
            await drawn();
          },
          light: (leds) => (view.setLeds(leds), drawn()),
          press: (id, down) => (latest.current.onPress(id, down), drawn()),
          settle: () => (view.hurry(), drawn()),
          locate: (name) => view.locate(name),
        };
        await view.settled();
        if (!closed) setState("ready");
      } catch (error) {
        console.warn("The 3D view did not open.", error);
        if (!closed) setState("failed");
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
