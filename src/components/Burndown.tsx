import { useState } from "react";
import { DAYS } from "../content/sprint.ts";

const W = 360, H = 210;
const LEFT = 30, RIGHT = 12, TOP = 12, BOTTOM = 38;

/** The points that are left after each day, beside the line of a team that finishes the same amount every day. */
export function Burndown({ burndown, title }: { burndown: number[]; title: string }) {
  const [day, setDay] = useState<number | null>(null);
  const top = Math.max(1, ...burndown);
  const step = [1, 2, 5, 10, 20].find((step) => top / step <= 5) ?? 50;
  const ceiling = Math.ceil(top / step) * step;
  const x = (day: number) => LEFT + (day / DAYS) * (W - LEFT - RIGHT);
  const y = (points: number) => TOP + (1 - points / ceiling) * (H - TOP - BOTTOM);
  const even = (day: number) => burndown[0] * (1 - day / DAYS);
  const now = burndown.length - 1;
  const shown = day !== null && day <= now ? day : now;
  return (
    <figure className="burndown">
      <figcaption><b>{title}</b></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${burndown[0]} points at the start, ${burndown[now]} left after day ${now}. The table below has every day.`} onPointerLeave={() => setDay(null)}>
        {Array.from({ length: ceiling / step + 1 }, (_, i) => i * step).map((points) => (
          <g key={points}>
            <line className="burndown-grid" x1={LEFT} x2={W - RIGHT} y1={y(points)} y2={y(points)} />
            <text x={LEFT - 6} y={y(points) + 3.5} textAnchor="end">{points}</text>
          </g>
        ))}
        {Array.from({ length: DAYS + 1 }, (_, day) => <text key={day} x={x(day)} y={H - BOTTOM + 15} textAnchor="middle">{day}</text>)}
        <text x={(LEFT + W - RIGHT) / 2} y={H - 6} textAnchor="middle">Days worked</text>
        <line className="burndown-even" x1={x(0)} y1={y(burndown[0])} x2={x(DAYS)} y2={y(0)} />
        <line className="burndown-at" x1={x(shown)} x2={x(shown)} y1={TOP} y2={H - BOTTOM} />
        <polyline className="burndown-left" points={burndown.map((points, day) => `${x(day)},${y(points)}`).join(" ")} />
        <circle className="burndown-dot" cx={x(shown)} cy={y(burndown[shown])} r={4} />
        {burndown.map((_, day) => <rect key={day} x={x(day - 0.5)} y={0} width={x(1) - x(0)} height={H} fill="transparent" onPointerEnter={() => setDay(day)} />)}
      </svg>
      <p className="burndown-key">
        <span><i className="burndown-key-left" aria-hidden="true" />Points left</span>
        <span><i className="burndown-key-even" aria-hidden="true" />An even pace</span>
        <span className="muted">Day {shown}: {burndown[shown]} left, {even(shown).toFixed(1)} at an even pace</span>
      </p>
      <details>
        <summary>As a table</summary>
        <table>
          <thead><tr><th scope="col">Days worked</th><th scope="col">Points left</th><th scope="col">Even pace</th></tr></thead>
          <tbody>{burndown.map((points, day) => <tr key={day}><td>{day}</td><td>{points}</td><td>{even(day).toFixed(1)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
