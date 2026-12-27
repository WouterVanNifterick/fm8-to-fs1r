// FM8 to FS1R, by Wouter van Nifterick
/**
 * X's noise as FS1R unvoiced operators.
 *
 * FM8's noise is a low pass on white noise with a peak at its corner by the Resonance, through X's saturator
 * (`fm8X.ts`). It does not follow the key. An FS1R unvoiced operator is a band of noise about a centre, as wide
 * and as steep as its Band Width and Skirt say, and outside the algorithm: a voice has eight beside its voiced
 * operators (`spectrum`, `envelope/unvoiced`). At Freq Scaling 0 its centre stands still as FM8's
 * corner does.
 *
 * `fm8NoisePowers` is what the noise adds to what leaves X, as a power in each sixth of an octave from 20 Hz to
 * 20 kHz. Where operators send into X too, the saturator bends the noise by what they send, the operators taken
 * as sines at the level they send at their loudest. The noise is then what is random in what leaves the
 * saturator: the difference of two runs of the noise with the same operators. What the noise does to the
 * operators' own partials, louder or softer with it there, is no noise and is not in it.
 *
 * The saturator's slope goes up and down with what the operators send, which does two things to the noise. The
 * slope's mean passes the noise as it is: that part stands where the noise is, whatever the operators play. The
 * slope's movement lays the noise about the partials of what the operators leave the saturator as: that part
 * goes with the key as they do. `fm8NoiseParts` takes the first as the noise times the mean slope, and the rest
 * as the second where its bands an octave up are nearer its bands moved by an octave than its bands as they
 * are; a wide noise about partials that lie close is where it was, and then all of it stands. What stands goes
 * on operators at Freq Scaling 0, what moves on operators at Freq Scaling 99, whose centres are ratios to the
 * note.
 *
 * `fitNoise` lays such powers on a few unvoiced operators. The candidates are operators on a ladder of centres
 * a sixth of an octave apart from 10 Hz up, in fifteen shapes; a low centre makes of the two sides of a band
 * one low pass, which is what FM8's noise is at no resonance. Where the noise has a peak (`fm8NoisePeakHz`), which
 * is a pitch to the ear at a high Resonance, the ladder is moved so that a rung lies within an eighth of a
 * semitone of it. Operators are taken one at a time, each the one that brings the sum nearest with its own
 * level free, then all levels are settled together; after that each
 * operator in turn is exchanged for the candidate that does better in its place, so that the first one taken,
 * which was the best alone, does not hold the others to it. The distance is Itakura and Saito's, which weighs a
 * band by the ratio of model to noise and not by its power, over a floor 50 dB under the strongest band (the
 * bench's way with a recording's noise, `analysers/noiseBands`). The bands are weighed by the A curve first, so
 * that the floor leaves out what lies under the strongest band as the ear has it: a rumble at 20 Hz does not
 * take the operators from what is heard above it. Last the levels are moved together until the operators' sum
 * has the noise's weighted power, which is what the fit gives up where no shape meets the noise.
 *
 * A noise that goes on through Z is heard through Z's filters, and its operators through the FS1R filter that
 * stands for them, which is not the same filter (`fitFilter`). The fit is then made behind the filters: the
 * noise as Z leaves it against the candidates as the FS1R filter leaves them. Where that filter takes more of a
 * band than Z does, an operator is raised by `FILTER_MADE_UP_DB` at the most to make up for it, and the fit is
 * judged by what is truly left. The operators nearest the noise before any filter, their levels settled behind
 * this one, are tried as well, and the nearer of the two is the fit.
 *
 * The level of an operator is stated against a voiced sine operator at the same Output Level. On the engine an
 * unvoiced operator's noise is `UNVOICED_OVER_MODEL_DB` over what the model of its walk says there, alike in
 * every band, for every shape and algorithm tried (`spectrum`, `envelope/unvoiced`); the operators'
 * levels are stated less that.
 */

export { UNVOICED_OVER_MODEL_DB };

import { psdAt, welchPsd } from "../analysis/analyze/fit/psd";
import { unvoicedBaseband, unvoicedLinePower, type UnvoicedBaseband, type UnvoicedSetting } from "../analysis/analyze/fit/unvoicedModel";
import { unvoicedFixedBytes, unvoicedFixedHz, unvoicedNoisePower, UNVOICED_OVER_MODEL_DB } from "../spectrum/envelope/unvoiced";

