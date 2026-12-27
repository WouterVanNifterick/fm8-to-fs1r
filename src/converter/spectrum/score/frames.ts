// FM8 to FS1R, by Wouter van Nifterick
/**
 * A signal as the scorer reads it: one channel, band powers on a fixed hop.
 *
 * `spectrogram` of the analysis package cuts a sound into a given number of frames, which is what a
 * formant sequence needs. A comparison needs the other thing, a frame every so many samples whatever the
 * length, so that frame `i` of two sounds is the same moment. Windows are centred on their frame and read
 * silence past either end.
 */

import { bandPowers, type BandGrid } from "../../analysis/analyze/fit/grid";
import { hanning } from "../../analysis/analyze/fft";

import { crossOfTwo, magnitudesOfTwo } from "./realFft";

export interface Mono {
  samples: Float64Array;
  rate: number;
}

export function monoOf(left: ArrayLike<number>, right: ArrayLike<number>): Float64Array {
  const out = new Float64Array(Math.min(left.length, right.length));
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * (left[i]! + right[i]!);
  return out;
}

/** A one-pole high-pass, 20 Hz by default: an offset is not part of a sound, and a window reads it as a step. */
export function dcBlocked(x: Float64Array, rate: number, cornerHz = 20): Float64Array {
  const r = 1 - (2 * Math.PI * cornerHz) / rate;
  const y = new Float64Array(x.length);
  let prevX = x[0] ?? 0;
  let prevY = 0;
  for (let i = 0; i < x.length; i++) {
    prevY = x[i]! - prevX + r * prevY;
    prevX = x[i]!;
    y[i] = prevY;
  }
  return y;
}

const windows = new Map<number, Float64Array>();

function window(fftSize: number): Float64Array {
  let w = windows.get(fftSize);
  if (!w) {
    w = hanning(fftSize);
    windows.set(fftSize, w);
  }
  return w;
}

/** Magnitude spectra, one per `hop` samples, each window centred on the middle of its hop. Scaled by 2 / fftSize. */
export function spectra(samples: Float64Array, fftSize: number, hop: number): Float64Array[] {
  const count = Math.max(1, Math.ceil(samples.length / hop));
  const w = window(fftSize);
  const buffers = [new Float64Array(fftSize), new Float64Array(fftSize)] as const;
  const scale = 2 / fftSize;
  const out: Float64Array[] = [];
  // Two windows through one transform; the last alone goes with silence.
  for (let i = 0; i < count; i += 2) {
    buffers.forEach((buffer, two) => {
      buffer.fill(0);
      if (i + two >= count) return;
      const offset = (i + two) * hop + (hop >> 1) - (fftSize >> 1);
      const from = Math.max(0, -offset);
      const to = Math.min(fftSize, samples.length - offset);
      for (let j = from; j < to; j++) buffer[j] = samples[offset + j]! * w[j]!;
    });
    const mags = [new Float64Array((fftSize >> 1) + 1), new Float64Array((fftSize >> 1) + 1)] as const;
    magnitudesOfTwo(buffers[0], buffers[1], mags[0], mags[1]);
    for (const mag of i + 1 < count ? mags : [mags[0]]) {
      for (let k = 0; k < mag.length; k++) mag[k] = mag[k]! * scale;
      out.push(mag);
    }
  }
  return out;
}

/** The cross spectra of two signals, one per `fftSize` samples, windowed and scaled as the powers of `spectra` are. */
export function crossSpectra(x: Float64Array, y: Float64Array, fftSize: number): { re: Float64Array; im: Float64Array }[] {
  const w = window(fftSize);
  const [a, b] = [new Float64Array(fftSize), new Float64Array(fftSize)];
  const scale = (2 / fftSize) ** 2;
  return Array.from({ length: Math.floor(Math.min(x.length, y.length) / fftSize) }, (_, frame) => {
    const from = frame * fftSize;
    for (let j = 0; j < fftSize; j++) {
      a[j] = x[from + j]! * w[j]!;
      b[j] = y[from + j]! * w[j]!;
    }
    const cross = { re: new Float64Array((fftSize >> 1) + 1), im: new Float64Array((fftSize >> 1) + 1) };
    crossOfTwo(a, b, cross.re, cross.im);
    for (let k = 0; k < cross.re.length; k++) {
      cross.re[k] = cross.re[k]! * scale;
      cross.im[k] = cross.im[k]! * scale;
    }
    return cross;
  });
}

/** Band powers per frame from `spectra`. */
export function bandFrames(mags: readonly Float64Array[], fftSize: number, rate: number, grid: BandGrid): Float64Array[] {
  return mags.map((mag) => bandPowers(mag, fftSize, rate, grid));
}

/** The power of each frame, all bins. */
export function framePowers(mags: readonly Float64Array[]): Float64Array {
  return Float64Array.from(mags, (mag) => {
    let sum = 0;
    for (let k = 0; k < mag.length; k++) sum += mag[k]! * mag[k]!;
    return sum;
  });
}
