// FM8 to FS1R, by Wouter van Nifterick
/**
 * What FM8 has between its partials and the operators of a conversion do not: a floor of many weak lines, or of noise.
 *
 * Several notes through the saturator leave it a line at every sum and difference of theirs, and X's noise into an
 * operator spreads each of its partials over the whole range. Neither has a counterpart among the FS1R's voiced
 * operators, and the unvoiced ones of a part cost it nothing.
 */
import { spectra } from "../spectrum/score/frames";

import { FM8_SOUND_RATE } from "./fm8Sound";
import { fitNoise, fs1rNoisePowers, NOISE_BAND_EDGES, noiseLoudness, type Fs1rNoiseBand } from "./noiseFit";
import { fs1rVelocityDb } from "./velocity";

const SIZE = 16384;
/** The bins of the refit's gains are so many of these. */
const COARSER = 4;
/** A band's floor is read over half an octave about it, of this many bins at the least. */
const REACH = 2 ** 0.25;
const BINS_LEAST = 16;
/** The middle one of a noise's bins over their mean. */
const MIDDLE = Math.LN2;
/** The operators fall short of a floor where they have less than this share of its power. */
const SHORT_SHARE = 0.5;
/** What is missing is worth an operator from this far under the whole sound, in dB as the ear weighs it. */
const HEARD_DB = -34;
/** A floor further than this under what sounds within a third of an octave of it is behind that for the ear, in dB. */
const BEHIND_DB = -21;
const BEHIND_BANDS = 2;
const OPERATORS_MOST = 3;
/** The narrowest band: a narrower one has a pitch. */
const NARROWEST = 10;

const BANDS = NOISE_BAND_EDGES.length - 1;

/** The bins between two frequencies. */
const binsOf = (low: number, high: number): [from: number, to: number] => [Math.max(2, Math.ceil((low * SIZE) / FM8_SOUND_RATE)), Math.min(SIZE / 2, Math.ceil((high * SIZE) / FM8_SOUND_RATE))];

let unit = 0;
/** Twice the power of a sine of an amplitude of 1. */
function sinePower(): number {
  if (unit === 0) unit = 2 * spectra(Float64Array.from({ length: SIZE }, (_, n) => Math.sin((2 * Math.PI * 1000 * n) / FM8_SOUND_RATE)), SIZE, SIZE)[0]!.reduce((sum, bin) => sum + bin * bin, 0);
  return unit;
}

/** The mean power of a sound by the bin, a sine of an amplitude of 1 being a half. */
export function floorSpectrum(sound: Float64Array): Float64Array {
  const power = new Float64Array(SIZE / 2 + 1);
  // The first and the last window hang over the ends of the sound, and a sine that is cut off is a noise.
  const whole = Math.floor(sound.length / (SIZE / 2)) - 1;
  const frames = spectra(sound, SIZE, SIZE / 2).slice(...(whole > 0 ? [1, 1 + whole] : [0]));
  for (const bins of frames) for (let at = 0; at < power.length; at++) power[at] = power[at]! + (bins[at] ?? 0) ** 2 / frames.length / sinePower();
  return power;
}

/** A part's sound by the bin behind its filter, whose gains are over the refit's bins. */
export const floorBehind = (power: Float64Array, gain: ArrayLike<number> | null): Float64Array => (gain ? power.map((one, at) => one * gain[Math.min(gain.length - 1, Math.round(at / COARSER))]!) : power);

/** The power of a spectrum in the bands of `NOISE_BAND_EDGES`: all of it, or what of it is a floor between partials. */
export function floorBands(power: ArrayLike<number>, floor: boolean): Float64Array {
  return Float64Array.from({ length: BANDS }, (_, band) => {
    const [low, high] = [NOISE_BAND_EDGES[band]!, NOISE_BAND_EDGES[band + 1]!];
    const [first, past] = binsOf(low, high);
    let all = 0;
    for (let bin = first; bin < past; bin++) all += power[bin]!;
    if (!floor) return all;
    const [from, to] = binsOf(low / REACH, high * REACH);
    if (to - from < BINS_LEAST) return 0;
    const sorted = Array.from({ length: to - from }, (_, i) => power[from + i]!).sort((a, b) => a - b);
    return Math.min(all, (sorted[sorted.length >> 1]! / MIDDLE) * (past - first));
  });
}

/** What is further than this under the loudest band of a note counts as this far under it, and what the operators have to bring, in dB. */
const FLOORS_DEEPEST_DB = 60;
const FLOORS_NEARER_DB = 0.1;
/** How much lower than what is missing in one note the operators are tried. */
const FLOOR_DOWN_DB = [0, 3, 6];

