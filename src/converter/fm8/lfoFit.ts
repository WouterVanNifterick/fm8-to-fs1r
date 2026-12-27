// FM8 to FS1R, by Wouter van Nifterick
/**
 * An FM8 LFO on one of the FS1R's: the wave nearest it, its speed and delay, and the depths for what it moves.
 *
 * FM8's LFOs each reach the pitch, every operator's level and Z's corner (`./fm8Lfo`). An FS1R voice has LFO1, which
 * reaches the pitch by Pitch Mod Depth and an operator's Pitch Mod Sens, the levels by Amp Mod Depth and Amp Mod Sens,
 * and the filter, and LFO2, which reaches the filter alone and has no delay. Their laws are the engine's
 * (`spectrum`, envelope/lfo, lfoPitch, lfoLevel, lfoFilter).
 */

import { lfo1DelayTicks, lfo1Step, TICK_HZ } from "../spectrum/envelope/lfo";
import { lfo2CutoffBytes, lfo2StartPhase, lfo2Value } from "../spectrum/envelope/lfoFilter";
import { AMP_MOD_SHARE, lfo1LevelDb } from "../spectrum/envelope/lfoLevel";
import { lfo1Value, lfoWord, PITCH_MOD_SHARE, voicedLfoCents, voicedPeakCents } from "../spectrum/envelope/lfoPitch";

import { fm8EnvelopeLevels, fm8LoopIsFlat, fm8LoopLevel, fm8SecondsToSustain, type Fm8EnvelopeShape } from "./fm8Laws";
import { FM8_LFO_CORNER_SEMITONES, FM8_LFO_LEVEL_DB, FM8_LFO_RANDOM, fm8LfoFadeSeconds, fm8LfoValue, fm8LfoWaitSeconds, type Fm8LfoSetting } from "./fm8Lfo";

/** Sample and hold, on both of the FS1R's LFOs. */
const RANDOM_WAVE = 5;
/** Places of a turn a wave is compared at: `Fm8PitchLoop` has as many. */
const PLACES = 128;

/** An FS1R LFO's wave in an FM8 one's place: FM8's value, or its value upside down, is `gain * value + offset`. */
export interface Fm8WaveFit {
  wave: number;
  /** LFO2 Phase, 0 to 3; LFO1 has none. */
  phase: number;
  gain: number;
  offset: number;
  /** The share of FM8's movement the wave makes, 0 to 1. */
  share: number;
}

/**
 * The FS1R wave nearest an FM8 LFO's.
 * @param chip LFO1 or LFO2: their triangles start at another place, and LFO2 has a phase
 * @param sign -1 for the wave upside down, which a depth of the other sign asks for
 * @param hz the LFO's rate: a fast one is heard by its shape, and where in a turn the key starts it hardly
 */
export function fitLfoWave(lfo: Pick<Fm8LfoSetting, "waveform" | "invert" | "keySync">, chip: 1 | 2, sign: 1 | -1 = 1, hz = 0): Fm8WaveFit {
  if (lfo.waveform === FM8_LFO_RANDOM) return { wave: RANDOM_WAVE, phase: 0, gain: 1, offset: 0, share: 1 };
  const own = Float64Array.from({ length: PLACES }, (_, i) => sign * (lfo.invert ? -1 : 1) * fm8LfoValue(lfo.waveform, (i + 0.5) / PLACES));
  const started = fitTurn(own, chip, lfo.keySync);
  if (!lfo.keySync || hz < SHAPE_FROM_HZ) return started;
  const shaped = fitTurn(own, chip, false);
  if (shaped.share < started.share + SHAPE_GAINS) return started;
  if (chip === 1) return shaped;
  // LFO2 starts at the one of its four places that is nearest.
  const along = (phase: number): number => own.reduce((sum, value, i) => sum + value * lfo2Value(shaped.wave, ((i + 0.5) / PLACES + lfo2StartPhase(phase)) % 1), 0);
  return { ...shaped, phase: [0, 1, 2, 3].reduce((best, phase) => (along(phase) > along(best) ? phase : best), 0) };
}

