// Everything on the bench as words and form controls: what the 3D view does with a pointer, this does from the keyboard.
import { useId, useState, type FormEvent, type ReactNode } from "react";
import {
  BoardError, CATALOG, KINDS, MAX_TILT, ROOM_RANGE, WIRE_COLORS, addPart, addWire, adjust, choices, describe, endHole, findHole, holesAt, isPlaced, remove, turnPart,
  type Board, type Hole, type Kind, type Part, type Spec, type WireColor,
} from "../circuit/board.ts";
import type { Readings } from "../emulator/simulation.ts";
import { Select, Slider } from "./fields";

type Choice = Exclude<Kind, "pico"> | "wire";
const PARTS = KINDS.filter((kind) => kind !== "pico");
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
const wireNames = WIRE_COLORS.map((color) => [color, capital(color)] as const);

/** How strongly an LED is lit, in words. */
export function brightness(amps: number): string {
  const mA = amps * 1000;
  if (mA < 0.01) return "Dark";
  const word = mA < 0.3 ? "faintly" : mA < 1.5 ? "dimly" : mA < 8 ? "clearly" : mA <= 20 ? "brightly" : "too brightly";
  return `Lit ${word}, ${mA < 10 ? mA.toFixed(1).replace("0.0", "under 0.1") : mA.toFixed(0)} mA`;
}

const DIGITS: Record<string, string> = { abcdef: "0", bc: "1", abdeg: "2", abcdg: "3", bcfg: "4", acdfg: "5", acdefg: "6", abc: "7", abcdefg: "8", abcdfg: "9" };

/** What a part does now, in words. `pixels` is how many pixels of a display are lit. */
export function doing(part: Part, readings: Readings, pixels: number | undefined): string {
  const value = readings.values[part.id] ?? 0;
  const lit = (name: string) => readings.leds[`${part.id}.${name}`] ?? 0;
  if (part.broken !== undefined) return "Destroyed";
  switch (part.kind) {
    case "led": return brightness(readings.leds[part.id] ?? 0);
    case "rgb": return ["red", "green", "blue"].map((color) => `${capital(color)}: ${brightness(lit(color)).toLowerCase()}`).join(". ");
    case "digit": {
      const on = [..."abcdefg"].filter((name) => lit(name) > 1e-4).join("");
      return (on === "" ? "Dark" : on in DIGITS ? `Shows ${DIGITS[on]}` : `Segments ${[...on].join(", ")} lit`) + (lit("point") > 1e-4 ? ", with the point" : "");
    }
    case "pot": return `At ${Math.round(part.set * 100)} %`;
    case "ldr": return `${value < 10 ? value.toFixed(1) : value.toFixed(0)} lux`;
    case "ntc":
    case "thermometer": return `${value.toFixed(1)} °C`;
    case "motor": return value === 0 ? "Stands still" : `Turns ${Math.abs(Math.round(value * 60))} times a minute${value < 0 ? ", backwards" : ""}`;
    case "servo": return `Arm at ${Math.round(value)}°`;
    case "piezo": return value === 0 ? "Silent" : `Sounds at ${value} Hz`;
    case "oled": return pixels === undefined ? "Dark" : `On, ${pixels} pixels lit`;
    default: return "";
  }
}

function where(part: Part): string {
  if (!isPlaced(part)) return "on the mat";
  if (part.kind === "button") return `connects row ${part.at[0].slice(1)} with row ${part.at[2].slice(1)} while pressed`;
  const { legs, reach } = CATALOG[part.kind];
  if (part.kind === "resistor" || (reach && legs[0].name === "first leg")) return part.at.join(" to ");
  if (legs.length <= 4) return legs.map(({ name }, i) => `${name} in ${part.at[i]}`).join(", ");
  return `${legs[0].name} in ${part.at[0]}, then to ${part.at[part.at.length - 1]}`;
}

/** What pressing a part means, and what letting go of it means. */
const PRESS: Partial<Record<Kind, [string, string]>> = { button: ["Press", "Release"], ldr: ["Cover", "Uncover"], ntc: ["Warm with a finger", "Let go"], thermometer: ["Warm with a finger", "Let go"], accelerometer: ["Tap", "Let go"], motor: ["Hold the shaft", "Let go"] };

type Props = {
  board: Board;
  readings: Readings;
  /** How many pixels each display shows, by id. A dark one is missing. */
  pixels: Readonly<Record<string, number>>;
  pressed: ReadonlySet<string>;
  selected: string | null;
  onBoard: (board: Board) => void;
  onPress: (id: string, down: boolean) => void;
  onSelect: (id: string | null) => void;
  onReplace: (id: string) => void;
};

