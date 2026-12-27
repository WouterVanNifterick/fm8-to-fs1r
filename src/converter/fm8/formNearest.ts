// FM8 to FS1R, by Wouter van Nifterick
/**
 * The FS1R form, skirt and resonance whose harmonics are nearest some wanted ones, as `scripts/forms.ts` chooses them
 * for FM8's waveforms, for a spectrum that is only known when a preset is converted.
 *
 * The FS1R's side is the kernel's arithmetic (`spectrum`, `stack/model`), one operator at no attenuation with
 * its two phases in step. A form is as near as two distances together are small: the harmonics' in dB, each counted by
 * its share of the amplitudes, which holds the strong ones, and that of the thirds of an octave, all alike, which holds
 * the weak ones far up.
 */

import { FORM } from "../spectrum/patch/voice";
import { renderModel } from "../spectrum/stack/model";

import type { Fm8FormChoice } from "./data/forms.generated";

export const FORM_HARMONICS = 48;
const RATE = 48000;
/** 100 Hz: a whole number of samples a period. */
const PERIOD = 480;
const FLOOR_DB = 48;
/** Harmonics 1 to 48 in bands of a third of an octave. */
const BANDS = [1, 2, 3, 4, 5, 6, 8, 10, 13, 16, 20, 25, 31, 39, FORM_HARMONICS + 1];
const BAND_FLOOR_DB = 40;

const SINE_NEARER_DB = 1;

const db = (ratio: number): number => 20 * Math.log10(ratio);
const rmsOf = (harmonics: readonly number[]): number => Math.sqrt(harmonics.reduce((sum, a) => sum + (a * a) / 2, 0));

/** The amplitudes of harmonics 1 to 48 of the last period of a signal. */
function harmonicsOf(signal: Float64Array): number[] {
  const from = signal.length - PERIOD;
  return Array.from({ length: FORM_HARMONICS }, (_, k) => {
    let re = 0;
    let im = 0;
    for (let t = 0; t < PERIOD; t++) {
      const angle = (2 * Math.PI * (((k + 1) * t) % PERIOD)) / PERIOD;
      re += signal[from + t]! * Math.cos(angle);
      im += signal[from + t]! * Math.sin(angle);
    }
    return (2 * Math.hypot(re, im)) / PERIOD;
  });
}

interface Candidate {
  form: number;
  skirt: number;
  resonance: number;
  harmonics: number[];
}

let memo: Candidate[] | null = null;
function candidates(): Candidate[] {
  if (memo) return memo;
  const one = (form: number, skirt: number, resonance: number): Candidate => ({
    form,
    skirt,
    resonance,
    harmonics: harmonicsOf(renderModel({ operators: [{ form, skirt, resonance, hz: RATE / PERIOD, amplitude: 1, to: [], carrier: true, feedbackIn: false, phase: 0 }], feedback: 0, feedbackSource: -1 }, 2 * PERIOD, RATE)),
  });
  const skirts = Array.from({ length: 8 }, (_, skirt) => skirt);
  memo = [
    one(FORM.sine, 0, 0),
    ...[FORM.all1, FORM.all2, FORM.odd1, FORM.odd2].flatMap((form) => skirts.map((skirt) => one(form, skirt, 0))),
    ...[FORM.res1, FORM.res2].flatMap((form) => skirts.flatMap((skirt) => Array.from({ length: 15 }, (_, k) => one(form, skirt, k + 1)))),
  ];
  return memo;
}

/** The amplitudes of harmonics 1 to 48 of an FS1R form at no attenuation. */
export const formHarmonics = (form: number, skirt: number, resonance: number): readonly number[] =>
  candidates().find((one) => one.form === form && one.skirt === (form === FORM.sine ? 0 : skirt) && one.resonance === (form === FORM.res1 || form === FORM.res2 ? resonance : 0))!.harmonics;

/** The rms difference in dB of the harmonics at one loudness, each by its share of the amplitudes. */
export function sharesApartDb(wanted: readonly number[], got: readonly number[], gain: number): number {
  const floor = Math.max(...wanted) * 10 ** (-FLOOR_DB / 20);
  const wantedSum = wanted.reduce((sum, a) => sum + a, 0);
  const gotSum = gain * got.reduce((sum, a) => sum + a, 0);
  return Math.sqrt(wanted.reduce((sum, a, h) => {
    const b = got[h]! * gain;
    return sum + 0.5 * (a / wantedSum + b / gotSum) * db(Math.max(a, floor) / Math.max(b, floor)) ** 2;
  }, 0));
}

const bandsOf = (harmonics: readonly number[]): number[] => BANDS.slice(1).map((to, b) => 10 * Math.log10(harmonics.slice(BANDS[b]! - 1, to - 1).reduce((sum, a) => sum + a * a, 1e-24)));

/** The rms difference in dB of the thirds of an octave at one loudness, over those either is heard in. */
export function bandsApartDb(wanted: readonly number[], got: readonly number[], gain: number): number {
  const a = bandsOf(wanted);
  const b = bandsOf(got).map((level) => level + db(gain));
  const floor = Math.max(...a) - BAND_FLOOR_DB;
  const heard = a.flatMap((level, band) => (level < floor && b[band]! < floor ? [] : [(Math.max(level, floor) - Math.max(b[band]!, floor)) ** 2]));
  return Math.sqrt(heard.reduce((sum, square) => sum + square, 0) / Math.max(1, heard.length));
}

/**
 * The form nearest a spectrum of up to 48 harmonics given in units of an FM8 sine's amplitude. `errorDb` is the rms
 * of the two distances.
 */
export function nearestForm(harmonics: readonly number[]): Fm8FormChoice {
  const wanted = Array.from({ length: FORM_HARMONICS }, (_, h) => harmonics[h] ?? 0);
  const all = candidates();
  const unit = rmsOf(all[0]!.harmonics) / Math.SQRT1_2;
  let best: Fm8FormChoice = { form: FORM.sine, skirt: 0, resonance: 0, gainDb: 0, errorDb: 0 };
  let least = Infinity;
  for (const { form, skirt, resonance, harmonics: got } of all) {
    const gain = rmsOf(wanted) / rmsOf(got);
    const cost = Math.hypot(sharesApartDb(wanted, got, gain), bandsApartDb(wanted, got, gain));
    if (cost >= least - 1e-9) continue;
    // The first is the sine itself: another has to be nearer by enough to hear, and some are a sine but for their level.
    least = least === Infinity ? cost - SINE_NEARER_DB : cost;
    best = { form, skirt, resonance, gainDb: db(gain * unit), errorDb: cost / Math.SQRT2 };
  }
  return best;
}
