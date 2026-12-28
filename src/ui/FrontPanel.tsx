// FM8 to FS1R, by Wouter van Nifterick
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import type { PartView } from "../core/view";
import { KNOBS, type Knob } from "../engine/knobs";

import front from "./fs1r-front.svg";

/** The drawing is 1860 by 242.5; a button's place is its middle. */
const [WIDE, HIGH] = [1860, 242.5];

export interface FrontPanelProps {
  name: string;
  /** What the display says in the place of the part while there is none. */
  waits: string;
  /** Its place in the list, from 1. */
  number: number;
  part: PartView | null;
  /** From 0. */
  partAt: number;
  lit: { play: boolean; search: boolean; perform: boolean; effect: boolean; voice: boolean };
  onPlay: (() => void) | null;
  onSearch: (() => void) | null;
  onSend: (() => void) | null;
  onPart: ((by: number) => void) | null;
  onValue: (by: number) => void;
  /** 0 to 127, 64 in the middle. */
  knobs: Readonly<Record<Knob, number>>;
  onTurn: (knob: Knob, value: number) => void;
}

/** The FS1R's front, showing the patch. Its buttons do what they say, as far as the page can. */
export function FrontPanel({ name, waits, number, part, partAt, lit, onPlay, onSearch, onSend, onPart, onValue, knobs, onTurn }: FrontPanelProps): ReactNode {
  return (
    <section className="front" aria-label="FS1R">
      <img src={front} width={WIDE} height={HIGH} alt="" draggable={false} />
      <svg viewBox={`0 0 ${WIDE} ${HIGH}`} aria-hidden="true">
        <rect className="glass" x={43} y={49} width={476} height={145} rx={5} />
        <Display {...{ name, waits, number, part, partAt }} />
        {([["play", 0, 0], ["search", 0, 2], ["perform", 1, 0], ["effect", 1, 1], ["voice", 1, 2]] as const).filter(([which]) => lit[which]).map(([which, column, row]) => (
          <circle key={which} className={which === "search" ? "led busy" : "led"} cx={623 + 51.35 * column} cy={79.75 + 56.75 * row} r={11.5} />
        ))}
      </svg>
      {(Object.keys(KNOBS) as Knob[]).map((knob, i) => <Turn key={knob} x={1085.3 + 159.95 * i} name={knob} value={knobs[knob]} idle={!part || !reaches(part, knob)} onTurn={(value) => onTurn(knob, value)} />)}
      <Press at={[623, 79.75]} name={lit.play ? "Stop" : "Play"} onPress={onPlay} />
      <Press at={[623, 193.2]} name="Search for a hardware FS1R" onPress={onSearch} />
      <Press at={[759.4, 136.5]} name="Send to the FS1R" onPress={onSend} />
      <Press at={[812.9, 79.5]} name="Previous part" onPress={onPart && (() => onPart(-1))} />
      <Press at={[867.3, 79.5]} name="Next part" onPress={onPart && (() => onPart(1))} />
      <Press at={[812.9, 193.3]} name="Previous patch" onPress={() => onValue(-1)} />
      <Press at={[867.3, 193.3]} name="Next patch" onPress={() => onValue(1)} />
    </section>
  );
}

const Press = ({ at: [x, y], name, onPress }: { at: readonly [number, number]; name: string; onPress: (() => void) | null }): ReactNode => (
  <button type="button" disabled={!onPress} aria-label={name} title={name} style={{ left: `${(100 * x) / WIDE}%`, top: `${(100 * y) / HIGH}%` }} onClick={() => onPress!()} />
);

/** Formant moves formant and noise operators, FM the levels of what modulates: not every part has them. */
const reaches = ({ operators, outputs }: PartView, knob: Knob): boolean =>
  knob === "Formant" ? operators.some(({ level, noise, form }) => noise > 0 || (form === 7 && level > 0)) : knob !== "FM" || operators.some(({ level }, i) => level > 0 && outputs[i]!.length > 0);