/** The rate an LFO's shape counts from over where the key starts it, and the share of its movement that has to gain. */
const SHAPE_FROM_HZ = 4;
const SHAPE_GAINS = 0.2;

/**
 * The FS1R wave nearest one turn of a movement, given at `PLACES` places evenly spaced.
 * @param keySync the turn starts with the key; else it may start anywhere
 * @param times how often the wave goes round in the movement's turn
 */
export function fitTurn(own: Float64Array, chip: 1 | 2, keySync: boolean, times = 1): Fm8WaveFit {
  const mean = own.reduce((sum, value) => sum + value, 0) / PLACES;
  const spread = own.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  let best: Fm8WaveFit = { wave: 4, phase: 0, gain: 0, offset: mean, share: -1 };
  for (let wave = 0; wave < RANDOM_WAVE; wave++) {
    const values = Float64Array.from({ length: PLACES }, (_, i) => (chip === 1 ? lfo1Value(wave, ((i + 0.5) / PLACES) * 65536) / 128 : lfo2Value(wave, (i + 0.5) / PLACES)));
    const about = values.reduce((sum, value) => sum + value, 0) / PLACES;
    const size = values.reduce((sum, value) => sum + (value - about) ** 2, 0);
    // Free of the key a wave may start anywhere: the nearest of every place it could be at. With the key it starts
    // where it starts, LFO2 at one of four places.
    const phases = keySync && chip === 2 ? [0, 1, 2, 3] : [0];
    for (const phase of phases) {
      const from = Math.round(lfo2StartPhase(phase) * PLACES);
      for (let shift = 0; shift < (keySync ? 1 : PLACES); shift++) {
        let product = 0;
        for (let i = 0; i < PLACES; i++) product += (own[i]! - mean) * (values[(times * i + from + shift) % PLACES]! - about);
        if (product <= 0) continue;
        const share = (product * product) / (size * spread);
        if (share > best.share + 1e-9) best = { wave, phase, gain: product / size, offset: mean - (product / size) * about, share };
      }
    }
  }
  return best.share < 0 ? { ...best, share: 0 } : best;
}

/** The most swings a repeated stretch is taken to have, and the share of its movement one more has to gain. */
const SWINGS_MOST = 4;
const SWING_GAINS = 0.1;

/**
 * An LFO, LFO1 unless `chip` says, for a stretch that an envelope repeats: the wave, and how often it goes round in the stretch. A stretch that
 * swings twice is a wave at twice its rate. The wave starts with the key; its size is that of the movement wherever
 * in its turn the stretch starts, since a swing a little early is nearer than one that is too small.
 */
export function fitStretch(turn: Float64Array, chip: 1 | 2 = 1): Fm8WaveFit & { times: number } {
  let best: (Fm8WaveFit & { times: number }) | null = null;
  for (let times = 1; times <= SWINGS_MOST; times++) {
    // LFO2 has its phase: on the filter it is told at which of its four places it starts, or it goes against the stretch.
    const synced = fitTurn(turn, chip, true, times);
    const free = chip === 2 ? synced : fitTurn(turn, chip, false, times);
    if (best && free.share < best.share + SWING_GAINS) continue;
    best = { ...(synced.share > free.share - SWING_GAINS ? synced : free), times };
  }
  return best!;
}

/** Seconds from the key on until an FM8 LFO is half in. */
export const fm8LfoHalfSeconds = (delay: number): number => fm8LfoWaitSeconds(delay) + fm8LfoFadeSeconds(delay) / 2;

/** The LFO1 Delay whose depth is half in at a time, and how far apart the two are in seconds. */
export function fitLfoDelay(half: number): { delay: number; offSeconds: number } {
  const at = (byte: number): number => (1.5 * lfo1DelayTicks(byte)) / TICK_HZ;
  let best = 0;
  for (let byte = 1; byte <= 99; byte++) if (Math.abs(at(byte) - half) < Math.abs(at(best) - half)) best = byte;
  return { delay: best, offSeconds: at(best) - half };
}

