// FM8 to FS1R, by Wouter van Nifterick
/**
 * Welch's power spectral density, as `scipy.signal.welch(x, fs, window='hann', nperseg, noverlap =
 * nperseg / 2, scaling='density')`, which is what `tools/fs1r/hw/hwlib.py` `psd` measures the unit's
 * takes with. One-sided: the density at every bin but DC and Nyquist is doubled, so the integral over
 * `0..fs/2` is the signal's power.
 */

import { hanning, rfftMag } from "../fft";

export interface Psd {
  readonly hz: Float64Array;
  /** Power per Hz at each `hz`. */
  readonly density: Float64Array;
  readonly binHz: number;
}

export function welchPsd(x: ArrayLike<number>, rateHz: number, nperseg = 4096): Psd {
  const n = x.length;
  const seg = Math.min(nperseg, n);
  const hop = Math.max(1, Math.floor(seg / 2));
  const window = hanning(seg);
  let windowPower = 0;
  for (let i = 0; i < seg; i++) windowPower += window[i]! * window[i]!;
  const bins = Math.floor(seg / 2) + 1;
  const sum = new Float64Array(bins);
  const buffer = new Float64Array(seg);
  let segments = 0;
  for (let start = 0; start + seg <= n; start += hop) {
    for (let i = 0; i < seg; i++) buffer[i] = x[start + i]! * window[i]!;
    const mag = rfftMag(buffer);
    for (let k = 0; k < bins; k++) sum[k] += mag[k]! * mag[k]!;
    segments++;
  }
  const density = new Float64Array(bins);
  const hz = new Float64Array(bins);
  const binHz = rateHz / seg;
  const scale = segments > 0 ? 1 / (segments * rateHz * windowPower) : 0;
  for (let k = 0; k < bins; k++) {
    hz[k] = k * binHz;
    const oneSided = k === 0 || (seg % 2 === 0 && k === bins - 1) ? 1 : 2;
    density[k] = sum[k]! * scale * oneSided;
  }
  return { hz, density, binHz };
}

/** The density at any frequency, linear between bins; zero outside `0..fs/2`. */
export function psdAt(psd: Psd, hz: number): number {
  const x = Math.abs(hz) / psd.binHz;
  const k = Math.floor(x);
  if (k >= psd.density.length - 1) return k === psd.density.length - 1 ? psd.density[k]! : 0;
  const f = x - k;
  return psd.density[k]! * (1 - f) + psd.density[k + 1]! * f;
}