import { FM8_FILTER_RATE } from "./fm8Filter";
import { fm8NoiseCutoffHz, fm8NoiseDensity, fm8NoiseSamples, fm8Saturate, fm8SaturatorShape, type Fm8XSetting } from "./fm8X";

const BANDS_AN_OCTAVE = 6;
const LOWEST_HZ = 20;
const BANDS = 60;

/** The edges of the bands a noise is looked at in: sixths of an octave from 20 Hz to 20.5 kHz. */
export const NOISE_BAND_EDGES: readonly number[] = Array.from({ length: BANDS + 1 }, (_, k) => LOWEST_HZ * 2 ** (k / BANDS_AN_OCTAVE));

/** A band's density is read at places no further apart than this, and at four places at the least. */
const READ_EVERY_HZ = 8;

/** The A curve's gain on a power at a frequency (IEC 61672): 1 at 1 kHz, 0.00001 at 20 Hz. */
function aWeight(hz: number): number {
  const f2 = hz * hz;
  const r = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return (r * 10 ** (2 / 20)) ** 2;
}

/** What each band counts as the ear has it: the A curve at the band's middle. */
const HEARD: readonly number[] = Array.from({ length: BANDS }, (_, b) => aWeight(Math.sqrt(NOISE_BAND_EDGES[b]! * NOISE_BAND_EDGES[b + 1]!)));

/** A noise's power as the ear weighs it: its power in each band of `NOISE_BAND_EDGES` times the A curve there, summed. */
export function noiseLoudness(powers: ArrayLike<number>): number {
  let sum = 0;
  for (let b = 0; b < BANDS; b++) sum += (powers[b] ?? 0) * HEARD[b]!;
  return sum;
}

/** A density summed into the bands. */
function bandPowers(density: (hz: number) => number): Float64Array {
  const out = new Float64Array(BANDS);
  for (let b = 0; b < BANDS; b++) {
    const low = NOISE_BAND_EDGES[b]!;
    const high = NOISE_BAND_EDGES[b + 1]!;
    const reads = Math.max(4, Math.ceil((high - low) / READ_EVERY_HZ));
    let sum = 0;
    for (let i = 0; i < reads; i++) sum += density(low + ((i + 0.5) * (high - low)) / reads);
    out[b] = (sum * (high - low)) / reads;
  }
  return out;
}

/** Numbers from 0 up to 1 that come out the same every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A sine an operator sends into X: its frequency and the amplitude that arrives, 1 an operator's at an amount of 100. */
export interface Fm8XSender {
  hz: number;
  amplitude: number;
  /** The part of `hz` that goes with the key, the ratio times the note's frequency; the rest is the offset. Left out, all of it. */
  keyHz?: number;
}

/** The noise's highest samples over its root mean square, as far as the saturator's bend is looked for. */
const NOISE_CREST = 4;
/** Under this share of the way to the saturator's top its bend is left out: 0.3 dB at the very top of the noise. */
const STRAIGHT_UP_TO = 0.07;
/** Six seconds of noise, read in segments of 8,192 samples. */
const SIMULATED_SAMPLES = 1 << 18;
const SEGMENT = 8192;

/** X's noise through the saturator in bands: what the saturator's mean slope passes, the rest, and the operators alone. */
interface Through {
  /** The noise as it is, times the saturator's mean slope for it. */
  passed: Float64Array;
  /** What else is random in what leaves the saturator: the noise as the operators' movement over the slope gates it. */
  gated: Float64Array;
  /** What the operators alone leave the saturator as. */
  tone: Float64Array;
}

