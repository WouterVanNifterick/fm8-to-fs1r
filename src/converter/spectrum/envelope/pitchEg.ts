// FM8 to FS1R, by Wouter van Nifterick
/**
 * The voice's pitch envelope: what its bytes play, stepped as the firmware steps it, and the bytes for a pitch
 * track.
 *
 * The law is the code's (`setupPeg`, `pegTick`,
). Five levels, 0 to 100 with 50 for none, go through a table that is
 * a step a byte about its middle and steeper toward its ends, 128 units a step; Range 1, 2 and 3 take a quarter, an
 * eighth and a sixteenth of that. A quarter of the units is added to the note's pitch word, 1024 words an octave
 * (`refreshRegs`): a byte about the middle is 37.5, 9.4, 4.7 or 2.3
 * cents by Range, and the whole reach four octaves, one octave, 600 or 300 cents. Four times go through a table of
 * their own to units a control tick, a straight line in pitch at 56.3 cents a second for each, at every Range; a
 * time of 0 is at once. The envelope starts on the first level, goes to the second, third and fourth, and holds
 * there while the key is down; the key coming up sends it to the fifth by the fourth time.
 *
 * A ratio operator and a formant's grains take it; an unvoiced operator takes it only when its mode links it to the
 * note's pitch.
 *
 * Not in here: the envelope's own velocity sensitivity and Time Scaling, both left at 0, and the part's four
 * offsets to its first and last level and time.
 */

import { FS1R_PEGLVL, FS1R_PEGTIME } from "../../fs1r/data/egTables.generated";

import { TICK_HZ } from "./lfo";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Cents a pitch word: 1024 words an octave. */
export const WORD_CENTS = 1200 / 1024;
/** Cents a second for a rate of one unit a tick: a unit is a quarter of a word. */
export const RATE_CENTS_PER_SECOND = (WORD_CENTS / 4) * TICK_HZ;

export interface PitchEgBytes {
  /** Five levels 0 to 100, 50 for none: where it starts, the three it goes through with the key down, and where it goes when the key comes up. */
  levels: readonly [number, number, number, number, number];
  /** Four times 0 to 99: to the second, third and fourth level, and to the fifth after key off. 0 is at once. */
  times: readonly [number, number, number, number];
  /** 0 to 3: the whole reach four octaves, one octave, 600 or 300 cents. */
  range: number;
}

/** The envelope that does nothing. */
export const FLAT_PITCH_EG: PitchEgBytes = { levels: [50, 50, 50, 50, 50], times: [0, 0, 0, 0], range: 0 };

/** A level byte in the envelope's own units, a quarter of a pitch word each. */
export function pegLevelUnits(level: number, range: number): number {
  const w = (FS1R_PEGLVL[clamp(Math.round(level), 0, 100)]! - 128) << 7;
  const r = clamp(Math.round(range), 0, 3);
  return r ? w >> (r + 1) : w;
}

/** The cents a number of units moves the pitch by: whole words, rounded down as the firmware's shift does. */
export const pegUnitsCents = (units: number): number => (units >> 2) * WORD_CENTS;

/** A level byte in cents about the note. */
export const pegLevelCents = (level: number, range: number): number => pegUnitsCents(pegLevelUnits(level, range));

/** A time byte as units a tick; 255 is at once. */
export function pegRateUnits(time: number): number {
  const r = FS1R_PEGTIME[clamp(Math.round(time), 0, 99)]!;
  return r === 255 ? 255 : Math.min(254, (r * 129) >> 7);
}

/** A time byte as a slope in cents a second; infinite for at once. */
export const pegRateCents = (time: number): number => {
  const r = pegRateUnits(time);
  return r === 255 ? Infinity : r * RATE_CENTS_PER_SECOND;
};

/**
 * The envelope a control tick, in cents about the note, for `ticks` ticks from the one the note starts on. The key
 * comes up at `keyOffTick` where one is given. The first tick does not step it (`pegWait`).
 */
