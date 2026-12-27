// FM8 to FS1R, by Wouter van Nifterick
/**
 * The bytes for a frequency that moves: an operator's own frequency envelope, or LFO1 by Freq Mod Depth and Sens.
 *
 * Both have few shapes. The envelope is two straight lines in semitones, from its initial level to its attack level and from there to the
 * operator's own frequency (`./freqEg`); LFO1 is one wave from the key on, about it. A track of a centre over time is held against each
 * at every one of its settings that differs, the frequency it stands at free, and the nearest is taken.
 */

import { fegLevelFor, fegSemitones, fegSemitonesAt, fegSemitonesPerSecond, fegTimeFor, type FreqEgBytes } from "./freqEg";
import { TICK_HZ, lfo1SpeedFor } from "./lfo";
import { lfo1Words, unvoicedLfoCents, unvoicedPeakCents, type Lfo1Bytes } from "./lfoPitch";

export interface MotionPoint {
  /** Seconds from the key. */
  seconds: number;
  /** Where the frequency is, in cents about anything. */
  cents: number;
  weight: number;
}

export interface FrequencyMotion {
  /** Cents the operator's own frequency is at, on the points' scale. */
  baseCents: number;
  feg?: FreqEgBytes;
  lfo?: { bytes: Lfo1Bytes; freqModSens: number };
  /** The weighted rms of the points about what it plays, and about the one frequency nearest them all. */
  rmsCents: number;
  stillCents: number;
}

/** What a motion plays, in cents about its base. */
export function motionCentsAt(m: FrequencyMotion, seconds: number, words?: Int32Array): number {
  if (m.feg) return 100 * fegSemitonesAt(m.feg, seconds);
  if (m.lfo) {
    const own = words ?? lfo1Words(m.lfo.bytes, Math.ceil((seconds + 0.1) * TICK_HZ)).freq;
    return unvoicedLfoCents(own[Math.min(own.length - 1, Math.max(0, Math.round(seconds * TICK_HZ)))]!, m.lfo.freqModSens);
  }
  return 0;
}

const rmsAbout = (points: readonly MotionPoint[], own: (p: MotionPoint) => number): { base: number; rms: number } => {
  let sum = 0;
  let weight = 0;
  for (const p of points) {
    sum += p.weight * (p.cents - own(p));
    weight += p.weight;
  }
  const base = weight > 0 ? sum / weight : 0;
  let squares = 0;
  for (const p of points) squares += p.weight * (p.cents - own(p) - base) ** 2;
  return { base, rms: weight > 0 ? Math.sqrt(squares / weight) : 0 };
};

/** Points at most a search looks at: a track's is thinned to this many. */
const THINNED = 48;
const thinnedTo = (points: readonly MotionPoint[]): MotionPoint[] => {
  if (points.length <= THINNED) return [...points];
  const out: MotionPoint[] = [];
  for (let i = 0; i < THINNED; i++) {
    const own = points.slice(Math.floor((i * points.length) / THINNED), Math.floor(((i + 1) * points.length) / THINNED));
    const weight = own.reduce((s, p) => s + p.weight, 0) || 1e-9;
    out.push({ seconds: own.reduce((s, p) => s + p.weight * p.seconds, 0) / weight, cents: own.reduce((s, p) => s + p.weight * p.cents, 0) / weight, weight });
  }
  return out;
};

/**
 * The frequency envelope nearest a track.
 * @param base the cents the operator's own frequency is at, where that is settled; left out, it is found with the envelope
 */
