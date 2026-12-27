// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's own laws, as far as the conversion needs them: what a matrix amount, an envelope and a key do to an
 * operator. Each is, which gives the address in FM8's code it was read at;
 * the comment on each says whether FM8 was also measured to follow it.
 */

import type { Fm8Envelope, Fm8KeyScaling, Fm8OperatorParameterKey } from "./model";
import { fm8VelocityTimes } from "./timeScaling";
import { fm8Velocity } from "./velocity";

/** Phase modulation at amount 100, in radians: into another operator (measured 13.277) and of an operator on itself (measured 6.035). */
export const FM8_INDEX_AT_100 = 13.2795;
export const FM8_SELF_INDEX_AT_100 = 6.0311;

/** The linear gain of a matrix amount 0 to 100. Measured to Out within 0.15%. */
export const fm8Gain = (amount: number): number => (amount / 100) ** 2;

/** The index in radians a sender at full level gives an operator at a matrix amount. Measured over nine amounts. */
export const fm8Index = (amount: number): number => FM8_INDEX_AT_100 * fm8Gain(amount);

/**
 * The index in radians of an operator on itself: its phase gets this times its own last output sample.
 * Measured to 0.1 dB of harmonics 2 to 10 at amounts 20 and 40; at 80 and above the sound is chaotic.
 */
export const fm8SelfIndex = (amount: number): number => FM8_SELF_INDEX_AT_100 * fm8Gain(amount);

/** The frequency of a note number at ratio 1. Read from the code only. */
export const fm8NoteHz = (pitch: number): number => 8.1758 * 2 ** (pitch / 12);

/** The curve number of a slope 0 to 1: 1 a straight line, under 1 a segment that moves early, over 1 late. */
function curveOf(slope: number): number {
  const s = Math.max(0.001, Math.min(0.999, slope === 0 ? 0.5 : slope));
  const bent = s <= 0.5 ? 2 * s * s : 1 - 2 * (1 - s) * (1 - s);
  return (1 / bent - 1) ** 2;
}

const straight = (c: number): boolean => Math.abs(c - 1) < 1e-5;

/**
 * How far a segment is from its start to its end level at `x` of its time, 0 to 1, for a slope 0 to 1. Slope 0.5
 * is a straight line in amplitude, above it the segment moves early, below it late: the slope bent
 * (`2 s^2` up to a half, `1 - 2 (1 - s)^2` above) is how far it is at half its time. Measured for 0.5 and 0.9.
 */
export function fm8SegmentCurve(slope: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const c = curveOf(slope);
  return straight(c) ? x : (1 - c ** x) / (1 - c);
}

/** An envelope as the conversion walks it. */
export interface Fm8EnvelopeShape {
  /** A point: the seconds its segment takes, the level it ends on (linear amplitude, 0 to 1; the pitch envelope's -1 to 1) and the segment's slope. */
  points: { seconds: number; level: number; slope: number }[];
  /** The point a held key comes back to, the point before the stretch it repeats, and the last point. */
  sustainPoint: number;
  loopStart: number;
  lastPoint: number;
  /**
   * Loop mode. On, the segment after the one that arrives at the sustain point is the one after the loop start,
   * from the level the envelope has: the points from there to the sustain point again and again. A stretch of one
   * segment is a level that stays. Off, the envelope runs through the sustain point.
   */
  loops: boolean;
  /** Release mode. On, a key off goes to the segment after the sustain point. Off, a key off does nothing. */
  releases: boolean;
  /** What a repeated stretch comes to on the whole goes by its power, however long it is (`fm8LoopLevel`). */
  byPower?: true;
  /** The level a rising first release segment's time is counted from: 0, and -1.05 for the pitch envelope. */
  releaseFloor: number;
}

type EnvelopeParameters = Pick<
  Record<Fm8OperatorParameterKey, number>,
  "envelopeSustainPoint" | "envelopeLoopStart" | "envelopeLastPoint" | "envelopeModeLoop" | "envelopeModeRelease"
> &
  Partial<Pick<Record<Fm8OperatorParameterKey, number>, "envelopeVelocityScaling" | "envelopeTempoSync">> & { envelopeTimesVelocity?: number };

/** The velocity an envelope's times are taken at where nothing says another, not even its parameters' `envelopeTimesVelocity`: that of NI's clips. */
const TIMES_VELOCITY = 100;