function through(setting: Fm8XSetting, senders: readonly Fm8XSender[], rate: number): Through {
  const tone = new Float64Array(BANDS);
  const gated = new Float64Array(BANDS);
  if (setting.bypass || !(setting.noiseAmplitude > 0)) return { passed: new Float64Array(BANDS), gated, tone };
  const { gain, level, asymmetry } = fm8SaturatorShape(setting);
  const one = new Float64Array(1);
  const density = (hz: number): number => {
    one[0] = hz;
    return hz < rate / 2 ? fm8NoiseDensity(setting, one, rate, one)[0]! : 0;
  };
  const sent = senders.filter((sender) => sender.amplitude > 0);
  // The noise's own power in each band, before the saturator: its density is known.
  const own = bandPowers(density);
  if (sent.length === 0) {
    // Far under the top the saturator is its gain alone.
    let power = 0;
    for (let hz = 0.5; hz < rate / 2; hz *= 1.02) power += density(hz) * hz * Math.log(1.02);
    if ((NOISE_CREST * Math.sqrt(power) * gain) / (2 * level * asymmetry) < STRAIGHT_UP_TO) return { passed: own.map((value) => value * gain * gain), gated, tone };
    // Else the noise itself through the saturator. What the saturator makes of each band is read off the same
    // samples with the saturator and with its gain alone, so that what a band of so many samples is off by
    // chance drops out, and laid on the known density. All of it is where the noise is.
    const noise = fm8NoiseSamples(setting, SIMULATED_SAMPLES, seeded(1), rate);
    const bent = new Float64Array(SIMULATED_SAMPLES);
    let mean = 0;
    for (let i = 0; i < SIMULATED_SAMPLES; i++) {
      bent[i] = fm8Saturate(noise[i]!, setting);
      mean += bent[i]!;
    }
    mean /= SIMULATED_SAMPLES;
    for (let i = 0; i < SIMULATED_SAMPLES; i++) bent[i] = bent[i]! - mean;
    const after = welchPsd(bent, rate, SEGMENT);
    const before = welchPsd(noise, rate, SEGMENT);
    const plain = bandPowers((hz) => psdAt(before, hz));
    const bands = bandPowers((hz) => psdAt(after, hz));
    return { passed: bands.map((value, b) => (plain[b]! > 0 ? (own[b]! * value) / plain[b]! : value)), gated, tone };
  }
  // With operators in the saturator the noise changes what they leave it as too: their partials are louder or
  // softer for it, which is their sound and no noise. Two runs of the noise with the same operators differ by
  // the noise alone, and by twice its power.
  const first = fm8NoiseSamples(setting, SIMULATED_SAMPLES, seeded(1), rate);
  const second = fm8NoiseSamples(setting, SIMULATED_SAMPLES, seeded(2), rate);
  const random = new Float64Array(SIMULATED_SAMPLES);
  const alone = new Float64Array(SIMULATED_SAMPLES);
  let aloneMean = 0;
  let across = 0;
  let within = 0;
  for (let i = 0; i < SIMULATED_SAMPLES; i++) {
    let sum = 0;
    for (const sender of sent) sum += sender.amplitude * Math.sin((2 * Math.PI * sender.hz * i) / rate);
    alone[i] = fm8Saturate(sum, setting);
    aloneMean += alone[i]!;
    random[i] = fm8Saturate(sum + first[i]!, setting) - fm8Saturate(sum + second[i]!, setting);
    const noise = first[i]! - second[i]!;
    across += random[i]! * noise;
    within += noise * noise;
  }
  // The saturator's mean slope for the noise: what of the noise leaves it as it came, on a line through both.
  const slope = within > 0 ? across / within : 0;
  aloneMean /= SIMULATED_SAMPLES;
  for (let i = 0; i < SIMULATED_SAMPLES; i++) {
    alone[i] = alone[i]! - aloneMean;
    random[i] = (random[i]! - slope * (first[i]! - second[i]!)) * Math.SQRT1_2;
  }
  const rest = welchPsd(random, rate, SEGMENT);
  const left = welchPsd(alone, rate, SEGMENT);
  return { passed: own.map((value) => value * slope * slope), gated: bandPowers((hz) => psdAt(rest, hz)), tone: bandPowers((hz) => psdAt(left, hz)) };
}

/**
 * What X's noise adds to what leaves X, as a power in each band of `NOISE_BAND_EDGES`, 1 the square of an
 * operator's amplitude at an amount of 100. All 0 with the Saturator Bypass on, which takes the noise away.
 * @param senders the sines the operators send into X at the same time
 */
