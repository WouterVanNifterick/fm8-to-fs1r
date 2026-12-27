// FM8 to FS1R, by Wouter van Nifterick
/**
 * An unvoiced operator that stands still: what it sounds, where its centre is with no key moving it, and what
 * its Level Scaling does a key.
 *
 * What it sounds is the model `analysis` measures on the kernel (`unvoicedBaseband`, a density about the
 * centre for a Band Width, Skirt and Resonance), passed on here for the packages that lay a noise on unvoiced
 * operators without a recording to describe. On its scale an operator's noise and line together have the power
 * `unvoicedUnitPower` where a voiced sine operator at the same Output Level has the amplitude 1. The engine's
 * noise is `UNVOICED_OVER_MODEL_DB` over that, alike in every band.
 *
 * The centre: an unvoiced operator's word is 1024 times Coarse plus 8 times Fine above a zero 16 octaves under
 * A4, and Freq Scaling adds the key's distance from C3 by its depth (`unvoicedWord`,
). At Freq Scaling 0 nothing is added and the centre is the word's own
 * frequency at every key; `../patch/ratios.ts` has the other end, Freq Scaling 99, where the centre is a ratio
 * to the note.
 *
 * The level by key: the level goes up a quarter of a register step, 0.376287 dB, a key above note 60 for every
 * step of the Level Scaling, and down as much under it (`unvoicedLevel`, the same file), the Level Scaling being
 * the byte less 7.
 */

import { FS1R_RATE_HZ, unvoicedBaseband, unvoicedNoiseDensity, type UnvoicedBaseband, type UnvoicedSetting } from "../../analysis/analyze/fit/unvoicedModel";

import { LEVEL_REGISTER_DB } from "./level";

export { FS1R_RATE_HZ, unvoicedBaseband, unvoicedLinePower, unvoicedNoiseDensity, type UnvoicedBaseband, type UnvoicedSetting } from "../../analysis/analyze/fit/unvoicedModel";
export { psdAt, welchPsd, type Psd } from "../../analysis/analyze/fit/psd";

/**
 * dB the engine's unvoiced operator is over the model's noise where a voiced sine operator at the same Output
 * Level has the amplitude 1: 1.2 to 1.4 dB as a mean over the sixths of an octave within 30 dB of the strongest,
 * for eleven shapes, centres, Output Levels and algorithms, 0.3 to 0.4 dB rms about the mean from band to band
 * (`test/unvoiced.test.ts` holds three of them within 0.4 dB of it).
 */
export const UNVOICED_OVER_MODEL_DB = 1.4;

/** The power of an operator's noise and line on the model's scale, at a level where a voiced sine operator has the amplitude 1. */
export function unvoicedUnitPower(setting: UnvoicedSetting): number {
  const baseband = unvoicedBaseband(setting);
  return 0.5 * (baseband.variance + baseband.mean * baseband.mean);
}

/** The model's density is read at places no further apart than this, and at four places at the least. */
const READ_EVERY_HZ = 8;

/**
 * The model's noise power between two frequencies for an operator about a centre, on the model's scale.
 *
 * The density is read between the lines of the walk's spectrum (`psdAt`, straight from line to line). The line
 * at no frequency holds the walk's slowest part, on one side as the spectrum is one-sided, and the reading from
 * it to the next line counts half of it: for a narrow band, whose walk is slow, that is a good part of the
 * noise, 1.3 dB of it at Band Width 2 and Skirt 0. The half left out lies at the centre and is added where the
 * centre is inside.
 */
export function unvoicedNoisePower(baseband: UnvoicedBaseband, centreHz: number, lowHz: number, highHz: number): number {
  const top = Math.min(highHz, FS1R_RATE_HZ / 2);
  if (!(top > lowHz)) return 0;
  const reads = Math.max(4, Math.ceil((top - lowHz) / READ_EVERY_HZ));
  let sum = 0;
  for (let i = 0; i < reads; i++) sum += unvoicedNoiseDensity(baseband, centreHz, lowHz + ((i + 0.5) * (top - lowHz)) / reads);
  let power = (sum * (top - lowHz)) / reads;
  if (centreHz >= lowHz && centreHz < top) power += 0.25 * baseband.psd.density[0]! * baseband.psd.binHz * Math.cos((Math.PI * centreHz) / FS1R_RATE_HZ) ** 2;
  return power;
}

/** The centre in Hz at Freq Scaling 0: Coarse 15 and Fine 32 is 261.63 Hz, and a Coarse is an octave. */
export const unvoicedFixedHz = (coarse: number, fine: number): number => 440 * 2 ** (coarse + fine / 128 - 16);

/** The Coarse and Fine nearest a centre in Hz at Freq Scaling 0, and how many cents they are off it. */
export function unvoicedFixedBytes(hz: number): { coarse: number; fine: number; cents: number } {
  const wanted = 128 * (Math.log2(Math.max(hz, 1e-6) / 440) + 16);
  const steps = Math.max(0, Math.min(21 * 128 + 127, Math.round(wanted)));
  return { coarse: Math.floor(steps / 128), fine: steps % 128, cents: ((steps - wanted) * 1200) / 128 };
}

/** dB a Level Scaling byte, 0 to 14 with 7 none, adds to an unvoiced operator's level at a note. */
export function unvoicedLevelScalingDb(byte: number, note: number): number {
  const scaling = Math.max(0, Math.min(14, Math.round(byte))) - 7;
  // The register takes the product through an arithmetic shift, which rounds down.
  const steps = -Math.floor(-(scaling * 64 * (note - 60)) / 256);
  return steps === 0 ? 0 : LEVEL_REGISTER_DB * steps;
}
