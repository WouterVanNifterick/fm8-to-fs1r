// FM8 to FS1R, by Wouter van Nifterick
/**
 * How long one frame of a sequence lasts, as the engine's FS1R machine steps it.
 *
 * At a key-on the firmware sets a CMT1 period from the sequence's Speed Adjust byte and the
 * performance's play ratio: `counts = VELW[adjust] * 84000 / ratio + 2884`, the ratio in tenths of a
 * percent (1000 is 100.0 %; under 100 the word is a MIDI clock division instead), and the timer
 * runs at the CPU clock over 32, 28 MHz over 32 (
 * `fseqStart`, `fs1r.h` `kCpuHz`; the handbook's `deep/fseq.md` gives the same formula). The table
 * is the firmware's (`fseqSpeedLut.ts`). Speed Adjust 64 at 100 % is 7.90 ms a frame: 128
 * frames last 1.01 s, 512 last 4.05 s; the slowest, byte 0, is 27.8 ms a frame.
 *
 * `fseqSpeedFromLut` is the firmware's count for the same inputs; this module turns it into time.
 */

import { FSEQ_SPEED_LUT, fseqSpeedFromLut } from "./fseqSpeedLut";

/** The CPU clock, and the timer's division of it. */
export const FS1R_CPU_HZ = 28_000_000;
export const FSEQ_TIMER_DIVISOR = 32;

/** Ratios under this are MIDI clock divisions, not a tempo; the clamp above is the firmware's. */
const RATIO_MIN = 100;
const RATIO_MAX = 5000;

/** Milliseconds a frame lasts at `speedAdjust` 0..127 and a play ratio in tenths of a percent. */
export function fseqFramePeriodMs(speedAdjust: number, ratio = 1000): number {
  const r = Math.max(RATIO_MIN, Math.min(RATIO_MAX, ratio | 0));
  const counts = fseqSpeedFromLut(speedAdjust & 0x7f, r);
  return (counts * FSEQ_TIMER_DIVISOR * 1000) / FS1R_CPU_HZ;
}

/** How long a sequence of `frameCount` frames plays through once. */
export function fseqDurationMs(frameCount: number, speedAdjust: number, ratio = 1000): number {
  return Math.max(0, frameCount | 0) * fseqFramePeriodMs(speedAdjust, ratio);
}

/**
 * The Speed Adjust whose frame period comes nearest to playing `frameCount` frames in `durationMs`.
 *
 * A scan of the 128 entries, as `speedAdjustForPeriod` in the speech path does; outside the table's
 * reach the nearest end is returned, so a sample longer than the slowest speed allows plays at that
 * speed and ends early.
 */
export function speedAdjustForDurationMs(durationMs: number, frameCount: number, ratio = 1000): number {
  const frames = Math.max(1, frameCount | 0);
  const target = durationMs / frames;
  let best = 0;
  let bestError = Number.POSITIVE_INFINITY;
  for (let adjust = 0; adjust < FSEQ_SPEED_LUT.length; adjust++) {
    const error = Math.abs(fseqFramePeriodMs(adjust, ratio) - target);
    if (error < bestError) {
      bestError = error;
      best = adjust;
    }
  }
  return best;
}

/** A Speed Adjust and a Performance Common Fseq Speed that together give a frame period. */
export interface FseqSpeed {
  readonly speedAdjust: number;
  /** Fseq Speed in tenths of a percent, 100..5000. */
  readonly ratio: number;
  readonly periodMs: number;
  /** Whether the period is within 0.1 % of the one asked for; false past either end of the range. */
  readonly exact: boolean;
}

/** The longest frame: the table's largest entry at the 10 % ratio, held at the 16-bit count limit. */
export const FSEQ_LONGEST_FRAME_MS = fseqFramePeriodMs(0, RATIO_MIN);
/** The shortest frame: the table's zero entry, the constant alone, at any ratio. */
export const FSEQ_SHORTEST_FRAME_MS = fseqFramePeriodMs(127, RATIO_MAX);

/**
 * The Speed Adjust and Fseq Speed whose frame period comes nearest to `periodMs`.
 *
 * The ratio divides the table's share of the count and not the constant (`fseqFramePeriodMs`), so
 * every adjust is solved for its own nearest ratio, both neighbours of the exact one tried. Among
 * results within 0.02 % of the best (a 125 BPM tempo within 0.03 BPM), the ratio nearest 100 % wins:
 * a sequence that needs no ratio leaves the performance at its default, and one that does gets the
 * least unusual Fseq Speed rather than a 17 % that is a hair closer. Outside 3.3 to 74.9 ms the nearest end is
 * returned with `exact` false.
 */
export function fseqSpeedForPeriodMs(periodMs: number): FseqSpeed {
  const countMs = (FSEQ_TIMER_DIVISOR * 1000) / FS1R_CPU_HZ;
  const target = periodMs / countMs;
  const found: { speedAdjust: number; ratio: number; periodMs: number; error: number }[] = [];
  for (let adjust = 0; adjust < FSEQ_SPEED_LUT.length; adjust++) {
    const share = (FSEQ_SPEED_LUT[adjust]! * 84) & 0xffff;
    const exact = target > 2884 && share > 0 ? (share * 1000) / (target - 2884) : 1000;
    const tried = new Set([Math.floor(exact), Math.ceil(exact), 1000].map((r) => Math.max(RATIO_MIN, Math.min(RATIO_MAX, r))));
    for (const ratio of tried) {
      const ms = fseqFramePeriodMs(adjust, ratio);
      found.push({ speedAdjust: adjust, ratio, periodMs: ms, error: Math.abs(ms - periodMs) });
    }
  }
  const best = Math.min(...found.map((f) => f.error));
  const pick = found
    .filter((f) => f.error <= best + Math.max(countMs / 2, periodMs * 0.0002))
    .sort((a, b) => Math.abs(a.ratio - 1000) - Math.abs(b.ratio - 1000) || a.error - b.error)[0]!;
  return {
    speedAdjust: pick.speedAdjust,
    ratio: pick.ratio,
    periodMs: pick.periodMs,
    exact: pick.error <= Math.max(periodMs * 0.001, countMs),
  };
}