export function fm8NoisePowers(setting: Fm8XSetting, senders: readonly Fm8XSender[] = [], rate = FM8_FILTER_RATE): Float64Array {
  const { passed, gated } = through(setting, senders, rate);
  return passed.map((value, band) => value + gated[band]!);
}

/** X's noise as the saturator leaves it, by what it does when the operators in the saturator play another key. */
export interface Fm8NoiseParts {
  /** What stays where it is, as a power in each band. */
  standing: Float64Array;
  /** What lies about the operators' partials and goes with them, with the operators where `hz` has them. */
  moving: Float64Array;
  /** What the operators alone leave the saturator as. */
  tone: Float64Array;
}

/** The bands in an octave. */
const OCTAVE = 6;
/** Bands this far under the strongest, as the ear weighs them, are not looked at to see what a noise does with the key. */
const LOOKED_AT = 1e-3;

/**
 * Whether a noise in bands goes with the operators: its bands with the operators an octave off are nearer its
 * bands moved by an octave than its bands as they are.
 * @param octaves 1 for the operators an octave up, -1 for an octave down
 */
function goesWithTheKey(here: Float64Array, there: Float64Array, octaves: number): boolean {
  let top = 0;
  for (let b = 0; b < BANDS; b++) top = Math.max(top, here[b]! * HEARD[b]!, there[b]! * HEARD[b]!);
  if (!(top > 0)) return false;
  let moved = 0;
  let stayed = 0;
  for (let b = 0; b < BANDS; b++) {
    const from = b - octaves * OCTAVE;
    if (from < 0 || from >= BANDS) continue;
    if (Math.max(there[b]!, here[b]!, here[from]!) * HEARD[b]! < top * LOOKED_AT) continue;
    const least = (top * LOOKED_AT * 0.1) / HEARD[b]!;
    const now = Math.log10(Math.max(there[b]!, least));
    moved += (now - Math.log10(Math.max(here[from]!, least))) ** 2;
    stayed += (now - Math.log10(Math.max(here[b]!, least))) ** 2;
  }
  return moved < stayed;
}

/**
 * X's noise in the part that stands still and the part that goes with the operators in the saturator.
 * With no operator there, or none that follows the key, all of it stands.
 */
export function fm8NoiseParts(setting: Fm8XSetting, senders: readonly Fm8XSender[] = [], rate = FM8_FILTER_RATE): Fm8NoiseParts {
  const here = through(setting, senders, rate);
  const standing = Float64Array.from(here.passed);
  const moving = new Float64Array(BANDS);
  const keyed = senders.filter((sender) => sender.amplitude > 0 && (sender.keyHz ?? sender.hz) > 0);
  let follows = false;
  if (keyed.length > 0 && here.gated.some((value) => value > 0)) {
    // The operators an octave up, or down where one of them would pass a third of the rate.
    const octaves = keyed.every((sender) => sender.hz + (sender.keyHz ?? sender.hz) < rate / 3) ? 1 : -1;
    const there = through(
      setting,
      senders.map((sender) => ({ ...sender, hz: sender.hz + (2 ** octaves - 1) * (sender.keyHz ?? sender.hz) })),
      rate,
    );
    follows = goesWithTheKey(here.gated, there.gated, octaves);
  }
  if (follows) moving.set(here.gated);
  else for (let b = 0; b < BANDS; b++) standing[b] = standing[b]! + here.gated[b]!;
  return { standing, moving, tone: here.tone };
}

/** A peak this far over the noise's level far under it is one: under it the noise has no place of its own. */
const PEAK_OVER_DB = 1;

/**
 * Where X's noise is strongest, in Hz, or null where it has no peak: at a low Resonance, where the low pass
 * falls from the start. The loop's peak lies above the Noise Cutoff's corner the more the higher the corner is,
 * since the loop's coefficient is the corner's angle a sample and not its tangent.
 */