/** The most LFO1 moves a pitch either way, in cents, at a depth of 0 to 255 on the firmware's scale. */
const peakCentsAt = (word: number, sens: number): number => voicedLfoCents(lfoWord(127, word, 255), sens);

/** What LFO1 has to do to the pitch: Pitch Mod Depth, every operator's Pitch Mod Sens, and what a controller adds. */
export interface Fm8VibratoFit {
  depth: number;
  sens: number;
  /** The most the pitch moves either way, in cents, with the controller at rest. */
  cents: number;
  /** The Depth of a control set on LFO1 Pitch Mod, 0 for none, and the cents with the controller at its top. */
  control: number;
  controlCents: number;
}

/** What a control set of a Depth -64 to 63 adds at the controller's top, on the firmware's scale (`scaleF9c`). */
export const controlOffsetAtTop = (depth: number): number => Math.max(-128, Math.min(127, (128 * (depth + (depth > 0 ? 1 : 0)) * 2) >> 6));

/** A depth byte 0 to 99 on the firmware's scale. */
const scaleOf = (depth: number): number => Math.min(255, ((depth << 1) * 0xa5) >> 7);

/**
 * The vibrato nearest one of `cents` either way at rest and `topCents` with a controller at its top: the lowest
 * sensitivity that reaches the larger of them, whose steps are the finest.
 */
export function fitVibrato(cents: number, topCents = cents): Fm8VibratoFit {
  const most = Math.max(cents, topCents);
  if (!(most > 0)) return { depth: 0, sens: 0, cents: 0, control: 0, controlCents: 0 };
  let sens = 1;
  while (sens < PITCH_MOD_SHARE.length - 1 && peakCentsAt(255, sens) < most * 1.02) sens++;
  let depth = 0;
  for (let byte = 1; byte <= 99; byte++) if (Math.abs(voicedPeakCents(byte, sens) - cents) < Math.abs(voicedPeakCents(depth, sens) - cents)) depth = byte;
  let control = 0;
  const at = (set: number): number => peakCentsAt(Math.max(0, Math.min(255, scaleOf(depth) + 2 * (set === 0 ? 0 : controlOffsetAtTop(set)))), sens);
  if (topCents !== cents) for (let set = -32; set <= 32; set++) if (Math.abs(at(set) - topCents) < Math.abs(at(control) - topCents) - 1e-9) control = set;
  return { depth, sens, cents: voicedPeakCents(depth, sens), control, controlCents: at(control) };
}

/** What LFO1 has to do to the levels: Amp Mod Depth, an Amp Mod Sens an operator, and what a controller adds. */
export interface Fm8TremoloFit {
  depth: number;
  sens: number[];
  control: number;
  /** dB rms each operator's course over a turn is off the one wanted, at rest. */
  rmsDb: number[];
}

/**
 * The tremolo nearest one a level falls by `downDb` in at the LFO's bottom, along a straight line in dB: the FS1R's
 * falls slowly at first (`lfo1LevelDb`), so every depth is tried with the sensitivity nearest for each operator.
 * @param downDb what each operator falls by with the controllers at rest
 * @param topDb the same with a controller at its top
 * @param weights how much each operator counts
 */