export function Connections({ board, readings, pixels, pressed, selected, onBoard, onPress, onSelect, onReplace }: Props) {
  const [kind, setKind] = useState<Choice>("resistor");
  const [version, setVersion] = useState<Partial<Record<Choice, string>>>({ resistor: "330 Ω" });
  const [wire, setWire] = useState<WireColor>("red");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");
  const id = useId();

  const attempt = (change: () => Board, done: string) => {
    try {
      onBoard(change());
      setProblem("");
      setSaid(done);
      return true;
    } catch (error) {
      if (!(error instanceof BoardError)) throw error;
      setProblem(error.message);
      return false;
    }
  };

  const options = kind === "wire" ? [] : choices(kind);
  const label = version[kind] ?? options[0]?.label;
  /** Parts whose legs bend go into two holes of the learner's choice. All others need one, and the rest follows from their shape. */
  const isRigid = kind !== "wire" && CATALOG[kind].reach === undefined;
  const legs = kind === "wire" ? [] : CATALOG[kind].legs.map(({ name }) => name);
  const plain = kind === "wire" || legs[0] === "first leg";
  const first = plain ? "From hole" : kind === "button" ? "First leg in" : `${capital(legs[0])} in`;
  const second = isRigid ? null : plain ? "To hole" : `${capital(legs[1])} in`;

  /** The holes that a rigid part's other legs reach from its first one, turned whichever way there is room for. */
  const place = (spec: Spec, hole: Hole): Board => {
    let reason: unknown = new BoardError(kind === "button" ? "The button's legs do not fit there. Put it across the trench, with its first leg in column e, such as e30." : `The ${CATALOG[spec.kind].title} does not fit there. Its legs need ${legs.length} holes from ${hole} on.`);
    for (const turn of CATALOG[spec.kind].turns!) {
      const holes = holesAt(spec, hole, turn);
      if (!holes) continue;
      try {
        return addPart(board, spec, holes);
      } catch (error) {
        if (turn === 0) reason = error;
      }
    }
    throw reason;
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const make = (): Board => {
      const spec = options.find((option) => option.label === label)?.spec;
      const isEmpty = from.trim() === "" && (second === null || to.trim() === "");
      if (isEmpty) return spec ? addPart(board, spec) : addWire(board, wire);
      if (from.trim() === "" || (second !== null && to.trim() === "")) throw new BoardError("Fill in both holes, or leave both empty to put it on the mat.");
      const hole = findHole(board, from);
      if (spec && isRigid) return place(spec, hole);
      const holes: [Hole, Hole] = [hole, findHole(board, to)];
      return spec ? addPart(board, spec, holes) : addWire(board, wire, holes);
    };
    if (attempt(make, `${kind === "wire" ? "Jumper wire" : CATALOG[kind].title} added.`)) {
      setFrom("");
      setTo("");
    }
  };

  const items = [...board.parts.filter((part) => part.kind !== "pico"), ...board.wires];
  const control = (part: Part): ReactNode => {
    if (part.broken !== undefined) return <button className="btn btn-sm" onClick={() => onReplace(part.id)}>Put in a new one</button>;
    const name = describe(part);
    const press = PRESS[part.kind];
    return (
      <>
        {part.kind === "pot" && <Slider label={`Knob of ${part.id}`} value={part.set} min={0} max={1} step={0.01} text={`${Math.round(part.set * 100)} %`} onChange={(set) => onBoard(adjust(board, part.id, { set }))} />}
        {part.kind === "accelerometer" && (["to the right", "towards you"] as const).map((way, i) => (
          <Slider key={way} label={`Lean ${part.id} ${way}`} value={part.tilt[i]} min={-MAX_TILT} max={MAX_TILT} step={1} text={`${part.tilt[i]}°`} onChange={(degrees) => onBoard(adjust(board, part.id, { tilt: i === 0 ? [degrees, part.tilt[1]] : [part.tilt[0], degrees] }))} />
        ))}
        {press && <button className="btn btn-sm" aria-label={`${pressed.has(part.id) ? press[1] : press[0]} ${name}`} aria-pressed={pressed.has(part.id)} onClick={() => onPress(part.id, !pressed.has(part.id))}>{pressed.has(part.id) ? press[1] : press[0]}</button>}
      </>
    );
  };

  return (
    <section className="connections" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Parts and connections</h2>
      <form className="connect-form" onSubmit={add}>
        <Select label="Part" value={kind} options={[["resistor", CATALOG.resistor.title], ["wire", "Jumper wire"], ...PARTS.filter((part) => part !== "resistor").map((part) => [part, CATALOG[part].title] as const)] as [Choice, string][]} onChange={setKind} />
        {options.length > 1 && <Select label={kind === "led" ? "Colour" : kind === "diode" ? "Type" : "Value"} value={label} options={options.map((option) => [option.label, option.label] as const)} onChange={(value) => setVersion({ ...version, [kind]: value })} />}
        {kind === "wire" && <Select label="Colour" value={wire} options={wireNames} onChange={setWire} />}
        <label>{first}<input value={from} onChange={(e) => setFrom(e.target.value)} placeholder={kind === "button" ? "e30" : kind === "wire" ? "GP15" : isRigid ? "a40" : "e25"} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-describedby={`${id}-help`} /></label>
        {second && <label>{second}<input value={to} onChange={(e) => setTo(e.target.value)} placeholder={kind === "wire" ? "a25" : kind === "led" ? "e26" : "e29"} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-describedby={`${id}-help`} /></label>}
        <button className="btn btn-primary btn-sm">{from.trim() || to.trim() ? "Add" : "Put on the mat"}</button>
      </form>
      <p id={`${id}-help`} className="small muted">
        Holes are named a1 to j63, top+1 to bottom-50, or by a Pico pin, such as GP15 or GND. Leave the holes empty to put the part on the mat, then drag it.
        {isRigid && kind !== "button" && legs.length > 2 && ` The legs, in order: ${legs.join("; ")}.`}
      </p>
      {problem && <p className="bench-problem" role="alert">{problem}</p>}
      <p className="visually-hidden" role="status">{said}</p>
      {/* On a phone each row stands as a block, and the roles keep it a table for a screen reader. */}
      {items.length > 0 && (
        <table className="parts-table" role="table">
          <caption className="visually-hidden">What is on the bench</caption>
          <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Part</th><th role="columnheader" scope="col">Where</th><th role="columnheader" scope="col">Now</th><th role="columnheader" scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
          <tbody role="rowgroup">
            {items.map((item) => {
              const name = describe(item);
              const isWire = !("kind" in item);
              return (
                <tr key={item.id} role="row" className={item.id === selected ? "part-selected" : undefined}>
                  <th role="rowheader" scope="row"><button className="linkish" aria-pressed={item.id === selected} onClick={() => onSelect(item.id === selected ? null : item.id)}>{capital(name)}</button></th>
                  <td role="cell">{isWire ? item.ends.map((end) => endHole(end) ?? "loose").join(" to ") : where(item)}</td>
                  <td role="cell">
                    {!isWire && <span data-now={item.id} {...(item.kind === "led" && { "data-led": item.id })}>{doing(item, readings, pixels[item.id])}</span>}
                    {!isWire && control(item)}
                  </td>
                  <td role="cell" className="part-actions">
                    {!isWire && <button className="btn btn-sm btn-ghost" aria-label={`Turn ${name}`} onClick={() => attempt(() => turnPart(board, item.id), `${capital(name)} turned.`)}>Turn</button>}
                    <button className="btn btn-sm btn-ghost" aria-label={`Remove ${name}`} onClick={() => attempt(() => remove(board, item.id), `${capital(name)} removed.`)}>Remove</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="row readings">
        <p className="small">Green LED on the Pico: <span data-led="pico">{brightness(readings.leds.pico ?? 0)}</span></p>
        <button
          className="btn btn-sm"
          onClick={() => {
            const parts = board.parts.map((part) => [part, doing(part, readings, pixels[part.id])] as const).filter(([, text]) => text !== "").map(([part, text]) => `${capital(describe(part))}: ${text}.`);
            // A changed ending makes a screen reader say the same reading again.
            setSaid((before) => [...parts, `Green LED on the Pico: ${brightness(readings.leds.pico ?? 0)}.`, ...readings.faults].join(" ") + (before.endsWith("\u00a0") ? "" : "\u00a0"));
          }}
        >
          Read everything out
        </button>
      </div>
      <fieldset className="connect-form">
        <legend>The room</legend>
        <Slider label="Light" value={Math.log10(Math.max(1, board.room.lux))} min={0} max={Math.log10(ROOM_RANGE.lux[1])} step={0.05} text={`${Math.round(board.room.lux)} lux`} onChange={(power) => onBoard({ ...board, room: { ...board.room, lux: Math.min(ROOM_RANGE.lux[1], Math.round(10 ** power)) } })} />
        <Slider label="Temperature" value={board.room.celsius} min={ROOM_RANGE.celsius[0]} max={ROOM_RANGE.celsius[1]} step={1} text={`${board.room.celsius} °C`} onChange={(celsius) => onBoard({ ...board, room: { ...board.room, celsius } })} />
      </fieldset>
    </section>
  );
}
