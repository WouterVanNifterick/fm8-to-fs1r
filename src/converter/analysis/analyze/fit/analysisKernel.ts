// FM8 to FS1R, by Wouter van Nifterick
/**
 * How the analysis window spreads a line over the bins beside it.
 *
 * The sample's spectra come from `spectrogram`: one Hann window of `fftSize` samples per frame. A
 * sinusoid in that frame is not one bin but the window's transform centred on it: the main lobe two
 * bins wide either side, then sidelobes 31 dB and more down. A model that puts a line's whole power
 * in the one band holding its frequency is tens of decibels off in the bands beside it, which the
 * log metric counts in full, so the voiced templates spread every line with this kernel before they
 * are binned. The noise templates are smooth at the scale of a bin and are not spread.
 *
 * The kernel is normalised so that the powers it puts on the integer bins sum to one for a line on
 * a bin, as the Hann window's equivalent noise bandwidth has it; a line between bins sums to the
 * same within a percent.
 */

import { hanning } from "../fft";

export interface LineKernel {
  /** Bin spacing in Hz. */
  readonly binHz: number;
  /** The kernel reaches this many bins either side of the line. */
  readonly halfBins: number;
  /** Samples per bin of offset. */
  readonly perBin: number;
  /** `|H(x)|^2` for `x = i / perBin` bins, `i = 0 .. halfBins * perBin`. */
  readonly power: Float64Array;
}

const HALF_BINS = 6;
const PER_BIN = 8;

const kernels = new Map<string, LineKernel>();

export function hannLineKernel(fftSize: number, sampleRateHz: number): LineKernel {
  const key = `${fftSize}:${sampleRateHz}`;
  const cached = kernels.get(key);
  if (cached) return cached;
  const window = hanning(fftSize);
  const count = HALF_BINS * PER_BIN + 1;
  const power = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const x = i / PER_BIN;
    let re = 0;
    let im = 0;
    for (let n = 0; n < fftSize; n++) {
      const phase = (-2 * Math.PI * x * n) / fftSize;
      re += window[n]! * Math.cos(phase);
      im += window[n]! * Math.sin(phase);
    }
    power[i] = re * re + im * im;
  }
  // The Hann window's transform on the integer bins is H(0) and H(+-1) alone: 1 and 1/4 of the peak.
  const total = power[0]! + 2 * power[PER_BIN]!;
  for (let i = 0; i < count; i++) power[i] = power[i]! / total;
  const out: LineKernel = { binHz: sampleRateHz / fftSize, halfBins: HALF_BINS, perBin: PER_BIN, power };
  kernels.set(key, out);
  return out;
}

/** The share of a line's power that lands on a bin `offsetBins` away, linear between the samples. */
export function lineKernelAt(kernel: LineKernel, offsetBins: number): number {
  const x = Math.abs(offsetBins) * kernel.perBin;
  const i = Math.floor(x);
  if (i >= kernel.power.length - 1) return 0;
  const f = x - i;
  return kernel.power[i]! * (1 - f) + kernel.power[i + 1]! * f;
}
