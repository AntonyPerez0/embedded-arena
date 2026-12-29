// The bench's own thread: it compiles the learner's program and runs the simulation in step with real time.
import { emptyBoard, type Board } from "../circuit/board.ts";
import { Simulation } from "../emulator/simulation.ts";
import { grade } from "../grader/grade.ts";
import type { LogicSettings } from "../instruments/logic.ts";
import type { ScopeSettings } from "../instruments/scope.ts";
import { buildFirmware, type Toolchain } from "../toolchain/build.ts";
import { readMessages } from "../toolchain/messages.ts";
import { describeCompiler, loadCompiler } from "./compiler.ts";
import type { Event, Language, Phase, Request } from "./protocol.ts";

const post = (event: Event) => self.postMessage(event);

/** Real time between two reports to the page, in ms. */
const FRAME = 1000 / 60;
/** When the simulation is further behind than this, it gives up on catching up and runs as fast as it can from here. */
const LATE = 60;

let timer: ReturnType<typeof setTimeout> | undefined;
/** The simulated clock should be `sim.nanos = base.nanos + (now - base.at)`. */
let base = { at: 0, nanos: 0 };
let measured = { at: 0, nanos: 0 };
let serial = "";
let sent = "";
const decoder = new TextDecoder();

/** The bench that the page shows and runs. */
function bench(board: Board): Simulation {
  const made = new Simulation(board);
  made.onSerial = (byte) => void (serial += decoder.decode(Uint8Array.of(byte), { stream: true }));
  made.onDamage = (damage) => post({ type: "damage", damage });
  return made;
}

let sim = bench(emptyBoard());

/** Real time between two pictures of an instrument, in ms. */
const LOOK = 80;
let looked = 0;
let scope: ScopeSettings | null = null;
let logic: LogicSettings | null = null;
const shown = new Map<string, number>();

function report(isLast: boolean) {
  const now = performance.now();
  if (isLast || now - looked > LOOK) {
    looked = now;
    if (scope) post({ type: "scope", frame: sim.lookScope(scope) });
    if (logic) post({ type: "logic", frame: sim.lookLogic(logic) });
  }
  for (const { id, version, picture } of sim.screens()) {
    if (shown.get(id) !== version) post({ type: "screen", id, pixels: picture() });
    shown.set(id, version);
  }
  const readings = sim.readings();
  // Rounded to 10 microamps, so that a light that is steady to the eye is not drawn again.
  for (const id in readings.leds) readings.leds[id] = Math.round(readings.leds[id] * 1e5) / 1e5;
  const text = JSON.stringify(readings);
  if (text !== sent) post({ type: "readings", readings });
  sent = text;
  if (serial) post({ type: "serial", text: serial });
  serial = "";
}

function tick() {
  timer = undefined;
  const start = performance.now();
  if ((start - base.at) * 1e6 - (sim.nanos - base.nanos) > LATE * 1e6) base = { at: start - FRAME, nanos: sim.nanos };
  const target = base.nanos + (start - base.at) * 1e6;
  try {
    while (sim.nanos < target && performance.now() - start < FRAME) sim.step();
  } catch (error) {
    sim.load(null);
    post({ type: "failed", text: `The emulated Pico stopped: ${error instanceof Error ? error.message : String(error)}` });
    phase("stopped");
  }
  report(sim.settled);
  const now = performance.now();
  if (sim.running && now - measured.at > 500) {
    post({ type: "speed", speed: (sim.nanos - measured.nanos) / 1e6 / (now - measured.at) });
    measured = { at: now, nanos: sim.nanos };
  }
  if (!sim.settled) timer = setTimeout(tick, Math.max(0, FRAME - (now - start)));
}

/** Let time run again after something changed. */
function wake() {
  if (timer !== undefined) return;
  base = { at: performance.now(), nanos: sim.nanos };
  measured = { ...base };
  timer = setTimeout(tick, 0);
}

let current: Phase = "stopped";
function phase(next: Phase) {
  current = next;
  post({ type: "phase", phase: next });
}

let toolchain: Toolchain | undefined;
/** Counts runs and stops, so that a build that was stopped does not start. */
let latest = 0;

/**
 * Compile a program, after fetching the compiler if this is the first time. Null when there is nothing to run: the program has
 * a mistake, the compiler did not load, or the learner stopped in the meantime. The page is told which.
 */
async function compile(code: string, language: Language, mine: number): Promise<Uint8Array | null> {
  try {
    if (!toolchain) {
      phase("downloading");
      const opened = await loadCompiler((loaded, total) => post({ type: "progress", loaded, total }));
      toolchain = opened;
      post({ type: "compiler", ...(await describeCompiler()) });
    }
    if (mine !== latest) return null;
    phase("compiling");
    const file = `main.${language}`;
    const build = buildFirmware(toolchain, { [file]: code });
    const diagnostics = readMessages(build.messages, file);
    post({ type: "built", diagnostics });
    if (build.ok) return build.image;
    if (diagnostics.length === 0) post({ type: "failed", text: build.messages || "The compiler stopped without a message." });
    phase("stopped");
  } catch (error) {
    if (mine !== latest) return null;
    post({ type: "failed", text: `The compiler did not load. ${error instanceof Error ? error.message : String(error)} Check your connection, then press Run again.` });
    phase("stopped");
  }
  return null;
}

async function run(code: string, language: Language) {
  const mine = ++latest;
  sim.load(null);
  wake();
  const image = await compile(code, language, mine);
  if (!image) return;
  sim.load(image);
  phase("running");
  wake();
}

async function check({ id, board, code, language, checks }: Extract<Request, { type: "check" }>) {
  const mine = ++latest;
  sim.load(null);
  phase("stopped");
  wake();
  const image = code === undefined ? null : await compile(code, language, mine);
  if (code !== undefined && !image) return;
  phase("checking");
  const judged = new Simulation(board);
  judged.load(image);
  try {
    post({ type: "graded", id, result: grade(checks, board, judged) });
  } catch (error) {
    post({ type: "failed", text: `The emulated Pico stopped: ${error instanceof Error ? error.message : String(error)}` });
  }
  phase("stopped");
}

self.onmessage = ({ data }: MessageEvent<Request>) => {
  switch (data.type) {
    case "board":
      if (data.fresh) {
        latest++;
        sim = bench(data.board);
        serial = sent = "";
        shown.clear();
        phase("stopped");
      } else sim.setBoard(data.board);
      break;
    case "check":
      void check(data);
      return;
    case "press":
      sim.press(data.id, data.down);
      break;
    case "replace":
      sim.replace(data.id);
      break;
    case "scope":
      scope = data.settings;
      break;
    case "logic":
      logic = data.settings;
      break;
    case "arm":
      sim.armScope();
      break;
    case "run":
      void run(data.code, data.language);
      return;
    case "stop":
      latest++;
      sim.load(null);
      phase("stopped");
      break;
    case "reset":
      if (current === "running") sim.reset();
      break;
    case "serial":
      sim.send(data.text);
      break;
  }
  wake();
};

describeCompiler().then((about) => post({ type: "compiler", ...about }), () => {});
wake();
