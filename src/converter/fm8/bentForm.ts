// FM8 to FS1R, by Wouter van Nifterick
/**
 * A band of harmonics for an operator that goes without what modulates it: the FS1R's formant form at the
 * centre, width and skirt nearest the spectrum the modulators would have made of it. A piece of a waveform that no
 * algorithm holds with its modulators is otherwise one plain sine where FM8 has a dozen partials
 *.
 */
import { FORM } from "../spectrum/patch/voice";
import { formantAt } from "../spectrum/structure/explainHarmonics";
import type { Fm8FormChoice } from "./data/forms.generated";
import { bandsApartDb, FORM_HARMONICS, sharesApartDb } from "./formNearest";
import { fm8Index } from "./fm8Laws";

/** The note the spectrum is read on: a whole number of samples a period. */
const PERIOD = 480;
const CYCLES = 4;
/** The share of a sine's distance a formant has to stay under. */
const NEARER = 0.75;
/** A harmonic a formant has at this many times the power is one the piece does not have, and the share of the power there may be on such. */
const FILLS = 10;
const FILLED_MOST = 0.1;
/** Under this index, in radians, the piece stays about the sine it is. */
const BENT_FROM = 0.8;
const WIDTHS = Array.from({ length: 25 }, (_, k) => 4 * k);
const db = (ratio: number): number => 20 * Math.log10(ratio);

export interface BentPiece {
  /** Each operator's frequency over the note's. */
  ratios: readonly number[];
  /** What each sends into the others, sender first, 0 to 100. */
  amounts: readonly (readonly number[])[];
  /** The operator, and the harmonic of its own that the piece is a sine on. */
  operator: number;
  harmonic: number;
}

/** The harmonics of the note a piece has with its modulators, in units of the plain sine's amplitude. */
export function bentHarmonics({ ratios, amounts, operator, harmonic }: BentPiece): number[] {
  const samples = CYCLES * PERIOD;
  const index = ratios.map((_, to) => ratios.map((__, from) => (from === to ? 0 : fm8Index(amounts[from]![to]!))));
  const out = new Float64Array(samples);
  let last = ratios.map(() => 0);
  for (let n = -samples; n < samples; n++) {
    const phases = ratios.map((ratio, to) => (2 * Math.PI * ratio * n) / PERIOD + index[to]!.reduce((sum, one, from) => sum + one * last[from]!, 0));
    if (n >= 0) out[n] = Math.sin(harmonic * phases[operator]!);
    last = phases.map(Math.sin);
  }
  // What lies between two harmonics counts for the nearer.
  const powers = new Float64Array(FORM_HARMONICS);
  for (let bin = 1; bin < (FORM_HARMONICS + 0.5) * CYCLES; bin++) {
    let [re, im] = [0, 0];
    for (let n = 0; n < samples; n++) {
      const angle = (2 * Math.PI * ((bin * n) % samples)) / samples;
      re += out[n]! * Math.cos(angle);
      im += out[n]! * Math.sin(angle);
    }
    const h = Math.round(bin / CYCLES);
    if (h >= 1 && h <= FORM_HARMONICS) powers[h - 1]! += (4 * (re * re + im * im)) / samples ** 2;
  }
  return Array.from(powers, Math.sqrt);
}

/** The formant nearest such a piece on a note, or null where its modulators leave it about the sine it is. */
export function bentForm(piece: BentPiece, noteHz: number): Fm8FormChoice | null {
  const sent = Math.hypot(...piece.ratios.map((_, from) => (from === piece.operator ? 0 : fm8Index(piece.amounts[from]![piece.operator]!))));
  if (!(piece.harmonic * sent >= BENT_FROM)) return null;
  const wanted = bentHarmonics(piece);
  const power = wanted.reduce((sum, a) => sum + a * a, 0);
  const middle = wanted.reduce((sum, a, h) => sum + a * a * (h + 1), 0) / power;
  const own = piece.ratios[piece.operator]!;
  let best: Fm8FormChoice | null = null;
  // A sine on the harmonic, with nothing bending it, is what the piece is otherwise: a formant has to be clearly nearer.
  const alone = wanted.map((_, h) => (h + 1 === Math.round(own * piece.harmonic) ? Math.sqrt(power) : 0));
  let least = NEARER * Math.hypot(sharesApartDb(wanted, alone, 1), bandsApartDb(wanted, alone, 1));
  for (let centre = Math.max(1, Math.round(middle) - 4); centre <= middle + 4; centre++) {
    for (const width of WIDTHS) {
      for (let skirt = 0; skirt < 8; skirt++) {
        const state = formantAt({ K: FORM_HARMONICS, f0Hz: noteHz }, centre, width, skirt).states[0]!;
        const got = wanted.map((_, h) => Math.hypot(state.re[h + 1]!, state.im[h + 1]!));
        const gain = Math.sqrt(power / got.reduce((sum, a) => sum + a * a, 1e-24));
        const cost = Math.hypot(sharesApartDb(wanted, got, gain), bandsApartDb(wanted, got, gain));
        if (cost >= least) continue;
        // It has every harmonic about its centre, and the piece may have every other one or fewer.
        const filled = got.reduce((sum, a, h) => sum + ((a * gain) ** 2 > FILLS * wanted[h]! ** 2 ? (a * gain) ** 2 : 0), 0);
        if (filled > FILLED_MOST * power) continue;
        least = cost;
        best = { form: FORM.formant, skirt, resonance: width, multiple: centre / own, gainDb: db(gain), errorDb: cost / Math.SQRT2 };
      }
    }
  }
  return best;
}
