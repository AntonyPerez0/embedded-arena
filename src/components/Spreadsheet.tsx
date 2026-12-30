import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowDownToLine } from "lucide-react";
import { CellError, cellName, columnName, meaning, readRange, shift, showValue } from "../office/formula.ts";
import { calculate, type Entries, type Sheet } from "../office/sheet.ts";

const MOVES: Record<string, [columns: number, rows: number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** After one of these a formula goes on with a cell, so a click on one writes its name. */
const WANTS_CELL = /[=(,;+\-*/^&<>:]\s*$/;

type Props = { name: string; entries: Entries; columns: number; rows: number; onChange: (entries: Entries) => void };

/** A small spreadsheet. All typing happens in the line above the cells, which also works on a phone. */
export function Spreadsheet({ name, entries, columns, rows, onChange }: Props) {
  const [at, setAt] = useState({ column: 1, row: 1 });
  /** What is being typed into the chosen cell, and not in the sheet yet. */
  const [draft, setDraft] = useState<string | null>(null);
  /** The cell where a click began to write a range into the formula, with the text on both sides of it. */
  const pointing = useRef<{ cell: string; before: string; after: string } | null>(null);
  const line = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLTableElement>(null);
  const { sheet, problems } = useMemo(() => calculate(name, entries), [name, entries]);

  const cell = cellName(at.column, at.row);
  const typed = entries[cell] ?? "";
  const value = sheet.cells.get(cell)?.value ?? null;
  const problem = draft === null ? problems[cell] ?? (value instanceof CellError ? `${value.code}: ${meaning(value.code)}.` : "") : "";

  const write = (cell: string, text: string) => {
    const { [cell]: _, ...others } = entries;
    onChange(text === "" ? others : { ...others, [cell]: text });
  };
  const keep = () => {
    if (draft !== null && draft !== typed) write(cell, draft);
    setDraft(null);
  };
  const go = (column: number, row: number, focus = true) => {
    const next = { column: Math.min(columns, Math.max(1, column)), row: Math.min(rows, Math.max(1, row)) };
    setAt(next);
    if (focus) grid.current?.querySelector<HTMLElement>(`[data-cell="${cellName(next.column, next.row)}"]`)?.focus();
  };
  const edit = (text: string) => {
    setDraft(text);
    line.current?.focus();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const move = MOVES[event.key];
    if (move) go(at.column + move[0], at.row + move[1]);
    else if (event.key === "Home") go(1, at.row);
    else if (event.key === "End") go(columns, at.row);
    else if (event.key === "Enter" || event.key === "F2") edit(typed);
    else if (event.key === "Delete" || event.key === "Backspace") write(cell, "");
    else if (event.key.length === 1 && event.key !== " ") edit(event.key);
    else return;
    event.preventDefault();
  };

  /** Writes the cell or the range that the pointer chose into the formula. */
  const point = (to: string) => {
    const { cell: from, before, after } = pointing.current!;
    const [a, b] = [readRange(from)!, readRange(to)!];
    const range = from === to ? from : `${cellName(Math.min(a.left, b.left), Math.min(a.top, b.top))}:${cellName(Math.max(a.left, b.left), Math.max(a.top, b.top))}`;
    setDraft(before + range + after);
    requestAnimationFrame(() => line.current?.setSelectionRange(before.length + range.length, before.length + range.length));
  };
  const onPointerDown = (event: PointerEvent, column: number, row: number) => {
    const caret = line.current?.selectionStart ?? 0;
    if (draft?.startsWith("=") && WANTS_CELL.test(draft.slice(0, caret))) {
      event.preventDefault();
      pointing.current = { cell: cellName(column, row), before: draft.slice(0, caret), after: draft.slice(line.current?.selectionEnd ?? caret) };
      point(cellName(column, row));
      return;
    }
    keep();
    go(column, row, false);
  };
  useEffect(() => {
    const stop = () => (pointing.current = null);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  return (
    <div className="sheet">
      <form
        className="sheet-line"
        onSubmit={(event) => {
          event.preventDefault();
          keep();
          go(at.column, at.row + 1);
        }}
      >
        <output className="sheet-at" aria-label="Chosen cell">{cell}</output>
        <input
          ref={line}
          type="text"
          value={draft ?? typed}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setDraft(null);
            go(at.column, at.row);
          }}
          onBlur={keep}
          aria-label={`Content of ${cell}`}
          aria-describedby="sheet-problem"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        <button className="btn btn-sm" type="button" disabled={at.row === rows} onClick={() => {
          write(cellName(at.column, at.row + 1), typed.startsWith("=") ? `=${shift(typed.slice(1), 0, 1)}` : typed);
          go(at.column, at.row + 1, false);
        }}>
          <ArrowDownToLine className="icon" aria-hidden="true" /> Fill down
        </button>
      </form>
      <p id="sheet-problem" className="sheet-problem" role="status">{problem}</p>
      <div className="sheet-scroll">
        <table ref={grid} role="grid" aria-label="Spreadsheet" onKeyDown={onKey}>
          <thead>
            <tr>
              <td />
              {Array.from({ length: columns }, (_, c) => <th key={c} scope="col" className={at.column === c + 1 ? "sheet-here" : undefined}>{columnName(c + 1)}</th>)}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => (
              <tr key={r}>
                <th scope="row" className={at.row === r + 1 ? "sheet-here" : undefined}>{r + 1}</th>
                {Array.from({ length: columns }, (_, c) => {
                  const own = cellName(c + 1, r + 1);
                  const chosen = own === cell;
                  return (
                    <td
                      key={c}
                      role="gridcell"
                      data-cell={own}
                      className={looks(sheet, own)}
                      aria-selected={chosen}
                      tabIndex={chosen ? 0 : -1}
                      onFocus={() => !chosen && go(c + 1, r + 1, false)}
                      onPointerDown={(event) => onPointerDown(event, c + 1, r + 1)}
                      onPointerEnter={() => pointing.current && point(own)}
                      onDoubleClick={() => edit(entries[own] ?? "")}
                    >
                      {chosen && draft !== null ? draft : showValue(sheet.cells.get(own)?.value ?? null)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Numbers stand on the right and text on the left, as in every spreadsheet. */
function looks({ cells }: Sheet, cell: string): string {
  const { value = null, formula } = cells.get(cell) ?? {};
  return [value instanceof CellError ? "sheet-error" : typeof value === "number" ? "sheet-number" : typeof value === "boolean" ? "sheet-truth" : "", formula === undefined ? "" : "sheet-formula"].filter(Boolean).join(" ");
}