export function fitTremolo(wave: Pick<Fm8WaveFit, "wave" | "gain">, downDb: readonly number[], topDb: readonly number[], weights: readonly number[]): Fm8TremoloFit {
  const none: Fm8TremoloFit = { depth: 0, sens: downDb.map(() => 0), control: 0, rmsDb: downDb.map(() => 0) };
  const rests = downDb.some((down) => down > 0);
  const asks = rests ? downDb : topDb;
  if (!asks.some((down) => down > 0)) return none;
  const values = Array.from({ length: 32 }, (_, i) => (wave.wave === RANDOM_WAVE ? -128 + (i * 255) / 31 : lfo1Value(wave.wave, ((i + 0.5) / 32) * 65536)));
  /** dB the levels are wanted down by at a value of the LFO, and the rms of a depth and sensitivity against it. */
  const off = (word: number, sens: number, down: number): number => {
    let sum = 0;
    for (const value of values) sum += (lfo1LevelDb(value, 0, sens, 255, word) - (wave.gain * down * (1 - value / 128)) / 2) ** 2;
    return Math.sqrt(sum / values.length);
  };
  const nearest = (word: number, wanted: readonly number[]): { sens: number[]; rms: number[]; cost: number } => {
    const sens: number[] = [];
    const rms: number[] = [];
    let cost = 0;
    wanted.forEach((down, i) => {
      let best = 0;
      let least = off(word, 0, down);
      if (down > 0) {
        for (let byte = 1; byte < AMP_MOD_SHARE.length; byte++) {
          const at = off(word, byte, down);
          if (at < least) [best, least] = [byte, at];
        }
      }
      sens.push(best);
      rms.push(least);
      cost += (weights[i] ?? 0) * least * least;
    });
    return { sens, rms, cost };
  };
  let best = { word: 0, depth: 0, ...nearest(0, asks) };
  for (let depth = 1; depth <= 99; depth++) {
    const word = scaleOf(depth);
    const at = nearest(word, asks);
    if (at.cost < best.cost - 1e-9) best = { word, depth, ...at };
  }
  if (rests && topDb.every((down, i) => Math.abs(down - downDb[i]!) < 0.1)) return { depth: best.depth, sens: best.sens, control: 0, rmsDb: best.rms };
  // With a controller: the sensitivities as they are, and the Depth that comes nearest at the controller's top.
  const depth = rests ? best.depth : 0;
  let control = 0;
  let least = Infinity;
  for (let set = 0; set <= 32; set++) {
    const word = Math.max(0, Math.min(255, scaleOf(depth) + (set === 0 ? 0 : controlOffsetAtTop(set))));
    const cost = topDb.reduce((sum, down, i) => sum + (weights[i] ?? 0) * off(word, best.sens[i]!, down) ** 2, 0);
    if (cost < least - 1e-9) [control, least] = [set, cost];
  }
  return { depth, sens: best.sens, control, rmsDb: rests ? best.rms : downDb.map(() => 0) };
}

/** Semitones Z's corner stands at the least and the most: what an LFO moves it past that is not heard. */
const CORNER_HEARD_FROM_HZ = 30;
const CORNER_HEARD_TO_HZ = 20000;

/** What an LFO does to a filter's corner on the FS1R: where the corner stands and how far it goes either way. */
export interface Fm8CornerLfoFit {
  /** Semitones the corner stands off where it is set. */
  semitones: number;
  /** Semitones it goes either way, at the LFO's top up. */
  swing: number;
  /** Semitones rms off FM8's over a turn, as far as a corner is heard. */
  rms: number;
}

/**
 * The corner's place and swing nearest an FM8 LFO on Z. FM8's corner goes from where it is set to
 * `FM8_LFO_CORNER_SEMITONES` times the depth's share away, which is past hearing from a small depth on: what counts is
 * where it is while it is between the lowest partials and the highest.
 * @param share the LFO's depth on Z as a share of full, with its sign
 * @param wave LFO2's wave for `-sign(share)` times FM8's value
 * @param cornerHz where the corner stands without the LFO, at note 60
 * @param most the most semitones the swing can be
 */
