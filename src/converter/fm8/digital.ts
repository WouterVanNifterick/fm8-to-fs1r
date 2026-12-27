// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's Digital quality: a haze over the sound, near white, as loud as the setting and what bends the operators have it.
 *
 * Read off FM8 playing a sine, and a sine that another bends, at seven settings and three keys
 *. It goes with the sound: with the note over, nothing is left. An FS1R operator has no
 * such roughness, and an unvoiced one beside it has the same power and colour.
 */
import { fitNoise, NOISE_BAND_EDGES, type Fs1rNoiseBand } from "./noiseFit";

/** dB the haze has under a plain sine at middle C with Digital at 100. */
const UNDER_SINE_DB = -31;
/** What an index in radians adds to its power. */
const BY_INDEX = 3.2;
/** Digital, and dB against 100. */
const BY_SETTING: readonly (readonly [number, number])[] = [[0, -60], [10, -38], [25, -22], [50, -10], [75, -5], [90, -2.5], [100, 0]];

/** The haze's power against that of the sound it lies over, in dB, at middle C. */
export function fm8DigitalDb(digital: number, index: number): number {
  const above = Math.max(1, BY_SETTING.findIndex(([at]) => at >= digital));
  const [[low, from], [high, to]] = [BY_SETTING[above - 1]!, BY_SETTING[above]!];
  return UNDER_SINE_DB + from + ((to - from) * (digital - low)) / (high - low) + 10 * Math.log10(1 + BY_INDEX * index);
}

let white: Fs1rNoiseBand | null = null;
/** The unvoiced operator nearest a white noise with the power of an operator at an amplitude of 1. */
export function fs1rHaze(): Fs1rNoiseBand {
  if (!white) {
    const top = NOISE_BAND_EDGES.at(-1)!;
    const powers = NOISE_BAND_EDGES.slice(1).map((high, band) => (high - NOISE_BAND_EDGES[band]!) / top / 2);
    white = fitNoise(powers, 1).bands[0]!;
  }
  return white;
}