export function pitchEgCurve(eg: PitchEgBytes, ticks: number, keyOffTick = Infinity): Float64Array {
  const level = eg.levels.map((l) => pegLevelUnits(l, eg.range));
  const rate = [255, ...eg.times.map(pegRateUnits)];
  let stage: number;
  let cur: number;
  let target: number;
  let step: number;
  if (rate[1] === 255) {
    stage = 1;
    cur = level[1]!;
    target = level[2]!;
    step = rate[2]!;
  } else {
    stage = 0;
    cur = level[0]!;
    target = level[1]!;
    step = rate[1]!;
  }
  let wait = true;
  const out = new Float64Array(Math.max(0, ticks));
  for (let t = 0; t < out.length; t++) {
    if (t === keyOffTick) {
      stage = 4;
      target = level[4]!;
      step = rate[4]!;
    }
    if (wait) wait = false;
    else if (stage === 3 || stage === 5) {
      // Held: on the fourth level with the key down, or over.
    } else {
      if (step < 255) {
        if (cur < target) cur = Math.min(target, cur + step);
        else if (cur > target) cur = Math.max(target, cur - step);
      } else cur = target;
      if (cur === target) {
        stage += 1;
        if (stage < 5) {
          step = rate[Math.min(4, stage + 1)]!;
          target = level[Math.min(4, stage + 1)]!;
        }
      }
    }
    out[t] = pegUnitsCents(cur);
  }
  return out;
}

/** The envelope at `seconds` from the note's start, read off a stepped curve: the tick that time falls in. */
export const curveAt = (curve: Float64Array, seconds: number): number => curve[clamp(Math.floor(seconds * TICK_HZ), 0, curve.length - 1)] ?? 0;

/** The most a Range reaches either way, in cents. */
export const pegReachCents = (range: number): number => Math.min(pegLevelCents(100, range), -pegLevelCents(0, range));

export interface PitchPoint {
  /** Seconds from the note's start. */
  seconds: number;
  /** Cents about the pitch the note is played at. */
  cents: number;
  /** How much the point counts. */
  weight: number;
}

export interface PitchEgFit {
  bytes: PitchEgBytes;
  /** The weighted rms of every point about the fitted envelope, in cents, a point's distance held to the cap. */
  rmsCents: number;
  /** The same about no envelope at all. */
  flatRmsCents: number;
}

/** A point further than this from a curve counts as this far: a frame whose pitch was read wrong does not steer the fit. */
const CAP_CENTS = 200;

function errorOf(points: readonly PitchPoint[], curve: Float64Array | null, capCents: number): number {
  let sum = 0;
  let weight = 0;
  for (const p of points) {
    const e = Math.min(capCents, Math.abs(p.cents - (curve ? curveAt(curve, p.seconds) : 0)));
    sum += p.weight * e * e;
    weight += p.weight;
  }
  return weight > 0 ? Math.sqrt(sum / weight) : 0;
}

/**
 * The pitch envelope nearest a pitch track with the key down: its first four levels and first three times. The
 * fifth level is the fourth and the last time at once, so nothing moves when the key comes up, unless points after
 * `keyOffSeconds` say where the pitch goes then.
 *
 * A first shape comes from the track itself: the pitch of its first point, taken to be the pitch from the note's
 * start, the pitch it settles on, and two bends between them, tried over a grid of times, each a straight line
 * between the track's own values there. Its bytes are then moved one at a time, the stepped envelope held against
 * the points, until none gets closer.
 * @param capCents the most a point's distance counts: more than the default for a course that is known and not read
 */