export function fm8NoisePeakHz(setting: Fm8XSetting, rate = FM8_FILTER_RATE): number | null {
  if (setting.bypass || !(setting.noiseAmplitude > 0)) return null;
  const one = new Float64Array(1);
  const density = (hz: number): number => {
    one[0] = hz;
    return fm8NoiseDensity(setting, one, rate, one)[0]!;
  };
  const corner = fm8NoiseCutoffHz(setting.noiseCutoff);
  const top = Math.min(rate / 2 - 1, corner * 2);
  let at = corner / 2;
  let most = 0;
  for (let hz = corner / 2; hz <= top; hz *= 2 ** (1 / 192)) {
    const value = density(hz);
    if (value > most) {
      most = value;
      at = hz;
    }
  }
  // Against the level two octaves and more under the corner, where the low pass is flat.
  return most > density(corner / 16) * 10 ** (PEAK_OVER_DB / 10) && at > corner / 2 && at < top ? at : null;
}

/** One unvoiced operator of a fit. */
export interface Fs1rNoiseBand {
  /** The operator's Coarse and Fine at Freq Scaling 0, and the centre they give. */
  coarse: number;
  fine: number;
  centreHz: number;
  /** Band Width, Skirt and Resonance. */
  setting: UnvoicedSetting;
  /**
   * The level the operator needs, in dB: 0 where a voiced sine operator at the same Output Level has the
   * amplitude that is 1 in the unit of the powers fitted. What the engine's operator is over the model is taken off.
   */
  levelDb: number;
}

export interface Fs1rNoiseFit {
  bands: Fs1rNoiseBand[];
  /**
   * rms dB between the operators' sum and the noise, over the bands within 30 dB of the noise's strongest as the
   * A curve weighs them; with a filter after them, both as the filter leaves them.
   */
  rmsDb: number;
  /** The noise's power over all bands, and the operators' sum's. */
  power: number;
  fittedPower: number;
}

/** The shapes tried: narrow with steep sides, and wider with shallower ones as the Skirt allows. */
export const NOISE_FIT_SHAPES: readonly UnvoicedSetting[] = [
  { bandwidth: 2, skirt: 0, resonance: 0 },
  { bandwidth: 5, skirt: 0, resonance: 0 },
  { bandwidth: 10, skirt: 0, resonance: 0 },
  { bandwidth: 20, skirt: 0, resonance: 0 },
  { bandwidth: 30, skirt: 0, resonance: 0 },
  { bandwidth: 10, skirt: 3, resonance: 0 },
  { bandwidth: 20, skirt: 3, resonance: 0 },
  { bandwidth: 30, skirt: 3, resonance: 0 },
  { bandwidth: 40, skirt: 3, resonance: 0 },
  { bandwidth: 10, skirt: 7, resonance: 0 },
  { bandwidth: 20, skirt: 7, resonance: 0 },
  { bandwidth: 30, skirt: 7, resonance: 0 },
  { bandwidth: 40, skirt: 7, resonance: 0 },
  { bandwidth: 60, skirt: 7, resonance: 0 },
  { bandwidth: 99, skirt: 7, resonance: 0 },
];
const LOWEST_CENTRE_HZ = 10;
const HIGHEST_CENTRE_HZ = 16000;
const CENTRES_AN_OCTAVE = 6;
/** The places a ladder's lowest rung may stand at between two rungs: an eighth of a rung, a quarter of a semitone, apart. */
const LADDERS = 8;
/** Nothing is spent on what is this far under the noise's strongest band. */
const FLOOR_DB = 50;
/** The bands the fit is judged over lie within this of the strongest. */
const JUDGED_DB = 30;
/** Another operator is taken when it brings the mean distance a band down by this much. */
const WORTH = 0.004;
const SETTLE_ROUNDS = 40;
/** The rounds an exchange is tried with, the times all operators are gone through, and what an exchange has to bring a band. */
const EXCHANGE_ROUNDS = 8;
const EXCHANGE_PASSES = 3;
const EXCHANGE_WORTH = 0.002;

interface Candidate {
  coarse: number;
  fine: number;
  centreHz: number;
  setting: UnvoicedSetting;
  /** The operator's power in each band at a level of 0 dB, and the same weighed by the A curve. */
  powers: Float64Array;
  heard: Float64Array;
  /** Behind a filter, where `heard` is what the fit counts on: what the filter truly leaves of it. */
  left?: Float64Array;
}