export function fitFreqEg(all: readonly MotionPoint[], base?: number): FrequencyMotion {
  const points = thinnedTo(all);
  const rmsOf = (own: (p: MotionPoint) => number) => {
    if (base === undefined) return rmsAbout(points, own);
    const weight = points.reduce((sum, p) => sum + p.weight, 0);
    const squares = points.reduce((sum, p) => sum + p.weight * (p.cents - own(p) - base) ** 2, 0);
    return { base, rms: weight > 0 ? Math.sqrt(squares / weight) : 0 };
  };
  const still = rmsOf(() => 0);
  const last = points.length ? points[points.length - 1]!.seconds : 0;
  let best = { rms: still.rms, base: still.base, bytes: null as FreqEgBytes | null };
  const look = (bytes: FreqEgBytes) => {
    const at = rmsOf((p) => 100 * fegSemitonesAt(bytes, p.seconds));
    if (at.rms < best.rms - 1e-9) best = { rms: at.rms, base: at.base, bytes };
  };
  // In semitones and seconds first: from where it starts to where it turns, and when; both lines at any slope.
  const span = Math.max(...points.map((p) => p.cents), 0) - Math.min(...points.map((p) => p.cents), 0);
  const levels = [...new Set(Array.from({ length: 25 }, (_, i) => fegLevelFor(((i - 12) / 12) * Math.min(48, Math.max(2, (1.3 * span) / 100)))))];
  const times = [0.02, 0.05, 0.1, 0.16, 0.25, 0.4, 0.6, 0.85, 1.2, 1.7, 2.5, 4].map((s) => s * Math.max(0.2, last));
  for (const fegInit of levels) for (const fegAttack of levels) {
    const far = Math.abs(fegSemitones(fegAttack) - fegSemitones(fegInit));
    const back = Math.abs(fegSemitones(fegAttack));
    if (far === 0 && back === 0) continue;
    for (const first of far ? times : [1]) for (const second of back ? times : [1]) look({ fegInit, fegAttack, fegAttackTime: far ? fegTimeFor(far / first) : 0, fegDecayTime: back ? fegTimeFor(back / second) : 0 });
  }
  // Then a byte at a time.
  for (let moved = best.bytes !== null; moved; ) {
    moved = false;
    for (const step of [8, 4, 2, 1]) for (const key of ['fegInit', 'fegAttack', 'fegAttackTime', 'fegDecayTime'] as const) for (const by of [step, -step]) {
      const bytes = { ...best.bytes!, [key]: best.bytes![key] + by };
      if (bytes[key] < 0 || bytes[key] > (key.endsWith('Time') ? 99 : 100)) continue;
      const before = best.rms;
      look(bytes);
      if (best.rms < before) moved = true;
    }
  }
  return { baseCents: best.base, ...(best.bytes ? { feg: best.bytes } : {}), rmsCents: best.rms, stillCents: still.rms };
}

