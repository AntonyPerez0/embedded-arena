// Small form controls that the panels of the Bench share.
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { BoardError, describePoint, findPoint, moveLead, type Board, type Lead } from "../circuit/board.ts";

export function Select<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <label>{label}
      <select value={value} onChange={(e) => onChange(options.find(([option]) => String(option) === e.target.value)![0])}>
        {options.map(([option, name]) => <option key={option} value={option}>{name}</option>)}
      </select>
    </label>
  );
}

/** A slider with its value in words beside it. */
export function Slider({ label, value, min, max, step, text, onChange }: { label: string; value: number; min: number; max: number; step: number; text: string; onChange: (value: number) => void }) {
  return (
    <label className="slider">{label}
      <span className="row">
        <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={text} onChange={(e) => onChange(Number(e.target.value))} />
        <output>{text}</output>
      </span>
    </label>
  );
}

/** Where one lead of an instrument touches the circuit. */
export function LeadField({ board, lead, label, onBoard }: { board: Board; lead: Lead; label: string; onBoard: (board: Board) => void }) {
  const at = board.leads[lead];
  const name = at === undefined ? "" : describePoint(board, at);
  const [text, setText] = useState(name);
  const [problem, setProblem] = useState("");
  const id = useId();
  useEffect(() => {
    setText(name);
    setProblem("");
  }, [name]);
  const apply = (event?: FormEvent) => {
    event?.preventDefault();
    if (text.trim() === name) return;
    try {
      onBoard(moveLead(board, lead, text.trim() === "" ? null : findPoint(board, text)));
      setProblem("");
    } catch (error) {
      if (!(error instanceof BoardError)) throw error;
      setProblem(error.message);
    }
  };
  return (
    <form className="lead-field" onSubmit={apply}>
      <label htmlFor={id}>{label}</label>
      <input id={id} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => apply()} placeholder="nothing" autoComplete="off" autoCapitalize="off" spellCheck={false} aria-invalid={problem !== ""} aria-describedby={problem ? `${id}-problem` : undefined} />
      {problem && <p id={`${id}-problem`} className="bench-problem" role="alert">{problem}</p>}
    </form>
  );
}

export function Reading({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

/** A number with a unit and a prefix, to three digits: 0.0123 is "12.3 m". */
export function withUnit(value: number, unit: string): string {
  if (Math.abs(value) < 1e-10) return `0 ${unit}`;
  const [size, prefix] = ([[1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"]] as const).find(([size]) => Math.abs(value) >= size * 0.9995) ?? [1e-9, "n"];
  return `${Number((value / size).toPrecision(3))} ${prefix}${unit}`;
}