/** Drag up and down, or use the arrow keys; a double click puts it back in the middle. */
function Turn({ x, name, value, idle, onTurn }: { x: number; name: string; value: number; idle: boolean; onTurn: (value: number) => void }): ReactNode {
  const from = useRef<{ y: number; value: number } | null>(null);
  const to = (next: number): void => { const whole = Math.round(Math.max(0, Math.min(127, next))); if (whole !== value) onTurn(whole); };
  const move = ({ clientY }: PointerEvent): void => { if (from.current) to(from.current.value + (from.current.y - clientY) * 0.8); };
  const key = (event: KeyboardEvent): void => {
    const by = { ArrowUp: 2, ArrowRight: 2, ArrowDown: -2, ArrowLeft: -2, PageUp: 12, PageDown: -12 }[event.key];
    if (by === undefined && event.key !== "Home") return;
    event.preventDefault();
    to(by === undefined ? 64 : value + by);
  };
  return (
    <div
      className={idle ? "knob idle" : "knob"} role="slider" tabIndex={0} aria-label={name} aria-valuemin={0} aria-valuemax={127} aria-valuenow={value} title={idle ? `${name} does nothing on this part` : `${name}: drag up or down`}
      style={{ left: `${(100 * x) / WIDE}%`, top: `${(100 * 122.3) / HIGH}%` }} onKeyDown={key} onDoubleClick={() => to(64)}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); from.current = { y: event.clientY, value }; }} onPointerMove={move} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}
    >
      <i style={{ transform: `rotate(${((value - 64) / 64) * 150}deg)` }} />
    </div>
  );
}

/** Over the words printed under the glass: PART, MIDI, BANK/PGM, VOL, FLT, PAN, REV, VAR, INS and KEY. */
function Display({ name, waits, number, part, partAt }: Pick<FrontPanelProps, "name" | "waits" | "number" | "part" | "partAt">): ReactNode {
  const shows = part?.shows;
  return (
    <g className="ink">
      <text x={57} y={112} fontSize={50} {...(name.length > 14 ? { textLength: 448, lengthAdjust: "spacingAndGlyphs" as const } : {})}>{name.slice(0, 22)}</text>
      {shows ? (
        <>
          <text x={73} y={184} fontSize={36} textAnchor="middle">{partAt + 1}</text>
          <text x={138} y={184} fontSize={36} textAnchor="middle">{String(shows.channel < 16 ? shows.channel + 1 : 1).padStart(2, "0")}</text>
          <text x={216} y={184} fontSize={36} textAnchor="middle">{String(number).padStart(3, "0")}</text>
          <Bars x={274} value={shows.volume} />
          {shows.cutoff !== null && <Bars x={308} value={shows.cutoff} />}
          <path className="dial" d="M329 181a15 15 0 1 1 28 0" />
          <path className="dial" d="M343 178V161" transform={`rotate(${((shows.pan - 64) / 64) * 120} 343 176)`} />
          <Fan x={379} value={shows.reverb} />
          <Fan x={414} value={shows.variation} />
          <Fan x={448} value={shows.insertion ? 127 : 0} />
          <text x={483} y={184} fontSize={30} textAnchor="middle">{shows.shift > 0 ? `+${shows.shift}` : shows.shift}</text>
        </>
      ) : <text x={57} y={180} fontSize={36}>{waits}</text>}
    </g>
  );
}

const STEPS = [0, 1, 2, 3, 4, 5, 6, 7];
const Bars = ({ x, value }: { x: number; value: number }): ReactNode => STEPS.map((i) => <rect key={i} className={value > i * 16 ? "" : "off"} x={x - 10} y={180 - 4.6 * i} width={20} height={3} />);
const Fan = ({ x, value }: { x: number; value: number }): ReactNode => STEPS.map((i) => <rect key={i} className={value > i * 16 ? "" : "off"} x={x - 3 - 1.5 * i} y={180 - 4.6 * i} width={6 + 3 * i} height={3} />);
