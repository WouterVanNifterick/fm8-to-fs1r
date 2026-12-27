// FM8 to FS1R, by Wouter van Nifterick
/**
 * The operator envelope in closed form: its segments, and its level at any sample without stepping to it.
 *
 * `eg.ts` steps the envelope a sample at a time as the engine does. A fit asks for thousands of envelopes at a
 * few hundred instants each, so here each stage is one segment with a formula: a hold is flat, a fall is a
 * line in dB, a rise closes on 3.9 dB by a fixed fraction a sample. The stage ends are counted from the same
 * arithmetic; where a stage ends within rounding of a whole sample the count can differ from the stepped
 * envelope's by one, which moves everything after it by one sample. `test/eg.test.ts` holds the two together.
 */

import { egRate, rateSeconds, registerDb, type EgRegisters } from "./eg";

const HW_RATE = 48000;
const EG_ATTACK_K = 0.0625;
const EG_OVERSHOOT = 3.9;
const EG_ATTACK_FLOOR = -54.5;
const EG_HOLD_FRAC = 0.5;
const EG_HOLD_LAG = 0.0081;

const FLAT = 0;
const RISE = 1;
const FALL = 2;

export interface EgSegment {
  /** Samples the envelope has run when the segment starts. */
  from: number;
  /** Its length in samples; Infinity for a level that is held. */
  ticks: number;
  kind: typeof FLAT | typeof RISE | typeof FALL;
  /** The level it starts from, in dB. */
  c0: number;
  /** A fall's dB a sample, or the fraction of the way to 3.9 dB a rise closes a sample. */
  step: number;
  target: number;
  /** The level after its last sample: the next stage's start, with that stage's jump to the attack floor. */
  end: number;
  /** 0 hold, 1 to 3, 4 the release, 5 over. */
  stage: number;
}

interface Entry {
  c0: number;
  rising: boolean;
  step: number;
  target: number;
}

function enter(stage: number, cur: number, r: EgRegisters, sampleRate: number): Entry {
  const target = registerDb(r.levels[stage - 1]!);
  const seconds = rateSeconds(r.rates[stage - 1]! + r.rateScale);
  const rising = target > cur;
  const c0 = rising && cur < EG_ATTACK_FLOOR ? Math.min(target, EG_ATTACK_FLOOR) : cur;
  const step = rising ? 1 - Math.exp(-1 / (seconds * EG_ATTACK_K * sampleRate + 1)) : 96 / (seconds * sampleRate + 1);
  return { c0, rising, step, target };
}

function ticksToTarget(e: Entry): number {
  if (e.rising) {
    if (e.c0 >= e.target) return 1;
    return Math.max(1, Math.ceil(Math.log((EG_OVERSHOOT - e.target) / (EG_OVERSHOOT - e.c0)) / Math.log(1 - e.step) - 1e-9));
  }
  return Math.max(1, Math.ceil((e.c0 - e.target) / e.step - 1e-9));
}

const after = (kind: number, c0: number, step: number, k: number): number =>
  kind === FLAT ? c0 : kind === RISE ? EG_OVERSHOOT - (EG_OVERSHOOT - c0) * (1 - step) ** k : c0 - k * step;

/**
 * The envelope's segments. `keyOffSample` is the sample the key comes up at (the release starts with that
 * sample's step); none keeps the key down.
 */
