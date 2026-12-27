// FM8 to FS1R, by Wouter van Nifterick
/**
 * Where FM8's sound is a noise and the operators of a conversion fall short of it: what unvoiced operators have to add.
 *
 * An FM8 operator that feeds itself or stands in a ring at a high amount is chaotic: its sound is a noise over the
 * whole range. The FS1R's Feedback is a mean of two samples and its forms fall towards the top, so that the same
 * algorithm hisses less.
 */
import { spectra } from "../spectrum/score/frames";

import { FM8_SOUND_RATE } from "./fm8Sound";
import { fitNoise, fs1rNoisePowers, NOISE_BAND_EDGES, noiseLoudness, type Fs1rNoiseBand } from "./noiseFit";
import { fs1rVelocityDb } from "./velocity";
import { REFIT_FRAME, refitBandEdges, refitBands, refitWanted } from "./soundRefit";

const SIZE = 8192;
/** The least bins a band is judged by. */
const BINS_LEAST = 6;
/** The geometric mean of a band's bins over their mean from which it is a noise: 1 for a white one, near 0 for partials. */
const NOISE_FLATNESS = 0.7;
/** How far under its loudest frame a band is still listened to, as a share of the power. */
const FRAME_LEAST = 1e-4;
/** The same within one frame, where a white noise has e to the minus Euler's constant, 0.56. */
const FRAME_FLATNESS = 0.4;
/** The hiss is worth an operator where it lies no further under the whole sound than this, in dB as the ear weighs it. */
const HEARD_DB = -22;
const OPERATORS_MOST = 2;
/** The operators fall short of a band where they have less than this share of its power: 4 dB under it. */
const SHORT_SHARE = 0.4;
/** The share of the whole sound's loudness that is a noise, from which its operators are taken to hiss at all: 0.7 to 1 in those that do, and 0.2 in partials that lie close. */
export const NOISY_SHARE = 0.5;
/** And from which nothing but a noise is heard: the operators' own way of hissing, which comes and goes with their phases, is worth less than unvoiced ones. */
const PURE_SHARE = 0.9;
/** The narrowest band a pure noise is made of: two narrower ones side by side are two notes, where FM8 has none. */
const PURE_NARROWEST = 10;
const PURE_OPERATORS = 3;
/** Seconds from one reading of a noise's course to the next, and how far a band is followed down, in dB. */
export const NOISE_COURSE_STEP = 0.02;
const COURSE_FLOOR_DB = 60;
const COURSE_ROUNDS = 40;

/** The bands of `NOISE_BAND_EDGES` in which a sound is a noise. */
export function noisyBands(sound: Float64Array): boolean[] {
  const frames = spectra(sound, SIZE, SIZE / 2).slice(1, -1);
  return NOISE_BAND_EDGES.slice(1).map((high, band) => {
    const [from, to] = [NOISE_BAND_EDGES[band]!, high].map((hz) => Math.ceil((hz * SIZE) / FM8_SOUND_RATE)) as [number, number];
    const [first, past] = [from, Math.min(to, SIZE / 2)];
    if (past - first < BINS_LEAST) return false;
    // Every frame counts the same, so that a noise that dies away is one; partials that lie close are still the same in all of them.
    const powers = frames.map((bins) => bins.subarray(first, past).reduce((sum, one) => sum + one * one, 0) / (past - first));
    const most = Math.max(...powers);
    if (!(most > 0)) return false;
    const mean = new Float64Array(past - first);
    let [count, within] = [0, 0];
    frames.forEach((bins, frame) => {
      if (powers[frame]! < FRAME_LEAST * most) return;
      count++;
      let logs = 0;
      for (let bin = first; bin < past; bin++) {
        const share = bins[bin]! ** 2 / powers[frame]!;
        mean[bin - first]! += share;
        logs += Math.log(share + 1e-30);
      }
      within += Math.exp(logs / mean.length);
    });
    return within > FRAME_FLATNESS * count && Math.exp(mean.reduce((sum, one) => sum + Math.log(one / count + 1e-30), 0) / mean.length) > NOISE_FLATNESS;
  });
}

