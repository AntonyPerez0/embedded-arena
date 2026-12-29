// The bench's own thread: it compiles the learner's program and runs the simulation in step with real time.
import { emptyBoard } from "../circuit/board.ts";
import { Simulation } from "../emulator/simulation.ts";
import type { LogicSettings } from "../instruments/logic.ts";
import type { ScopeSettings } from "../instruments/scope.ts";
import { buildFirmware, type Toolchain } from "../toolchain/build.ts";
import { readMessages } from "../toolchain/messages.ts";
import { describeCompiler, loadCompiler } from "./compiler.ts";
import type { Event, Phase, Request } from "./protocol.ts";

const post = (event: Event) => self.postMessage(event);
const sim = new Simulation(emptyBoard());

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
sim.onSerial = (byte) => void (serial += decoder.decode(Uint8Array.of(byte), { stream: true }));
sim.onDamage = (damage) => post({ type: "damage", damage });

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

async function run(code: string, language: string) {
  const mine = ++latest;
  sim.load(null);
  wake();
  try {
    if (!toolchain) {
      phase("downloading");
      const opened = await loadCompiler((loaded, total) => post({ type: "progress", loaded, total }));
      toolchain = opened;
      post({ type: "compiler", ...(await describeCompiler()) });
    }
    if (mine !== latest) return;
    phase("compiling");
    const file = `main.${language}`;
    const build = buildFirmware(toolchain, { [file]: code });
    const diagnostics = readMessages(build.messages, file);
    post({ type: "built", diagnostics });
    if (!build.ok) {
      if (diagnostics.length === 0) post({ type: "failed", text: build.messages || "The compiler stopped without a message." });
      phase("stopped");
      return;
    }
    sim.load(build.image);
    phase("running");
    wake();
  } catch (error) {
    if (mine !== latest) return;
    post({ type: "failed", text: `The compiler did not load. ${error instanceof Error ? error.message : String(error)} Check your connection, then press Run again.` });
    phase("stopped");
  }
}

self.onmessage = ({ data }: MessageEvent<Request>) => {
  switch (data.type) {
    case "board":
      sim.setBoard(data.board);
      break;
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
