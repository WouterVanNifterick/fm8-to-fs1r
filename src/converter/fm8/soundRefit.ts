// FM8 to FS1R, by Wouter van Nifterick
/**
 * The forms, levels and Feedback of a conversion chosen by what all its parts make together.
 *
 * The laws give each operator the level and the form that are right for it alone. Together they part from FM8: an FS1R
 * form that is bent is a sine and a window that the same bend moves by unlike parts of their turns; a modulator bends
 * by its shape, and not by its harmonics' levels; feedback goes in steps of a factor of two; an index stops at 11
 * radians; a filter between two operators has no place. FM8's laws make its whole sound to within a dB or two
 * (`fm8Sound`), and the bench's model of the FS1R's operators is the engine's to the sample, so the parts are played on
 * the model and whatever brings them nearer to FM8's sound is taken.
 */
import { EG_SEMITONES, cutoffPlace, filterEgAt, filterResponse, filterTransfer } from "../spectrum/envelope/filter";
import { FORM } from "../spectrum/patch/voice";
import { crossSpectra, spectra } from "../spectrum/score/frames";
import { routingOf } from "../spectrum/stack/model";

import { FM8_SOUND_RATE } from "./fm8Sound";
import { fs1rFilterEgDepth } from "./filterMotion";
import { formHarmonics } from "./formNearest";
import { OperatorRenderer, type OperatorSway } from "./kernelByOperator";
import { fs1rVelocityDb } from "./velocity";

const SIZE = 4096;
/** The frames of a sound that stands still, of one whose operators drift against each other, and of a noise. */
const STILL = [0.3];
const DRIFTING = [0.12, 0.41, 0.78, 1.13];
const SETTLE = 1024;
/** What spreads the starts of operators that are apart evenly over the turn, frame by frame. */
const GOLDEN = 0.6180339887498949;
/** Sixths of an octave from this up. */
const LOWEST_HZ = 40;
const TOP_HZ = 15000;
const PER_OCTAVE = 6;
const BANDS = Math.ceil(PER_OCTAVE * Math.log2(TOP_HZ / LOWEST_HZ));
/** Bands this far under a view's loudest count as silent. */
const FLOOR_DB = 48;
const BAND_MOST_DB = 24;
/** What one change has to bring to be taken. */
const TAKEN_SHARE = 0.985;
const TAKEN_DB = 0.05;
/** The dB one dB of a level's move costs: a level stays where nothing is gained. */
const MOVE_PRICE = 0.1;
/** Beside each band for itself: the bands about it as one, and how that moves from view to view as FM8's does not. */
const WIDE_COUNT = 1;
const WIDE_MOVES_COUNT = 3;
/**
 * How a band that swells and sinks as partials beat counts, by the dB its levels spread over the frames less than FM8's.
 * Not in a sound whose bands spread less than this in the mean: what little it moves would be bought with its tone.
 */
const BEATS_COUNT = 1;
const BEATS_FROM_DB = 2.5;
/** How far under its mean a frame is looked at. */
const BEATS_LOWEST_DB = 20;
/** Bands to each side that count as one with a band, less the further off. */
const WIDE_REACH = 4;
const PASSES = 2;
/** The most a level goes on the same way. */
const STEPS_ON = 4;
/** The forms tried in every view, of those nearest in one. */
const TRIED_FULLY = 5;
const FOLLOWED = 2;

const dB = (power: number): number => 10 * Math.log10(power + 1e-30);

export interface RefitForm {
  form: number;
  skirt: number;
  resonance: number;
}

export interface RefitOperator extends RefitForm {
  /** The algorithm's operator, 0 to 7. */
  at: number;
  /** What its frequency is a multiple of, as the form has it on one. */
  multiple: number;
  /** 1 an operator at no attenuation, with the envelope, the velocity and the key left out. */
  amplitude: number;
  /** The most it may have. */
  most: number;
  /** By view: the frequency before `multiple`, what is left of the amplitude, and the phase it has turned to. */
  hz: readonly number[];
  level: readonly number[];
  /** The highest multiple its frequency may be put on. */
  highest: number;
  /** Its form stays as it is: a plain sine among plain sines, or one the model does not have. */
  fixed: boolean;
  /** It is fixed as a plain sine among plain sines: another form is tried where that does not come near. */
  plain?: boolean;
  /** Its level stays as well. */
  stays?: boolean;
  /** Operators of another number start anywhere against it: the copies of a Unison have each their own. Left out, all start together. */
  apart?: number;
  /** Amp Velocity Sens -7 to 7. `level` is without it. */
  velocitySens: number;
}

/** The filter as the voice's bytes have it, but for the signs: EG Depth and Depth Velocity Sens about 0. */
export interface RefitFilter {
  type: number;
  resonance: number;
  cutoff: number;
  egDepth: number;
  egDepthVelSens: number;
  egLevels: [number, number, number, number];
  egTimes: [number, number, number, number];
  /** What parts with two filters leave of the power together, by the view, over `refitHertz`: the filter stays as it is. */
  pair?: readonly Float64Array[];
}

export interface RefitPart {
  /** 0 to 87. */
  algorithm: number;
  feedback: number;
  operators: RefitOperator[];
  /** Null beside the filter. All that pass it have the one filter. */
  filter: RefitFilter | null;
}

/** The sound that is wanted on a key with every level standing: its bands by the frame. */
export interface RefitView {
  /** Where the frames begin, in seconds from the note on. */
  frames: readonly number[];
  wanted: readonly Float64Array[];
  velocity: number;
  /** The moment of the note the filter's envelope stands at, in seconds, and what the key adds to the Cutoff. */
  second: number;
  keyCutoff: number;
  /** What it counts beside the others: 1 where left out. */
  weight?: number;
}

/** What Z does to a frequency at an instant of a note: the filter is held against it over the whole note, which the views are too few for. */
export interface RefitFilterWay {
  second: number;
  velocity: number;
  weight: number;
  /** Z's gain over `REFIT_FILTER_HERTZ`, in dB. */
  wanted: ArrayLike<number>;
}
export const REFIT_FILTER_HERTZ = Float64Array.from({ length: 49 }, (_, i) => 55 * 2 ** (i / 6));
/** What a sound a filter is looked at with falls by from one of those to the next, in dB. */
const FILTER_FALLS_DB = 0.5;
/** What a filter's being so many dB further off Z than it was costs. */
export const FILTER_PRICE = 0.4;

/** A peak of a filter counts from this far over what is an octave to either side of it; what so many dB of its height and a sixth of an octave of its place cost, and the bands past which it is no further off. */
const PEAK_STANDS_DB = 6;
const PEAK_HEIGHT_PRICE = 0.3;
const PEAK_PLACE_PRICE = 0.3;
const PEAK_FAR_BANDS = 9;