export function fitPitchEg(points: readonly PitchPoint[], keyOffSeconds?: number, capCents = CAP_CENTS): PitchEgFit {
  const down = points.filter((p) => p.weight > 0 && Number.isFinite(p.cents) && (keyOffSeconds === undefined || p.seconds < keyOffSeconds)).sort((a, b) => a.seconds - b.seconds);
  const flat: PitchEgFit = { bytes: FLAT_PITCH_EG, rmsCents: errorOf(down, null, capCents), flatRmsCents: errorOf(down, null, capCents) };
  if (down.length < 4) return flat;
  const end = down[down.length - 1]!.seconds;
  const ticks = Math.ceil((end + 0.05) * TICK_HZ) + 2;

  // The smallest Range that holds the track, its outliers apart: the finer its steps.
  const sizes = down.map((p) => Math.abs(p.cents)).sort((a, b) => a - b);
  const extreme = sizes[Math.min(sizes.length - 1, Math.floor(0.98 * sizes.length))]!;
  let range = 3;
  while (range > 0 && pegReachCents(range) < extreme) range--;
  const levelFor = (cents: number) => {
    let best = 50;
    for (let level = 0; level <= 100; level++) if (Math.abs(pegLevelCents(level, range) - cents) < Math.abs(pegLevelCents(best, range) - cents)) best = level;
    return best;
  };
  const timeFor = (centsPerSecond: number) => {
    if (!(centsPerSecond < Infinity)) return 0;
    let best = 99;
    for (let time = 1; time <= 99; time++) if (Math.abs(pegRateCents(time) - centsPerSecond) < Math.abs(pegRateCents(best) - centsPerSecond)) best = time;
    return best;
  };

  // The track's own value about a time: the weighted median of the points within a window that widens with the time.
  const valueAt = (seconds: number) => {
    const half = Math.max(0.012, 0.15 * seconds);
    const near = down.filter((p) => Math.abs(p.seconds - seconds) <= half).sort((a, b) => a.cents - b.cents);
    if (near.length) {
      // The weighted median: a frame read wrong does not move it.
      const whole = near.reduce((s, p) => s + p.weight, 0);
      let run = 0;
      for (const p of near) {
        run += p.weight;
        if (run >= whole / 2) return p.cents;
      }
    }
    let nearest = down[0]!;
    for (const p of down) if (Math.abs(p.seconds - seconds) < Math.abs(nearest.seconds - seconds)) nearest = p;
    return nearest.cents;
  };
  const start = down[0]!.seconds;
  // Times a bend may stand at: closer together near the start, where a pitch moves fastest.
  const grid: number[] = [];
  for (let t = start + 0.01; t < end; t = start + (t - start) * 1.35 + 0.005) grid.push(t);
  grid.push(end);
  const values = grid.map(valueAt);
  const first = valueAt(start);
  /** The weighted error of straight lines from the first value at the note's start through the knots given, flat after the last. */
  const linesError = (knots: readonly number[]) => {
    let sum = 0;
    let weight = 0;
    let segment = 0;
    for (const p of down) {
      while (segment < knots.length && p.seconds > grid[knots[segment]!]!) segment++;
      let at: number;
      if (segment >= knots.length) at = values[knots[knots.length - 1]!]!;
      else {
        const t0 = segment === 0 ? 0 : grid[knots[segment - 1]!]!;
        const v0 = segment === 0 ? first : values[knots[segment - 1]!]!;
        const t1 = grid[knots[segment]!]!;
        const v1 = values[knots[segment]!]!;
        at = t1 > t0 ? v0 + ((v1 - v0) * (p.seconds - t0)) / (t1 - t0) : v1;
      }
      const e = Math.min(capCents, Math.abs(p.cents - at));
      sum += p.weight * e * e;
      weight += p.weight;
    }
    return weight > 0 ? sum / weight : 0;
  };
  let bestKnots: number[] = [grid.length - 1];
  let bestError = linesError(bestKnots);
  for (let a = 0; a < grid.length; a++) {
    for (let b = a; b < grid.length; b++) {
      for (let c = b; c < grid.length; c++) {
        const knots = a === b ? (b === c ? [c] : [a, c]) : b === c ? [a, c] : [a, b, c];
        const error = linesError(knots);
        if (error < bestError - 1e-9) {
          bestError = error;
          bestKnots = knots;
        }
      }
    }
  }
  // Three segments: a shape with fewer bends repeats its last level, which takes no time.
  const knots = [...bestKnots];
  while (knots.length < 3) knots.push(knots[knots.length - 1]!);
  const levels = [levelFor(first), ...knots.map((k) => levelFor(values[k]!))];
  const times = knots.map((k, i) => {
    const seconds = grid[k]! - (i === 0 ? 0 : grid[knots[i - 1]!]!);
    const cents = Math.abs(pegLevelCents(levels[i + 1]!, range) - pegLevelCents(levels[i]!, range));
    return seconds > 1e-6 && cents > 0 ? timeFor(cents / seconds) : 0;
  });

  let bytes: PitchEgBytes = { levels: [levels[0]!, levels[1]!, levels[2]!, levels[3]!, levels[3]!], times: [times[0]!, times[1]!, times[2]!, 0], range };
  let error = errorOf(down, pitchEgCurve(bytes, ticks), capCents);
  // One byte at a time, a few steps either way, as long as the stepped envelope comes closer.
  for (let sweep = 0; sweep < 6; sweep++) {
    let moved = false;
    for (let index = 0; index < 7; index++) {
      const isLevel = index < 4;
      const now = isLevel ? bytes.levels[index]! : bytes.times[index - 4]!;
      for (const delta of [-8, -4, -2, -1, 1, 2, 4, 8]) {
        const value = clamp(now + delta, 0, isLevel ? 100 : 99);
        if (value === now) continue;
        const nextLevels = [...bytes.levels] as [number, number, number, number, number];
        const nextTimes = [...bytes.times] as [number, number, number, number];
        if (isLevel) {
          nextLevels[index] = value;
          if (index === 3) nextLevels[4] = value;
        } else nextTimes[index - 4] = value;
        const candidate: PitchEgBytes = { levels: nextLevels, times: nextTimes, range };
        const candidateError = errorOf(down, pitchEgCurve(candidate, ticks), capCents);
        if (candidateError < error - 1e-6) {
          bytes = candidate;
          error = candidateError;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  // After the key comes up: where the pitch goes, where enough of it is heard to say.
  if (keyOffSeconds !== undefined) {
    const after = points.filter((p) => p.weight > 0 && Number.isFinite(p.cents) && p.seconds >= keyOffSeconds).sort((a, b) => a.seconds - b.seconds);
    if (after.length >= 4) {
      const last = after.slice(-Math.max(2, Math.floor(after.length / 3)));
      const to = last.reduce((s, p) => s + p.weight * p.cents, 0) / last.reduce((s, p) => s + p.weight, 0);
      const from = pegLevelCents(bytes.levels[3], range);
      const seconds = last[0]!.seconds - keyOffSeconds;
      const level = levelFor(to);
      const moved = Math.abs(pegLevelCents(level, range) - from);
      bytes = { ...bytes, levels: [bytes.levels[0], bytes.levels[1], bytes.levels[2], bytes.levels[3], level], times: [bytes.times[0], bytes.times[1], bytes.times[2], seconds > 1e-6 && moved > 0 ? timeFor(moved / seconds) : 0] };
    }
  }
  // Both distances over every point, those after the key came up too: whether the envelope is worth having is
  // asked of the whole note.
  const all = points.filter((p) => p.weight > 0 && Number.isFinite(p.cents));
  const last = all.reduce((latest, p) => Math.max(latest, p.seconds), 0);
  const whole = pitchEgCurve(bytes, Math.ceil((last + 0.05) * TICK_HZ) + 2, keyOffSeconds === undefined ? Infinity : Math.round(keyOffSeconds * TICK_HZ));
  return { bytes, rmsCents: errorOf(all, whole, capCents), flatRmsCents: errorOf(all, null, capCents) };
}