/** The model's power in each band for an operator about a centre, at the level a voiced sine operator has amplitude 1 at. */
function modelPowers(baseband: UnvoicedBaseband, centreHz: number): Float64Array {
  const powers = Float64Array.from({ length: BANDS }, (_, b) => unvoicedNoisePower(baseband, centreHz, NOISE_BAND_EDGES[b]!, NOISE_BAND_EDGES[b + 1]!));
  // The line a walk's mean leaves at the centre, which is next to nothing at these shapes.
  const line = unvoicedLinePower(baseband, centreHz);
  for (let b = 0; b < BANDS; b++) if (centreHz >= NOISE_BAND_EDGES[b]! && centreHz < NOISE_BAND_EDGES[b + 1]!) powers[b] = powers[b]! + line;
  return powers;
}

/**
 * The power unvoiced operators have in each band of `NOISE_BAND_EDGES` as the engine plays them, in the unit
 * their levels are stated in: what a fit's operators come to.
 */
export function fs1rNoisePowers(bands: readonly Pick<Fs1rNoiseBand, "coarse" | "fine" | "setting" | "levelDb">[]): Float64Array {
  const out = new Float64Array(BANDS);
  for (const band of bands) {
    const powers = modelPowers(unvoicedBaseband(band.setting), unvoicedFixedHz(band.coarse, band.fine));
    const gain = 10 ** ((band.levelDb + UNVOICED_OVER_MODEL_DB) / 10);
    for (let b = 0; b < BANDS; b++) out[b] = out[b]! + gain * powers[b]!;
  }
  return out;
}

const ladders = new Map<number, Candidate[]>();

/** The candidates on the ladder whose lowest rung stands `ladder` eighths of a rung above 10 Hz. */
function allCandidates(ladder: number): Candidate[] {
  const made = ladders.get(ladder);
  if (made) return made;
  const candidates: Candidate[] = [];
  ladders.set(ladder, candidates);
  for (const setting of NOISE_FIT_SHAPES) {
    const baseband = unvoicedBaseband(setting);
    for (let hz = LOWEST_CENTRE_HZ * 2 ** (ladder / (LADDERS * CENTRES_AN_OCTAVE)); hz <= HIGHEST_CENTRE_HZ; hz *= 2 ** (1 / CENTRES_AN_OCTAVE)) {
      const { coarse, fine } = unvoicedFixedBytes(hz);
      const centreHz = unvoicedFixedHz(coarse, fine);
      const powers = modelPowers(baseband, centreHz);
      candidates.push({ coarse, fine, centreHz, setting, powers, heard: powers.map((value, b) => value * HEARD[b]!) });
    }
  }
  return candidates;
}

/** Itakura and Saito's distance of a model from a noise, both over a floor, summed over the bands. */
function distance(y: ArrayLike<number>, v: ArrayLike<number>, floor: number): number {
  let sum = 0;
  for (let b = 0; b < BANDS; b++) {
    const r = (y[b]! + floor) / (v[b]! + floor);
    sum += r - Math.log(r) - 1;
  }
  return sum;
}

/** The levels of `reads` that bring their sum nearest `y`, by multiplicative steps from `gains`. */
function settle(y: ArrayLike<number>, reads: readonly Float64Array[], gains: number[], floor: number, rounds: number): Float64Array {
  const v = new Float64Array(BANDS);
  const sum = (): void => {
    v.fill(0);
    for (let j = 0; j < reads.length; j++) for (let b = 0; b < BANDS; b++) v[b] = v[b]! + gains[j]! * reads[j]![b]!;
  };
  for (let round = 0; round < rounds; round++) {
    sum();
    for (let j = 0; j < reads.length; j++) {
      let up = 0;
      let down = 0;
      for (let b = 0; b < BANDS; b++) {
        const model = v[b]! + floor;
        up += ((y[b]! + floor) / (model * model)) * reads[j]![b]!;
        down += reads[j]![b]! / model;
      }
      if (down > 0) gains[j] = gains[j]! * (up / down);
    }
  }
  sum();
  return v;
}

/**
 * Where the operators' filter takes more of a band than Z does, an operator is raised this far at the most to
 * make up for it. Past it the band comes out short: an operator far louder than the noise it stands for would
 * take the part's room from everything else.
 */
const FILTER_MADE_UP_DB = 12;

