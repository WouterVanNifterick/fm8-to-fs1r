// FM8 to FS1R, by Wouter van Nifterick
/**
 * Bands of overtones on operators of their own: what the FS1R's operators leave short of FM8's sound over
 * the partials they have. FM8's operators bend and feed each other harder the harder a key is struck, with a feedback
 * for each, and the FS1R has one feedback a part that takes nothing of the velocity. One formant operator has all the
 * harmonics of the note about its centre, with a level by velocity and an envelope of its own.
 */
import { FORM } from "../spectrum/patch/voice";
import { formantAt } from "../spectrum/structure/explainHarmonics";
import { FM8_SOUND_RATE } from "./fm8Sound";
import { refitBandEdges, refitWanted } from "./soundRefit";
import { fs1rVelocityDb } from "./velocity";

/** The sound in one view of the search: the powers by its bands that FM8 has and that the operators make. */
export interface OvertoneView {
  noteHz: number;
  velocity: number;
  /** Seconds into the note. */
  second: number;
  weight: number;
  wanted: ArrayLike<number>;
  has: ArrayLike<number>;
}

export interface Overtone {
  /** The centre on `noteHz` of the first view. */
  hz: number;
  skirt: number;
  width: number;
  /** Amplitude at the top of its envelope at a velocity that takes nothing off, 1 a sine's. */
  amplitude: number;
  velocitySens: number;
  /** Its course from the key on: dB under its top. */
  course: Float64Array;
}

const BANDS = refitBandEdges.length - 1;
const FLOOR_DB = 48;
const BAND_MOST_DB = 24;
/** Centres in thirds of an octave: under the first a formant is heard as a tone. */
const CENTRES = Array.from({ length: 13 }, (_, i) => 800 * 2 ** (i / 3)).filter((hz) => hz < 13000);
const WIDTHS = [0, 15, 30, 45, 60];
const SKIRTS = [0, 2, 4];
const SENSES = [0, 2, 4, 7];
/** Levels tried about the one that fills the centre's band in the view it is shortest in. */
const LEVELS_DB = [-9, -6, -3, 0, 3];
/** What one has to bring, as a share of how far the sound is off and in dB. */
const WORTH_SHARE = 0.97;
const WORTH_DB = 0.08;
/** Bands to each side that count with a band. */
const WIDE_REACH = 2;

const dB = (power: number): number => 10 * Math.log10(power + 1e-30);

/** The power a sine of amplitude 1 has in a frame of the search's bands. */
let sinePower = 0;
function powerOfSine(): number {
  if (sinePower === 0) {
    const sound = Float64Array.from({ length: FM8_SOUND_RATE }, (_, n) => Math.sin((2 * Math.PI * 1000 * n) / FM8_SOUND_RATE));
    sinePower = refitWanted(sound, [0.2])[0]!.reduce((sum, one) => sum + one, 0);
  }
  return sinePower;
}

const shapes = new Map<string, Float64Array>();
/** A formant's powers by the band at an amplitude of 1. */
function bandsOf(noteHz: number, hz: number, width: number, skirt: number): Float64Array {
  const key = `${noteHz.toFixed(3)} ${hz.toFixed(1)} ${width} ${skirt}`;
  let bands = shapes.get(key);
  if (!bands) {
    bands = new Float64Array(BANDS);
    const K = Math.max(2, Math.floor(refitBandEdges[BANDS]! / noteHz));
    const { re, im } = formantAt({ K, f0Hz: noteHz }, hz / noteHz, width, skirt).states[0]!;
    for (let k = 1; k <= K; k++) {
      const band = refitBandEdges.findIndex((edge) => edge > k * noteHz) - 1;
      if (band >= 0) bands[band]! += (re[k]! ** 2 + im[k]! ** 2) * powerOfSine();
    }
    if (shapes.size > 20000) shapes.clear();
    shapes.set(key, bands);
  }
  return bands;
}

