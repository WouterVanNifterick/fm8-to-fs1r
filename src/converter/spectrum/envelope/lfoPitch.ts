// FM8 to FS1R, by Wouter van Nifterick
/**
 * LFO1 on the pitch: what its bytes play, a control tick at a time as the firmware steps it, and the bytes for a
 * vibrato.
 *
 * The law is the code's (`lfoTick`; `refreshRegs`,
; `lfoWord`). A tick moves
 * the LFO's 16-bit phase by its speed's step and reads a wave off it, -128 to 127. Its depth comes in after the
 * delay: a counter runs up to full by the delay's step, then a second one, the fade, by the same step. The value
 * times the depth times the fade, over 16, is a number of pitch words, 1024 to the octave: one for the pitch, by
 * the voice's Pitch Mod Depth, and one for frequencies, by its Freq Mod Depth.
 *
 * Who takes which: a voiced operator on a ratio takes the pitch
 * word times a share that its Pitch Mod Sens sets, 0 to 7; an unvoiced operator linked to the note's pitch takes
 * the pitch word whole; an unvoiced operator at its own ratio takes the frequency word times a share that its Freq
 * Mod Sens sets, 0 to 7 (`FMS_FRAC`, measured on the unit; sense over 7 until). So a vibrato
 * reaches every operator of a voice, by two depths that have to be set to agree.
 *
 * Not in here: the sample and hold wave, which is random; the part's offsets to speed, delay and depth; a
 * controller's.
 */

import { FS1R_SINE64 } from "../../fs1r/data/egTables.generated";

import { TICK_HZ, lfo1DelayTicks, lfo1Hz, lfo1SpeedFor, lfo1Step } from "./lfo";
import { WORD_CENTS } from "./pitchEg";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The share of the pitch word a voiced operator takes for its Pitch Mod Sens 0 to 7 (`PMS_FRAC`). */
export const PITCH_MOD_SHARE: readonly number[] = [0, 0.038, 0.076, 0.125, 0.212, 0.365, 0.62, 1.0];

/** The share of the frequency word an operator takes for its Freq Mod Sens 0 to 7 (`FMS_FRAC`). */
export const FREQ_MOD_SHARE: readonly number[] = [0, 10 / 256, 20 / 256, 33 / 256, 56 / 256, 96 / 256, 160 / 256, 1.0];

/** A byte 0 to 99 on the firmware's 0 to 255 scale (`eb86`). */
const eb86 = (v: number): number => Math.min(255, (((v & 0xff) << 1) * 0xa5) >> 7);
const int8 = (v: number): number => ((v & 0xff) ^ 0x80) - 0x80;

/** The waves: triangle, saw down, saw up, square, sine. Sample and hold, 5, is not modelled. */
export const LFO_WAVE = { triangle: 0, sawDown: 1, sawUp: 2, square: 3, sine: 4 } as const;

/** LFO1's value, -128 to 127, at a phase of 65536 a cycle. */
export function lfo1Value(wave: number, phase: number): number {
  const hi = (phase & 0xffff) >> 8;
  switch (wave) {
    case 1:
      return int8(~hi);
    case 2:
      return int8(hi);
    case 3:
      return hi & 0x80 ? -128 : 127;
    case 4: {
      let index = hi & 0x3f;
      if (hi & 0x40) index ^= 0x3f;
      const s = FS1R_SINE64[index]!;
      return hi & 0x80 ? int8(~s) : s;
    }
    default: {
      let t = (phase & 0xffff) << 1;
      if (t > 0xffff) t = ~t & 0xffff;
      return ((t >> 8) & 0xff) - 0x80;
    }
  }
}

/** The LFO's word (`lfoWord`): its value by a depth and a fade, both 0 to 255. */
export const lfoWord = (value: number, depth: number, fade: number): number => clamp((value * (((depth * fade) >> 8) & 0xff)) >> 4, -0x7ff, 0x7ff);

export interface Lfo1Bytes {
  wave: number;
  speed: number;
  delay: number;
  /** Pitch Mod Depth 0 to 99: what voiced operators and linked unvoiced ones take. */
  pitchDepth: number;
  /** Freq Mod Depth 0 to 99: what unvoiced operators at their own ratio take. */
  freqDepth: number;
}

/**
 * The LFO's two words a control tick, for `ticks` ticks from the one the note starts on, the LFO synced to the key:
 * `pitch` by the Pitch Mod Depth and `freq` by the Freq Mod Depth, in pitch words.
 */
