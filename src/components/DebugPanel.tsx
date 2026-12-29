// The debugger's window: where the program stands, who called whom, and what the variables, registers, memory and peripherals hold.
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Pause, Play, Redo2 } from "lucide-react";
import { MEMORY_SHOWN, PERIPHERALS } from "../debugger/chip.ts";
import type { Go, Halt, View, Watch } from "../debugger/debugger.ts";
import type { RegisterValue } from "../debugger/registers.ts";
import { hex, type Value } from "../debugger/values.ts";
import { Select } from "./fields";

const TABS = { variables: "Variables", registers: "Registers", memory: "Memory", code: "Machine code", peripherals: "Peripherals" } as const;
type Tab = keyof typeof TABS;
const ABOUT: Record<string, string> = {
  SIO: "SIO: the pins, read and written at once", IO_BANK0: "IO_BANK0: what each pin is connected to", PADS_BANK0: "PADS_BANK0: pull-ups, strength and inputs", RESETS: "RESETS: which blocks are switched on",
  TIMER: "TIMER: microseconds and alarms", PWM: "PWM", ADC: "ADC: analog inputs", M0PLUS: "M0PLUS: SysTick and interrupts",
};
const RAM = 0x20000000;
const STATIC_END = 0x20040000;

export type Stopped = { halt: Halt; stop: number };
type Props = {
  stopped: Stopped | null;
  /** The program runs and can be paused. False after a fault without the debugger. */
  isRunning: boolean;
  /** The text that was built, for the lines beside the machine code. */
  source: string;
  /** The text in the editor is not the one that runs. */
  isOld: boolean;
  breakpoints: number[];
  watch: Watch | null;
  view: View;
  onView: (view: View) => void;
  onGo: (how: Go) => void;
  onPause: () => void;
  onWatch: (watch: Watch | null) => void;
  onBreakpoints: (lines: number[]) => void;
  onLine: (line: number) => void;
};

/** Whether something is different from what it was at the stop before this one. */
type Changed = (key: string, value: string) => boolean;

function useChanged(stopped: Stopped | null): Changed {
  const seen = useRef({ stop: 0, now: new Map<string, string>(), before: new Map<string, string>() });
  const memory = seen.current;
  if (stopped && stopped.stop !== memory.stop) seen.current = { stop: stopped.stop, before: new Map([...memory.before, ...memory.now]), now: new Map() };
  return (key, value) => {
    seen.current.now.set(key, value);
    const old = seen.current.before.get(key);
    return old !== undefined && old !== value;
  };
}

