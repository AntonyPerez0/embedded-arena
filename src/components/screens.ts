// The pictures on the screens of the scope and the logic analyzer. The panel shows them, and the instruments in the 3D view do too.
import { COLUMNS, DIVISIONS, type ScopeFrame } from "../instruments/scope.ts";
import type { LogicFrame } from "../instruments/logic.ts";

/** What the screen adds to the measurement: volts for each division, and how many divisions each trace is moved up. */
export type ScopeView = {
  volts: [number, number];
  shift: [number, number];
  level: number;
  source: 1 | 2;
  /** Two times and two voltages, as divisions from the middle, or null when the cursors are off. */
  cursors: { times: [number, number]; levels: [number, number] } | null;
};
export const ROWS = 8;
export const TRACE = ["#ffd84d", "#4fd8ff"];
const INK = "#dfe8e4";
const FONT = '"JetBrains Mono Variable", monospace';

export function drawScope(canvas: HTMLCanvasElement, frame: ScopeFrame | null, view: ScopeView): void {
  const g = canvas.getContext("2d")!;
  const { width, height } = canvas;
  const [dx, dy] = [width / DIVISIONS, height / ROWS];
  g.fillStyle = "#05090b";
  g.fillRect(0, 0, width, height);
  // Wide enough to be seen on the instrument in the 3D view too, where the screen is small.
  g.lineWidth = 2;
  for (let i = 0; i <= DIVISIONS; i++) {
    g.strokeStyle = i === DIVISIONS / 2 ? "#93a8b0" : "#54666e";
    g.strokeRect(Math.round(i * dx), -1, 0, height + 2);
  }
  for (let i = 0; i <= ROWS; i++) {
    g.strokeStyle = i === ROWS / 2 ? "#93a8b0" : "#54666e";
    g.strokeRect(-1, Math.round(i * dy), width + 2, 0);
  }
  const y = (channel: number, volts: number) => height / 2 - (volts / view.volts[channel] + view.shift[channel]) * dy;
  frame?.channels.forEach((columns, channel) => {
    if (!columns) return;
    g.fillStyle = TRACE[channel];
    const wide = width / COLUMNS;
    for (let i = 0; i < COLUMNS; i++) {
      const [low, high] = [columns[2 * i], columns[2 * i + 1]];
      if (low > high) continue;
      const top = y(channel, high);
      g.fillRect(i * wide, top - 1, Math.max(1.5, wide), Math.max(2, y(channel, low) - top + 2));
    }
    // A small arrow at the edge marks 0 V.
    const zero = y(channel, 0);
    g.beginPath();
    g.moveTo(0, zero - 6);
    g.lineTo(9, zero);
    g.lineTo(0, zero + 6);
    g.fill();
  });
  const trigger = y(view.source - 1, view.level);
  g.fillStyle = TRACE[view.source - 1];
  g.beginPath();
  g.moveTo(width, trigger - 6);
  g.lineTo(width - 9, trigger);
  g.lineTo(width, trigger + 6);
  g.fill();
  if (view.cursors) {
    g.strokeStyle = INK;
    g.setLineDash([5, 5]);
    for (const time of view.cursors.times) g.strokeRect(width / 2 + time * dx, -1, 0, height + 2);
    for (const level of view.cursors.levels) g.strokeRect(-1, height / 2 - level * dy, width + 2, 0);
    g.setLineDash([]);
  }
  g.font = `600 13px ${FONT}`;
  g.fillStyle = INK;
  g.textAlign = "right";
  g.fillText(!frame ? "" : frame.stopped ? "stopped" : frame.triggered ? "triggered" : "no trigger", width - 14, 18);
}

/** One row for each channel, and the decoded bytes in a row below them. */
export function drawLogic(canvas: HTMLCanvasElement, frame: LogicFrame | null, names: string[]): void {
  const g = canvas.getContext("2d")!;
  const { width, height } = canvas;
  const left = 34;
  const rows = 9;
  const tall = height / rows;
  const x = (time: number) => left + (time / frame!.seconds) * (width - left);
  g.fillStyle = "#05090b";
  g.fillRect(0, 0, width, height);
  g.font = `600 12px ${FONT}`;
  g.textBaseline = "middle";
  for (let i = 1; i < 10; i++) {
    g.fillStyle = "#1a2429";
    g.fillRect(left + (i / 10) * (width - left), 0, 1, height);
  }
  for (let i = 0; i < 8; i++) {
    const [top, bottom] = [i * tall + tall * 0.2, (i + 1) * tall - tall * 0.15];
    const line = frame?.lines[i];
    g.fillStyle = line ? INK : "#6d7d84";
    g.fillText(names[i], 6, (top + bottom) / 2);
    g.strokeStyle = line ? "#66e39a" : "#26343a";
    g.lineWidth = 1.5;
    g.beginPath();
    let level = line?.start ?? false;
    g.moveTo(left, level ? top : bottom);
    for (const edge of line?.edges ?? []) {
      g.lineTo(x(edge), level ? top : bottom);
      level = !level;
      g.lineTo(x(edge), level ? top : bottom);
    }
    g.lineTo(width, level ? top : bottom);
    g.stroke();
  }
  for (const { from, to, text } of frame?.decoded ?? []) {
    const [a, b] = [x(from), x(to)];
    g.fillStyle = "#23465c";
    g.fillRect(a, 8 * tall + 3, Math.max(2, b - a - 1), tall - 6);
    if (b - a < 30) continue;
    g.save();
    g.beginPath();
    g.rect(a, 8 * tall, b - a - 3, tall);
    g.clip();
    g.fillStyle = "#e8f6ff";
    g.fillText(text, a + 4, 8.5 * tall);
    g.restore();
  }
}