export function lfo1Words(lfo: Lfo1Bytes, ticks: number): { pitch: Int32Array; freq: Int32Array } {
  const q = 99 - clamp(Math.round(lfo.delay), 0, 99);
  const rise = ((16 + (q & 15)) << 10) >> (7 - (q >> 4));
  const step = lfo1Step(lfo.speed);
  const pitchDepth = eb86(clamp(Math.round(lfo.pitchDepth), 0, 99));
  const freqDepth = eb86(clamp(Math.round(lfo.freqDepth), 0, 99));
  let delay = 0;
  let fade = 0;
  let phase = 0;
  const pitch = new Int32Array(Math.max(0, ticks));
  const freq = new Int32Array(pitch.length);
  for (let t = 0; t < pitch.length; t++) {
    delay = Math.min(0xffff, delay + rise);
    if (delay === 0xffff) fade = Math.min(0xffff, fade + rise);
    phase = (phase + step) & 0xffff;
    const value = lfo1Value(lfo.wave, phase);
    pitch[t] = lfoWord(value, pitchDepth, fade >> 8);
    freq[t] = lfoWord(value, freqDepth, fade >> 8);
  }
  return { pitch, freq };
}

/** Cents a voiced operator's pitch is moved by a pitch word, for its Pitch Mod Sens. */
export const voicedLfoCents = (pitchWord: number, pitchModSens: number): number => Math.trunc(pitchWord * PITCH_MOD_SHARE[clamp(Math.round(pitchModSens), 0, 7)]!) * WORD_CENTS;

/** Cents an unvoiced operator at its own ratio is moved by a frequency word, for its Freq Mod Sens. */
export const unvoicedLfoCents = (freqWord: number, freqModSens: number): number => Math.trunc(freqWord * FREQ_MOD_SHARE[clamp(Math.round(freqModSens), 0, 7)]!) * WORD_CENTS;

/** The most a depth byte moves a pitch either way, in pitch words: the wave at its top, the fade full. */
const peakWords = (depth: number): number => lfoWord(127, eb86(clamp(Math.round(depth), 0, 99)), 255);

/** The most a voiced operator's pitch is moved either way, in cents. */
export const voicedPeakCents = (pitchDepth: number, pitchModSens: number): number => voicedLfoCents(peakWords(pitchDepth), pitchModSens);

/** The most an unvoiced operator's frequency is moved either way, in cents. */
export const unvoicedPeakCents = (freqDepth: number, freqModSens: number): number => unvoicedLfoCents(peakWords(freqDepth), freqModSens);

export interface VibratoBytes {
  lfo: Lfo1Bytes;
  /** Every voiced operator's Pitch Mod Sens. */
  pitchModSens: number;
  /** Every unvoiced operator's Freq Mod Sens, for those at their own ratio. */
  freqModSens: number;
  /** What the bytes play: the rate, and the most the pitch moves either way on voiced and on unvoiced operators. */
  hz: number;
  voicedCents: number;
  unvoicedCents: number;
}

/**
 * The bytes for a vibrato of `hz` that moves the pitch `peakCents` either way from `delaySeconds` after the key
 * goes down: the speed nearest the rate, the delay whose fade is half way at that time, and for each kind of
 * operator the depth and sensitivity whose reach is nearest.
 *
 * The wave is the sine, or the triangle where `phase` says the vibrato starts nearer a triangle's start: synced to
 * the key, the sine starts at its middle going up and the triangle at its bottom, a quarter turn apart, and an
 * LFO has no other say in where it starts. `peakCents` is the size of the turning itself, which is 0.81 of a
 * triangle's reach (8 over pi squared), so a triangle is given that much more.
 */