export interface Fm8ShapeOptions {
  /** The pitch envelope, whose levels go from -1 to 1. */
  bipolar?: boolean;
  /** The velocity of the note, 0 to 127. */
  velocity?: number;
  /** Z's with an Envelope Amount under zero: it takes the corner down where its level goes up. */
  turnedOver?: boolean;
}

/**
 * An operator's envelope in seconds. A time is milliseconds a segment, a millisecond at the least, and as it is at
 * 120 beats a minute where it goes by the tempo. Velocity Scaling makes a segment that goes up shorter and one that goes
 * down longer, by the levels of its two points; one that goes by the tempo keeps its time.
 */
export function fm8EnvelopeShape(envelope: Fm8Envelope, parameters: EnvelopeParameters, options: Fm8ShapeOptions = {}): Fm8EnvelopeShape {
  const { bipolar = false, velocity = parameters.envelopeTimesVelocity ?? TIMES_VELOCITY, turnedOver = false } = options;
  const scaling = parameters.envelopeTempoSync ? 0 : (parameters.envelopeVelocityScaling ?? 0);
  const count = Math.min(envelope.time.length, envelope.level.length, envelope.slope.length);
  const lastPoint = Math.max(0, Math.min(count - 1, parameters.envelopeLastPoint));
  const factorAt = (i: number): number => {
    if (scaling === 0) return 1;
    const rise = envelope.level[i]! - envelope.level[i > 0 ? i - 1 : lastPoint]!;
    return fm8VelocityTimes(scaling, fm8Velocity(velocity), turnedOver ? rise < 0 : rise > 0);
  };
  return {
    points: Array.from({ length: lastPoint + 1 }, (_, i) => ({
      seconds: Math.max(1, envelope.time[i]! * factorAt(i)) / 1000,
      level: Math.max(bipolar ? -1 : 0, Math.min(1, envelope.level[i]!)),
      slope: envelope.slope[i]!,
    })),
    sustainPoint: Math.max(0, Math.min(lastPoint, parameters.envelopeSustainPoint)),
    loopStart: Math.max(0, Math.min(lastPoint, parameters.envelopeLoopStart)),
    lastPoint,
    loops: parameters.envelopeModeLoop !== 0,
    releases: parameters.envelopeModeRelease !== 0,
    releaseFloor: bipolar ? -RELEASE_CEILING : 0,
    ...(envelope.byPower ? { byPower: true as const } : {}),
  };
}

/** Whether a held key keeps the envelope from running to its end: Loop mode with a stretch to repeat. */
export const fm8Sustains = (shape: Fm8EnvelopeShape): boolean => shape.loops && shape.loopStart < shape.sustainPoint;

/** Whether the stretch a held key repeats stays on one level, to within `tolerance` of full. */
export function fm8LoopIsFlat(shape: Fm8EnvelopeShape, tolerance = 0.01): boolean {
  if (!fm8Sustains(shape)) return true;
  const levels = shape.points.slice(shape.loopStart + 1, shape.sustainPoint + 1).map((point) => point.level);
  return Math.max(...levels) - Math.min(...levels) <= tolerance;
}

/**
 * A stretch that comes round this soon is heard by its power, and one that takes as long as the second by how loud it is
 * from moment to moment: spikes with little between them have most of the power and little of the time.
 */
const LOOP_BY_POWER_SECONDS = 0.1;
const LOOP_BY_EAR_SECONDS = 0.4;
/** Loudness goes by the amplitude to this. */
const LOUDNESS_BY_LEVEL = 0.6;

/**
 * The level a held key's repeated stretch has on the whole: the steady one that is as loud. Beside other operators the
 * one with its power can be nearer, which `byPower` has.
 */
