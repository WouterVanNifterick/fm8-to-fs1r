// FM8 to FS1R, by Wouter van Nifterick
/**
 * What FM8's Z does to a frequency: its two filters, their routing and their mix, as a response.
 *
 * Read from FM8's code and then measured on FM8 through a host (`scripts/laws.ts`, the filter probe): each of the
 * two filters is a two-integrator loop with a low, a band and a high output, the Mode crossfades between them,
 * the Routing feeds filter 2 from the input, from filter 1 or from both, and the Mix takes the output from
 * filter 1, filter 2 or both. A filter's input is scaled by the square root of its damping, which holds the
 * peak of a resonant filter down and the level of the band it passes with it: 3 dB up at no resonance, 2.9 dB
 * down at Resonance 50, 14 dB down at 90.
 *
 * The loop is the sampled one, not an analog filter's formula: its corner lies a little above the Cutoff's
 * frequency and its response near the top of the band is its own, so the rate it runs at is part of the law.
 * The measurement set one thing right that the reading left open: the low output is taken after the band's
 * update, which shows where two outputs are added.
 *
 * Z's corner follows the key by Z's key scaling, a semitone a dB of it, and by Z's envelope, velocity and
 * modulation; all of that reaches this response as `semitones`.
 */

import type { Fm8Preset } from "./model";

/** Z's settings as FM8 holds them, each 0 to 100 but the spread. */
export interface Fm8FilterSetting {
  /** The corner of filter 1 at key 60 with Z's default key scaling: a semitone a step from 32.7 Hz. */
  cutoff: number;
  /** Filter 2's corner above filter 1's, half a semitone a step. */
  spread: number;
  resonance1: number;
  resonance2: number;
  /** 0 low pass, 50 band pass, 100 high pass, crossfading between. */
  mode1: number;
  mode2: number;
  /** 0 parallel: filter 2 hears the input. 100 serial: it hears filter 1. */
  routing: number;
  /** 0 filter 1's output, 100 filter 2's. */
  mix: number;
}

/** The rate FM8 ran at when its response was measured; the response near the top of the band depends on it. */
export const FM8_FILTER_RATE = 44100;

/** Z's settings in a corner of the morph square. */
export function fm8FilterSetting(preset: Fm8Preset, corner = 0): Fm8FilterSetting {
  const g = preset.corners[corner]!.globals;
  return {
    cutoff: g.filterCutoff,
    spread: g.filterCutoffSpread,
    resonance1: g.filter1Resonance,
    resonance2: g.filter2Resonance,
    mode1: g.filter1Mode,
    mode2: g.filter2Mode,
    routing: g.filterRoutingSerialParallel,
    mix: g.filterRoutingMix,
  };
}

/** The corner of filter 1 in Hz, `semitones` above where the Cutoff alone puts it. */
export const fm8CutoffHz = (cutoff: number, semitones = 0): number => 8.1758 * 2 ** ((cutoff + 24 + semitones) / 12);

/** A filter's damping at a Resonance: 2 at 0, where it has no peak, 0.02 at 100. */
export const fm8FilterDamping = (resonance: number): number => 2 - 2 * (0.99 - (100 - resonance) ** 2 * 9.9e-5);

/** What both filters' inputs gain with a spread, under the root: it makes up for the level two corners apart lose. */
const spreadMakeUp = (spread: number): number => Math.min(0.1, Math.max(0, (2 ** (spread / 24) - 1) * 0.3));

interface Complex {
  re: number;
  im: number;
}

const mul = (a: Complex, b: Complex): Complex => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
const div = (a: Complex, b: Complex): Complex => {
  const m = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / m, im: (a.im * b.re - a.re * b.im) / m };
};
const scale = (a: Complex, k: number): Complex => ({ re: a.re * k, im: a.im * k });
const add = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });

/** The loop's coefficient `g`: the corner's angle a sample, held under what the loop stays stable at. */
export function fm8LoopCoefficient(cornerHz: number, resonance: number, rate = FM8_FILTER_RATE): number {
  const r = 0.99 - (100 - resonance) ** 2 * 9.9e-5;
  return Math.min((2 * Math.PI * cornerHz) / rate, r * 0.293 * (r + 1.3075) + 0.7352);
}

/**
 * One filter at a frequency: `high = in - low - damping band; band += g high; low += g band`, and the Mode's
 * crossfade over the three outputs. `z` is one sample's delay at the frequency.
 */
function filterAt(z: Complex, hz: number, damping: number, resonance: number, mode: number, rate: number): Complex {
  const g = fm8LoopCoefficient(hz, resonance, rate);
  const u: Complex = { re: 1 - z.re, im: -z.im };
  const u2 = mul(u, u);
  // (1 - z)^2 + g z (g + damping (1 - z))
  const denominator = add(u2, mul(scale(z, g), { re: g + damping * u.re, im: damping * u.im }));
  const low = div({ re: g * g, im: 0 }, denominator);
  const band = div(scale(u, g), denominator);
  const high = div(u2, denominator);
  const m = 0.02 * Math.min(100, Math.max(0, mode));
  return m < 1 ? add(scale(low, 1 - m), scale(band, m)) : add(scale(band, 2 - m), scale(high, m - 1));
}

/**
 * The low output of one such loop at some frequencies, as a ratio of what goes in: the filter X's noise passes.
 */
export function fm8LoopLowPass(cornerHz: number, resonance: number, hz: ArrayLike<number>, rate = FM8_FILTER_RATE, out = new Float64Array(hz.length)): Float64Array {
  const damping = fm8FilterDamping(resonance);
  for (let i = 0; i < hz.length; i++) {
    const w = (2 * Math.PI * hz[i]!) / rate;
    const low = filterAt({ re: Math.cos(w), im: -Math.sin(w) }, cornerHz, damping, resonance, 0, rate);
    out[i] = Math.hypot(low.re, low.im);
  }
  return out;
}

/**
 * Z's gain at some frequencies, as a ratio of what goes in: 1 is what a link straight to Out would carry.
 * @param semitones what Z's key scaling, envelope, velocity and modulation add to the corner at the moment
 */
export function fm8FilterResponse(setting: Fm8FilterSetting, hz: ArrayLike<number>, semitones = 0, rate = FM8_FILTER_RATE, out = new Float64Array(hz.length)): Float64Array {
  const corner1 = fm8CutoffHz(setting.cutoff, semitones);
  const corner2 = corner1 * 2 ** (setting.spread / 24);
  const damping1 = fm8FilterDamping(setting.resonance1);
  const damping2 = fm8FilterDamping(setting.resonance2);
  const makeUp = spreadMakeUp(setting.spread);
  const routing = 0.01 * Math.min(100, Math.max(0, setting.routing));
  const mix = 0.01 * Math.min(100, Math.max(0, setting.mix));
  for (let i = 0; i < hz.length; i++) {
    const w = (2 * Math.PI * hz[i]!) / rate;
    const z: Complex = { re: Math.cos(w), im: -Math.sin(w) };
    const first = scale(filterAt(z, corner1, damping1, setting.resonance1, setting.mode1, rate), Math.sqrt(makeUp + damping1));
    // Filter 2 hears the input and filter 1's output a sample late, by the Routing.
    const into: Complex = add({ re: (1 - routing) * Math.sqrt(makeUp + damping2), im: 0 }, scale(mul(first, z), routing));
    const second = mul(filterAt(z, corner2, damping2, setting.resonance2, setting.mode2, rate), into);
    const sum = add(scale(first, 1 - mix), scale(second, mix));
    out[i] = Math.hypot(sum.re, sum.im);
  }
  return out;
}
