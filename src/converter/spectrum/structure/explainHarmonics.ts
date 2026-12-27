// FM8 to FS1R, by Wouter van Nifterick
/** The harmonics of one FS1R formant operator on a note. */

import { voicedAmps } from "../../analysis/analyze/fit/voicedModel";

/** Harmonic `k` at index `k`, index 0 unused: the sum is `re cos(k w t) - im sin(k w t)`. */
export interface Harmonics {
  re: Float64Array;
  im: Float64Array;
}

export function formantAt(target: { K: number; f0Hz: number }, ratio: number, bandWidth: number, skirt: number): { states: Harmonics[] } {
  const lines = voicedAmps({ skirt, bandwidth: bandWidth }, ratio * target.f0Hz, target.f0Hz, (target.K + 0.5) * target.f0Hz, false);
  const re = new Float64Array(target.K + 1);
  const im = new Float64Array(target.K + 1);
  for (let k = 1; k <= target.K && k <= lines.hz.length; k++) {
    re[k] = Math.SQRT2 * lines.re[k - 1]!;
    im[k] = Math.SQRT2 * lines.im[k - 1]!;
  }
  return { states: [{ re, im }] };
}