/** Candidates as a filter after them leaves them: what the fit counts on, and what is truly left. */
function heardThrough(candidates: readonly Candidate[], through: NoiseHeardThrough): Candidate[] {
  const least = 10 ** (-FILTER_MADE_UP_DB / 10);
  return candidates.map((candidate) => ({
    ...candidate,
    heard: candidate.heard.map((value, b) => value * Math.max(through.operators[b]!, through.noise[b]! * least)),
    left: candidate.heard.map((value, b) => value * through.operators[b]!),
  }));
}

/** What a filter after the noise leaves of each band's power: of FM8's noise, and of the unvoiced operators that stand for it. */
export interface NoiseHeardThrough {
  noise: ArrayLike<number>;
  operators: ArrayLike<number>;
}

/**
 * The unvoiced operators whose sum is nearest a noise.
 * @param powers the noise's power in each band of `NOISE_BAND_EDGES`
 * @param most the most operators to spend
 * @param peakHz where the noise has its peak, for a centre to lie on it
 * @param through what a filter leaves of the noise and of the operators, where both are heard through one: the
 *   operators' sum through theirs is then nearest the noise through its own, and the fit is judged there
 * @param narrowest the least Band Width at Skirt 0: under 10 most of a band is within a semitone, and it has a pitch
 */
