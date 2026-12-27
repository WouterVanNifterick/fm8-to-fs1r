// FM8 to FS1R, by Wouter van Nifterick
/**
 * Envelopes that repeat a stretch while the key is down, on the FS1R's formant sequence.
 *
 * An FM8 envelope goes round between two of its points for as long as a key is held, and many a preset has its rhythm
 * from that. An FS1R envelope has four segments and no way back. A formant sequence has one: up to 512 frames with a
 * level and a frequency for each of eight operators, and a stretch of them that repeats while the key is down
 *. An operator that takes its level from it keeps its place in the algorithm,
 * its form and its note: a frame's frequency word counts from the note where the operator has a ratio
 *, so that a sequence whose frequencies stand still is one of levels alone.
 * The operator's own envelope stands open then and has the release.
 *
 * What it costs: a performance has one sequence, for one part, and every note goes by the one that was struck last. A
 * frame takes the place of the operator's level with its velocity and key scaling: the velocity is one sensitivity for
 * all the operators in it, and the key scaling is the one middle C has.
 */

import { FSEQ_SPEED_LUT } from "../play/fseq/fseqSpeedLut";
import { fseqSpeedForPeriodMs } from "../play/fseq/fseqFramePeriod";
import { LEVEL_REGISTER_DB } from "../spectrum/envelope/level";

import { fm8EnvelopeLevels, fm8LoopIsFlat, fm8LoopSeconds, fm8SecondsToSustain, type Fm8EnvelopeShape } from "./fm8Laws";

const HEADER = 32;
const FRAME = 50;
const FORMATS = [128, 256, 384, 512];
/** The control tick is 5.2 ms: a shorter frame is heard no sooner. */
const SHORTEST_FRAME = 0.0055;
/** Longer than this in all, or than so much in a frame, the steps are heard as steps. */
const LONGEST_FRAME = 0.024;
/** A stretch that comes round sooner is a tone's colour more than a rhythm. */
const SHORTEST_LOOP = 0.04;
/** A stretch has to go up and down by this much to be worth the sequence, in dB. */
const MOVES_FROM_DB = 3;
const DEEPEST_DB = 60;
/** The step an envelope is read in, in seconds. */
const READ = 0.001;
/** An operator whose own stretch would be pulled by more than this share is left on its steady level. */
const PULLED_AT_MOST = 0.06;
/** What a second more of the sequence costs, as a share of the time the stretches are pulled out of theirs. */
const SECOND_COSTS = 0.001;

const db = (level: number): number => 20 * Math.log10(Math.max(level, 10 ** (-DEEPEST_DB / 20)));

/** How far a repeated stretch goes up and down, in dB; 0 for an envelope that has none to put on a sequence. */
export function fm8LoopMovesDb(shape: Fm8EnvelopeShape): number {
  if (fm8LoopIsFlat(shape) || fm8LoopSeconds(shape) < SHORTEST_LOOP) return 0;
  const levels = shape.points.slice(shape.loopStart, shape.sustainPoint + 1).map((point) => db(point.level));
  const moves = Math.max(...levels) - Math.min(...levels);
  return moves >= MOVES_FROM_DB ? moves : 0;
}

export interface Fm8RhythmOperator {
  operator: number;
  shape: Fm8EnvelopeShape;
  /** How much of what is heard it is. */
  weight: number;
}

export interface Fm8Rhythm {
  /** Seconds from the key on to where the sequence first comes to its repeated stretch, and that stretch's length. */
  from: number;
  turn: number;
  /** By operator, 0 to 5: the level of its envelope at a second of the sequence. */
  levelAt: ReadonlyMap<number, (second: number) => number>;
  /** By how much the stretches are pulled from FM8's own times, as a share, by weight. */
  pulled: number;
}

/** The one stretch that repeats all the operators' own ones a whole number of times, or nearly; null where none are worth it. */
export function planRhythm(operators: readonly Fm8RhythmOperator[]): Fm8Rhythm | null {
  let taken = [...operators];
  for (;;) {
    const plan = planOf(taken);
    if (!plan) return null;
    const off = [...plan.pulls].filter(([, pull]) => pull > PULLED_AT_MOST).map(([operator]) => operator);
    if (off.length === 0) return plan;
    // The lightest of those that do not go with the rest goes first.
    const lightest = taken.filter(({ operator }) => off.includes(operator)).sort((a, b) => a.weight - b.weight)[0]!;
    taken = taken.filter((one) => one !== lightest);
  }
}

