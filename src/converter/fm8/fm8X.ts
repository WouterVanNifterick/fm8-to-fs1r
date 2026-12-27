// FM8 to FS1R, by Wouter van Nifterick
/**
 * What FM8's X does: its noise, and its saturator on what the operators send it and on the noise.
 *
 * Read from FM8's code and then measured on FM8 through a host (`scripts/laws.ts`, the noise and saturator
 * probes). The noise is white, one bit a sample, through one of FM8's filter loops as a low pass, with a gain
 * that goes down as the corner goes up. The saturator is a parabola: a gain, a level it tops out at, and an
 * asymmetry that brings the negative side's top down. What X's envelope, velocity and key scaling do comes after
 * the saturator, on its output.
 */

import { FM8_FILTER_RATE, fm8FilterDamping, fm8LoopCoefficient, fm8LoopLowPass } from "./fm8Filter";
import type { Fm8Preset } from "./model";

/** X's settings as FM8 holds them, each 0 to 100. */
export interface Fm8XSetting {
  noiseCutoff: number;
  noiseResonance: number;
  noiseAmplitude: number;
  saturatorGain: number;
  saturatorLevel: number;
  saturatorAsymmetry: number;
  /** Saturator Bypass: X is a wire for what the operators send it. */
  bypass: boolean;
}

/** X's settings in a corner of the morph square. */
export function fm8XSetting(preset: Fm8Preset, corner = 0): Fm8XSetting {
  const g = preset.corners[corner]!.globals;
  return {
    noiseCutoff: g.noiseCutoff,
    noiseResonance: g.noiseResonance,
    noiseAmplitude: g.noiseAmplitude,
    saturatorGain: g.saturatorGain,
    saturatorLevel: g.saturatorLevel,
    saturatorAsymmetry: g.saturatorAsymmetry,
    bypass: preset.globals.saturatorBypass !== 0,
  };
}

/** The corner of the noise's low pass in Hz: 0.81 Hz at Cutoff 0, 11.2 kHz at 100. */
export const fm8NoiseCutoffHz = (cutoff: number): number => 8.1758 * 2 ** ((1.65 * cutoff - 40) / 12);

/** The gain on the filtered noise: the Amplitude squared, over the corner's frequency. */
export const fm8NoiseGain = (amplitude: number, cutoff: number): number => (amplitude * amplitude * 0.1) / fm8NoiseCutoffHz(cutoff);

/**
 * The noise's power a Hz at some frequencies, before the saturator, 1 the square of an operator's amplitude at
 * no attenuation: white noise of one bit a sample through the low pass, times the gain.
 */
export function fm8NoiseDensity(setting: Fm8XSetting, hz: ArrayLike<number>, rate = FM8_FILTER_RATE, out = new Float64Array(hz.length)): Float64Array {
  fm8LoopLowPass(fm8NoiseCutoffHz(setting.noiseCutoff), setting.noiseResonance, hz, rate, out);
  const gain = fm8NoiseGain(setting.noiseAmplitude, setting.noiseCutoff);
  // A sample is 1 or -1: a power of 1 over half the rate.
  const white = 2 / rate;
  for (let i = 0; i < out.length; i++) out[i] = white * (gain * out[i]!) ** 2;
  return out;
}

/** Samples the loop runs before the first one that is returned, for its state to hold noise. */
const NOISE_SETTLE = 4096;

/**
 * The noise itself before the saturator, sample by sample: a sample of 1 or -1 through the loop, times the gain.
 * What the saturator leaves of noise that reaches its top has no closed form; this is what to put through
 * `fm8Saturate` to find out.
 * @param random numbers from 0 up to 1, of which only the half they fall in is used
 */
export function fm8NoiseSamples(setting: Fm8XSetting, count: number, random: () => number = Math.random, rate = FM8_FILTER_RATE): Float64Array {
  const g = fm8LoopCoefficient(fm8NoiseCutoffHz(setting.noiseCutoff), setting.noiseResonance, rate);
  const damping = fm8FilterDamping(setting.noiseResonance);
  const gain = fm8NoiseGain(setting.noiseAmplitude, setting.noiseCutoff);
  const out = new Float64Array(count);
  let low = 0;
  let band = 0;
  for (let i = -NOISE_SETTLE; i < count; i++) {
    low += g * band;
    band += g * ((random() < 0.5 ? -1 : 1) - low - damping * band);
    if (i >= 0) out[i] = gain * low;
  }
  return out;
}

/** The saturator's gain, the level it tops out at, and what the negative side's top is of the positive's. */
export function fm8SaturatorShape(setting: Fm8XSetting): { gain: number; level: number; asymmetry: number } {
  return {
    gain: 10 ** ((0.3 * setting.saturatorGain - 15) / 20),
    level: 10 ** ((0.4 * setting.saturatorLevel - 30) / 20),
    asymmetry: 10 ** ((-0.3 * setting.saturatorAsymmetry) / 20),
  };
}

/**
 * A sample through the saturator: a parabola whose slope at nothing is the gain and that tops out at the level
 * on the positive side and at the level times the asymmetry on the negative; past the top it stays there.
 */
export function fm8Saturate(x: number, setting: Fm8XSetting): number {
  const { gain, level, asymmetry } = fm8SaturatorShape(setting);
  if (x >= 0) {
    const held = Math.min(x, (2 * level) / gain);
    return gain * held - (gain * gain * held * held) / (4 * level);
  }
  const held = Math.max(x, (-2 * level * asymmetry) / gain);
  return gain * held + (gain * gain * held * held) / (4 * level * asymmetry);
}