/** The power of a sound in the bands of `NOISE_BAND_EDGES`, in a unit of its own. */
function bandPowers(sound: Float64Array): number[] {
  const frames = spectra(sound, SIZE, SIZE / 2).slice(1, -1);
  return NOISE_BAND_EDGES.slice(1).map((high, band) => {
    const [first, past] = [NOISE_BAND_EDGES[band]!, high].map((hz) => Math.min(SIZE / 2, Math.ceil((hz * SIZE) / FM8_SOUND_RATE))) as [number, number];
    return frames.reduce((sum, bins) => sum + bins.subarray(first, past).reduce((all, one) => all + one * one, 0), 0);
  });
}

let unit = 0;
/** The refit's power of a sine at an amplitude of 1. */
function sinePower(): number {
  if (unit === 0) unit = refitBands(Float64Array.from({ length: 4096 }, (_, n) => Math.sin((2 * Math.PI * 1000 * n) / FM8_SOUND_RATE))).reduce((sum, one) => sum + one, 0);
  return unit;
}

/** Powers by the refit's band in the noise's, with a sine of an amplitude of 1 at a half. */
const inNoiseBands = (powers: Float64Array): number[] =>
  NOISE_BAND_EDGES.slice(1).map((high, band) => {
    const low = NOISE_BAND_EDGES[band]!;
    let sum = 0;
    powers.forEach((power, k) => {
      const over = Math.log(Math.min(high, refitBandEdges[k + 1]!) / Math.max(low, refitBandEdges[k]!));
      if (over > 0) sum += (power * over) / Math.log(refitBandEdges[k + 1]! / refitBandEdges[k]!);
    });
    return sum / sinePower() / 2;
  });

/** An unvoiced operator at its loudest, with its level over the note in dB, a value every `NOISE_COURSE_STEP`. */
export interface Fs1rNoiseCourse {
  band: Fs1rNoiseBand;
  levels: Float64Array;
}

/** The powers by band of a sound, a frame every `NOISE_COURSE_STEP`. */
function framesOf(sound: Float64Array): number[][] {
  const seconds: number[] = [];
  for (let at = 0; at + REFIT_FRAME < sound.length / FM8_SOUND_RATE; at += NOISE_COURSE_STEP) seconds.push(at);
  return refitWanted(sound, seconds).map(inNoiseBands);
}

/** The share of a sound's loudness that is a noise, 0 to 1. */
export function noiseShare(sound: Float64Array): number {
  const noisy = noisyBands(sound);
  if (!noisy.includes(true)) return 0;
  const frames = framesOf(sound);
  const mean = NOISE_BAND_EDGES.slice(1).map((_, band) => frames.reduce((sum, powers) => sum + powers[band]!, 0));
  return noiseLoudness(mean.map((power, band) => (noisy[band] ? power : 0))) / noiseLoudness(mean);
}

/**
 * The unvoiced operators that make a sound with nothing in it but a noise, each with its own course: what gets darker as
 * it dies away does so here. None where the sound has more to it.
 * @param sound FM8's at a pitch that stands, by which it is judged: a tone that sweeps looks like a noise
 * @param played FM8's as it is played, where that is another; both from the key on past the key off
 */
export function fitPureNoise(sound: Float64Array, played?: () => Float64Array): Fs1rNoiseCourse[] {
  if (!(noiseShare(sound) >= PURE_SHARE)) return [];
  const frames = framesOf(played ? played() : sound);
  // A quiet stretch of another colour counts by its amplitude, not its power.
  const whole = frames.map((powers) => Math.sqrt(powers.reduce((sum, one) => sum + one, 0)));
  const wanted = NOISE_BAND_EDGES.slice(1).map((_, band) => frames.reduce((sum, powers, frame) => sum + (whole[frame]! > 0 ? powers[band]! / whole[frame]! : 0), 0));
  const shapes = fitNoise(wanted, PURE_OPERATORS, null, null, PURE_NARROWEST).bands.map((band) => ({ band, powers: fs1rNoisePowers([{ ...band, levelDb: 0 }]) }));
  const gains = frames.map((powers) => {
    const all = powers.reduce((sum, one) => sum + one, 0);
    const floor = all * 1e-4 + 1e-20;
    const own = shapes.map(({ powers: shape }) => all / Math.max(1e-30, shape.reduce((sum, one) => sum + one, 0)) / shapes.length);
    for (let round = 0; round < COURSE_ROUNDS; round++) {
      const model = powers.map((_, band) => floor + shapes.reduce((sum, { powers: shape }, j) => sum + own[j]! * shape[band]!, 0));
      const [ups, downs] = [shapes.map(() => 0), shapes.map(() => 0)];
      powers.forEach((power, band) => {
        const v = model[band]!;
        shapes.forEach(({ powers: shape }, j) => {
          ups[j]! += ((power + floor) / (v * v)) * shape[band]!;
          downs[j]! += shape[band]! / v;
        });
      });
      own.forEach((gain, j) => (own[j] = downs[j]! > 0 ? gain * Math.sqrt(ups[j]! / downs[j]!) : 0));
    }
    return own;
  });
  return shapes.flatMap(({ band }, j): Fs1rNoiseCourse[] => {
    // A noise read in short frames goes up and down by itself.
    const levels = Float64Array.from(gains, (_, frame) => {
      const near = gains.slice(Math.max(0, frame - 1), frame + 2);
      return 10 * Math.log10(near.reduce((sum, own) => sum + own[j]!, 0) / near.length + 1e-20);
    });
    const top = Math.max(...levels);
    return top > -100 ? [{ band: { ...band, levelDb: top }, levels: levels.map((level) => Math.max(level - top, -COURSE_FLOOR_DB)) }] : [];
  });
}