export interface FloorFit {
  bands: Fs1rNoiseBand[];
  /** The Amp Velocity Sens whose level from note to note goes nearest as what is missing does, null where one note alone is known. */
  velocitySens: number | null;
  /** Which of the notes the bands have their levels at. */
  at: number;
}

/** A note at a velocity, in one unit: FM8's floor, the whole of its sound, and the floor of the parts. */
export interface FloorAt {
  velocity: number;
  floor: Float64Array;
  all: Float64Array;
  ours: Float64Array;
}

/** How much of a floor is where some unvoiced operators are, in dB. */
const levelIn = (floor: ArrayLike<number>, shape: Float64Array): number => 10 * Math.log10(shape.reduce((sum, one, band) => sum + one * floor[band]!, 0) / shape.reduce((sum, one) => sum + one * one, 1e-30) + 1e-20);

/** What the parts are short of in a note. */
const missingIn = ({ floor, all, ours }: FloorAt): Float64Array =>
  floor.map((power, band) => {
    const about = Math.max(...all.slice(Math.max(0, band - BEHIND_BANDS), band + BEHIND_BANDS + 1));
    return ours[band]! < SHORT_SHARE * power && power > about * 10 ** (BEHIND_DB / 10) ? power - ours[band]! : 0;
  });

/** How far the floors of the notes are from FM8's with an added power in each, in dB: too much counts double, and a band by how loud it is in the note. */
function floorsOff(notes: readonly FloorAt[], added: readonly (ArrayLike<number> | null)[]): number {
  let [sum, all] = [0, 0];
  notes.forEach((note, k) => {
    const most = Math.max(...note.all);
    const under = (power: number): number => Math.max(-FLOORS_DEEPEST_DB, 10 * Math.log10(power / most + 1e-20));
    note.floor.forEach((power, band) => {
      const has = note.ours[band]! + (added[k]?.[band] ?? 0);
      // A band too narrow for a floor to be read in has none known: only more than the whole sound is too much there.
      const [wanted, ours] = [under(power > 0 ? power : Math.min(has, note.all[band]!)), under(has)];
      const count = 10 ** (Math.max(wanted, ours) / 40);
      sum += count * (ours > wanted ? 2 : 1) * (ours - wanted) ** 2;
      all += count;
    });
  });
  return Math.sqrt(sum / all);
}

/**
 * The unvoiced operators for the floor that is missing, fitted on the note from which they serve all of them best: a
 * floor that comes in with the velocity is hardly there at the middle of it. None where the notes are as near without.
 * @param notes the first the one the parts are set by, the others a soft and a hard one
 * @param leaves what the filter behind the operators leaves of a power in each band, in each of the notes
 */
export function fitFloor(notes: readonly FloorAt[], leaves: readonly (ArrayLike<number> | null)[]): FloorFit {
  const missing = notes.map(missingIn);
  let best: FloorFit = { bands: [], velocitySens: null, at: 0 };
  let least = floorsOff(notes, notes.map(() => null)) - FLOORS_NEARER_DB;
  notes.forEach((note, at) => {
    if (!(noiseLoudness(missing[at]!) > noiseLoudness(note.all) * 10 ** (HEARD_DB / 10))) return;
    const behind = leaves[at];
    const { bands } = fitNoise(missing[at]!, OPERATORS_MOST, null, behind ? { noise: new Float64Array(BANDS).fill(1), operators: behind } : null, NARROWEST);
    if (bands.length === 0) return;
    const own = fs1rNoisePowers(bands);
    for (let sens = -7; sens <= 7; sens++) {
      if (notes.length < 2 && sens !== 0) continue;
      for (const down of FLOOR_DOWN_DB) {
        const added = notes.map(({ velocity }, k) => {
          const gain = 10 ** ((fs1rVelocityDb(sens, velocity) - fs1rVelocityDb(sens, note.velocity) - down) / 10);
          return own.map((power, band) => power * gain * (leaves[k]?.[band] ?? 1));
        });
        const off = floorsOff(notes, added);
        if (off < least) [best, least] = [{ bands: bands.map((band) => ({ ...band, levelDb: band.levelDb - down })), velocitySens: notes.length < 2 ? null : sens, at }, off];
      }
    }
  });
  return best;
}

/** How much of a floor is where some unvoiced operators are, in dB. */
export const floorLevel = (floor: ArrayLike<number>, bands: readonly Fs1rNoiseBand[]): number => levelIn(floor, fs1rNoisePowers(bands));
