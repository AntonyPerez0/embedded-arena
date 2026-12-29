// Everything on the bench as words and form controls: what the 3D view does with a pointer, this does from the keyboard.
import { useId, useState, type FormEvent } from "react";
import { BoardError, E12, LED_COLORS, WIRE_COLORS, addPart, addWire, describe, endHole, findHole, formatOhms, holesAt, isPlaced, remove, turnPart, type Board, type Hole, type LedColor, type Part, type Spec, type WireColor } from "../circuit/board.ts";
import type { Readings } from "../emulator/simulation.ts";

type Kind = "resistor" | "led" | "button" | "wire";
const KINDS: Record<Kind, string> = { resistor: "Resistor", led: "LED", button: "Button", wire: "Jumper wire" };
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/** How strongly an LED is lit, in words. */
export function brightness(amps: number): string {
  const mA = amps * 1000;
  if (mA < 0.01) return "Dark";
  const word = mA < 0.3 ? "faintly" : mA < 1.5 ? "dimly" : mA < 8 ? "clearly" : mA <= 20 ? "brightly" : "too brightly";
  return `Lit ${word}, ${mA < 10 ? mA.toFixed(1).replace("0.0", "under 0.1") : mA.toFixed(0)} mA`;
}

function where(part: Part): string {
  if (!isPlaced(part)) return "on the mat";
  if (part.kind === "led") return `long leg in ${part.at[0]}, short leg in ${part.at[1]}`;
  if (part.kind === "button") return `connects row ${part.at[0].slice(1)} with row ${part.at[2].slice(1)} while pressed`;
  return part.at.join(" to ");
}

type Props = {
  board: Board;
  readings: Readings;
  pressed: ReadonlySet<string>;
  selected: string | null;
  onBoard: (board: Board) => void;
  onPress: (id: string, down: boolean) => void;
  onSelect: (id: string | null) => void;
};

export function Connections({ board, readings, pressed, selected, onBoard, onPress, onSelect }: Props) {
  const [kind, setKind] = useState<Kind>("resistor");
  const [ohms, setOhms] = useState(330);
  const [led, setLed] = useState<LedColor>("red");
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

  const add = (event: FormEvent) => {
    event.preventDefault();
    const add = (): Board => {
      const second = kind === "button" || to.trim() === "" ? null : to;
      if (from.trim() === "" && second === null) return kind === "wire" ? addWire(board, wire) : addPart(board, spec());
      if (from.trim() === "" || (second === null && kind !== "button")) throw new BoardError("Fill in both holes, or leave both empty to put it on the mat.");
      const first = findHole(board, from);
      if (kind === "button") {
        const holes = holesAt({ kind }, first);
        if (!holes) throw new BoardError("The button's legs do not fit there. Put it across the trench, with its first leg in column e, such as e30.");
        return addPart(board, spec(), holes);
      }
      const holes: [Hole, Hole] = [first, findHole(board, second!)];
      return kind === "wire" ? addWire(board, wire, holes) : addPart(board, spec(), holes);
    };
    const spec = (): Spec => (kind === "resistor" ? { kind, ohms } : kind === "led" ? { kind, color: led } : { kind: "button" });
    if (attempt(add, `${KINDS[kind]} added.`)) {
      setFrom("");
      setTo("");
    }
  };

  const labels: Record<Kind, [string, string?]> = { resistor: ["From hole", "To hole"], led: ["Long leg in", "Short leg in"], button: ["First leg in"], wire: ["From hole", "To hole"] };
  const [first, second] = labels[kind];
  const parts = board.parts.filter((part) => part.kind !== "pico");
  const items = [...parts, ...board.wires];

  return (
    <section className="connections" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Parts and connections</h2>
      <form className="connect-form" onSubmit={add}>
        <label>Part
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {Object.entries(KINDS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        {kind === "resistor" && (
          <label>Value
            <select value={ohms} onChange={(e) => setOhms(Number(e.target.value))}>{E12.map((value) => <option key={value} value={value}>{formatOhms(value)}</option>)}</select>
          </label>
        )}
        {kind === "led" && (
          <label>Colour
            <select value={led} onChange={(e) => setLed(e.target.value as LedColor)}>{LED_COLORS.map((color) => <option key={color} value={color}>{capital(color)}</option>)}</select>
          </label>
        )}
        {kind === "wire" && (
          <label>Colour
            <select value={wire} onChange={(e) => setWire(e.target.value as WireColor)}>{WIRE_COLORS.map((color) => <option key={color} value={color}>{capital(color)}</option>)}</select>
          </label>
        )}
        <label>{first}<input value={from} onChange={(e) => setFrom(e.target.value)} placeholder={kind === "button" ? "e30" : kind === "wire" ? "GP15" : "e25"} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-describedby={`${id}-help`} /></label>
        {second && <label>{second}<input value={to} onChange={(e) => setTo(e.target.value)} placeholder={kind === "wire" ? "a25" : kind === "led" ? "e26" : "e29"} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-describedby={`${id}-help`} /></label>}
        <button className="btn btn-primary btn-sm">{from.trim() || to.trim() ? "Add" : "Put on the mat"}</button>
      </form>
      <p id={`${id}-help`} className="small muted">Holes are named a1 to j63, top+1 to bottom-50, or by a Pico pin, such as GP15 or GND. Leave the holes empty to put the part on the mat, then drag it.</p>
      {problem && <p className="bench-problem" role="alert">{problem}</p>}
      <p className="visually-hidden" role="status">{said}</p>
      {items.length > 0 && (
        <table className="parts-table">
          <caption className="visually-hidden">What is on the bench</caption>
          <thead><tr><th scope="col">Part</th><th scope="col">Where</th><th scope="col">Now</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
          <tbody>
            {items.map((item) => {
              const name = describe(item);
              const isWire = !("kind" in item);
              return (
                <tr key={item.id} className={item.id === selected ? "part-selected" : undefined}>
                  <th scope="row"><button className="linkish" aria-pressed={item.id === selected} onClick={() => onSelect(item.id === selected ? null : item.id)}>{capital(name)}</button></th>
                  <td>{isWire ? item.ends.map((end) => endHole(end) ?? "loose").join(" to ") : where(item)}</td>
                  <td>
                    {!isWire && item.kind === "led" && <span data-led={item.id}>{brightness(readings.leds[item.id] ?? 0)}</span>}
                    {!isWire && item.kind === "button" && (
                      <button className="btn btn-sm" aria-pressed={pressed.has(item.id)} onClick={() => onPress(item.id, !pressed.has(item.id))}>{pressed.has(item.id) ? "Release" : "Press"}</button>
                    )}
                  </td>
                  <td className="part-actions">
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
            const leds = board.parts.filter((part) => part.kind === "led").map((part) => `${capital(describe(part))}: ${brightness(readings.leds[part.id] ?? 0)}.`);
            // A changed ending makes a screen reader say the same reading again.
            setSaid((before) => [...leds, `Green LED on the Pico: ${brightness(readings.leds.pico ?? 0)}.`, ...readings.faults].join(" ") + (before.endsWith("\u00a0") ? "" : "\u00a0"));
          }}
        >
          Read out the LEDs
        </button>
      </div>
    </section>
  );
}