/** The highest place of a response in dB by sixths of an octave, and how far it stands over what is an octave to either side. */
function peakOf(levels: ArrayLike<number>): { at: number; height: number } {
  let at = 0;
  for (let i = 1; i < levels.length; i++) if (levels[i]! > levels[at]!) at = i;
  const [under, over] = [at >= PER_OCTAVE ? levels[at - PER_OCTAVE]! : Infinity, at + PER_OCTAVE < levels.length ? levels[at + PER_OCTAVE]! : Infinity];
  return { at, height: Math.max(0, levels[at]! - Math.max(under, over)) };
}

/**
 * What peaks that stand out cost where another response has them elsewhere or not as high, in dB: it is the peak the ear
 * follows.
 */
export function peaksOff(wanted: readonly ArrayLike<number>[], ours: readonly ArrayLike<number>[], weights: readonly number[], peakOfWanted = peakOf): number {
  let [high, place, all, both] = [0, 0, 0, 0];
  weights.forEach((weight, i) => {
    const theirs = peakOfWanted(wanted[i]!);
    if (theirs.height < PEAK_STANDS_DB) return;
    const mine = peakOf(ours[i]!);
    high += weight * (theirs.height - mine.height) ** 2;
    all += weight;
    if (mine.height < PEAK_STANDS_DB) return;
    place += weight * Math.min(PEAK_FAR_BANDS, Math.abs(theirs.at - mine.at)) ** 2;
    both += weight;
  });
  return all > 0 ? PEAK_HEIGHT_PRICE * Math.sqrt(high / all) + (both > 0 ? PEAK_PLACE_PRICE * Math.sqrt(place / both) : PEAK_PLACE_PRICE * PEAK_FAR_BANDS) : 0;
}

/** Whether a peak that stands out goes over an octave or more. */
export function peakSweeps(levels: readonly ArrayLike<number>[]): boolean {
  const places = levels.map(peakOf).filter(({ height }) => height >= PEAK_STANDS_DB).map(({ at }) => at);
  return places.length > 1 && Math.max(...places) - Math.min(...places) >= PER_OCTAVE;
}

/** How far some responses in dB over `REFIT_FILTER_HERTZ` are off others, with one gain between them, by what is heard of a sound that falls with the frequency. */
export function filterCurvesOff(wanted: readonly ArrayLike<number>[], ours: readonly ArrayLike<number>[]): number {
  const falls = Array.from(REFIT_FILTER_HERTZ, (_, i) => FILTER_FALLS_DB * i);
  const top = Math.max(...wanted.map((levels) => Math.max(...Array.from(levels, (level, i) => level - falls[i]!))));
  let [gain, off] = [0, 0];
  for (let turn = 0; turn < 5; turn++) {
    let [sum, lean, all] = [0, 0, 0];
    wanted.forEach((levels, k) => {
      for (let i = 0; i < falls.length; i++) {
        const a = Math.max(levels[i]! - falls[i]! - top, -FLOOR_DB);
        const b = Math.max(ours[k]![i]! + gain - falls[i]! - top, -FLOOR_DB);
        const w = 10 ** (Math.max(a, b) / 40);
        sum += w * (b - a) ** 2;
        lean += w * (b - a);
        all += w;
      }
    });
    off = Math.sqrt(sum / all);
    gain -= lean / all;
  }
  return off;
}

interface Share {
  bin: Int32Array;
  band: Int32Array;
  share: Float64Array;
}
/** The bands a bin lies in, each with its share. */
const SHARES: Share = (() => {
  const all: [bin: number, band: number, share: number][] = [];
  const placeOf = (at: number): number => PER_OCTAVE * Math.log2((at * FM8_SOUND_RATE) / SIZE / LOWEST_HZ) + 0.5;
  for (let bin = 2; bin < SIZE / 2; bin++) {
    const [from, to] = [placeOf(bin - 0.5), placeOf(bin + 0.5)];
    for (let band = Math.max(0, Math.floor(from)); band < Math.min(BANDS, to); band++) all.push([bin, band, (Math.min(to, band + 1) - Math.max(from, band)) / (to - from)]);
  }
  return { bin: Int32Array.from(all, ([bin]) => bin), band: Int32Array.from(all, ([, band]) => band), share: Float64Array.from(all, ([, , share]) => share) };
})();

export const refitHertz = Float64Array.from({ length: SIZE / 2 + 1 }, (_, bin) => (bin * FM8_SOUND_RATE) / SIZE);
export const refitFrames = (moves: boolean): readonly number[] => (moves ? DRIFTING : STILL);
/** Seconds one frame takes. */
export const REFIT_FRAME = SIZE / FM8_SOUND_RATE;
export const REFIT_LAST = DRIFTING.at(-1)! + (2 * SIZE) / FM8_SOUND_RATE;
/** The bands of a whole sound by the frame. */
export const refitWanted = (sound: Float64Array, frames: readonly number[]): Float64Array[] =>
  frames.map((second) => refitBands(sound.subarray(Math.round(second * FM8_SOUND_RATE), Math.round(second * FM8_SOUND_RATE) + SIZE)));

const together = (frames: readonly Float64Array[]): Float64Array => frames[0]!.map((_, band) => frames.reduce((sum, bands) => sum + bands[band]!, 0));

/** The power of a stretch of sound by the bin, a frame at a time. */
function powersOf(sound: Float64Array): Float64Array[] {
  const frames = spectra(sound, SIZE, SIZE);
  // In place: the search spends its time here, and `Float64Array.from` with a function costs more than the transform.
  for (const bins of frames) for (let k = 0; k < bins.length; k++) bins[k] = bins[k]! * bins[k]!;
  return frames;
}
function bandsOfPower(power: Float64Array, gain: ArrayLike<number> | null, into: Float64Array): Float64Array {
  const { bin, band, share } = SHARES;
  for (let i = 0; i < bin.length; i++) {
    const at = bin[i]!;
    const to = band[i]!;
    into[to] = into[to]! + share[i]! * power[at]! * (gain ? gain[at]! : 1);
  }
  return into;
}
/** What two sounds that go together have in the bands over their powers, one of them through a filter: partials in step add up, and against each other take away. */
function crossOfPower(cross: { re: Float64Array; im: Float64Array }, through: { re: Float64Array; im: Float64Array }, into: Float64Array): void {
  const { bin, band, share } = SHARES;
  for (let i = 0; i < bin.length; i++) {
    const at = bin[i]!;
    const to = band[i]!;
    into[to] = into[to]! + 2 * share[i]! * (cross.re[at]! * through.re[at]! - cross.im[at]! * through.im[at]!);
  }
}
/** The power in the bands of a stretch of sound. */
export const refitBands = (sound: Float64Array): Float64Array => powersOf(sound).reduce((into, power) => bandsOfPower(power, null, into), new Float64Array(BANDS));

/** How far each band's level spreads over the frames, in dB: partials that beat against each other swell and sink. */
function spreadOf(frames: readonly Float64Array[]): Float64Array {
  return Float64Array.from({ length: BANDS }, (_, band) => {
    const mean = frames.reduce((sum, bands) => sum + bands[band]!, 0) / frames.length;
    if (!(mean > 0)) return 0;
    const levels = frames.map((bands) => Math.max(-BEATS_LOWEST_DB, dB(bands[band]! / mean)));
    const about = levels.reduce((sum, level) => sum + level, 0) / levels.length;
    return Math.sqrt(levels.reduce((sum, level) => sum + (level - about) ** 2, 0) / levels.length);
  });
}

