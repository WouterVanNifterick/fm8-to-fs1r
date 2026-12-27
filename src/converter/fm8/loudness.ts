// FM8 to FS1R, by Wouter van Nifterick
/**
 * How loud a converted performance is, and the same performance louder or quieter (decision 20). FM8's
 * presets lie tens of dB apart, and an FS1R part at its own top is quiet: a set of them is brought to one loudness, the
 * one the famous sounds have.
 *
 * What a performance has for that: its parts' Volume, 40 log10(volume / 127) dB each, and its EQ, which can lift all
 * there is by some 13 dB (`liftFs1rEq`). An insertion that drives what comes in would sound another way with other
 * Volumes, so there the EQ alone does it.
 */

import { partIsOff, readFs1, writeFs1 } from "../fs1r/fs1v/fs1";
import { PERFORMANCE_FIELDS, readPerformanceField, writePerformanceField } from "../fs1r/fs1v/performance";

import { liftFs1rEq, type Fs1rEq, type Fs1rEqBand } from "./fs1rEq";

/** The median of the famous sounds, in LUFS. */
export const FAMOUS_LUFS = -23.25;
const VOLUME_MOST = 127;
const WINDOW_SECONDS = 0.4;

/** The K weighting of ITU-R BS.1770: a high shelf and a high pass. */
function kWeighted(x: ArrayLike<number>, rate: number): Float64Array {
  const stage = (input: ArrayLike<number>, b: readonly number[], a: readonly number[]): Float64Array => {
    const out = new Float64Array(input.length);
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    for (let i = 0; i < out.length; i++) {
      const y = (b[0]! * input[i]! + b[1]! * x1 + b[2]! * x2 - a[1]! * y1 - a[2]! * y2) / a[0]!;
      [x2, x1, y2, y1] = [x1, input[i]!, y1, y];
      out[i] = y;
    }
    return out;
  };
  const turn = (hz: number, q: number): { cos: number; alpha: number } => {
    const w = (2 * Math.PI * hz) / rate;
    return { cos: Math.cos(w), alpha: Math.sin(w) / (2 * q) };
  };
  const [shelf, pass] = [turn(1500, Math.SQRT1_2), turn(38, 0.5)];
  const up = 10 ** (4 / 40);
  const s = 2 * Math.sqrt(up) * shelf.alpha;
  const c = shelf.cos;
  const bright = stage(
    x,
    [up * (up + 1 + (up - 1) * c + s), -2 * up * (up - 1 + (up + 1) * c), up * (up + 1 + (up - 1) * c - s)],
    [up + 1 - (up - 1) * c + s, 2 * (up - 1 - (up + 1) * c), up + 1 - (up - 1) * c - s],
  );
  return stage(bright, [(1 + pass.cos) / 2, -(1 + pass.cos), (1 + pass.cos) / 2], [1 + pass.alpha, -2 * pass.cos, 1 - pass.alpha]);
}

/** The loudest 0.4 s of a sound, in LUFS. */
export function loudestLufs(left: ArrayLike<number>, right: ArrayLike<number>, rate: number): number {
  const [l, r] = [kWeighted(left, rate), kWeighted(right, rate)];
  const window = Math.round(WINDOW_SECONDS * rate);
  let [run, most] = [0, 0];
  for (let i = 0; i < l.length; i++) {
    run += l[i]! ** 2 + r[i]! ** 2;
    if (i >= window) run -= l[i - window]! ** 2 + r[i - window]! ** 2;
    most = Math.max(most, run);
  }
  return -0.691 + 10 * Math.log10(most / window + 1e-12);
}

const field = (id: string, part = -1) => PERFORMANCE_FIELDS.find((one) => one.id === id && one.part === part)!;
const PLACES = [["low", "Low"], ["mid", "Mid"], ["high", "High"]] as const;

/**
 * A `.fs1` louder by `db`, or as near that as Volume and EQ go, and by how much it is.
 * @param drives an insertion makes another sound of a louder part
 */
export function fs1rLouder(fs1: Uint8Array, db: number, drives = false): { fs1: Uint8Array; byDb: number } {
  // The fields are views into the bytes read, which stay the caller's.
  const patch = readFs1(Uint8Array.from(fs1)).patch;
  if (!patch) throw new Error("not a performance");
  const { performance } = patch;
  const read = (id: string, part = -1): number => readPerformanceField(performance, field(id, part));
  const write = (id: string, value: number, part = -1): void => writePerformanceField(performance, field(id, part), value);
  const parts = [0, 1, 2, 3].filter((part) => !partIsOff(performance, part) && read("GLOBAL_Volume", part) > 0);
  const room = drives ? 0 : 40 * Math.log10(VOLUME_MOST / Math.max(...parts.map((part) => read("GLOBAL_Volume", part))));
  let byDb = 0;
  if (db > room + 0.5) {
    const band = (name: string, shape: Fs1rEqBand["shape"]): Fs1rEqBand => ({ shape, gain: read(`EFFECT_EQ_${name}Gain`), freq: read(`EFFECT_EQ_${name}Freq`), q: read(`EFFECT_EQ_${name}Q`) });
    const eq: Fs1rEq = { low: band("Low", read("EFFECT_EQ_LowShape") === 1 ? "peak" : "shelf"), mid: band("Mid", "peak"), high: band("High", "shelf") };
    const lifted = liftFs1rEq(eq, db - room);
    byDb = lifted.liftDb;
    if (byDb > 0) {
      for (const [place, name] of PLACES) {
        write(`EFFECT_EQ_${name}Gain`, lifted.eq[place].gain);
        write(`EFFECT_EQ_${name}Freq`, lifted.eq[place].freq);
        write(`EFFECT_EQ_${name}Q`, lifted.eq[place].q);
      }
      write("EFFECT_EQ_LowShape", lifted.eq.low.shape === "peak" ? 1 : 0);
    }
  }
  // Down by Volume with a drive too: what is too loud is so behind it, and there is no other way down that is as plain.
  const rest = Math.min(db - byDb, room);
  if (!drives || db < 0) {
    // All by one factor, so that they keep their balance; the loudest says by how much.
    const loudest = Math.max(...parts.map((part) => read("GLOBAL_Volume", part)));
    const moved = Math.min(40 * Math.log10(VOLUME_MOST / loudest), rest);
    for (const part of parts) write("GLOBAL_Volume", Math.max(1, Math.round(read("GLOBAL_Volume", part) * 10 ** (moved / 40))), part);
    byDb += moved;
  }
  return { fs1: writeFs1(patch), byDb };
}
