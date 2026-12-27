// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's Low Cut and High Cut on its echoes, on the FS1R's delays and Chorus.
 *
 * FM8 has both cuts, a pole each, in the loop of its Chorus/Delay, so the first echo has them once, the second twice
 *. The FS1R has nothing like it in its loops but High Damp, which takes 6 dB off 16 kHz at the most.
 * Behind the loop its blocks have an EQ with a shelf at either end, 12 dB down at the most, the same for every echo. So
 * the shelves are set to the cuts as often as the mean echo has had them, by the echoes' energy; what that leaves of the
 * level goes in the echo's own; and what each further pass loses to the cuts goes in the feedback.
 */

import { fm8DelayHighCutGain, fm8DelayLowCutGain } from "./fm8Effects";
import { fs1rEqBandDb } from "./fs1rEq";

/** Half octaves from 62.5 Hz to 16 kHz, and the share each has of the power of FM8's sounds as heard (A), the mean over 180 presets. */
const CENTRES = Array.from({ length: 17 }, (_, k) => 62.5 * 2 ** (k / 2));
const SHARE = [0.002, 0.001, 0.028, 0.012, 0.088, 0.062, 0.12, 0.12, 0.122, 0.099, 0.1, 0.069, 0.059, 0.038, 0.029, 0.041, 0.009];
/** For the shape a quiet band counts more than its power does. */
const WEIGHT = SHARE.map(Math.sqrt);
const WEIGHT_SUM = WEIGHT.reduce((a, b) => a + b, 0);
/** A band this far under the loudest is as good as gone, in dB. */
const GONE_DB = -30;
const PASSES = 40;
/** What High Damp 1 to 10 take off 8 kHz each pass, in dB. */
const DAMP_AT_8K = [1.3, 1.3, 1.2, 1.1, 1, 0.9, 0.7, 0.5, 0.3, 0];

/** The delays' and the Chorus's shelves: their steps, and how many steps under the one set the high one's corner stands. */
const LOW_STEPS = [4, 40] as const;
const HIGH_STEPS = [28, 58] as const;
const HIGH_UNDER = 2;
const FLAT = 64;
const LEAST = 52;

interface Shelf {
  freq: number;
  gain: number;
  db: number[];
}
function shelves(place: "low" | "high", [from, to]: readonly [number, number], under: number): Shelf[] {
  const out: Shelf[] = [];
  for (let freq = from; freq <= to; freq++) {
    for (let gain = LEAST; gain < FLAT; gain++) out.push({ freq, gain, db: CENTRES.map((hz) => fs1rEqBandDb(place, { shape: "shelf", gain, freq: freq - under, q: 7 }, hz)) });
  }
  return out;
}
let made: { low: Shelf[]; high: Shelf[] } | null = null;

export interface Fs1rEchoCuts {
  /** The two shelves' EQ Freq and EQ Gain, or null where one stays flat. */
  low: { freq: number; gain: number } | null;
  high: { freq: number; gain: number } | null;
  /** High Damp, 1..10. */
  damp: number;
  /** What the first echo's level and each pass's gain are to be times. */
  echo: number;
  pass: number;
  /** How far the first echo is off FM8's, in dB rms over the half octaves. */
  rmsDb: number;
}

const meanOf = (v: readonly number[]): number => v.reduce((sum, one, k) => sum + WEIGHT[k]! * one, 0) / WEIGHT_SUM;
/** How far `v` is from a straight line. */
const offOf = (v: readonly number[]): number => {
  const mean = meanOf(v);
  return Math.sqrt(v.reduce((sum, one, k) => sum + WEIGHT[k]! * (one - mean) ** 2, 0) / WEIGHT_SUM);
};
const powerOf = (db: readonly number[]): number => db.reduce((sum, one, k) => sum + SHARE[k]! * 10 ** (one / 10), 0);

/** FM8's cuts (its Low Cut and High Cut, 0..100) on echoes that come round at `feedback` a pass; null where they do nothing. */
export function fs1rEchoCuts(lowCut: number, highCut: number, feedback: number): Fs1rEchoCuts | null {
  const cuts = CENTRES.map((hz) => 20 * Math.log10(fm8DelayLowCutGain(lowCut, hz) * fm8DelayHighCutGain(highCut, hz)));
  if (offOf(cuts) < 0.25) return null;
  // The echoes' power pass by pass, and how often the mean one has been cut.
  let [all, often] = [0, 0];
  const first = powerOf(cuts);
  for (let n = 1; n <= PASSES; n++) {
    const power = Math.min(0.99, Math.abs(feedback)) ** (2 * (n - 1)) * powerOf(cuts.map((db) => n * db));
    all += power;
    often += n * power;
  }
  often /= all;
  const top = Math.max(...cuts) * often;
  const wanted = cuts.map((db) => Math.max(db * often, top + GONE_DB));
  made ??= { low: shelves("low", LOW_STEPS, 0), high: shelves("high", HIGH_STEPS, HIGH_UNDER) };
  const nearest = (against: readonly number[], among: readonly Shelf[]): Shelf | null => {
    let best: Shelf | null = null;
    let least = offOf(against) - 0.05;
    for (const one of among) {
      const off = offOf(against.map((v, k) => v - one.db[k]!));
      if (off < least) (least = off), (best = one);
    }
    return best;
  };
  const without = (one: Shelf | null): number[] => wanted.map((v, k) => v - (one?.db[k] ?? 0));
  let low: Shelf | null = null;
  let high: Shelf | null = null;
  for (let round = 0; round < 4; round++) {
    high = nearest(without(low), made.high);
    low = nearest(without(high), made.low);
  }
  const shape = CENTRES.map((_, k) => (low?.db[k] ?? 0) + (high?.db[k] ?? 0));
  const at8k = -20 * Math.log10(fm8DelayHighCutGain(highCut, 8000));
  const damp = 1 + DAMP_AT_8K.reduce((best, db, k) => (Math.abs(db - at8k) <= Math.abs(DAMP_AT_8K[best]! - at8k) - 1e-9 ? k : best), 0);
  const echo = Math.sqrt(first / powerOf(shape));
  const set = (one: Shelf | null): { freq: number; gain: number } | null => one && { freq: one.freq, gain: one.gain };
  return {
    low: set(low),
    high: set(high),
    damp,
    echo,
    // The passes after the first against all of them: the gain a pass whose echoes fall as fast.
    pass: feedback === 0 ? 1 : Math.min(1, Math.sqrt(1 - first / all) / Math.min(0.99, Math.abs(feedback))),
    rmsDb: offOf(CENTRES.map((_, k) => Math.max(cuts[k]!, Math.max(...cuts) + GONE_DB) - shape[k]!)),
  };
}