export function egSegments(r: EgRegisters, keyOffSample?: number, sampleRate = HW_RATE): EgSegment[] {
  const segments: EgSegment[] = [];
  const keyOff = keyOffSample ?? Infinity;
  let t = 0;
  let cur = registerDb(r.levels[3]);
  let released = false;

  const release = () => {
    const e = enter(4, cur, r, sampleRate);
    const n = ticksToTarget(e);
    segments.push({ from: keyOff, ticks: n, kind: e.rising ? RISE : FALL, c0: e.c0, step: e.step, target: e.target, end: e.target, stage: 4 });
    segments.push({ from: keyOff + n, ticks: Infinity, kind: FLAT, c0: e.target, step: 0, target: e.target, end: e.target, stage: 5 });
    released = true;
  };

  let hr = egRate(r.hold);
  if (hr < 0x3f) hr = Math.min(hr + 4, 0x3e);
  const holdLeft = hr < 0x3f ? (rateSeconds(hr) * EG_HOLD_FRAC + EG_HOLD_LAG) * sampleRate : 0;
  if (holdLeft >= 1) {
    const n = Math.ceil(holdLeft);
    if (keyOff < n) {
      segments.push({ from: 0, ticks: keyOff, kind: FLAT, c0: cur, step: 0, target: cur, end: cur, stage: 0 });
      release();
      return segments;
    }
    segments.push({ from: 0, ticks: n, kind: FLAT, c0: cur, step: 0, target: cur, end: cur, stage: 0 });
    t = n;
  }
  for (let stage = 1; stage <= 3 && !released; stage++) {
    const e = enter(stage, cur, r, sampleRate);
    // The sample that ended the stage before this one returned this stage's start.
    if (segments.length) segments[segments.length - 1]!.end = e.c0;
    const kind = e.rising ? RISE : FALL;
    const n = ticksToTarget(e);
    if (t + n > keyOff) {
      const k = keyOff - t;
      cur = k > 0 ? after(kind, e.c0, e.step, k) : e.c0;
      if (k > 0) segments.push({ from: t, ticks: k, kind, c0: e.c0, step: e.step, target: e.target, end: cur, stage });
      release();
      return segments;
    }
    segments.push({ from: t, ticks: n, kind, c0: e.c0, step: e.step, target: e.target, end: e.target, stage });
    cur = e.target;
    t += n;
    if (t === keyOff && stage < 3) {
      // The stage ended on the last sample before the key off: the next stage was entered, and is left at once.
      const following = enter(stage + 1, cur, r, sampleRate);
      segments[segments.length - 1]!.end = following.c0;
      cur = following.c0;
      release();
      return segments;
    }
  }
  if (keyOff === Infinity) {
    segments.push({ from: t, ticks: Infinity, kind: FLAT, c0: cur, step: 0, target: cur, end: cur, stage: 3 });
    return segments;
  }
  if (keyOff > t) segments.push({ from: t, ticks: keyOff - t, kind: FLAT, c0: cur, step: 0, target: cur, end: cur, stage: 3 });
  release();
  return segments;
}

/** The level after `tick` samples (0: before the first), in dB. `at` is where to start looking and may be kept between rising calls. */
export function egLevelAt(segments: readonly EgSegment[], tick: number, at = 0): number {
  if (tick <= 0) return segments[0]!.c0;
  let i = at;
  while (i < segments.length - 1 && tick > segments[i]!.from + segments[i]!.ticks) i++;
  const s = segments[i]!;
  const k = tick - s.from;
  return k >= s.ticks ? s.end : after(s.kind, s.c0, s.step, k);
}

/** The levels after each of `ticks` samples, which rise; into `out`. */
export function egLevels(segments: readonly EgSegment[], ticks: ArrayLike<number>, out: Float64Array = new Float64Array(ticks.length)): Float64Array {
  let i = 0;
  for (let n = 0; n < ticks.length; n++) {
    const tick = ticks[n]!;
    if (tick <= 0) {
      out[n] = segments[0]!.c0;
      continue;
    }
    while (i < segments.length - 1 && tick > segments[i]!.from + segments[i]!.ticks) i++;
    const s = segments[i]!;
    const k = tick - s.from;
    out[n] = k >= s.ticks ? s.end : after(s.kind, s.c0, s.step, k);
  }
  return out;
}

/** The sample whose step ends the envelope (its release at L4, or under -120 dB), counted from 0; -1 with the key down. */
export function egEndOf(segments: readonly EgSegment[]): number {
  const release = segments.find((s) => s.stage === 4);
  if (!release) return -1;
  let k = release.ticks;
  if (release.kind === FALL && release.c0 > -120) k = Math.min(k, Math.max(1, Math.ceil((release.c0 + 120) / release.step - 1e-9)));
  else if (release.kind === FALL) k = 1;
  return release.from + k - 1;
}