export function fm8LoopLevel(shape: Fm8EnvelopeShape): number {
  const seconds = shape.points.slice(shape.loopStart + 1, shape.sustainPoint + 1).reduce((sum, point) => sum + point.seconds, 0);
  const stepSeconds = Math.max(0.0005, seconds / LOOP_LEVEL_STEPS);
  const turn = Math.max(1, Math.round(seconds / stepSeconds));
  // Its second time round: the first starts from wherever the attack left the envelope.
  const levels = fm8EnvelopeLevels(shape, { stepSeconds, steps: Math.ceil((fm8SecondsToSustain(shape) + seconds) / stepSeconds) }).slice(-turn);
  const slow = shape.byPower ? 0 : Math.min(1, Math.max(0, Math.log(Math.max(1e-6, seconds) / LOOP_BY_POWER_SECONDS) / Math.log(LOOP_BY_EAR_SECONDS / LOOP_BY_POWER_SECONDS)));
  const by = 2 + (LOUDNESS_BY_LEVEL - 2) * slow;
  return (levels.reduce((sum, level) => sum + level ** by, 0) / levels.length) ** (1 / by);
}

/** The seconds a held key's repeated stretch takes. */
export const fm8LoopSeconds = (shape: Fm8EnvelopeShape): number => shape.points.slice(shape.loopStart + 1, shape.sustainPoint + 1).reduce((sum, point) => sum + point.seconds, 0);

/** The envelope with the stretch it repeats on that stretch's level from the first time it comes to it. */
export function fm8LoopStilled(shape: Fm8EnvelopeShape): Fm8EnvelopeShape {
  const level = fm8LoopLevel(shape);
  const first = shape.points[shape.loopStart + 1]!;
  const still = { seconds: Math.min(first.seconds, STILLED_SECONDS), level, slope: first.slope };
  return {
    ...shape,
    points: [...shape.points.slice(0, shape.loopStart + 1), still, { ...still, seconds: STILLED_SECONDS }, ...shape.points.slice(shape.sustainPoint + 1)],
    loopStart: shape.loopStart + 1,
    sustainPoint: shape.loopStart + 2,
    lastPoint: shape.lastPoint - shape.sustainPoint + shape.loopStart + 2,
  };
}
const STILLED_SECONDS = 0.01;
/** The envelope as it is, or with a stretch that moves and comes round in less than some seconds on its level. */
export const fm8LoopStilledUnder = (shape: Fm8EnvelopeShape, seconds: number): Fm8EnvelopeShape => (fm8LoopIsFlat(shape) || fm8LoopSeconds(shape) >= seconds ? shape : fm8LoopStilled(shape));

/** Seconds from the key on to the sustain point, the first time it is reached. */
export const fm8SecondsToSustain = (shape: Fm8EnvelopeShape): number =>
  shape.points.slice(0, shape.sustainPoint + 1).reduce((sum, point) => sum + point.seconds, 0);

/** Seconds the segments after the sustain point take at the most. */
export const fm8ReleaseSeconds = (shape: Fm8EnvelopeShape): number =>
  shape.points.slice(shape.sustainPoint + 1).reduce((sum, point) => sum + point.seconds, 0);

/**
 * Seconds from the key on until a held key's envelope goes nowhere new: at the sustain point, or, without a stretch to
 * repeat, at its end, which it runs to whatever the key does.
 */
export const fm8SecondsToSettle = (shape: Fm8EnvelopeShape): number => fm8SecondsToSustain(shape) + (fm8Sustains(shape) ? 0 : fm8ReleaseSeconds(shape));

export interface Fm8EnvelopeOptions {
  /** Seconds from one value to the next, and how many values. The first is at one step after the key on. */
  stepSeconds: number;
  steps: number;
  /** Seconds from the key on to the key off; left out, the key stays down. */
  keyOffSeconds?: number;
  /**
   * A held key does not repeat the stretch and stays on a level instead, which is what an envelope without a loop can
   * follow: the sustain point's, or the one given.
   */
  holdAtSustain?: boolean;
  holdLevel?: number;
}

/** Steps a repeated stretch is walked in for its level. */
const LOOP_LEVEL_STEPS = 500;
/** The shortest a segment is: one of the engine's control ticks, 44 samples at 44.1 kHz. */
const TICK_SECONDS = 44 / 44100;
/** The level a falling first release segment's time is counted from. */
const RELEASE_CEILING = 1.05;

/**
 * The seconds the segment after the sustain point takes from the level `from`: its own time is the time from
 * 1.05 for a fall, from the floor for a rise, and the envelope has only the rest of that way to go.
 */
function releaseSeconds(seconds: number, c: number, from: number, to: number, floor: number): number {
  if (from === to) return 0;
  const edge = from > to ? RELEASE_CEILING : floor;
  if (from > to ? !(from < edge && to < edge) : !(from > edge && to > edge)) return seconds;
  if (c < 1) return seconds * (1 - Math.log(1 + ((from - edge) * (c - 1)) / (to - edge)) / Math.log(c));
  return (seconds * (from - to)) / (edge - to);
}

