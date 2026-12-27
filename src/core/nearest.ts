// FM8 to FS1R, by Wouter van Nifterick
/**
 * The version of a conversion that comes nearest to FM8. Some of the converter's choices are only settled by ear: which
 * parts get the FS1R's one formant sequence, whether a repeated stretch keeps its power or its loudness, and whether a
 * sound gives something up at rest for what a controller opens. Each version is played on the FS1R engine beside FM8's
 * laws (`judge/fm8Player.ts`), and `judge/distance.ts` says how far each is off.
 */

import { convertFm8, type Fm8Conversion, type Fm8ConvertOptions } from "../converter/fm8/convert";
import { FM8_CONTROLLERS_AT_REST, type Fm8Controllers } from "../converter/fm8/fm8Lfo";
import type { Fm8Preset } from "../converter/fm8/model";
import { bandsOf, distanceDb } from "../converter/judge/distance";
import { playFm8 } from "../converter/judge/fm8Player";
import { RATE, type Fs1r } from "../engine/fs1r";

export type Converted = Extract<Fm8Conversion, { ok: true }>;

/** The notes a preset is measured on, how much each counts, and for how long they are held. */
const NOTES = [[60, 100, 1], [60, 64, 1], [60, 32, 0.3], [48, 64, 1], [72, 64, 1]] as const;
const SECONDS = 2.4;
const SAMPLES = Math.round(SECONDS * RATE);
/** The note comes this long after the performance; the FS1R's answer to it is heard a millisecond later. */
const STARTS = 512;
const HEARD = STARTS + 60;
/** A version that is not nearer by this leaves the converter's own. */
const NEARER_DB = 0.15;
const SEQUENCES: readonly (readonly [string, Fm8ConvertOptions])[] = [
  ["its own", {}],
  ["sequence on the parts as they are", { sequence: "apart" }],
  ["sequence on the second part", { sequence: "second" }],
  ["no sequence", { sequence: false }],
];
/** What is then tried on the nearest of those, one after the other, where the preset has a use for it. */
const THEN = [
  { way: "what repeats held by its power", by: { repeatsHeld: "power" }, when: "repeats" },
  { way: "with the algorithms of the sound at rest", by: { placesToOpen: false }, when: "placesToOpen" },
  { way: "levels that leave the filter's controller alone", by: { levelsBehind: false }, when: "levelsBehind" },
] as const;
const CONTROLLERS: Partial<Record<keyof Fm8Controllers, readonly number[]>> = { modwheel: [0xb0, 1, 127], aftertouch: [0xd0, 127], breath: [0xb0, 2, 127], controller1: [0xb0, 4, 127] };
/** A controller that does less than this to the note is not heard. */
const CONTROLLER_HEARD_DB = 1;
const REST_COUNTS = 2;

export const hasVersions = (report: Converted["report"]): boolean => report.sequence !== undefined || THEN.some(({ when }) => report[when]);

export interface Nearest {
  converted: Converted;
  way: string;
  /** dB from FM8 by version. */
  measured: Record<string, number>;
}

export function nearest(engine: Fs1r, preset: Fm8Preset, options: Fm8ConvertOptions, first: Converted, say: (part: number) => void): Nearest {
  const should = NOTES.map(([pitch, velocity]) => bandsOf(playFm8(preset, { pitch, velocity, seconds: SECONDS, seed: 1 })));
  const [pitch, velocity] = NOTES[0];
  const moved = (first.report.placesToOpen || first.report.levelsBehind ? (Object.keys(CONTROLLERS) as (keyof Fm8Controllers)[]) : [])
    .map((name) => ({ name, bands: bandsOf(playFm8(preset, { pitch, velocity, seconds: SECONDS, seed: 1, controllers: { ...FM8_CONTROLLERS_AT_REST, [name]: 1 } })) }))
    .filter(({ bands }) => distanceDb([should[0]!, should[0]!], [should[0]!, bands]) > CONTROLLER_HEARD_DB);
  const play = (fs1: Uint8Array, key: number, struck: number, before?: readonly number[]): Float64Array[] => {
    const events = [...(before ? [{ at: STARTS - 128, bytes: before }] : []), { at: STARTS, bytes: [0x90, key, struck] }];
    const { left, right } = engine.play({ fs1, events, samples: HEARD + SAMPLES, effects: false });
    return bandsOf({ left: left.subarray(HEARD), right: right.subarray(HEARD) });
  };
  const versions = first.report.sequence ? SEQUENCES : SEQUENCES.slice(0, 1);
  const then = THEN.filter(({ when }) => first.report[when]);
  const seen: Uint8Array[] = [];
  const measured: Record<string, number> = {};
  let best: { converted: Converted; way: string; off: number; by: Fm8ConvertOptions } = { converted: first, way: "its own", off: Infinity, by: {} };
  let tried = 0;
  const attempt = (way: string, by: Fm8ConvertOptions): void => {
    say(tried++ / (versions.length + then.length));
    const converted = way === "its own" ? first : convertFm8(preset, { ...options, ...by });
    if (!converted.ok || seen.some((bytes) => sameBytes(bytes, converted.fs1))) return;
    seen.push(converted.fs1);
    const is = NOTES.map(([key, struck]) => play(converted.fs1, key, struck));
    let off = distanceDb(should, is, NOTES.map(([, , counts]) => counts));
    if (moved.length > 0) {
      const tops = moved.reduce((sum, { name, bands }) => sum + distanceDb([should[0]!, bands], [is[0]!, play(converted.fs1, pitch, velocity, CONTROLLERS[name])]) / moved.length, 0);
      off = (REST_COUNTS * off + tops) / (REST_COUNTS + 1);
    }
    if (!Number.isFinite(off)) return;
    measured[way] = Math.round(100 * off) / 100;
    if (off < best.off - NEARER_DB) best = { converted, way, off, by };
  };
  for (const [way, by] of versions) attempt(way, by);
  for (const { way, by } of then) attempt(best.way === "its own" ? way : `${best.way}, ${way}`, { ...best.by, ...by });
  return { converted: best.converted, way: best.way, measured };
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);