function planOf(operators: readonly Fm8RhythmOperator[]): (Fm8Rhythm & { pulls: ReadonlyMap<number, number> }) | null {
  const loops = operators.filter(({ shape, weight }) => weight > 0 && fm8LoopMovesDb(shape) > 0).map((one) => ({ ...one, own: fm8LoopSeconds(one.shape), reaches: fm8SecondsToSustain(one.shape) }));
  if (loops.length === 0) return null;
  const from = Math.max(...loops.map(({ own, reaches }) => reaches - own));
  const most = FORMATS.at(-1)! * LONGEST_FRAME - from;
  let best: { turn: number; pulled: number; cost: number } | null = null;
  for (const { own } of loops) {
    for (let times = 1; times * own <= most; times++) {
      const turn = times * own;
      const weights = loops.reduce((sum, { weight }) => sum + weight, 0);
      const pulled = loops.reduce((sum, one) => sum + one.weight * Math.abs(Math.log(turn / (Math.max(1, Math.round(turn / one.own)) * one.own))), 0) / weights;
      const cost = pulled + SECOND_COSTS * turn;
      if (!best || cost < best.cost) best = { turn, pulled, cost };
    }
  }
  if (!best) return null;
  const { turn, pulled } = best;
  const levelAt = new Map(
    loops.map(({ operator, shape, own, reaches }): [number, (second: number) => number] => {
      const starts = reaches - own;
      const played = turn / Math.max(1, Math.round(turn / own));
      // Read when it is asked for: a stretch that is left out for its length can be weeks long (The Chrysalis).
      let levels: Float64Array | undefined;
      const read = (): Float64Array => (levels ??= fm8EnvelopeLevels(shape, { stepSeconds: READ, steps: Math.ceil((starts + 2 * own) / READ) + 1 }));
      // The first time round it comes from the attack, and from then on from its own end.
      const at = (second: number): number => {
        if (second <= starts) return second;
        const turns = (second - starts) / played;
        const whole = Math.floor(turns);
        return starts + (Math.min(1, whole) + (turns - whole)) * own;
      };
      return [operator, (second) => read()[Math.max(0, Math.min(read().length - 1, Math.round(at(second) / READ) - 1))]!];
    }),
  );
  const pulls = new Map(loops.map(({ operator, own }): [number, number] => [operator, Math.abs(Math.log(turn / (Math.max(1, Math.round(turn / own)) * own)))]));
  return { from, turn, levelAt, pulled, pulls };
}

/** An operator of the part with what it takes from the sequence. */
export interface Fs1rSequenceOperator {
  /** The operator's place in the algorithm, which is its track. */
  at: number;
  /** Its frequency in the FS1R's words, 1024 to the octave: over the note's where it has a ratio. */
  word: number;
  /** dB under its highest its Output Level, its velocity and its key scaling have it on middle C, by the velocity. */
  downDb: (velocity: number) => number;
  /** dB of its envelope under the highest at a second of the sequence. */
  under: (second: number) => number;
  weight: number;
}

export interface Fs1rSequence {
  /** The formant sequence's bulk: header and frames. */
  fseq: Uint8Array;
  /** The performance's bytes 0x18 to 0x27 for a part, 1 to 4. */
  common: (part: number) => { at: number; value: number }[];
  /** dB rms the levels are off by velocity, for the one sensitivity they have. */
  velocityOffDb: number;
}

/** The register steps of an operator with no velocity sensitivity. */
const NEUTRAL_STEPS = 15;
const PLAYED = 100;
const VELOCITIES = [40, 64, 100, 127];
/** The firmware's curve of the velocity: 1.146 times it, to 127. */
const velocityCurve = (velocity: number): number => Math.max(1, Math.min(127, Math.floor(velocity * 1.1453)));
/** What the performance's Level Velocity makes of the register steps left of a level (`fseqLevelScale`), 1 for all of them. */
function levelScale(levelVelocity: number, velocity: number): number {
  if (levelVelocity === 64) return 1;
  const curve = velocityCurve(velocity);
  const steps = levelVelocity > 64 ? ((levelVelocity & 63) + 1) * FSEQ_SPEED_LUT[curve]! : (~levelVelocity & 63) * FSEQ_SPEED_LUT[127 - curve]!;
  return (~(steps >> 6) & 0xff) / 256;
}