/**
 * The envelope's level over a note, in linear amplitude. It starts on the level of its last point and runs its
 * segments, each from the level the envelope has to its point's level. From the sustain point a held key goes
 * back to the segment after the loop start; a key off goes to the segment after the sustain point; past the last
 * point the level stays. The law of a segment is measured; where the segments go at the sustain point and at
 * key off, and the time of the first release segment, are read from the code only.
 */
export function fm8EnvelopeLevels(shape: Fm8EnvelopeShape, options: Fm8EnvelopeOptions): Float64Array {
  const out = new Float64Array(options.steps);
  const keyOff = shape.releases ? (options.keyOffSeconds ?? Infinity) : Infinity;
  let level = shape.points[shape.lastPoint]!.level;
  // The segment under way: it arrives at `target`, started at `startedAt` from `from`, and takes `seconds`.
  let target = -1;
  let from = level;
  let startedAt = 0;
  let seconds = 0;
  let c = 1;
  let next = 0;
  let released = false;
  let held = false;
  const setUp = (at: number): void => {
    if (next > shape.lastPoint) {
      held = true;
      return;
    }
    const point = shape.points[next]!;
    target = next;
    from = level;
    startedAt = at;
    c = curveOf(point.slope);
    seconds = Math.max(TICK_SECONDS, next === shape.sustainPoint + 1 ? releaseSeconds(point.seconds, c, from, point.level, shape.releaseFloor) : point.seconds);
    if (next === shape.sustainPoint && !released && fm8Sustains(shape) && options.holdAtSustain) next = shape.lastPoint + 2;
    else next = next === shape.sustainPoint && shape.loops ? shape.loopStart + 1 : next + 1;
  };
  const levelAt = (t: number): number => {
    const x = Math.min(1, (t - startedAt) / seconds);
    const to = shape.points[target]!.level;
    return from + (to - from) * (straight(c) ? x : (1 - c ** x) / (1 - c));
  };
  setUp(0);
  for (let step = 0; step < options.steps; step++) {
    const t = (step + 1) * options.stepSeconds;
    if (!released && t >= keyOff) {
      released = true;
      if (!held) level = levelAt(keyOff);
      held = false;
      next = shape.sustainPoint + 1;
      setUp(keyOff);
    }
    while (!held && t >= startedAt + seconds) {
      level = shape.points[target]!.level;
      const over = startedAt + seconds;
      if (next === shape.lastPoint + 2) {
        held = true;
        level = options.holdLevel ?? level;
      } else setUp(over);
    }
    if (!held) level = levelAt(t);
    out[step] = level;
  }
  return out;
}

/**
 * An operator's key scaling at a note number, in dB. Between two points the level goes from the one to the
 * other in dB, straight for a slope of 0.5 at the point arrived at and bent otherwise: FM8 keeps
 * `c = (1/slope - 1)^2` for a point and takes `c^x` over the stretch, which is
 * the shape of an envelope segment, `(c^x - 1) / (c - 1)` of the way. Read from the code only: a host cannot set
 * the points.
 */
export function fm8KeyScalingDb(keyScaling: Fm8KeyScaling, pitch: number): number {
  const count = Math.min(keyScaling.pitch.length, keyScaling.level.length);
  if (count === 0) return 0;
  if (pitch <= keyScaling.pitch[0]!) return keyScaling.level[0]!;
  for (let i = 1; i < count; i++) {
    if (pitch > keyScaling.pitch[i]!) continue;
    const span = keyScaling.pitch[i]! - keyScaling.pitch[i - 1]!;
    const x = span <= 0 ? 1 : (pitch - keyScaling.pitch[i - 1]!) / span;
    const slope = keyScaling.slope[i] ?? 0.5;
    const c = slope > 0 && slope < 1 ? (1 / slope - 1) ** 2 : 1;
    const way = Math.abs(c - 1) < 1e-5 ? x : (c ** x - 1) / (c - 1);
    return keyScaling.level[i - 1]! + (keyScaling.level[i]! - keyScaling.level[i - 1]!) * way;
  }
  return keyScaling.level[count - 1]!;
}