/** Powers over about an octave: a peak that is a little off its place is still there. */
function widened(bands: Float64Array): Float64Array {
  const wide = new Float64Array(bands.length);
  for (let k = 0; k < bands.length; k++) {
    let sum = 0;
    let all = 0;
    const last = Math.min(bands.length - 1, k + WIDE_REACH);
    for (let at = Math.max(0, k - WIDE_REACH); at <= last; at++) {
      const share = WIDE_SHARES[at - k + WIDE_REACH]!;
      sum += share * bands[at]!;
      all += share;
    }
    wide[k] = sum / all;
  }
  return wide;
}
const WIDE_SHARES = Float64Array.from({ length: 2 * WIDE_REACH + 1 }, (_, i) => 1 - Math.abs(i - WIDE_REACH) / (WIDE_REACH + 1));

/** 10 to a power, by the exponential: these are weights, and it is the search's most frequent sum. */
const tenTo = (power: number): number => Math.exp(Math.LN10 * power);
const dBs = (powers: Float64Array): Float64Array => powers.map(dB);

const rmsOf = ({ form, skirt, resonance }: RefitForm): number => Math.hypot(...formHarmonics(form, skirt, resonance));

const SINE: RefitForm = { form: FORM.sine, skirt: 0, resonance: 0 };
const CANDIDATES: readonly RefitForm[] = [
  SINE,
  ...[FORM.all1, FORM.all2, FORM.odd1, FORM.odd2].flatMap((form) => [0, 2, 4, 6].map((skirt) => ({ form, skirt, resonance: 0 }))),
  ...[FORM.res1, FORM.res2].flatMap((form) => [0, 3, 6].flatMap((skirt) => [1, 2, 3, 4, 5].map((resonance) => ({ form, skirt, resonance })))),
];
const MULTIPLES = [2, 3, 4, 5, 6];
/** Several things changed at once, where the search by one is still this far off: so many tries, and those without a gain it stops after. */
const TOGETHER_FROM_DB = 1.5;
const TOGETHER_TRIES = 1500;
const TOGETHER_IDLE = 500;
/** What a try may be further off and still be gone on from, at the start: it falls to nothing. */
const TOGETHER_LOOSE = 0.03;

/** Where the corner is looked for on a hard note, in steps of the Cutoff, and the settings tried about the nearest few. */
const CORNER_STEP = 8;
const CORNER_MOST = 136;
const FILTER_STARTS = 3;
const FILTER_TRIES = 360;
/** What it has to bring to be taken. */
const FILTER_WORTH = 0.95;
/** The filter types looked at beside the one it has: LPF24, LPF12 and BPF. */
const GRID_TYPES = [0, 2, 4];
const LEAN_STEP = 6;

