// FM8 to FS1R, by Wouter van Nifterick
/**
 * What Z keeps of an operator on its way into another. An operator that is modulated ahead of Z sends its side
 * bands into it as well, and those can lie where Z passes far more than of its own partial: a low operator under a
 * high pass, bent by a high one. The FS1R has one level for such a modulator, which is the
 * level its whole spectrum leaves Z with.
 */
import { spectra } from "../spectrum/score/frames";
import { fm8Index } from "./fm8Laws";

const RATE = 44100;
const WINDOW = 8192;
/** Links under this index leave the sender the sine it is. */
const BENT_FROM = 0.1;

/**
 * The six operators playing into one another, as sines at full level, and of each the share of its power Z keeps, as a gain.
 * @param hz each operator's frequency, 0 for one that stands still
 * @param amounts the matrix among them, sender first, 0 to 100
 * @param loops the operators that Z sends back to themselves: that loop is not in the sound made here, so they keep their own partial's gain
 * @param keeps Z's gain at some frequencies
 */
export function sentThroughZ(hz: readonly number[], amounts: readonly (readonly number[])[], loops: readonly boolean[], keeps: (hz: readonly number[]) => ArrayLike<number>): number[] {
  const own = keeps(hz.map((one) => Math.min(20000, Math.max(1, one))));
  const index = hz.map((_, to) => hz.map((__, from) => (hz[from]! > 0 ? fm8Index(amounts[from]![to]!) : 0)));
  const bent = index.map((row, to) => row.some((value, from) => from !== to && value >= BENT_FROM));
  if (!bent.some(Boolean)) return Array.from(own);
  const sounds = hz.map(() => new Float64Array(WINDOW));
  let last = hz.map(() => 0);
  for (let n = 0; n < WINDOW; n++) {
    last = hz.map((one, to) => {
      let phase = (2 * Math.PI * one * n) / RATE;
      for (let from = 0; from < last.length; from++) if (index[to]![from]! > 0) phase += index[to]![from]! * last[from]!;
      return Math.sin(phase);
    });
    last.forEach((value, i) => (sounds[i]![n] = value));
  }
  const bins = Float64Array.from({ length: WINDOW / 2 - 1 }, (_, k) => ((k + 1) * RATE) / WINDOW);
  const gains = keeps(Array.from(bins));
  return hz.map((one, i) => {
    if (!bent[i] || loops[i] || !(one > 0)) return own[i]!;
    const spectrum = spectra(sounds[i]!, WINDOW, WINDOW)[0]!;
    let [kept, whole] = [0, 0];
    for (let k = 0; k < bins.length; k++) {
      const power = spectrum[k + 1]! ** 2;
      whole += power;
      kept += power * gains[k]! ** 2;
    }
    return whole > 0 ? Math.sqrt(kept / whole) : own[i]!;
  });
}