export function fitCornerLfo(share: number, wave: Pick<Fm8WaveFit, "wave" | "gain" | "offset">, cornerHz: number, most: number): Fm8CornerLfoFit {
  const size = (FM8_LFO_CORNER_SEMITONES * Math.abs(share)) / 2;
  const low = 12 * Math.log2(CORNER_HEARD_FROM_HZ / cornerHz);
  const high = Math.max(low + 12, 12 * Math.log2(CORNER_HEARD_TO_HZ / cornerHz));
  const held = (at: number): number => Math.max(low, Math.min(high, at));
  // The LFO's values over a turn.
  const values = Array.from({ length: 32 }, (_, i) => (wave.wave === RANDOM_WAVE ? -1 + (i + 0.5) / 16 : lfo2Value(wave.wave, (i + 0.5) / 32)));
  const wanted = values.map((value) => held(size * (Math.sign(share) + wave.gain * value + wave.offset)));
  let best: Fm8CornerLfoFit = { semitones: 0, swing: 0, rms: Infinity };
  for (let swing = 0; swing <= most + 1e-9; swing += most / 99) {
    for (let at = Math.max(low, -24); at <= high; at += 0.5) {
      let sum = 0;
      for (let i = 0; i < values.length && sum < best.rms ** 2 * values.length; i++) sum += (held(at + swing * values[i]!) - wanted[i]!) ** 2;
      const rms = Math.sqrt(sum / values.length);
      if (rms < best.rms - 1e-9) best = { semitones: at, swing, rms };
    }
  }
  return best;
}

/** LFOs on Z that go round slower than this, in hertz, are heard as the way they go from the key on, and not as a swing. */
export const SLOW_CORNER_HZ = 0.35;
/** The seconds of a note over which the middle of that way is taken, and past which the corner stays. */
const SLOW_FROM = 0.6;
const SLOW_TO = 2.4;

/** The semitones some slow LFOs together put on the corner a while into a note, and what is on it beside that before, by the second. */
export function slowCorner(lfos: readonly { setting: Pick<Fm8LfoSetting, "waveform" | "invert">; share: number; hz: number }[]): { semitones: number; drift: (second: number) => number } {
  const at = (second: number): number => lfos.reduce((sum, { setting, share, hz }) => sum + ((FM8_LFO_CORNER_SEMITONES * share) / 2) * (1 - (setting.invert ? -1 : 1) * fm8LfoValue(setting.waveform, (Math.min(second, SLOW_TO) * hz) % 1)), 0);
  const semitones = Array.from({ length: PLACES }, (_, i) => at(SLOW_FROM + ((i + 0.5) / PLACES) * (SLOW_TO - SLOW_FROM))).reduce((sum, one) => sum + one / PLACES, 0);
  return { semitones, drift: (second) => at(second) - semitones };
}

/** The LFO2 depth on the filter that swings the corner nearest a number of semitones either way. */
export function lfo2DepthFor(semitones: number): number {
  let best = 0;
  for (let depth = 1; depth <= 99; depth++) if (Math.abs(lfo2CutoffBytes(depth) - semitones) < Math.abs(lfo2CutoffBytes(best) - semitones)) best = depth;
  return best;
}

/** dB an operator's level falls by at the LFO's bottom for a depth's share: what `fitTremolo` takes. */
export const lfoLevelDb = (share: number): number => FM8_LFO_LEVEL_DB * Math.abs(share);

/** A stretch an envelope repeats, one turn of it from where the key on is: how often a second, and dB over the level a conversion holds in its place. */
export interface Fm8LevelLoop {
  hz: number;
  /** Seconds from the key on until it first comes round. */
  fromSeconds: number;
  levelsDb: Float64Array;
}
/** A turn goes no further under its top than this: what is quieter is not there between two that sound. */
const LOOP_DEEPEST_DB = 36;

