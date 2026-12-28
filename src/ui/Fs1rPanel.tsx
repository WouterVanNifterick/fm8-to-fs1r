// FM8 to FS1R, by Wouter van Nifterick
import type { ReactNode } from "react";

import type { PartView } from "../core/view";

import { colourOf } from "./colours";

const [WIDE, HIGH, GAP_X, GAP_Y] = [56, 38, 12, 24];

/** Where each operator of an algorithm stands: carriers in the bottom row, over each what modulates it. */
function placesOf({ outputs }: PartView): { x: number; y: number }[] {
  const over = outputs.map((_, op) => outputs.flatMap((to, from) => (to.includes(op) ? [from] : [])));
  const depth = (op: number): number => Math.max(0, ...outputs[op]!.map((to) => 1 + depth(to)));
  const places: { x: number; y: number }[] = [];
  let next = 0;
  const place = (op: number): number => {
    if (places[op]) return places[op].x;
    // What modulates several stands over the first.
    const above = over[op]!.filter((from) => !places[from]).map(place);
    const x = above.length > 0 ? above.reduce((sum, one) => sum + one, 0) / above.length : next++;
    places[op] = { x, y: depth(op) };
    return x;
  };
  outputs.forEach((to, op) => { if (to.length === 0) place(op); });
  // Two of a row that came to stand on one place move apart.
  for (let row = 0; row < 8; row++) {
    const own = places.filter(({ y }) => y === row).sort((a, b) => a.x - b.x);
    own.forEach((one, i) => { if (i > 0) one.x = Math.max(one.x, own[i - 1]!.x + 1); });
  }
  return places;
}

/** How far a bar is up for a level in dB. */
const barOf = (db: number): number => 99 * Math.max(0, Math.min(1, 1 + db / 60));

/** `live` has the operators' levels as they sound, eight voiced and eight unvoiced ones, in dB. `plays` has the letter of FM8's operator each of the eight plays. */
export function Algorithm({ part, plays, live }: { part: PartView; plays: readonly (string | null)[]; live: ArrayLike<number> | null }): ReactNode {
  const places = placesOf(part);
  const deepest = Math.max(...places.map(({ y }) => y));
  const columns = Math.max(...places.map(({ x }) => x)) + 1;
  const [width, height] = [columns * (WIDE + GAP_X) + 8, (deepest + 1) * (HIGH + GAP_Y) + 8];
  const at = (op: number): [number, number] => [10 + places[op]!.x * (WIDE + GAP_X), 14 + (deepest - places[op]!.y) * (HIGH + GAP_Y)];
  const carriers = part.outputs.flatMap((to, op) => (to.length === 0 ? [op] : []));
  const ends = carriers.map((op) => at(op)[0] + WIDE / 2);
  const floor = height - 8;
  return (
    <svg className="algorithm" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`FS1R algorithm ${part.algorithm}`}>
      {part.outputs.flatMap((to, from) => to.map((op) => {
        const [[x1, y1], [x2, y2]] = [at(from), at(op)];
        const bend = y2 - 8;
        return <path key={`${from}-${op}`} className="wire" d={`M${x1 + WIDE / 2} ${y1 + HIGH}V${bend}H${x2 + WIDE / 2}V${y2}`} />;
      }))}
      {carriers.map((op) => <path key={op} className="wire" d={`M${at(op)[0] + WIDE / 2} ${at(op)[1] + HIGH}V${floor}`} />)}
      <path className="wire" d={`M${Math.min(...ends)} ${floor}H${Math.max(...ends)}`} />
      {part.feedback && (() => {
        const [[x1, y1], [x2, y2]] = [at(part.feedback.src), at(part.feedback.dst)];
        return <path className="wire back" d={`M${x1 + WIDE / 2} ${y1 + HIGH + 5}H${x1 + WIDE + 5}V${y2 - 6}H${x2 + WIDE / 2}V${y2}`} />;
      })()}
      {part.operators.map((operator, op) => {
        const [x, y] = at(op);
        const used = operator.level > 0 || operator.noise > 0;
        const [level, noise] = live ? [barOf(live[op]!), barOf(live[8 + op]!)] : [operator.level, operator.noise];
        return (
          <g key={op} className={used ? "op on" : "op"} transform={`translate(${x} ${y})`} style={{ "--op": colourOf(plays[op]) } as React.CSSProperties}>
            <rect width={WIDE} height={HIGH} rx={5} />
            <text x={17} y={used && plays[op] ? 20 : 25}>{used && plays[op] ? plays[op] : op + 1}</text>
            {used && plays[op] && <text className="number" x={17} y={33}>{op + 1}</text>}
            <rect className="well" x={33} y={6} width={6} height={HIGH - 12} rx={1.5} />
            <rect className="level" x={33} y={6 + (HIGH - 12) * (1 - level / 99)} width={6} height={(HIGH - 12) * (level / 99)} rx={1.5} />
            <rect className="well" x={43} y={6} width={6} height={HIGH - 12} rx={1.5} />
            <rect className="level noise" x={43} y={6 + (HIGH - 12) * (1 - noise / 99)} width={6} height={(HIGH - 12) * (noise / 99)} rx={1.5} />
          </g>
        );
      })}
    </svg>
  );
}