export function fs1rSequence(rhythm: Fm8Rhythm, operators: readonly Fs1rSequenceOperator[]): Fs1rSequence {
  const seconds = rhythm.from + rhythm.turn;
  const format = FORMATS.find((frames) => seconds / frames <= SHORTEST_FRAME) ?? FORMATS.at(-1)!;
  // A whole number of frames in the stretch, at the rate the sequence can have.
  const wanted = Math.max(SHORTEST_FRAME, seconds / (format - 1));
  const turnFrames = Math.max(2, Math.floor(rhythm.turn / wanted));
  const speed = fseqSpeedForPeriodMs((1000 * rhythm.turn) / turnFrames);
  const period = speed.periodMs / 1000;
  const first = Math.min(format - turnFrames, Math.round(rhythm.from / period));
  const last = first + turnFrames - 1;

  const steps = (dB: number): number => dB / LEVEL_REGISTER_DB;
  const frameFor = (register: number, scale: number): number => Math.max(0, Math.min(127, Math.round((255 - Math.min(255, (255 - Math.min(255, register)) / scale)) / 2)));
  const plays = (frame: number, scale: number): number => 255 - (255 - 2 * frame) * scale;
  let best = { levelVelocity: 64, off: Infinity };
  for (let levelVelocity = 0; levelVelocity < 128; levelVelocity++) {
    const scale = levelScale(levelVelocity, PLAYED);
    if (!(scale > 0.1)) continue;
    let [sum, weights] = [0, 0];
    for (const { downDb, weight } of operators) {
      const frame = frameFor(NEUTRAL_STEPS + steps(downDb(PLAYED)), scale);
      for (const velocity of VELOCITIES) {
        const off = plays(frame, levelScale(levelVelocity, velocity)) - NEUTRAL_STEPS - steps(downDb(velocity));
        const counts = weight * (velocity === PLAYED ? 4 : 1);
        sum += counts * (off * LEVEL_REGISTER_DB) ** 2;
        weights += counts;
      }
    }
    const off = Math.sqrt(sum / Math.max(1e-9, weights)) + (levelVelocity === 64 ? 0 : 0.4);
    if (off < best.off) best = { levelVelocity, off };
  }
  const scale = levelScale(best.levelVelocity, PLAYED);

  const fseq = new Uint8Array(HEADER + format * FRAME);
  const put14 = (at: number, value: number): void => {
    fseq[at] = (value >> 7) & 0x7f;
    fseq[at + 1] = value & 0x7f;
  };
  fseq.set(Array.from("FM8 loop", (letter) => letter.charCodeAt(0)), 0);
  put14(0x10, first);
  put14(0x12, last);
  fseq[0x15] = speed.speedAdjust;
  fseq[0x18] = 60;
  fseq[0x19] = 63;
  fseq[0x1b] = FORMATS.indexOf(format);
  put14(0x1e, last);
  for (let j = 0; j < format; j++) {
    const frame = HEADER + j * FRAME;
    fseq.fill(127, frame + 0x12, frame + 0x1a);
    fseq.fill(127, frame + 0x2a, frame + 0x32);
    for (const { at, word, downDb, under } of operators) {
      const halves = Math.max(0, Math.min(16383, Math.round(word / 2)));
      fseq[frame + 2 + at] = halves >> 7;
      fseq[frame + 0xa + at] = halves & 0x7f;
      fseq[frame + 0x12 + at] = frameFor(NEUTRAL_STEPS + steps(downDb(PLAYED) + under((Math.min(j, last) + 0.5) * period)), scale);
    }
  }
  const wide = (at: number, value: number): { at: number; value: number }[] => [{ at, value: (value >> 7) & 0x7f }, { at: at + 1, value: value & 0x7f }];
  return {
    fseq,
    // The sequence is the one in the edit buffer; every key starts it.
    common: (part) => [
      { at: 0x15, value: part }, { at: 0x16, value: 0 }, { at: 0x17, value: 0 },
      ...wide(0x18, speed.ratio), ...wide(0x1a, 0), ...wide(0x1c, first), ...wide(0x1e, last),
      { at: 0x20, value: 0 }, { at: 0x21, value: 2 }, { at: 0x22, value: 0 }, { at: 0x23, value: 1 }, { at: 0x24, value: 1 }, { at: 0x26, value: 0 }, { at: 0x27, value: best.levelVelocity },
    ],
    velocityOffDb: best.off,
  };
}
