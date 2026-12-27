// FM8 to FS1R, by Wouter van Nifterick
/**
 * How far one sound is from another as the ear has it, in dB: the A-weighted power in twelfth-octave bands from 50 Hz
 * to 15 kHz, every 20 ms, smoothed over a third of an octave, louder moments and louder bands counting more. The two
 * are brought to one level first, over all the notes given together, so that a note that is too loud beside the others
 * still counts. It is the measure the rounds since the notes went by, which were scratch scripts.
 */

import { spectra } from "../spectrum/score/frames";

export interface Heard {
  left: ArrayLike<number>;
  right: ArrayLike<number>;
}

const RATE = 44100;
const SIZE = 4096;
const HOP = 882;
const EDGES = Float64Array.from({ length: 1 + Math.floor(12 * Math.log2(15000 / 50)) }, (_, i) => 50 * 2 ** (i / 12));
const BANDS = EDGES.length - 1;
const WEIGHTS = Float64Array.from({ length: BANDS }, (_, i) => {
  const f2 = EDGES[i]! * EDGES[i + 1]!;
  return (((12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2))) * 1.2589) ** 2;
});
const BIN = RATE / SIZE;

/** FM8 takes what is under 5 Hz off its output; the FS1R's dry sum has a standing part nobody hears. */
function standing(x: ArrayLike<number>): Float64Array {
  let mean = 0;
  return Float64Array.from(x, (value) => {
    mean += (31.415 / RATE) * (value - mean);
    return value - mean;
  });
}

/** A-weighted power by band, a row a moment. */
export function bandsOf(sound: Heard): Float64Array[] {
  let rows: Float64Array[] = [];
  for (const side of [sound.left, sound.right]) {
    const found = spectra(standing(side), SIZE, HOP).map((bins) =>
      Float64Array.from({ length: BANDS }, (_, band) => {
        const from = Math.max(1, Math.round(EDGES[band]! / BIN));
        const to = Math.max(from + 1, Math.round(EDGES[band + 1]! / BIN));
        let sum = 0;
        for (let k = from; k < to; k++) sum += bins[k]! ** 2;
        return (sum / (to - from)) * (EDGES[band + 1]! - EDGES[band]!) * WEIGHTS[band]!;
      }),
    );
    rows = rows.length === 0 ? found : rows.map((row, i) => row.map((power, band) => power + (found[i]?.[band] ?? 0)));
  }
  return rows;
}

const sumOf = (row: ArrayLike<number>): number => Array.from(row).reduce((sum, value) => sum + value, 0);

/** The distance of `is` from `should`, a list of notes each, as `bandsOf` has them; `counts` is how much each note does. */
export function distanceDb(should: readonly (readonly Float64Array[])[], is: readonly (readonly Float64Array[])[], counts: readonly number[] = should.map(() => 1)): number {
  const power = (notes: readonly (readonly Float64Array[])[]): number => notes.reduce((sum, note) => sum + note.reduce((all, row) => all + sumOf(row), 0), 0);
  const gain = power(should) / Math.max(1e-20, power(is));
  const loudest = Math.max(...should.map((note) => Math.max(...note.map(sumOf))));
  let [total, counted] = [0, 0];
  should.forEach((note, n) => {
    const levels = note.map(sumOf);
    const top = [...levels].sort((a, b) => a - b)[Math.floor(0.95 * (levels.length - 1))]!;
    if (top < loudest * 1e-4) return;
    let [off, weights] = [0, 0];
    note.forEach((row, i) => {
      if (levels[i]! < top * 1e-3) return;
      const other = is[n]![i];
      const by = Math.sqrt(Math.min(1, levels[i]! / top));
      const smooth = (of: ArrayLike<number> | undefined, scale: number, band: number): number => {
        let [sum, count] = [0, 0];
        for (let k = Math.max(0, band - 2); k < Math.min(BANDS, band + 2); k++) [sum, count] = [sum + scale * (of?.[k] ?? 0), count + 1];
        return 10 * Math.log10(sum / count + top * 1e-5);
      };
      let [square, share] = [0, 0];
      for (let band = 0; band < BANDS; band++) {
        const much = Math.max(row[band]!, gain * (other?.[band] ?? 0), 1e-20) ** 0.25;
        square += much * (smooth(row, 1, band) - smooth(other, gain, band)) ** 2;
        share += much;
      }
      off += by * (square / share);
      weights += by;
    });
    if (weights > 0) [total, counted] = [total + counts[n]! * Math.sqrt(off / weights), counted + counts[n]!];
  });
  return counted > 0 ? total / counted : Infinity;
}