export function fitNoise(powers: ArrayLike<number>, most = 3, peakHz: number | null = null, through: NoiseHeardThrough | null = null, narrowest = 0): Fs1rNoiseFit {
  const heard = new Float64Array(BANDS);
  let top = 0;
  let power = 0;
  let heardPower = 0;
  for (let b = 0; b < BANDS; b++) {
    heard[b] = powers[b]! * HEARD[b]! * (through ? through.noise[b]! : 1);
    top = Math.max(top, heard[b]!);
    power += powers[b]!;
    heardPower += heard[b]!;
  }
  if (!(top > 0)) return { bands: [], rmsDb: 0, power: 0, fittedPower: 0 };
  const floor = top * 10 ** (-FLOOR_DB / 10);
  const rungs = peakHz !== null && peakHz > 0 ? Math.round(LADDERS * CENTRES_AN_OCTAVE * Math.log2(peakHz / LOWEST_CENTRE_HZ)) : 0;
  const ladder = allCandidates(((rungs % LADDERS) + LADDERS) % LADDERS);
  const wide = narrowest > 0 ? ladder.filter(({ setting }) => setting.skirt > 0 || setting.bandwidth >= narrowest) : ladder;
  const all = through ? heardThrough(wide, through) : wide;
  const chosen: Candidate[] = [];
  const gains: number[] = [];
  let model: Float64Array = new Float64Array(BANDS);
  let reached = distance(heard, model, floor);
  while (chosen.length < most) {
    let best: { candidate: Candidate; gain: number; distance: number } | null = null;
    const trial = new Float64Array(BANDS);
    for (const candidate of all) {
      if (chosen.includes(candidate)) continue;
      // The candidate's own level with the others as they stand, from the level that puts its strongest band on the noise's.
      let at = 0;
      for (let b = 1; b < BANDS; b++) if (candidate.heard[b]! > candidate.heard[at]!) at = b;
      if (!(candidate.heard[at]! > 0)) continue;
      let gain = Math.max(heard[at]! - model[at]!, floor) / candidate.heard[at]!;
      for (let round = 0; round < 6; round++) {
        let up = 0;
        let down = 0;
        for (let b = 0; b < BANDS; b++) {
          const v = model[b]! + gain * candidate.heard[b]! + floor;
          up += ((heard[b]! + floor) / (v * v)) * candidate.heard[b]!;
          down += candidate.heard[b]! / v;
        }
        gain *= up / down;
      }
      for (let b = 0; b < BANDS; b++) trial[b] = model[b]! + gain * candidate.heard[b]!;
      const d = distance(heard, trial, floor);
      if (best === null || d < best.distance) best = { candidate, gain, distance: d };
    }
    if (best === null || reached - best.distance < WORTH * BANDS) break;
    chosen.push(best.candidate);
    gains.push(best.gain);
    model = settle(
      heard,
      chosen.map((candidate) => candidate.heard),
      gains,
      floor,
      SETTLE_ROUNDS,
    );
    reached = distance(heard, model, floor);
  }
  // Each operator in turn against every candidate in its place, the others' levels free to follow.
  for (let pass = 0; pass < EXCHANGE_PASSES && chosen.length > 0; pass++) {
    let exchanged = false;
    for (let j = 0; j < chosen.length; j++) {
      let best: { candidate: Candidate; gains: number[]; distance: number } | null = null;
      let had = 0;
      for (let b = 0; b < BANDS; b++) had += chosen[j]!.heard[b]!;
      for (const candidate of all) {
        if (chosen.includes(candidate)) continue;
        let has = 0;
        for (let b = 0; b < BANDS; b++) has += candidate.heard[b]!;
        if (!(has > 0)) continue;
        const reads = chosen.map((own, k) => (k === j ? candidate.heard : own.heard));
        const trial = gains.slice();
        // From the level that gives the candidate the power the one it replaces has.
        trial[j] = (gains[j]! * had) / has;
        const d = distance(heard, settle(heard, reads, trial, floor, EXCHANGE_ROUNDS), floor);
        if (best === null || d < best.distance) best = { candidate, gains: trial, distance: d };
      }
      if (best === null || reached - best.distance < EXCHANGE_WORTH * BANDS) continue;
      chosen[j] = best.candidate;
      for (let k = 0; k < gains.length; k++) gains[k] = best.gains[k]!;
      model = settle(
        heard,
        chosen.map((candidate) => candidate.heard),
        gains,
        floor,
        SETTLE_ROUNDS,
      );
      reached = distance(heard, model, floor);
      exchanged = true;
    }
    if (!exchanged) break;
  }
  /** Some operators at their levels as a fit: all levels together, until the sum has the noise's weighted power. */
  const finish = (operators: readonly Candidate[], levels: readonly number[], sum: Float64Array): Fs1rNoiseFit => {
    let fittedHeard = 0;
    for (let b = 0; b < BANDS; b++) fittedHeard += sum[b]!;
    const together = fittedHeard > 0 ? heardPower / fittedHeard : 1;
    let squares = 0;
    let judged = 0;
    let fittedPower = 0;
    for (let b = 0; b < BANDS; b++) {
      // Judged by what is truly left of the operators, where a filter takes more than the fit counted on.
      let left = 0;
      for (let j = 0; j < operators.length; j++) {
        fittedPower += together * levels[j]! * operators[j]!.powers[b]!;
        left += levels[j]! * (operators[j]!.left ?? operators[j]!.heard)[b]!;
      }
      if (heard[b]! < top * 10 ** (-JUDGED_DB / 10)) continue;
      squares += (10 * Math.log10((together * (operators.length > 0 ? left : sum[b]!) + floor) / (heard[b]! + floor))) ** 2;
      judged++;
    }
    return {
      bands: operators
        .map((candidate, j) => ({
          coarse: candidate.coarse,
          fine: candidate.fine,
          centreHz: candidate.centreHz,
          setting: candidate.setting,
          levelDb: 10 * Math.log10(together * levels[j]!) - UNVOICED_OVER_MODEL_DB,
        }))
        .filter((band) => Number.isFinite(band.levelDb)),
      rmsDb: Math.sqrt(squares / Math.max(1, judged)),
      power,
      fittedPower,
    };
  };
  const found = finish(chosen, gains, model);
  if (!through) return found;
  // The operators nearest the noise before any filter, their levels settled behind this one: where the two
  // filters leave the noise alike these are often the nearer, and the nearer of the two is the fit.
  const before = fitNoise(powers, most, peakHz);
  const same = before.bands.flatMap((band) => {
    const candidate = all.find((one) => one.coarse === band.coarse && one.fine === band.fine && one.setting === band.setting);
    return candidate ? [{ candidate, gain: 10 ** ((band.levelDb + UNVOICED_OVER_MODEL_DB) / 10) }] : [];
  });
  if (same.length === 0) return found;
  const levels = same.map((one) => one.gain);
  const kept = same.map((one) => one.candidate);
  const settled = finish(
    kept,
    levels,
    settle(
      heard,
      kept.map((candidate) => candidate.heard),
      levels,
      floor,
      SETTLE_ROUNDS,
    ),
  );
  return found.bands.length > 0 && found.rmsDb <= settled.rmsDb ? found : settled;
}