/** The stretch of an operator's envelope that a held key repeats, null where it stays on a level. */
export function fm8LevelLoop(shape: Fm8EnvelopeShape): Fm8LevelLoop | null {
  if (fm8LoopIsFlat(shape)) return null;
  const seconds = shape.points.slice(shape.loopStart + 1, shape.sustainPoint + 1).reduce((sum, point) => sum + point.seconds, 0);
  const fromSeconds = fm8SecondsToSustain(shape);
  // A turn once it repeats, from a whole number of turns after the key on.
  const turns = Math.ceil(fromSeconds / seconds);
  const levels = fm8EnvelopeLevels(shape, { stepSeconds: seconds / PLACES, steps: (turns + 1) * PLACES }).slice(turns * PLACES);
  const top = Math.max(...levels);
  if (!(top > 1e-3)) return null;
  const held = fm8LoopLevel(shape);
  return { hz: 1 / seconds, fromSeconds: fromSeconds - seconds, levelsDb: levels.map((level) => 20 * Math.log10(Math.max(level, top * 10 ** (-LOOP_DEEPEST_DB / 20)) / held)) };
}

/** LFO1 for the stretches a part's envelopes repeat. */
export interface Fm8LoopFit extends Fm8WaveFit {
  /** The LFO's rate. */
  hz: number;
  /** By operator: dB its level falls by at the LFO's bottom, and dB its level stands over the one held where the LFO takes nothing off. */
  downDb: number[];
  riseDb: number[];
}

/**
 * The wave that makes the most of the stretch that counts most, and what it makes of the others that come round in the
 * same time. An LFO takes from a level and has one wave, so that what goes against it is left on its mean.
 */
export function fitLevelLoops(loops: readonly (Fm8LevelLoop | null)[], weights: readonly number[]): Fm8LoopFit | null {
  const swing = (loop: Fm8LevelLoop): number => Math.max(...loop.levelsDb) - Math.min(...loop.levelsDb);
  const [first] = loops.flatMap((loop, i) => (loop ? [{ loop, counts: swing(loop) * weights[i]! }] : [])).sort((a, b) => b.counts - a.counts);
  if (!first) return null;
  const fit = fitStretch(first.loop.levelsDb);
  const mean = (values: ArrayLike<number>): number => Array.from(values).reduce((sum, value) => sum + value, 0) / values.length;
  const wave = Float64Array.from({ length: PLACES }, (_, i) => lfo1Value(fit.wave, (((fit.times * (i + 0.5)) / PLACES) % 1) * 65536) / 128);
  const about = mean(wave);
  const size = wave.reduce((sum, value) => sum + (value - about) ** 2, 0);
  const downDb = loops.map(() => 0);
  const riseDb = loops.map(() => 0);
  loops.forEach((loop, i) => {
    if (!loop || Math.abs(loop.hz / first.loop.hz - 1) > SAME_RATE) return;
    const middle = mean(loop.levelsDb);
    const gain = loop === first.loop ? fit.gain : wave.reduce((sum, value, place) => sum + (value - about) * (loop.levelsDb[place]! - middle), 0) / size;
    if (gain <= 0) return;
    downDb[i] = 2 * gain;
    riseDb[i] = middle - gain * about + gain;
  });
  return { wave: fit.wave, phase: fit.phase, gain: fit.gain, offset: fit.offset, share: fit.share, hz: fit.times * first.loop.hz, downDb, riseDb };
}
const SAME_RATE = 0.02;

/** dB LFO1 has an operator down by at every sample of a stretch of a note, a step of its own at each of the firmware's ticks: a noise of its own beside the tremolo. */
export function lfo1Course(lfo: { wave: number; speed: number; ampDepth: number }, sens: number, fromSeconds: number, samples: number, rate: number): Float64Array {
  const step = lfo1Step(lfo.speed);
  const course = new Float64Array(samples);
  let [last, down] = [-1, 0];
  for (let n = 0; n < samples; n++) {
    const tick = Math.max(0, Math.floor((fromSeconds + n / rate) * TICK_HZ));
    if (tick !== last) [last, down] = [tick, lfo1LevelDb(lfo1Value(lfo.wave, (tick * step) & 0xffff), lfo.ampDepth, sens)];
    course[n] = down;
  }
  return course;
}