export function vibratoBytesFor(hz: number, peakCents: number, delaySeconds = 0, phase?: number): VibratoBytes {
  // The turning as A cos(2 pi f t - phase): a sine has a quarter turn, a triangle from its bottom a half.
  const away = (from: number) => Math.abs(Math.atan2(Math.sin((phase ?? from) - from), Math.cos((phase ?? from) - from)));
  const wave = phase !== undefined && away(Math.PI) < away(Math.PI / 2) ? LFO_WAVE.triangle : LFO_WAVE.sine;
  if (wave === LFO_WAVE.triangle) peakCents /= 8 / Math.PI ** 2;
  const speed = lfo1SpeedFor(hz);
  // The depth is nothing for the delay's ticks and full after as many again: half way at one and a half times.
  let delay = 0;
  for (let byte = 0; byte <= 99; byte++) if (Math.abs((1.5 * lfo1DelayTicks(byte)) / TICK_HZ - delaySeconds) < Math.abs((1.5 * lfo1DelayTicks(delay)) / TICK_HZ - delaySeconds)) delay = byte;
  let voiced = { depth: 0, sens: 0, cents: 0 };
  let unvoiced = { depth: 0, sens: 0, cents: 0 };
  for (let depth = 0; depth <= 99; depth++) {
    for (let sens = 1; sens <= 7; sens++) {
      const v = voicedPeakCents(depth, sens);
      if (Math.abs(v - peakCents) < Math.abs(voiced.cents - peakCents)) voiced = { depth, sens, cents: v };
      const u = unvoicedPeakCents(depth, sens);
      if (Math.abs(u - peakCents) < Math.abs(unvoiced.cents - peakCents)) unvoiced = { depth, sens, cents: u };
    }
  }
  return {
    lfo: { wave, speed, delay, pitchDepth: voiced.depth, freqDepth: unvoiced.depth },
    pitchModSens: voiced.sens,
    freqModSens: unvoiced.sens,
    hz: lfo1Hz(speed),
    voicedCents: voiced.cents,
    unvoicedCents: unvoiced.cents,
  };
}

export interface Vibrato {
  hz: number;
  /** The most the pitch moves either way, in cents. */
  peakCents: number;
  /** The share of what the pitch does about its envelope that turns at this rate, 0 to 1. */
  share: number;
  /** Seconds from the note's start at which the turning has half its size. */
  delaySeconds: number;
  /** Where in its turn it is at the note's start, in radians: the turning is `peakCents` times cos(2 pi hz t - phase). */
  phase: number;
  /** What the pitch does about its envelope with the turning taken out, rms in cents. */
  leftCents: number;
}

/**
 * The vibrato in what a pitch track does about its envelope: `points` are seconds from the note's start and cents
 * left over. The rate between 2 and 10 Hz that holds the most of it, its size, and from when it is there: the
 * first time a stretch of one and a half turns has half the size of the whole.
 */
export function vibratoOf(points: readonly { seconds: number; cents: number }[]): Vibrato | null {
  if (points.length < 20) return null;
  const mean = points.reduce((s, p) => s + p.cents, 0) / points.length;
  const power = points.reduce((s, p) => s + (p.cents - mean) ** 2, 0) / points.length;
  if (!(power > 0)) return null;
  const turn = (from: number, to: number, hz: number) => {
    let re = 0;
    let im = 0;
    let count = 0;
    for (const p of points) {
      if (p.seconds < from || p.seconds > to) continue;
      re += (p.cents - mean) * Math.cos(2 * Math.PI * hz * p.seconds);
      im += (p.cents - mean) * Math.sin(2 * Math.PI * hz * p.seconds);
      count++;
    }
    return count ? (2 * Math.hypot(re, im)) / count : 0;
  };
  const first = points[0]!.seconds;
  const last = points[points.length - 1]!.seconds;
  // At least four turns have to fit in what there is: a pitch read off a chord wanders, and three turns of a
  // wander are found in anything.
  let best = { hz: 0, peak: 0 };
  for (let hz = Math.max(2, 4 / Math.max(1e-6, last - first)); hz <= 10; hz += 0.05) {
    const peak = turn(first, last, hz);
    if (peak > best.peak) best = { hz, peak };
  }
  if (!best.hz) return null;
  const share = Math.min(1, (best.peak * best.peak) / 2 / power);
  let delaySeconds = 0;
  const span = 1.5 / best.hz;
  for (let from = first; from + span <= last; from += 0.02) {
    if (turn(from, from + span, best.hz) >= best.peak / 2) {
      // There from the first stretch on is there from the start; else it has half its size about the stretch's middle.
      delaySeconds = from === first ? 0 : from + span / 2;
      break;
    }
  }
  let re = 0;
  let im = 0;
  for (const p of points) {
    re += (p.cents - mean) * Math.cos(2 * Math.PI * best.hz * p.seconds);
    im += (p.cents - mean) * Math.sin(2 * Math.PI * best.hz * p.seconds);
  }
  return { hz: best.hz, peakCents: best.peak, share, delaySeconds, phase: Math.atan2(im, re), leftCents: Math.sqrt(Math.max(0, power - (best.peak * best.peak) / 2)) };
}