/** A repeatable source of numbers from 0 to 1 (mulberry32). */
function uniform(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What moves the level of a part's operator in a view, over so many samples from a second after the view's own: nothing where undefined. */
export type RefitSway = (part: number, at: number, view: number, samples: number, from: number) => OperatorSway | undefined;

export interface Refit {
  parts: RefitPart[];
  /** How far off it was and is, in dB. */
  before: number;
  after: number;
  /** The gain left over that brings its loudness to the wanted, in dB. */
  gainDb: number;
  /** What the view the forms are tried in first still has over the parts with that gain, as a power by the band. */
  short: Float64Array;
  /** What the parts make in a view, the one the forms are tried in first where none is given, over so many samples: those beside the filter, and those behind it with the power it leaves by `refitHertz`. */
  sounds: (samples: number, view?: number, swayOf?: RefitSway) => { sound: Float64Array; leaves: Float64Array | null }[];
  /** The powers by the band of each view that FM8 has and that the parts make, at one gain. */
  seen: { wanted: Float64Array; has: Float64Array }[];
}

/** The edges of the refit's bands, in hertz. */
export const refitBandEdges: readonly number[] = Array.from({ length: BANDS + 1 }, (_, band) => LOWEST_HZ * 2 ** ((band - 0.5) / PER_OCTAVE));

/**
 * The parts nearer the wanted sound.
 * @param fullScale the amplitude of a carrier at Output Level 99
 * @param headroom how many times that the carriers of a part may add up to
 * @param trial the view the forms are tried in first
 * @param byVelocity whether anything of the wanted sound goes by the velocity
 * @param meets whether the parts beside the filter and those behind it stay in step with each other, as the copies of a Unison do not
 * @param heardOff how far a filter is off Z by what is heard behind the two, in dB, in place of what `ways` say
 */
export function refitSound(given: readonly RefitPart[], views: readonly RefitView[], fullScale: number, headroom: number, trial = Math.floor(views.length / 2), byVelocity = false, ways: readonly RefitFilterWay[] = [], meets = true, heardOff: ((filter: RefitFilter) => number) | null = null): Refit {
  const routings = given.map(({ algorithm }) => routingOf(algorithm));
  /** The wanted over all the frames, and over those the forms are tried on first. */
  const whole = views.map(({ wanted }) => together(wanted));
  const first = views.map(({ wanted }) => together(wanted.slice(0, Math.ceil(wanted.length / 2))));
  const spreads = views.map(({ wanted }) => spreadOf(wanted));
  const firstSpreads = views.map(({ wanted }) => spreadOf(wanted.slice(0, Math.ceil(wanted.length / 2))));
  /** The views in which FM8 beats, by its bands as they count. */
  const beating = whole.map((bands, view) => {
    const loudest = dB(Math.max(...bands));
    let [sum, all] = [0, 0];
    bands.forEach((power, band) => {
      const down = dB(power) - loudest;
      if (down < -FLOOR_DB) return;
      sum += 10 ** (down / 40) * spreads[view]![band]!;
      all += 10 ** (down / 40);
    });
    return all > 0 && sum / all > BEATS_FROM_DB;
  });
  const [wholeWide, firstWide] = [whole.map(widened), first.map(widened)];
  if (!whole.some((bands) => bands.some((power) => power > 0))) return { parts: [...given], before: 0, after: 0, gainDb: 0, short: new Float64Array(BANDS), sounds: () => [], seen: [] };
  const start = given.map(({ operators }) => operators.map(({ amplitude, form, skirt, resonance }) => amplitude * rmsOf({ form, skirt, resonance })));

  /** What a part makes in a frame of a view: kept, as only one part changes at a time. */
  const renderer = new OperatorRenderer();
  const made = new WeakMap<readonly RefitOperator[], Map<number, Float64Array>>();
  const levelIn = (one: RefitOperator, view: number): number => one.amplitude * one.level[view]! * (one.velocitySens === 0 ? 1 : 10 ** (fs1rVelocityDb(one.velocitySens, views[view]!.velocity) / 20));
  const play = (part: RefitPart, p: number, view: number, frame: number): Float64Array => {
    let has = made.get(part.operators);
    if (!has) made.set(part.operators, (has = new Map()));
    const key = (view * 16 + frame) * 8 + part.feedback;
    let sound = has.get(key);
    if (!sound) has.set(key, (sound = rendered(part, p, view, frame, SIZE)));
    return sound;
  };
  const rendered = (part: RefitPart, p: number, view: number, frame: number, samples: number, swayOf?: RefitSway): Float64Array => {
    const routing = routings[p]!;
    const settle = part.feedback > 0 ? SETTLE : 0;
    const from = Math.round(views[view]!.frames[frame]! * FM8_SOUND_RATE) - settle;
    const sounding = part.operators.filter((one) => levelIn(one, view) > 1e-6);
    const place = new Map(sounding.map((one, i) => [one.at, i]));
    const operators = sounding.map((one) => {
      const hz = one.hz[view]! * one.multiple;
      return {
        form: one.form,
        skirt: one.skirt,
        resonance: one.resonance,
        hz,
        phase: ((hz * from) / FM8_SOUND_RATE + (one.apart ?? 0) * (frame + 1) * GOLDEN) % 1,
        amplitude: Math.min(1, levelIn(one, view)),
        to: routing.to[one.at]!.flatMap((to) => place.get(to) ?? []),
        carrier: routing.carrier[one.at]!,
        feedbackIn: routing.feedbackIn[one.at]!,
        sway: swayOf?.(p, one.at, view, settle + samples, from / FM8_SOUND_RATE),
      };
    });
    return renderer.render({ operators, feedback: part.feedback, feedbackSource: place.get(routing.feedbackSource) ?? -1 }, settle + samples, FM8_SOUND_RATE, false).subarray(settle);
  };
  /** What the filter leaves of a power by the bin: kept by where its corner stands. */
  const gains = new Map<string, Float64Array>();
  const transfers = new Map<string, { re: Float64Array; im: Float64Array }>();
  const placeOf = (filter: RefitFilter, view: number): { key: string; place: number } => {
    const { velocity, second, keyCutoff } = views[view]!;
    const depth = EG_SEMITONES * fs1rFilterEgDepth(filter.egDepth, filter.egDepthVelSens, velocity);
    const moved = filter.egDepth === 0 ? 0 : depth * filterEgAt(filter, Float64Array.of(second), 60)[0]!;
    const key = `${filter.type} ${filter.resonance} ${filter.cutoff + keyCutoff} ${moved.toFixed(2)}`;
    return { key, place: cutoffPlace(filter.cutoff + keyCutoff, moved) };
  };
  const gainOf = (filter: RefitFilter, view: number): Float64Array => {
    if (filter.pair) return filter.pair[view]!;
    const { key, place } = placeOf(filter, view);
    let gain = gains.get(key);
    if (!gain) gains.set(key, (gain = Float64Array.from(filterResponse(place, filter.resonance, filter.type, refitHertz), (value) => value * value)));
    return gain;
  };
  const transferOf = (filter: RefitFilter, view: number): { re: Float64Array; im: Float64Array } => {
    const { key, place } = placeOf(filter, view);
    let transfer = transfers.get(key);
    if (!transfer) transfers.set(key, (transfer = filterTransfer(place, filter.resonance, filter.type, refitHertz)));
    return transfer;
  };
  /** The last sound and power by view and by way, with what made it: a change of the filter alone leaves it. */
  const powers = new Map<number, { of: readonly unknown[]; sum: Float64Array; power: readonly Float64Array[] }>();
  /** What the sounds beside the filter and before it have in common, by view, with the two of them. */
  const crosses = new Map<number, { beside: Float64Array; before: Float64Array; cross: readonly { re: Float64Array; im: Float64Array }[] }>();
  /** The power in the bands of a view, a frame at a time. */
  const framesOf = (parts: readonly RefitPart[], view: number, frames: number): Float64Array[] => {
    const bands = Array.from({ length: frames }, () => new Float64Array(BANDS));
    const sums: Float64Array[] = [];
    for (const filtered of [false, true]) {
      const on = parts.flatMap((part, p) => ((part.filter !== null) === filtered ? [{ part, p }] : []));
      if (on.length === 0) continue;
      const gain = filtered ? gainOf(on[0]!.part.filter!, view) : null;
      const of = on.flatMap(({ part }) => [part.operators, part.feedback]);
      const place = (view * 16 + frames) * 2 + (filtered ? 1 : 0);
      const last = powers.get(place);
      if (last && last.of.length === of.length && last.of.every((one, i) => one === of[i])) {
        last.power.forEach((power, frame) => bandsOfPower(power, gain, bands[frame]!));
        sums.push(last.sum);
        continue;
      }
      // Operators that turn in step do so over the parts as well. The frames one after the other are two to a transform.
      const sum = new Float64Array(frames * SIZE);
      for (const { part, p } of on) {
        for (let frame = 0; frame < frames; frame++) {
          const sound = play(part, p, view, frame);
          const from = frame * SIZE;
          for (let i = 0; i < SIZE; i++) sum[from + i] = sum[from + i]! + sound[i]!;
        }
      }
      const power = powersOf(sum);
      powers.set(place, { of, sum, power });
      power.forEach((one, frame) => bandsOfPower(one, gain, bands[frame]!));
      sums.push(sum);
    }
    // An operator that goes to Out beside the filter and through it is on parts of both: its partials meet again behind
    // it. Of two filters over the copies of a part only the power is known.
    const filter = parts.find((part) => part.filter)?.filter;
    if (meets && sums.length === 2 && filter && !filter.pair) {
      const [beside, before] = [sums[0]!, sums[1]!];
      const place = view * 16 + frames;
      let last = crosses.get(place);
      if (!last || last.beside !== beside || last.before !== before) crosses.set(place, (last = { beside, before, cross: crossSpectra(beside, before, SIZE) }));
      const transfer = transferOf(filter, view);
      last.cross.forEach((cross, frame) => crossOfPower(cross, transfer, bands[frame]!));
      for (const one of bands) for (let band = 0; band < BANDS; band++) if (one[band]! < 0) one[band] = 0;
    }
    return bands;
  };
  const bandsOf = (parts: readonly RefitPart[], view: number, frames: number): Float64Array => together(framesOf(parts, view, frames));
  /** How far the filter is off Z over the whole note and the velocities, in dB, by what is heard of a sound that falls with the frequency. */
  const waysTop = ways.length > 0 ? Math.max(...ways.map(({ wanted }) => Math.max(...Array.from(wanted, (level, i) => level - FILTER_FALLS_DB * i)))) : 0;
  const wide = new Map<ArrayLike<number>, Float64Array>();
  /** Z's gain with what is about it: a peak that is a little off its place is still one. */
  const wayWide = (levels: ArrayLike<number>): Float64Array => {
    let known = wide.get(levels);
    if (!known) wide.set(levels, (known = widened(Float64Array.from(levels, (level, i) => 10 ** ((level - FILTER_FALLS_DB * i) / 10))).map((power, i) => dB(power) + FILTER_FALLS_DB * i)));
    return known;
  };
  const peaks = new Map<ArrayLike<number>, { at: number; height: number }>();
  const peakOfWay = (levels: ArrayLike<number>): { at: number; height: number } => {
    let known = peaks.get(levels);
    if (!known) peaks.set(levels, (known = peakOf(levels)));
    return known;
  };
  const offZ = new Map<RefitFilter, number>();
  const filterOff = (filter: RefitFilter): number => {
    const known = offZ.get(filter);
    if (known !== undefined) return known;
    if (heardOff) {
      const off = heardOff(filter);
      offZ.set(filter, off);
      return off;
    }
    const buffer = new Float64Array(REFIT_FILTER_HERTZ.length);
    const raw: Float64Array[] = [];
    const pairs = ways.map(({ second, velocity, weight, wanted }) => {
      const moved = filter.egDepth === 0 ? 0 : EG_SEMITONES * fs1rFilterEgDepth(filter.egDepth, filter.egDepthVelSens, velocity) * filterEgAt(filter, Float64Array.of(second), 60)[0]!;
      filterResponse(cutoffPlace(filter.cutoff, moved), filter.resonance, filter.type, REFIT_FILTER_HERTZ, buffer);
      raw.push(Float64Array.from(buffer, (gain) => 2 * dB(gain)));
      return { weight, wanted: wayWide(wanted), ours: widened(buffer.map((gain, i) => gain * gain * 10 ** (-FILTER_FALLS_DB * i / 10))).map((power, i) => dB(power) + FILTER_FALLS_DB * i) };
    });
    let [gain, off] = [0, 0];
    for (let turn = 0; turn < 4; turn++) {
      let [sum, lean, all] = [0, 0, 0];
      for (const { weight, wanted, ours } of pairs) {
        for (let i = 0; i < ours.length; i++) {
          const falls = FILTER_FALLS_DB * i + waysTop;
          const a = Math.max(wanted[i]! - falls, -FLOOR_DB);
          const b = Math.max(ours[i]! + gain - falls, -FLOOR_DB);
          const w = weight * tenTo(Math.max(a, b) / 40);
          const by = Math.max(-BAND_MOST_DB, Math.min(BAND_MOST_DB, b - a));
          sum += w * by * by;
          lean += w * by;
          all += w;
        }
      }
      off = Math.sqrt(sum / all);
      gain -= lean / all;
    }
    off += peaksOff(ways.map(({ wanted }) => wanted), raw, pairs.map(({ weight }) => weight), peakOfWay);
    offZ.set(filter, off);
    return off;
  };
  const filterCost = (parts: readonly RefitPart[]): number => {
    const filter = ways.length > 0 ? parts.find((part) => part.filter)?.filter : null;
    return filter ? FILTER_PRICE * filterOff(filter) : 0;
  };
  let lastGain = 0;
  /** What is wanted in dB, by the band: under its own full scale only the loudest of the views tried differs. */
  const [wholeDb, firstDb, wholeWideDb, firstWideDb] = [whole.map(dBs), first.map(dBs), wholeWide.map(dBs), firstWide.map(dBs)];
  /** How far parts are off, in every view or in one; quickly by half the frames, as one view always is. */
  const cost = (parts: readonly RefitPart[], only?: readonly number[], quick = only !== undefined): number => {
    const seen = only ?? views.map((_, view) => view);
    const against = quick ? first : whole;
    const top = Math.max(...seen.map((view) => Math.max(...against[view]!)));
    const topDb = dB(top);
    const byFrame = seen.map((view) => framesOf(parts, view, quick ? Math.ceil(views[view]!.frames.length / 2) : views[view]!.frames.length));
    const got = byFrame.map(together);
    const topGot = Math.max(...got.map((bands) => Math.max(...bands)));
    if (!(topGot > 0)) return Infinity;
    let gain = 0;
    let off = 0;
    const topGotDb = dB(topGot);
    const gotDb = got.map((bands) => bands.map((power) => dB(power) - topGotDb));
    const unders = seen.map((view) => Math.max(Math.max(...(quick ? firstDb : wholeDb)[view]!) - topDb, -30));
    // The one gain between the two is free; three turns settle it with the floors.
    for (let turn = 0; turn < 3; turn++) {
      let [sum, weight, lean] = [0, 0, 0];
      seen.forEach((view, i) => {
        const wanted = (quick ? firstDb : wholeDb)[view]!;
        const ours = gotDb[i]!;
        const floor = unders[i]! - FLOOR_DB;
        const counts = views[view]!.weight ?? 1;
        for (let k = 0; k < BANDS; k++) {
          const a = Math.max(wanted[k]! - topDb, floor);
          const b = Math.max(ours[k]! + gain, floor);
          if (a === floor && b === floor) continue;
          const w = tenTo(Math.max(a, b) / 40) * counts;
          const by = Math.max(-BAND_MOST_DB, Math.min(BAND_MOST_DB, b - a));
          sum += w * by * by;
          lean += w * by;
          weight += w;
        }
      });
      off = Math.sqrt(sum / weight);
      gain -= lean / weight;
    }
    // The same over an octave, and what of it is not the same in every view.
    {
      const wideWanted = quick ? firstWideDb : wholeWideDb;
      const offs = new Float64Array(BANDS);
      const counts = new Float64Array(BANDS);
      const squares = new Float64Array(BANDS);
      let beats = 0;
      seen.forEach((view, i) => {
        const theirs = (quick ? firstSpreads : spreads)[view]!;
        const ours = beating[view] && byFrame[i]!.length > 1 ? spreadOf(byFrame[i]!) : theirs;
        const wanted = wideWanted[view]!;
        const wide = widened(got[i]!);
        const floor = Math.max(Math.max(...wanted) - topDb, -30) - FLOOR_DB;
        const counted = views[view]!.weight ?? 1;
        for (let k = 0; k < BANDS; k++) {
          const a = Math.max(wanted[k]! - topDb, floor);
          const b = Math.max(dB(wide[k]!) - topGotDb + gain, floor);
          if (a === floor && b === floor) continue;
          const w = tenTo(Math.max(a, b) / 40) * counted;
          const by = Math.max(-BAND_MOST_DB, Math.min(BAND_MOST_DB, b - a));
          offs[k]! += w * by;
          squares[k]! += w * by * by;
          counts[k]! += w;
          beats += w * Math.max(0, theirs[k]! - ours[k]!) ** 2;
        }
      });
      let [wide, moves, all] = [0, 0, 0];
      for (let k = 0; k < BANDS; k++) {
        if (counts[k] === 0) continue;
        wide += squares[k]!;
        moves += squares[k]! - offs[k]! ** 2 / counts[k]!;
        all += counts[k]!;
      }
      off = Math.sqrt((off * off + (WIDE_COUNT * wide + WIDE_MOVES_COUNT * moves + BEATS_COUNT * beats) / all) / (1 + WIDE_COUNT));
    }
    lastGain = gain + dB(top) - dB(topGot);
    if (only !== undefined) return (off + filterCost(parts));
    let moved = 0;
    parts.forEach(({ operators }, p) => operators.forEach((one, i) => (start[p]![i]! > 0 && one.amplitude > 0 ? (moved += Math.abs(20 * Math.log10((one.amplitude * rmsOf(one)) / start[p]![i]!))) : 0)));
    return (off + filterCost(parts)) + MOVE_PRICE * moved / Math.max(1, parts.reduce((sum, { operators }) => sum + operators.length, 0)) ** 0.5;
  };

  let best: readonly RefitPart[] = given;
  const before = cost(best);
  let least = before;
  /**
   * How far the feedbacks go past what their levels leave. The loudest carrier comes out at full scale at the most, and
   * those of a part within the headroom together, so that one that feeds back ends up under the level it has here by as
   * much, and Feedback has to make up for it.
   */
  const past = (parts: readonly RefitPart[]): number => {
    const asked = parts.map(({ operators }, p) => {
      const levels = operators.flatMap((one) => (routings[p]!.carrier[one.at] ? [one.amplitude * Math.max(...one.level.map((_, view) => levelIn(one, view) / one.amplitude || 0))] : []));
      return Math.max(0, ...levels, levels.reduce((sum, level) => sum + level, 0) / headroom);
    });
    const most = Math.max(...asked);
    return Math.max(
      0,
      ...parts.map(({ feedback, operators }, p) => {
        const source = routings[p]!.feedbackSource;
        return feedback > 0 && routings[p]!.carrier[source] && operators.some(({ at, amplitude }) => at === source && amplitude > 0) ? feedback - 7 + Math.log2(most / fullScale) - 0.15 : 0;
      }),
    );
  };
  const take = (tried: readonly RefitPart[]): boolean => {
    if (past(tried) > past(best)) return false;
    const off = cost(tried);
    if (!(off < Math.min(least * TAKEN_SHARE, least - TAKEN_DB))) return false;
    [best, least] = [tried, off];
    return true;
  };
  const withPart = (p: number, change: Partial<RefitPart>): RefitPart[] => best.map((part, q) => (q === p ? { ...part, ...change } : part));
  const withOne = (p: number, at: number, change: Partial<RefitOperator>): RefitPart[] => withPart(p, { operators: best[p]!.operators.map((one) => (one.at === at ? { ...one, ...change } : one)) });
  const own = (p: number, at: number): RefitOperator => best[p]!.operators.find((one) => one.at === at)!;
  const levelled = (p: number, at: number, steps: readonly number[]): void => {
    for (const step of steps) {
      for (let again = 0; again < STEPS_ON; again++) {
        const { amplitude, most } = own(p, at);
        const next = Math.min(most, amplitude * 10 ** (step / 20));
        if (Math.abs(next / amplitude - 1) <= 0.02 || !take(withOne(p, at, { amplitude: next }))) break;
      }
    }
  };
  const feedbacks = (p: number): void => {
    const fed = routings[p]!.feedbackSource;
    if (!best[p]!.operators.some(({ at }) => at === fed)) return;
    for (let feedback = 0; feedback <= 7; feedback++) if (feedback !== best[p]!.feedback) take(withPart(p, { feedback }));
  };
  const middle = [trial];
  const velocityMiddle = views[trial]!.velocity;
  /** The views in which a velocity is heard for itself, with the one the rest is set by. */
  const velocityViews = [trial, ...views.flatMap(({ weight }, view) => (view !== trial && weight !== undefined ? [view] : []))];
  /** Another Amp Velocity Sens with the level it has in the view the rest is set by. */
  const velocities = (p: number, at: number): void => {
    for (const by of [2, -2, 1, -1]) {
      for (let again = 0; again < STEPS_ON; again++) {
        const { velocitySens, amplitude, most } = own(p, at);
        const next = velocitySens + by;
        if (Math.abs(next) > 7) break;
        const kept = 10 ** ((fs1rVelocityDb(velocitySens, velocityMiddle) - fs1rVelocityDb(next, velocityMiddle)) / 20);
        if (!take(withOne(p, at, { velocitySens: next, amplitude: Math.min(most, amplitude * kept) }))) break;
      }
    }
  };
  const withFilter = (change: Partial<RefitFilter>): RefitPart[] => {
    const from = best.find((part) => part.filter)!.filter!;
    const filter = { ...from, ...change };
    return best.map((part) => (part.filter ? { ...part, filter } : part));
  };
  /** The filter a step this way, for as long as that is nearer. */
  const filterOn = (change: (filter: RefitFilter) => Partial<RefitFilter> | null): boolean => {
    let any = false;
    for (let again = 0; again < STEPS_ON; again++) {
      const next = change(best.find((part) => part.filter)!.filter!);
      if (!next || !take(withFilter(next))) break;
      any = true;
    }
    return any;
  };
  const inByte = (value: number, high = 127): boolean => value >= 0 && value <= high;
  /** The whole envelope further off 50 with the Cutoff as much the other way: the course stays, and the velocity, which scales what is off 50, moves the corner more. */
  const leaning = (by: number) => (filter: RefitFilter): Partial<RefitFilter> | null => {
    const started = filter.egDepth === 0 ? { ...filter, egDepth: 40, egDepthVelSens: 6 } : filter;
    const egLevels = started.egLevels.map((level) => level + by) as RefitFilter["egLevels"];
    const cutoff = Math.round(started.cutoff - EG_SEMITONES * fs1rFilterEgDepth(started.egDepth, started.egDepthVelSens, velocityMiddle) * by);
    return egLevels.every((level) => inByte(level, 100)) && inByte(cutoff) ? { ...started, egLevels, cutoff } : null;
  };
  /** Another Depth Velocity Sens with the depth it has at the middle velocity. */
  const sensed = (by: number) => (filter: RefitFilter): Partial<RefitFilter> | null => {
    const sens = filter.egDepthVelSens + by;
    if (filter.egDepth === 0 || Math.abs(sens) > 7) return null;
    const wanted = fs1rFilterEgDepth(filter.egDepth, filter.egDepthVelSens, velocityMiddle);
    let egDepth = filter.egDepth;
    for (let depth = -64; depth <= 63; depth++) if (Math.abs(fs1rFilterEgDepth(depth, sens, velocityMiddle) - wanted) < Math.abs(fs1rFilterEgDepth(egDepth, sens, velocityMiddle) - wanted)) egDepth = depth;
    return egDepth === 0 ? null : { egDepth, egDepthVelSens: sens };
  };
  const filters = (): void => {
    if (!best.some((part) => part.filter && !part.filter.pair)) return;
    const moves = byVelocity ? [...[20, -20, 6, -6].map(leaning), ...[2, -2, 1, -1].map(sensed)] : [];
    for (let turn = 0, on = true; on && turn < 2; turn++) {
      on = false;
      for (const change of moves) on = filterOn(change) || on;
      for (const by of [6, -6, 2, -2]) on = filterOn(({ cutoff }) => (inByte(cutoff + by) ? { cutoff: cutoff + by } : null)) || on;
      for (const by of [16, -16, 5, -5]) on = filterOn(({ resonance }) => (inByte(resonance + by, 116) ? { resonance: resonance + by } : null)) || on;
      const { type } = best.find((part) => part.filter)!.filter!;
      for (let other = 0; other <= 5; other++) if (other !== type) on = take(withFilter({ type: other })) || on;
      // What passes it against what does not.
      if (best.some((part) => !part.filter)) {
        for (const step of [3, -3, 1, -1]) {
          const gain = 10 ** (step / 20);
          on = take(best.map((part, p) => (part.filter ? { ...part, operators: part.operators.map((one) => (routings[p]!.carrier[one.at] ? { ...one, amplitude: Math.min(one.most, one.amplitude * gain) } : one)) } : part))) || on;
        }
      }
    }
  };
  /**
   * The filter's settings all at once. What a velocity asks of the corner takes the Cutoff, the depth, its sensitivity
   * and the envelope's place together, and no one of them alone comes nearer. What goes into the filter stays as it is,
   * so that a try costs next to nothing.
   */
  const filterAnew = (seed: number): void => {
    const from = best.find((part) => part.filter)?.filter;
    if (!from || from.pair || !byVelocity) return;
    const random = uniform(seed);
    const between = (low: number, high: number): number => low + Math.floor(random() * (high - low + 1));
    const [low, high] = [Math.min(...from.egLevels), Math.max(...from.egLevels)];
    const moves = from.egDepth !== 0 && high > low;
    // What tells one try from another is the velocity, at one moment of the note each: the others are asked at the end.
    const asked = velocityViews.length > 1 ? velocityViews : [...views.keys()];
    const triedAt = (filter: RefitFilter): { filter: RefitFilter; off: number } => ({ filter, off: cost(withFilter(filter), asked) });
    const found = [triedAt(from)];
    const lean = (level: number): RefitFilter["egLevels"] => from.egLevels.map((one) => one + level - from.egLevels[0]) as RefitFilter["egLevels"];
    const depthOf = (filter: RefitFilter, velocity: number): number => fs1rFilterEgDepth(filter.egDepth, filter.egDepthVelSens, velocity);
    if (moves) {
      // The course stays what it is at the middle velocity: the envelope leans, another sensitivity takes the depth that
      // makes up for it, and the Cutoff goes back by as much.
      const depth = depthOf(from, velocityMiddle);
      for (let egDepthVelSens = -7; egDepthVelSens <= 7; egDepthVelSens += 2) {
        let egDepth = from.egDepth;
        for (let other = -64; other <= 63; other++) if (Math.abs(fs1rFilterEgDepth(other, egDepthVelSens, velocityMiddle) - depth) < Math.abs(fs1rFilterEgDepth(egDepth, egDepthVelSens, velocityMiddle) - depth)) egDepth = other;
        for (let by = -low; by <= 100 - high; by += LEAN_STEP) {
          const cutoff = Math.round(from.cutoff - EG_SEMITONES * depth * by);
          if (inByte(cutoff)) found.push(triedAt({ ...from, cutoff, egDepth, egDepthVelSens, egLevels: lean(from.egLevels[0] + by) }));
        }
      }
    } else {
      // Where the corner stands on a soft and on a hard note, over all there is: the settings follow from the two.
      for (const type of new Set([from.type, ...GRID_TYPES])) {
        for (const level of [98, 2]) {
          const over = EG_SEMITONES * (level - 50);
          for (let hard = 0; hard <= CORNER_MOST; hard += CORNER_STEP) {
            for (let egDepth = 0; egDepth <= 60; egDepth += 6) {
              const cutoff = Math.round(hard - over * fs1rFilterEgDepth(egDepth, 7, 127));
              if (inByte(cutoff)) found.push(triedAt({ ...from, type, cutoff, egDepth, egDepthVelSens: 7, egLevels: lean(level) }));
            }
          }
        }
      }
    }
    found.sort((a, b) => a.off - b.off);
    found.length = Math.min(found.length, FILTER_STARTS);
    const near_ = (value: number, reach: number, least: number, most: number): number => Math.max(least, Math.min(most, value + between(-reach, reach)));
    if (!moves) {
      for (let k = 0; k < found.length; k++) {
        for (let n = 0; n < FILTER_TRIES / FILTER_STARTS; n++) {
          const { filter, off } = found[k]!;
          const wide = n < FILTER_TRIES / FILTER_STARTS / 2 ? 3 : 1;
          const { type, resonance, cutoff, egDepth, egDepthVelSens, egLevels } = filter;
          const tried = triedAt({
            ...filter,
            type: random() < 0.2 ? between(0, 5) : type,
            resonance: near_(resonance, 8 * wide, 0, 116),
            cutoff: near_(cutoff, 4 * wide, 0, 127),
            egDepth: near_(egDepth, 4 * wide, -64, 63),
            egDepthVelSens: near_(egDepthVelSens, wide, -7, 7),
            egLevels: lean(near_(egLevels[0], 4 * wide, from.egLevels[0] - low, from.egLevels[0] + 100 - high)),
          });
          if (tried.off < off - 1e-3) found[k] = tried;
        }
      }
    }
    const near = found.map(({ filter }) => ({ filter, off: cost(withFilter(filter)) })).reduce((best, one) => (one.off < best.off ? one : best));
    // So much freedom finds something a little nearer in every sound: it has to be worth leaving the laws for.
    if (near.off < least * FILTER_WORTH) take(withFilter(near.filter));
  };
  // The levels before the forms: a form that makes up for a level that is off is hard to get away from.
  given.forEach(({ operators }, p) => {
    for (const { at, amplitude, stays } of operators) if (amplitude > 0 && !stays) levelled(p, at, [-3, 3]);
  });
  filterAnew(2);
  filters();
  for (let pass = 0; pass < PASSES && least > 0.25; pass++) {
    const from = least;
    for (let p = 0; p < given.length; p++) {
      feedbacks(p);
      for (const { at, fixed } of given[p]!.operators) {
        const one = own(p, at);
        if (one.amplitude <= 0 || one.stays) continue;
        if (!fixed) {
          const level = one.amplitude * rmsOf(one);
          const tried: { change: Partial<RefitOperator>; off: number }[] = [];
          const consider = (form: RefitForm, multiple: number): void => {
            if (multiple > one.highest) return;
            const change = { ...form, multiple, amplitude: Math.min(one.most, level / rmsOf(form)) };
            const parts = withOne(p, at, change);
            if (past(parts) <= past(best)) tried.push({ change, off: cost(parts, middle) });
          };
          for (const form of CANDIDATES) consider(form, 1);
          for (const multiple of MULTIPLES) consider(SINE, multiple);
          if (one.multiple !== 1) for (const form of CANDIDATES) consider(form, one.multiple);
          tried.sort((a, b) => a.off - b.off);
          tried.length = Math.min(tried.length, TRIED_FULLY);
          if (views.length > 1) for (const one of tried) one.off = cost(withOne(p, at, one.change));
          tried.sort((a, b) => a.off - b.off);
          const before = { best, least };
          let found = before;
          for (const { change } of tried.slice(0, FOLLOWED)) {
            best = withOneOf(before.best, p, at, change);
            least = cost(best);
            levelled(p, at, [-6, 6, -2, 2]);
            const { form, skirt } = own(p, at);
            if (form !== FORM.sine) for (const next of [skirt - 1, skirt + 1]) if (next >= 0 && next <= 7) take(withOne(p, at, { skirt: next }));
            if (least < Math.min(found.least * TAKEN_SHARE, found.least - TAKEN_DB)) found = { best, least };
          }
          ({ best, least } = found);
        }
        levelled(p, at, pass === 0 ? [-4, 4, -1.5, 1.5] : [-2, 2, -0.75, 0.75]);
        if (at === routings[p]!.feedbackSource) feedbacks(p);
        if (byVelocity) velocities(p, at);
      }
    }
    filterAnew(3 + pass);
    filters();
    if (!(least < from * 0.95)) break;
  }
  if (least > TOGETHER_FROM_DB) together_: {
    const random = uniform(1);
    const spread = (): number => random() + random() + random() - 1.5;
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const places = given.flatMap(({ operators }, p) => operators.flatMap(({ at, amplitude, stays }) => (amplitude > 0 && !stays ? [{ p, at }] : [])));
    if (places.length === 0) break together_;
    const changed = (parts: readonly RefitPart[], p: number, at: number, change: (one: RefitOperator) => Partial<RefitOperator>): readonly RefitPart[] =>
      parts.map((part, q) => (q === p ? { ...part, operators: part.operators.map((one) => (one.at === at ? { ...one, ...change(one) } : one)) } : part));
    const filtered = given.some((part) => part.filter && !part.filter.pair);
    const mutated = (parts: readonly RefitPart[]): readonly RefitPart[] => {
      const kind = random();
      const { p, at } = pick(places);
      if (kind < 0.35) return changed(parts, p, at, (one) => ({ amplitude: Math.min(one.most, one.amplitude * 10 ** ((spread() * pick([2, 6, 16])) / 20)) }));
      if (kind < 0.6) {
        return changed(parts, p, at, (one) => {
          if (one.fixed && !one.plain) return {};
          const { skirt, ...rest } = pick(CANDIDATES);
          const form = { ...rest, skirt: rest.form === FORM.sine ? 0 : Math.max(0, Math.min(7, skirt + Math.floor(random() * 2))) };
          const multiple = random() < 0.35 ? 1 + Math.floor(random() * 8) : one.multiple;
          return multiple > one.highest ? {} : { ...form, multiple, amplitude: Math.min(one.most, (one.amplitude * rmsOf(one)) / rmsOf(form)) };
        });
      }
      if (kind < 0.7) return parts.map((part, q) => (q === p ? { ...part, feedback: Math.max(0, Math.min(7, part.feedback + pick([-2, -1, 1, 2]))) } : part));
      if (kind < 0.8 && byVelocity) {
        return changed(parts, p, at, (one) => {
          const velocitySens = Math.max(-7, Math.min(7, one.velocitySens + pick([-3, -1, 1, 3])));
          return { velocitySens, amplitude: Math.min(one.most, one.amplitude * 10 ** ((fs1rVelocityDb(one.velocitySens, velocityMiddle) - fs1rVelocityDb(velocitySens, velocityMiddle)) / 20)) };
        });
      }
      if (!filtered) return parts;
      const filter = parts.find((part) => part.filter)!.filter!;
      const by = Math.round(spread() * pick([6, 24]));
      const next = pick<() => Partial<RefitFilter> | null>([
        () => (inByte(filter.cutoff + by) ? { cutoff: filter.cutoff + by } : null),
        () => ({ resonance: Math.max(0, Math.min(116, filter.resonance + 3 * by)) }),
        () => ({ type: Math.floor(random() * 6) }),
        () => (byVelocity ? leaning(2 * by)(filter) : null),
        () => (byVelocity ? sensed(pick([-2, -1, 1, 2]))(filter) : null),
      ])();
      return next ? parts.map((part) => (part.filter ? { ...part, filter: { ...filter, ...next } } : part)) : parts;
    };
    const before = { best, least };
    let from = { parts: best, off: cost(best, undefined, true) };
    let near = from;
    for (let n = 0, idle = 0; n < TOGETHER_TRIES && idle < TOGETHER_IDLE && near.off > TOGETHER_FROM_DB / 2; n++, idle++) {
      let tried = from.parts;
      for (let k = 1 + Math.floor(random() ** 2 * 3); k > 0; k--) tried = mutated(tried);
      if (tried === from.parts || past(tried) > Math.max(0, past(before.best))) continue;
      const off = cost(tried, undefined, true);
      if (off < from.off * (1 + TOGETHER_LOOSE * (1 - n / TOGETHER_TRIES) * random())) from = { parts: tried, off };
      if (off < near.off * 0.998) {
        near = { parts: tried, off };
        idle = 0;
      }
    }
    [best, least] = [near.parts, cost(near.parts)];
    if (!(least < before.least)) ({ best, least } = before);
    // By one at a time again from there.
    for (let p = 0; p < given.length; p++) for (const { at } of places.filter((place) => place.p === p)) levelled(p, at, [-2, 2, -0.75, 0.75]);
    filters();
  }
  cost(best);
  const gain = 10 ** (lastGain / 10);
  const has = bandsOf(best, trial, views[trial]!.frames.length);
  const short = whole[trial]!.map((power, band) => Math.max(0, power - gain * has[band]!) / views[trial]!.frames.length);
  const sounds = (samples: number, view = trial, swayOf?: RefitSway): { sound: Float64Array; leaves: Float64Array | null }[] =>
    [false, true].flatMap((filtered) => {
      const on = best.flatMap((part, p) => ((part.filter !== null) === filtered ? [rendered(part, p, view, 0, samples, swayOf)] : []));
      if (on.length === 0) return [];
      return [{ sound: on[0]!.map((_, n) => on.reduce((sum, one) => sum + one[n]!, 0)), leaves: filtered ? gainOf(best.find((part) => part.filter)!.filter!, view) : null }];
    });
  const seen = views.map((view, i) => ({ wanted: whole[i]!, has: bandsOf(best, i, view.frames.length).map((power) => power * gain) }));
  return { parts: [...best], before: before - filterCost(given), after: least - filterCost(best), gainDb: lastGain, short, sounds, seen };
}

const withOneOf = (parts: readonly RefitPart[], p: number, at: number, change: Partial<RefitOperator>): RefitPart[] =>
  parts.map((part, q) => (q === p ? { ...part, operators: part.operators.map((one) => (one.at === at ? { ...one, ...change } : one)) } : part));