const widened = (bands: ArrayLike<number>): Float64Array => {
  const wide = new Float64Array(BANDS);
  for (let k = 0; k < BANDS; k++) for (let j = Math.max(0, k - WIDE_REACH); j <= Math.min(BANDS - 1, k + WIDE_REACH); j++) wide[k]! += bands[j]! / (1 + Math.abs(j - k));
  return wide;
};

/**
 * @param frames how many frames the views' powers are the sums of
 * @param courseOf FM8's course about a frequency from the key on, in dB under its top, and its value at a second
 */
export function fitOvertones(views: readonly OvertoneView[], frames: number, most: number, courseOf: (hz: number) => { course: Float64Array; at: (second: number) => number }): Overtone[] {
  const top = Math.max(...views.map(({ wanted }) => Math.max(...Array.from(wanted))));
  if (!(top > 0) || most <= 0) return [];
  const wide = views.map((view) => {
    const [wanted, has] = [widened(view.wanted), widened(view.has)];
    const own = Math.max(...wanted);
    const floor = own * 10 ** (-FLOOR_DB / 10);
    return { wanted, has, floor, own, wantedDb: wanted.map((power) => dB(Math.max(power, floor))) };
  });
  const offOf = (added: readonly (Float64Array | null)[]): number => {
    let [sum, all] = [0, 0];
    wide.forEach(({ wantedDb, has, floor, own }, v) => {
      const more = added[v];
      const count = views[v]!.weight;
      for (let k = 0; k < BANDS; k++) {
        const got = has[k]! + (more ? more[k]! : 0);
        const b = got > floor ? dB(got) : dB(floor);
        const a = wantedDb[k]!;
        const w = count * 10 ** ((Math.max(a, b) - dB(own)) / 40);
        sum += w * Math.min(BAND_MOST_DB ** 2, (a - b) ** 2);
        all += w;
      }
    });
    return Math.sqrt(sum / all);
  };
  const found: Overtone[] = [];
  const nothing = views.map(() => null);
  let off = offOf(nothing);
  const base = views[0]!.noteHz;
  while (found.length < most) {
    let best: (Overtone & { off: number; adds: Float64Array[] }) | null = null;
    for (const hz of CENTRES) {
      // Only where something is missing.
      const at = refitBandEdges.findIndex((edge) => edge > hz) - 1;
      const short = wide.map(({ wanted, has }) => wanted[at]! - has[at]!);
      if (!short.some((one, v) => one > 0.5 * wide[v]!.wanted[at]! && wide[v]!.wanted[at]! > wide[v]!.floor)) continue;
      const { course, at: courseAt } = courseOf(hz);
      for (const velocitySens of SENSES) {
        const gains = views.map(({ velocity, second }) => 10 ** ((courseAt(second) + fs1rVelocityDb(velocitySens, velocity)) / 10));
        for (const width of WIDTHS) {
          for (const skirt of SKIRTS) {
            const own = views.map(({ noteHz }) => widened(bandsOf(noteHz, (hz * noteHz) / base, width, skirt)));
            // The level that fills the band where it is shortest in proportion.
            const fills = Math.max(...short.map((one, v) => (one > 0 ? one / Math.max(1e-30, own[v]![at]! * gains[v]! * frames) : 0)));
            if (!(fills > 0) || !Number.isFinite(fills)) continue;
            for (const level of LEVELS_DB) {
              const power = fills * 10 ** (level / 10);
              const adds = own.map((bands, v) => bands.map((one) => one * gains[v]! * frames * power));
              const tried = offOf(adds);
              if (best === null || tried < best.off) best = { hz, skirt, width, amplitude: Math.sqrt(power), velocitySens, course, off: tried, adds };
            }
          }
        }
      }
    }
    if (!best || best.off > off * WORTH_SHARE || best.off > off - WORTH_DB) break;
    const { off: now, adds, ...one } = best;
    off = now;
    wide.forEach(({ has }, v) => adds[v]!.forEach((power, k) => (has[k]! += power)));
    found.push(one);
  }
  return found;
}

export const OVERTONE_FORM = FORM.formant;
