// FM8 to FS1R, by Wouter van Nifterick
import type { ReactNode } from "react";

import type { Fm8View } from "../core/view";

import { colourOf } from "./colours";

const CELL = 44;
const NAMES = ["A", "B", "C", "D", "E", "F", "X", "Z"];

/** FM8's matrix: the operators down the diagonal; what one sends goes down or up its own column to the row of the one it bends, and to Out in the last row. */
export function Matrix({ view }: { view: Fm8View }): ReactNode {
  const size = CELL * 8;
  const middle = (i: number): number => CELL * (i + 0.5);
  return (
    <svg className="matrix" viewBox={`-1 -1 ${size + 36} ${size + CELL + 2}`} role="img" aria-label="FM8 matrix">
      {Array.from({ length: 9 }, (_, i) => (
        <path key={i} className="grid" d={`M0 ${CELL * i}H${size}M${CELL * i} 0V${size + CELL}`} />
      ))}
      <path className="grid" d={`M0 ${size + CELL}H${size}`} />
      {view.links.map(({ from, to, amount }) => {
        const [column, row] = [NAMES.indexOf(from), to === "Out" ? 8 : NAMES.indexOf(to)];
        const [x, y] = [middle(column), middle(row)];
        const strength = { opacity: 0.35 + 0.65 * (amount / 100), stroke: colourOf(from) };
        const d = to === "Out" ? `M${x} ${middle(column)}V${y}` : row === column ? "" : `M${x} ${middle(column)}V${y}H${middle(row)}`;
        return <path key={from + to} className={to === "Out" ? "wire out" : "wire"} d={d} style={strength} />;
      })}
      {view.links.map(({ from, to, amount }) => {
        const [column, row] = [NAMES.indexOf(from), to === "Out" ? 8 : NAMES.indexOf(to)];
        if (column === row) return null;
        return (
          <g key={from + to} className={to === "Out" ? "amount out" : "amount"} style={{ "--op": colourOf(from) } as React.CSSProperties} transform={`translate(${middle(column)} ${middle(row)})`}>
            <rect x={-14} y={-10} width={28} height={20} rx={3} />
            <text y={5}>{amount}</text>
          </g>
        );
      })}
      {view.operators.map(({ name, on, wave }, i) => {
        const own = view.links.find(({ from, to }) => from === name && to === name);
        return (
          <g key={name} className={on ? "op on" : "op"} style={{ "--op": colourOf(name) } as React.CSSProperties} transform={`translate(${CELL * i} ${CELL * i})`}>
            <rect x={3} y={3} width={CELL - 6} height={CELL - 6} rx={4} />
            <text x={wave ? 12 : CELL / 2} y={wave ? 18 : CELL / 2 + 6}>{name}</text>
            {wave && <path d={wave.map((y, k) => `${k === 0 ? "M" : "L"}${(8 + (28 * k) / wave.length).toFixed(1)} ${(30 - 6 * y).toFixed(1)}`).join("")} />}
            {own && <text className="own" x={CELL - 13} y={18}>{own.amount}</text>}
          </g>
        );
      })}
      <text className="caption" x={size + 6} y={size + CELL / 2 + 5}>Out</text>
    </svg>
  );
}
