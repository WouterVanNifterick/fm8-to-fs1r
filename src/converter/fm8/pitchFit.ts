// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's pitch envelope on an FS1R voice.
 *
 * FM8 has one pitch envelope a sound, up to 48 semitones either way, and a switch an operator for who follows it
 * (read in FM8's code; its points are no parameter of the host). An FS1R voice has a
 * pitch envelope that every operator on a ratio follows, and each operator a frequency envelope of its own with two
 * lines and no release. So a part whose operators all follow FM8's gets the first, and where only some do those get
 * the second. The first goes 15 cents a millisecond at the most and has three lines, which a drum's fall is too fast and
 * too bent for: there every operator gets the same frequency envelope as well, and the two add up. Where the pitch stays with the key held is no envelope: it goes into the voice's Note Shift, or into the
 * ratios of those that follow.
 */

import { fegSemitonesAt, type FreqEgBytes } from "../spectrum/envelope/freqEg";
import { TICK_HZ } from "../spectrum/envelope/lfo";
import { fitFreqEg, type MotionPoint } from "../spectrum/envelope/motionFit";
import { FLAT_PITCH_EG, fitPitchEg, pegLevelCents, pegReachCents, pitchEgCurve, type PitchEgBytes } from "../spectrum/envelope/pitchEg";

import { fm8EnvelopeLevels, fm8EnvelopeShape, fm8LoopIsFlat, fm8SecondsToSettle, fm8SecondsToSustain, fm8Sustains } from "./fm8Laws";
import type { Fm8OperatorName, Fm8Preset } from "./model";

/** Semitones a level of 1 is at a Pitch Envelope Amount of 100. */
const PITCH_ENVELOPE_SEMITONES = 48;

/** The repeated stretch of a pitch envelope that does not stand still: a vibrato of its own. */
export interface Fm8PitchLoop {
  hz: number;
  /** Seconds from the key on until the stretch begins. */
  fromSeconds: number;
  /** The semitones about the stretch's mean over a turn of an LFO that the key starts, evenly spaced. */
  turn: Float64Array;
}

/** FM8's pitch envelope over a held key and its release. */
export interface Fm8PitchCourse {
  /** Semitones a level of 1 is at velocity 81. */
  depth: number;
  /** The factor at MIDI velocity 127, where the depth goes by the velocity. */
  atHardest: number;
  /** Semitones the pitch stays at with the key held, the mean where it repeats a stretch that moves. */
  held: number;
  keyOffSeconds: number;
  /** Times from the key on, the later ones after the key off, and the semitones there. */
  seconds: number[];
  semitones: number[];
  loop: Fm8PitchLoop | null;
}

/** Whether an operator follows the pitch envelope. */
export const fm8FollowsPitchEnvelope = (preset: Fm8Preset, operator: Fm8OperatorName): boolean => preset.operators[operator].parameters.pitchEnvelope !== 0;

/** The factor on the depth at a velocity on FM8's scale, 0 to 100. */
const velocityFactor = (velocity: number, sensitivity: number): number => 1 + (velocity - 64) * sensitivity * 0.00015873;

/** Seconds a key is taken to be held at the least and the most, and how long after its release the pitch is followed. */
const HELD_LEAST = 1;
const HELD_MOST = 12;
const AFTER_KEY_OFF = 3;
/** The step the envelope is walked in. */
const STEP_SECONDS = 0.002;
/** Places of a turn of the repeated stretch. */
const TURN_PLACES = 128;
/** A repeated stretch that moves by less than this, in semitones, stands still. */
const LOOP_MOVES_FROM = 0.03;

/** Times that lie closer together where the pitch moves fastest, at the start. */
function spread(from: number, to: number): number[] {
  const out: number[] = [];
  for (let t = 0.004; from + t < to; t = t * 1.06 + 0.004) out.push(from + t);
  return out;
}

/** The pitch envelope of a preset, or null where it does nothing: its amount 0, or every level of it. */
export function fm8PitchCourse(preset: Fm8Preset): Fm8PitchCourse | null {
  const depth = PITCH_ENVELOPE_SEMITONES * (preset.globals.pitchEnvelopeAmount / 100) ** 2;
  if (!(depth > 0)) return null;
  const pitch = preset.operators.Pitch;
  const shape = fm8EnvelopeShape(pitch.envelope, pitch.parameters, { bipolar: true });
  if (shape.points.every((point) => Math.abs(point.level) * depth < 0.005)) return null;
  const sustain = fm8SecondsToSustain(shape);
  const sustains = fm8Sustains(shape);
  const moves = sustains && !fm8LoopIsFlat(shape, LOOP_MOVES_FROM / depth);
  const keyOffSeconds = Math.max(HELD_LEAST, Math.min(HELD_MOST, fm8SecondsToSettle(shape) + 0.5));
  const steps = Math.ceil((keyOffSeconds + AFTER_KEY_OFF) / STEP_SECONDS) + 1;
  const levels = fm8EnvelopeLevels(shape, { stepSeconds: STEP_SECONDS, steps, keyOffSeconds, holdAtSustain: moves });
  const at = (seconds: number): number => depth * levels[Math.max(0, Math.min(steps - 1, Math.round(seconds / STEP_SECONDS) - 1))]!;

  let held = at(keyOffSeconds - 2 * STEP_SECONDS);
  let loop: Fm8PitchLoop | null = null;
  let begins = sustain;
  if (moves) {
    // One turn of the stretch, from where an LFO that started with the key would be in its own turn then.
    const seconds = shape.points.slice(shape.loopStart + 1, shape.sustainPoint + 1).reduce((sum, point) => sum + point.seconds, 0);
    const step = Math.max(0.0002, seconds / TURN_PLACES / 2);
    // The first time through is a turn like the rest where it starts from the level it comes back to.
    if (Math.abs(shape.points[shape.loopStart]!.level - shape.points[shape.sustainPoint]!.level) * depth < LOOP_MOVES_FROM) begins = Math.max(0, sustain - seconds);
    // The second time through: the first goes from where the attack left it.
    const from = sustain + seconds;
    const walked = fm8EnvelopeLevels(shape, { stepSeconds: step, steps: Math.ceil((from + 2 * seconds) / step) + 2 });
    const turn = Float64Array.from({ length: TURN_PLACES }, (_, i) => {
      const time = (i + 0.5) / TURN_PLACES;
      const turns = Math.ceil(from / seconds - time) + time;
      return depth * walked[Math.max(0, Math.round((turns * seconds) / step) - 1)]!;
    });
    held = turn.reduce((sum, value) => sum + value, 0) / TURN_PLACES;
    loop = { hz: 1 / seconds, fromSeconds: begins, turn: turn.map((value) => value - held) };
  }
  const down = spread(0, keyOffSeconds - STEP_SECONDS);
  const up = spread(keyOffSeconds, keyOffSeconds + AFTER_KEY_OFF);
  const seconds = [...down, ...up];
  // Past the attack of one that repeats a stretch, the envelope is the stretch's mean, and the stretch is an LFO.
  const semitones = seconds.map((second) => (loop && second >= sustain && second < keyOffSeconds ? held : at(second)));
  const atHardest = velocityFactor(100, pitch.parameters.velocitySensitivity);
  return { depth, atHardest, held, keyOffSeconds, seconds, semitones, loop };
}

/**
 * The course without the stretch it repeats: the envelope is the stretch's mean from where the stretch begins, or from
 * the key down with `fromFirst`, where what comes before the sustain is no longer than one turn.
 */
export function withoutStretch(course: Fm8PitchCourse, fromFirst = false): Fm8PitchCourse {
  const { loop, seconds, held, keyOffSeconds } = course;
  if (!loop) return course;
  const from = fromFirst && loop.fromSeconds <= 1.1 / loop.hz ? 0 : loop.fromSeconds;
  return { ...course, semitones: course.semitones.map((value, i) => (seconds[i]! >= from && seconds[i]! < keyOffSeconds ? held : value)) };
}

/** What a part's pitch envelope is worth to the ear at a time: from 1 at the part's loudest down to none 40 dB under it. */
export type Fm8Audible = (seconds: number) => number;

export interface Fm8PitchEgFit {
  bytes: PitchEgBytes;
  /** Pitch EG Velocity Sens on: the levels are those at velocity 127. */
  byVelocity: boolean;
  /** Semitones that are in the envelope's bytes for good, where the velocity moves them too, and not for a Note Shift. */
  kept: number;
  /** Cents the pitch stays off with the key held, for a Detune to make good. */
  leftCents: number;
  /** Cents rms off FM8's course, and off one that stands still. */
  rmsCents: number;
  stillCents: number;
  /** The frequency envelope every operator on a ratio has beside it, where the pitch envelope alone does not follow. */
  freqEg: FreqEgBytes | null;
}

/** Cents rms off from which the operators' own envelopes are tried beside it, and the share of it they have to leave at the most. */
const BOTH_FROM_CENTS = 12;
const BOTH_LEAVES = 0.75;

/** How far over the whole course the FS1R's envelope counts a point's distance: all of its reach. */
const CAP = 4800;
/** FM8's depth goes by the velocity from this share of its way on: nearer to the FS1R's, which goes all of it, than to none. */
const BY_VELOCITY_FROM = 1.2;

type PitchFit = Pick<ReturnType<typeof fitPitchEg>, "bytes" | "rmsCents">;

/** The pitch envelope's course over the points' time with the key off where FM8's is. */
const courseOf = (bytes: PitchEgBytes, until: number, keyOffSeconds: number): Float64Array => pitchEgCurve(bytes, Math.ceil((until + 0.05) * TICK_HZ) + 2, Math.round(keyOffSeconds * TICK_HZ));
const courseAt = (course: Float64Array, seconds: number): number => course[Math.min(course.length - 1, Math.round(seconds * TICK_HZ))]!;

/** `fitPitchEg` on a course that is known: the last level and time are tried on what comes after the key off. */
function fitCourse(points: readonly MotionPoint[], keyOffSeconds: number): PitchFit {
  const { bytes } = fitPitchEg(points, keyOffSeconds, CAP);
  const until = points[points.length - 1]!.seconds;
  const rmsOf = (tried: PitchEgBytes): number => {
    const course = courseOf(tried, until, keyOffSeconds);
    let sum = 0;
    let weight = 0;
    for (const point of points) {
      sum += point.weight * (point.cents - courseAt(course, point.seconds)) ** 2;
      weight += point.weight;
    }
    return Math.sqrt(sum / weight);
  };
  let best: PitchFit = { bytes, rmsCents: rmsOf(bytes) };
  const { levels, times } = bytes;
  for (const level of [levels[4], levels[3]]) {
    for (let time = 0; time <= 99; time += 3) {
      const tried: PitchEgBytes = { ...bytes, levels: [levels[0], levels[1], levels[2], levels[3], level], times: [times[0], times[1], times[2], time] };
      const rmsCents = rmsOf(tried);
      if (rmsCents < best.rmsCents - 1e-9) best = { bytes: tried, rmsCents };
    }
  }
  return best;
}

/**
 * The voice's pitch envelope for FM8's, and a cents value that every operator is off by for good.
 * @param course FM8's, or null for none
 * @param offCents cents the pitch is off at every time, under a semitone: a Note Shift has the semitones
 */
export function fitPitchEnvelope(course: Fm8PitchCourse | null, offCents: number, audible: Fm8Audible): Fm8PitchEgFit {
  const standing = (cents: number): Fm8PitchEgFit => {
    let range = 3;
    while (range > 0 && pegReachCents(range) < Math.abs(cents)) range--;
    let level = 50;
    for (let byte = 0; byte <= 100; byte++) if (Math.abs(pegLevelCents(byte, range) - cents) < Math.abs(pegLevelCents(level, range) - cents)) level = byte;
    const left = cents - pegLevelCents(level, range);
    return { bytes: level === 50 ? FLAT_PITCH_EG : { levels: [level, level, level, level, level], times: [0, 0, 0, 0], range }, byVelocity: false, kept: 0, leftCents: left, rmsCents: 0, stillCents: 0, freqEg: null };
  };
  if (!course) return standing(offCents);
  const byVelocity = course.atHardest >= BY_VELOCITY_FROM;
  // With the velocity on it the envelope has to hold where the pitch stays as well: that goes by the velocity too.
  const kept = byVelocity ? course.held : 0;
  const scale = byVelocity ? course.atHardest : 1;
  const points = course.seconds.map((seconds, i) => ({ seconds, cents: scale * 100 * (course.semitones[i]! - course.held + kept) + offCents, weight: Math.max(0.02, audible(seconds)) }));
  const weight = points.reduce((sum, point) => sum + point.weight, 0);
  const stillCents = Math.sqrt(points.reduce((sum, point) => sum + point.weight * (point.cents - scale * 100 * kept - offCents) ** 2, 0) / weight);
  if (stillCents < 1 && !byVelocity) return standing(offCents);
  let fit = fitCourse(points, course.keyOffSeconds);
  let freqEg: FreqEgBytes | null = null;
  // The operators' own do not go by the velocity.
  if (!byVelocity && fit.rmsCents > BOTH_FROM_CENTS) {
    const keyOff = course.keyOffSeconds;
    const without = (curve: (seconds: number) => number) => points.map((point) => ({ ...point, cents: point.cents - curve(point.seconds) }));
    /** The operators' own for what a pitch envelope leaves with the key held. */
    const own = (bytes: PitchEgBytes): FreqEgBytes | null => {
      const curve = courseOf(bytes, points[points.length - 1]!.seconds, keyOff);
      return fitFreqEg(without((seconds) => courseAt(curve, seconds)).filter((point) => point.seconds < keyOff), 0).feg ?? null;
    };
    const alone = fit.rmsCents;
    // From the operators' own first, and from the pitch envelope first, each then fitted again to what the other leaves.
    for (const [from, rounds] of [[FLAT_PITCH_EG, 2], [fit.bytes, 1]] as const) {
      let bytes = from;
      for (let round = 0; round < rounds; round++) {
        const feg = own(bytes);
        if (!feg) break;
        const peg = fitCourse(without((seconds) => 100 * fegSemitonesAt(feg, seconds)), keyOff);
        if (peg.rmsCents < Math.min(fit.rmsCents - 0.5, BOTH_LEAVES * alone)) [fit, freqEg] = [peg, feg];
        bytes = peg.bytes;
      }
    }
  }
  return {
    bytes: fit.bytes,
    byVelocity,
    kept,
    leftCents: scale * 100 * kept + offCents - pegLevelCents(fit.bytes.levels[3], fit.bytes.range),
    rmsCents: fit.rmsCents / scale,
    stillCents: stillCents / scale,
    freqEg,
  };
}

export interface Fm8FreqEgFit {
  bytes: FreqEgBytes;
  rmsCents: number;
  stillCents: number;
}

/** An operator's own frequency envelope for FM8's pitch envelope, about where the pitch stays with the key held. */
export function fitOperatorPitch(course: Fm8PitchCourse, audible: Fm8Audible): Fm8FreqEgFit {
  const points: MotionPoint[] = course.seconds.flatMap((seconds, i) => (seconds < course.keyOffSeconds ? [{ seconds, cents: 100 * (course.semitones[i]! - course.held), weight: Math.max(0.02, audible(seconds)) }] : []));
  const bytes = fitFreqEg(points, 0).feg ?? { fegInit: 50, fegAttack: 50, fegAttackTime: 0, fegDecayTime: 0 };
  const weight = points.reduce((sum, point) => sum + point.weight, 0);
  const rms = (of: (point: MotionPoint) => number): number => Math.sqrt(points.reduce((sum, point) => sum + point.weight * of(point) ** 2, 0) / weight);
  return { bytes, rmsCents: rms((point) => point.cents - 100 * fegSemitonesAt(bytes, point.seconds)), stillCents: rms((point) => point.cents) };
}