/**
 * The unvoiced operators for what is missing of a noise.
 * @param sound FM8's
 * @param wanted its power by the refit's band
 * @param short what of it the operators leave
 * @returns each with the level that an amplitude of 1 in the unit of `sound` has at 0 dB; none where it is not heard
 */
export function fitHiss(sound: Float64Array, wanted: Float64Array, short: Float64Array): Fs1rNoiseBand[] {
  const noisy = noisyBands(sound);
  if (!noisy.includes(true)) return [];
  const all = inNoiseBands(wanted);
  if (!(noiseLoudness(all.map((power, band) => (noisy[band] ? power : 0))) > NOISY_SHARE * noiseLoudness(all))) return [];
  const missing = inNoiseBands(short).map((power, band) => (noisy[band] && power > (1 - SHORT_SHARE) * all[band]! ? power : 0));
  // The refit's bands end under the hearing's: the noise goes on over them as FM8's does.
  const last = missing.reduce((top, power, band) => (power > 0 ? band : top), -1);
  if (last > 0 && last < missing.length - 1) {
    const heard = bandPowers(sound);
    for (let band = last + 1; band < missing.length; band++) missing[band] = noisy[band] ? (missing[last]! * heard[band]!) / Math.max(1e-30, heard[last]!) : 0;
  }
  if (!(noiseLoudness(missing) > noiseLoudness(all) * 10 ** (HEARD_DB / 10))) return [];
  return fitNoise(missing, OPERATORS_MOST).bands;
}

/** How far under its level in the note it was fitted on a hiss is still followed in another, in dB. */
const FOLLOWED_DB = 30;

/** What sets a hiss at every velocity: how much lower than fitted, and the Amp Velocity Sens. */
export interface HissCourse {
  downDb: number;
  velocitySens: number;
}

/**
 * The level and the Amp Velocity Sens of an unvoiced operator that go nearest with what FM8 has there from note to note.
 * Too much of a hiss is worse than too little.
 * @param notes the power by band of the refit in every note, and which of them the operator was fitted on
 */
export function followHiss(band: Fs1rNoiseBand, notes: readonly { velocity: number; wanted: Float64Array }[], fitted: number): HissCourse {
  const shape = fs1rNoisePowers([band]);
  const levels = notes.map(({ wanted }) => 10 * Math.log10(inNoiseBands(wanted).reduce((sum, power, at) => sum + power * shape[at]!, 1e-30)));
  const over = levels.map((level) => Math.max(-FOLLOWED_DB, level - levels[fitted]!));
  let best: HissCourse = { downDb: 0, velocitySens: 0 };
  let least = Infinity;
  for (let velocitySens = 0; velocitySens <= 7; velocitySens++) {
    for (let downDb = 0; downDb <= FOLLOWED_DB; downDb++) {
      const off = notes.reduce((sum, { velocity }, k) => {
        const by = fs1rVelocityDb(velocitySens, velocity) - fs1rVelocityDb(velocitySens, notes[fitted]!.velocity) - downDb - over[k]!;
        return sum + (by > 0 ? 2 : 1) * by * by;
      }, 0);
      if (off < least - 1e-9) [best, least] = [{ downDb, velocitySens }, off];
    }
  }
  return best;
}