export function DebugPanel({ stopped, isRunning, source, isOld, breakpoints, watch, view, onView, onGo, onPause, onWatch, onBreakpoints, onLine }: Props) {
  const [tab, setTab] = useState<Tab>("variables");
  const changed = useChanged(stopped);
  const halt = stopped?.halt;
  const canGo = halt?.canGoOn === true && !isRunning;
  const keys = useRef<(event: globalThis.KeyboardEvent) => void>(null);
  keys.current = (event) => {
    const how: Go | undefined = event.key === "F5" ? "on" : event.key === "F10" ? "over" : event.key === "F11" ? (event.shiftKey ? "out" : "into") : undefined;
    if (!how || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (canGo && (how !== "out" || halt.canStepOut)) onGo(how);
  };
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => keys.current!(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  const open = (next: Tab) => {
    setTab(next);
    onView({ ...view, peripheral: next === "peripherals" ? (view.peripheral ?? "SIO") : null });
  };
  const [text, setText] = useState(hex(view.memory));
  const lookAt = (address: number) => {
    setText(hex(address));
    onView({ ...view, memory: address });
  };

  return (
    <section className="debug" aria-labelledby="debug-title">
      <div className="debug-bar" role="toolbar" aria-label="Debugger">
        {isRunning
          ? <button className="btn btn-sm" onClick={onPause}><Pause className="icon" aria-hidden="true" />Pause</button>
          : <button className="btn btn-sm" onClick={() => onGo("on")} disabled={!canGo} title="F5"><Play className="icon" aria-hidden="true" />Continue</button>}
        <button className="btn btn-sm" onClick={() => onGo("over")} disabled={!canGo} title="F10"><Redo2 className="icon" aria-hidden="true" />Step over</button>
        <button className="btn btn-sm" onClick={() => onGo("into")} disabled={!canGo} title="F11"><ArrowDownToLine className="icon" aria-hidden="true" />Step into</button>
        <button className="btn btn-sm" onClick={() => onGo("out")} disabled={!canGo || !halt.canStepOut} title="Shift F11"><ArrowUpFromLine className="icon" aria-hidden="true" />Step out</button>
      </div>
      <h2 id="debug-title" className="visually-hidden">Debugger</h2>
      <p className="small debug-said" role="status" aria-label="Debugger state">
        {halt && !isRunning ? <><strong>{halt.said}</strong> {halt.canGoOn && "The whole bench stands still."}</> : halt?.fault ? <strong>Hard fault.</strong> : breakpoints.length === 0 ? "No breakpoint yet. Click beside a line number, or press F9 in the editor. Or press Pause." : "Runs to the next breakpoint."}
      </p>
      {isOld && <p className="small muted">You changed the program since it was built. Press Debug to build it again.</p>}
      {breakpoints.length > 0 && (
        <ul className="debug-breaks" aria-label="Breakpoints">
          {breakpoints.map((line) => <li key={line}><button className="btn btn-sm btn-ghost" onClick={() => onBreakpoints(breakpoints.filter((other) => other !== line))} aria-label={`Remove the breakpoint on line ${line}`}><span className="cm-breakpoint" aria-hidden="true" />{line}</button></li>)}
        </ul>
      )}
      {watch && <p className="small">Stops when <code>{watch.name}</code> changes. <button className="linkish" onClick={() => onWatch(null)}>Do not watch it</button></p>}
      {halt && (halt.fault || !isRunning) && (
        <div className="debug-body">
          {halt.fault && <FaultCard fault={halt.fault} onLine={onLine} />}
          <ol className="debug-stack" aria-label="Call stack">
            {halt.frames.map(({ name, line, interruptedBy }, i) => (
              <li key={i}>
                {interruptedBy && <span className="debug-interrupt">{interruptedBy} came in here</span>}
                <button aria-current={i === halt.frame} onClick={() => { onView({ ...view, frame: i }); if (line !== null) onLine(line); }}>
                  <code>{name}</code> <span className="muted">{line === null ? "no source" : `line ${line}`}</span>
                </button>
              </li>
            ))}
          </ol>
          <Tabs tab={tab} onTab={open} />
          <div role="tabpanel" id="debug-tool" aria-labelledby={`debug-${tab}`} className="debug-tool" tabIndex={0}>
            {tab === "variables" && (
              <>
                <Values title={`In ${halt.frames[halt.frame].name}`} values={halt.variables} empty="No variables here." path={halt.frames[halt.frame].name} changed={changed} watch={watch} onWatch={onWatch} />
                <Values title="Outside all functions" values={halt.globals} empty="No global variables." path="" changed={changed} watch={watch} onWatch={onWatch} />
              </>
            )}
            {tab === "registers" && (
              <table className="debug-table">
                <thead><tr><th scope="col">Register</th><th scope="col">Hex</th><th scope="col">Decimal</th></tr></thead>
                <tbody>
                  {halt.registers.map(({ name, value, note }) => (
                    <tr key={name} className={value !== null && halt.frame === 0 && changed(`register ${name}`, String(value)) ? "debug-changed" : undefined}>
                      <th scope="row"><code>{name}</code></th>
                      <td>{value === null ? <span className="muted">not known</span> : <code>{hex(value)}</code>}</td>
                      <td>{note || (value === null ? "" : value | 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === "memory" && <Memory halt={halt} text={text} onText={setText} onLook={lookAt} />}
            {tab === "code" && <Code halt={halt} source={source} canGo={canGo} onGo={onGo} />}
            {tab === "peripherals" && (
              <>
                <div className="connect-form">
                  <Select label="Peripheral" value={view.peripheral ?? "SIO"} options={Object.keys(PERIPHERALS).map((name) => [name, ABOUT[name] ?? name] as const)} onChange={(peripheral) => onView({ ...view, peripheral })} />
                </div>
                {halt.peripheral && <Registers key={halt.peripheral.name} name={halt.peripheral.name} registers={halt.peripheral.registers} changed={changed} />}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Tabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const names = Object.keys(TABS) as Tab[];
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = names[(names.indexOf(tab) + step + names.length) % names.length];
    onTab(next);
    document.getElementById(`debug-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="What to look at" className="bench-tabs" onKeyDown={onKey}>
      {names.map((name) => <button key={name} role="tab" id={`debug-${name}`} aria-selected={name === tab} aria-controls="debug-tool" tabIndex={name === tab ? 0 : -1} className="btn btn-sm btn-ghost" onClick={() => onTab(name)}>{TABS[name]}</button>)}
    </div>
  );
}

function FaultCard({ fault, onLine }: { fault: NonNullable<Halt["fault"]>; onLine: (line: number) => void }) {
  return (
    <div className="bench-problem debug-fault">
      <p>The program {fault.why}{fault.line === null ? "." : <>, on <button className="linkish" onClick={() => onLine(fault.line!)}>line {fault.line}</button>.</>}</p>
      {fault.stacked.length === 0 ? <p>The stack pointer was no good either, so the chip could not save its registers.</p> : (
        <table className="debug-table">
          <caption>Registers that the chip put on the stack. <code>pc</code> is the instruction that failed, and <code>lr</code> is mostly where its function returns to.</caption>
          <thead><tr><th scope="col">Register</th><th scope="col">Value</th><th scope="col">Stacked at</th></tr></thead>
          <tbody>{fault.stacked.map(({ name, address, value }) => <tr key={name}><th scope="row"><code>{name}</code></th><td><code>{hex(value)}</code></td><td><code>{hex(address)}</code></td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}

type ValueProps = { path: string; changed: Changed; watch: Watch | null; onWatch: (watch: Watch | null) => void };

function Values({ title, values, empty, ...rest }: ValueProps & { title: string; values: Value[]; empty: string }) {
  return (
    <section className="debug-values" aria-label={title}>
      <h3>{title}</h3>
      {values.length === 0 ? <p className="small muted">{empty}</p> : <ul>{values.map((value, i) => <Item key={`${value.name} ${i}`} value={value} {...rest} />)}</ul>}
    </section>
  );
}

function Item({ value, path, changed, watch, onWatch }: ValueProps & { value: Value }) {
  const { name, type, text, address, size, inside } = value;
  const key = `${path}/${name}`;
  const isNew = changed(key, text);
  // Only what has a place of its own for good can be watched. The stack holds something else a moment later.
  const canWatch = address !== null && address >= RAM && address < STATIC_END && size > 0 && size <= 4 && inside.length === 0;
  const isWatched = watch !== null && watch.address === address;
  const row: ReactNode = (
    <>
      <code className="debug-name">{name}</code>
      <code className={isNew ? "debug-text debug-changed" : "debug-text"} data-value={name}>{text}{isNew && <span className="visually-hidden"> (changed)</span>}</code>
      <span className="debug-type">{type}</span>
    </>
  );
  const button = canWatch && (
    <button className="linkish small" aria-pressed={isWatched} aria-label={`${isWatched ? "Watched" : "Watch"} ${name}, and stop when it changes`} onClick={() => onWatch(isWatched ? null : { name, address, size })}>{isWatched ? "Watched" : "Watch"}</button>
  );
  if (inside.length === 0) return <li className="debug-item"><div className="debug-row">{row}{button}</div></li>;
  return (
    <li className="debug-item">
      <details>
        <summary className="debug-row">{row}</summary>
        <ul>{inside.map((inner) => <Item key={inner.name} value={inner} path={key} changed={changed} watch={watch} onWatch={onWatch} />)}</ul>
      </details>
    </li>
  );
}

function Memory({ halt, text, onText, onLook }: { halt: Halt; text: string; onText: (text: string) => void; onLook: (address: number) => void }) {
  const { address, bytes } = halt.memory;
  const wanted = Number(text.trim());
  const isGood = text.trim() !== "" && Number.isInteger(wanted) && wanted >= 0 && wanted <= 0xffffffff;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isGood) onLook(wanted);
  };
  const sp = halt.registers.find(({ name }) => name === "sp")?.value ?? RAM;
  return (
    <>
      <form className="connect-form" onSubmit={submit}>
        <label>Address <input value={text} onChange={(e) => onText(e.target.value)} aria-invalid={!isGood} autoComplete="off" spellCheck={false} /></label>
        <button className="btn btn-sm" disabled={!isGood}>Show</button>
        <button type="button" className="btn btn-sm" onClick={() => onLook(Math.max(0, address - MEMORY_SHOWN))} disabled={address === 0}>Before</button>
        <button type="button" className="btn btn-sm" onClick={() => onLook(address + MEMORY_SHOWN)}>After</button>
      </form>
      <p className="small">Go to <button className="linkish" onClick={() => onLook(sp)}>the stack</button>, <button className="linkish" onClick={() => onLook(RAM)}>RAM</button> or <button className="linkish" onClick={() => onLook(0x10000000)}>flash</button>.</p>
      <table className="debug-table debug-memory">
        <thead><tr><th scope="col">Address</th><th scope="col">Bytes</th><th scope="col">Text</th></tr></thead>
        <tbody>
          {Array.from({ length: bytes.length / 8 }, (_, i) => {
            const row = bytes.slice(8 * i, 8 * i + 8);
            return (
              <tr key={i}>
                <th scope="row"><code>{hex(address + 8 * i)}</code></th>
                <td><code>{row.map((byte) => (byte === null ? "--" : byte.toString(16).padStart(2, "0"))).join(" ")}</code></td>
                <td><code>{row.map((byte) => (byte !== null && byte > 32 && byte < 127 ? String.fromCharCode(byte) : "·")).join("")}</code></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {bytes.every((byte) => byte === null) && <p className="small muted">There is no memory here. Peripheral registers have a tab of their own.</p>}
    </>
  );
}

/** Each line of the source with the instructions that were made from it. */
function Code({ halt, source, canGo, onGo }: { halt: Halt; source: string; canGo: boolean; onGo: (how: Go) => void }) {
  const lines = source.split("\n");
  const groups: { line: number | null; code: Halt["code"] }[] = [];
  for (const instruction of halt.code) {
    const last = groups[groups.length - 1];
    if (last && last.line === instruction.line) last.code.push(instruction);
    else groups.push({ line: instruction.line, code: [instruction] });
  }
  const now = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = now.current?.closest(".debug-body");
    if (now.current && box) box.scrollTop += now.current.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2;
  }, [halt.pc]);
  return (
    <>
      <button className="btn btn-sm debug-one" onClick={() => onGo("instruction")} disabled={!canGo}>Step one instruction</button>
      {groups.length === 0 && <p className="small muted">There is no code here.</p>}
      <div className="debug-code">
        {groups.map(({ line, code }, i) => (
          <div key={i} className="debug-group">
            <code className="debug-source">{line === null ? <span className="muted">no source</span> : <><span className="muted">{line}</span> {(lines[line - 1] ?? "").trim()}</>}</code>
            <div>
              {code.map(({ address, text }) => {
                const isNow = address === halt.pc;
                return <div key={address} ref={isNow ? now : undefined} className={isNow ? "debug-now" : undefined} aria-current={isNow || undefined}><code><span className="muted">{address.toString(16)}</span> {text}</code></div>;
              })}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Registers({ name, registers, changed }: { name: string; registers: RegisterValue[]; changed: Changed }) {
  const [filter, setFilter] = useState("");
  const shown = registers.filter((register) => register.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <>
      <div className="connect-form"><label>Find a register <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={registers[0].name} autoComplete="off" spellCheck={false} /></label></div>
      {shown.length === 0 && <p className="small muted">{name} has no register with that in its name.</p>}
      <ul className="debug-registers" aria-label={`Registers of ${name}`}>
        {shown.map(({ name: register, address, value, why, about, bits }) => {
          const isNew = value !== null && changed(`${name}.${register}`, String(value));
          return (
            <li key={register}>
              <details>
                <summary className="debug-row"><code className="debug-name">{register}</code><code className={isNew ? "debug-changed" : undefined} data-register={register}>{value === null ? "–" : hex(value)}</code></summary>
                <p className="small">{about} <span className="muted">At {hex(address)}. {why}</span></p>
                {bits.length > 0 && (
                  <table className="debug-table">
                    <thead><tr><th scope="col">Bits</th><th scope="col">Name</th><th scope="col">Value</th></tr></thead>
                    <tbody>
                      {bits.map((field) => (
                        <tr key={field.name}>
                          <td>{field.from === field.to ? field.from : `${field.to}:${field.from}`}</td>
                          <th scope="row"><code>{field.name}</code>{field.about && <span className="debug-about">{field.about}</span>}</th>
                          <td><code>{field.to - field.from > 7 ? hex(field.value, 1) : field.value}</code>{field.meaning && <> {field.meaning}</>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </details>
            </li>
          );
        })}
      </ul>
    </>
  );
}