/** LFO1 on frequency nearest a track: its wave, speed and delay from the key, and its depth. */
export function fitFreqLfo(all: readonly MotionPoint[]): FrequencyMotion {
  const points = all.length > 400 ? all.filter((_, i) => i % Math.ceil(all.length / 400) === 0) : [...all];
  const still = rmsAbout(points, () => 0);
  const last = points.length ? points[points.length - 1]!.seconds : 0;
  const ticks = Math.ceil((last + 0.1) * TICK_HZ);
  let best = { rms: still.rms, base: still.base, bytes: null as Lfo1Bytes | null, sens: 0 };
  const FULL = 99;
  const unit = unvoicedPeakCents(FULL, 7);
  const look = (wave: number, speed: number, delay: number) => {
    const words = lfo1Words({ wave, speed, delay, pitchDepth: 0, freqDepth: FULL }, ticks).freq;
    const own = points.map((p) => unvoicedLfoCents(words[Math.min(words.length - 1, Math.max(0, Math.round(p.seconds * TICK_HZ)))]!, 7) / unit);
    // The depth and the frequency it stands at, by least squares.
    let w = 0, x = 0, y = 0, xx = 0, xy = 0;
    points.forEach((p, i) => {
      w += p.weight;
      x += p.weight * own[i]!;
      y += p.weight * p.cents;
      xx += p.weight * own[i]! * own[i]!;
      xy += p.weight * own[i]! * p.cents;
    });
    const spread = xx - (x * x) / w;
    if (!(spread > 1e-9)) return;
    const depth = (xy - (x * y) / w) / spread;
    if (!(depth > 0)) return;
    const base = (y - depth * x) / w;
    let squares = 0;
    points.forEach((p, i) => (squares += p.weight * (p.cents - base - depth * own[i]!) ** 2));
    const rms = Math.sqrt(squares / w);
    if (rms >= best.rms - 1e-9) return;
    // The sensitivity and the depth byte that come nearest it, the larger sensitivity where two do.
    let chosen = { sens: 7, depthByte: 0, off: Infinity };
    for (let sens = 7; sens >= 1; sens--) for (let d = 1; d <= 99; d++) {
      const off = Math.abs(unvoicedPeakCents(d, sens) - depth);
      if (off < chosen.off - 1e-9) chosen = { sens, depthByte: d, off };
    }
    best = { rms, base, bytes: { wave, speed, delay, pitchDepth: 0, freqDepth: chosen.depthByte }, sens: chosen.sens };
  };
  const speeds = [...new Set(Array.from({ length: 60 }, (_, i) => lfo1SpeedFor(0.1 * 1.095 ** i)))];
  for (const wave of [4, 0]) for (const speed of speeds) look(wave, speed, 0);
  if (best.bytes) {
    for (const wave of [1, 2]) look(wave, best.bytes.speed, 0);
    for (const delay of [10, 20, 30, 40, 50, 60]) look(best.bytes.wave, best.bytes.speed, delay);
    for (let moved = true; moved; ) {
      moved = false;
      for (const by of [4, 2, 1, -1, -2, -4]) {
        const before: number = best.rms;
        const bytes: Lfo1Bytes = best.bytes!;
        if (bytes.speed + by >= 0 && bytes.speed + by <= 99) look(bytes.wave, bytes.speed + by, bytes.delay);
        if (bytes.delay + by >= 0 && bytes.delay + by <= 99) look(bytes.wave, bytes.speed, bytes.delay + by);
        if (best.rms < before) moved = true;
      }
    }
  }
  // From the key on, unless a delay is clearly nearer: a centre is read through windows, and lags by a few milliseconds.
  if (best.bytes && (best.bytes as Lfo1Bytes).delay > 0) {
    const late: typeof best = best;
    const bytes = late.bytes as Lfo1Bytes;
    best = { rms: Infinity, base: still.base, bytes: null, sens: 0 };
    for (const by of [0, 1, -1, 2, -2]) if (bytes.speed + by >= 0 && bytes.speed + by <= 99) look(bytes.wave, bytes.speed + by, 0);
    if (!(best.rms < Math.max(1.4 * late.rms, late.rms + 12))) best = late;
  }
  return { baseCents: best.base, ...(best.bytes ? { lfo: { bytes: best.bytes, freqModSens: best.sens } } : {}), rmsCents: best.rms, stillCents: still.rms };
}

/** Whichever is nearer, the envelope where neither is clearly. None moves where nothing is gained by it. */
export function fitMotion(points: readonly MotionPoint[], least = 60): FrequencyMotion {
  const feg = fitFreqEg(points);
  if (feg.stillCents < least) return { baseCents: feg.baseCents, rmsCents: feg.stillCents, stillCents: feg.stillCents };
  const lfo = fitFreqLfo(points);
  return lfo.lfo && lfo.rmsCents < 0.75 * feg.rmsCents ? lfo : feg;
}

/** A frequency envelope's speed as it plays, for what is said of it. */
export const fegSays = (b: FreqEgBytes): string => `from ${fegSemitones(b.fegInit).toFixed(1)} semitones at ${fegSemitonesPerSecond(b.fegAttackTime).toFixed(0)} a second to ${fegSemitones(b.fegAttack).toFixed(1)}, and back at ${fegSemitonesPerSecond(b.fegDecayTime).toFixed(0)}`;
