// FM8 to FS1R, by Wouter van Nifterick
/**
 * What moves in an FM8 sound on one FS1R part: the pitch envelope, the LFOs on the pitch and the levels, the pitch
 * bend, and what the controllers do to all of it.
 *
 * The laws of each side and their fits are in `./fm8Lfo`, `./lfoFit` and `./pitchFit`. This says which of a voice's
 * few means has which of FM8's movements. A voice has one LFO for the pitch and the levels, so it is the one of FM8's
 * two that moves more of what is heard; the other is named in a note. LFO2 is the filter's and is planned with it.
 */

import type { FreqEgBytes } from "../spectrum/envelope/freqEg";
import { lfo1Hz, lfo1SpeedFor } from "../spectrum/envelope/lfo";
import { FLAT_PITCH_EG, type PitchEgBytes } from "../spectrum/envelope/pitchEg";

import { FM8_LFO_PITCH_SEMITONES, FM8_LFO_RANDOM, fm8ControllerSemitones, fm8Lfo, fm8LfoDepth, fm8LfoHz, fm8LfoStands, type Fm8Controllers, type Fm8LfoSetting } from "./fm8Lfo";
import { fm8EnvelopeShape } from "./fm8Laws";
import { fitLevelLoops, fm8LevelLoop, fm8LfoHalfSeconds, fitLfoDelay, fitLfoWave, fitStretch, fitTremolo, fitVibrato, lfoLevelDb, type Fm8LoopFit } from "./lfoFit";
import { FM8_OPERATORS, type Fm8Preset } from "./model";
import { fitOperatorPitch, fitPitchEnvelope, fm8FollowsPitchEnvelope, withoutStretch, type Fm8Audible, type Fm8PitchCourse } from "./pitchFit";
import type { Fm8LevelLift } from "./velocity";

/** The FS1R's destinations a conversion uses (`CONTROL_DESTINATIONS` of the bridge). */
export const CONTROL_TO = { cutoff: 21, pitch: 34, egBias: 35, vibrato: 39, tremolo: 40, lfo2Filter: 44 } as const;

/**
 * The controllers of FM8's that an FS1R control set can have, and the sources' bits in its switches. FM8's Controller 1
 * and 2 are control changes 4 and 11 unless its options say otherwise: 4 is the FS1R's foot controller, and 11 has no
 * source there, so Controller 2 is on MIDI Control 2, whose number is a system setting of the unit.
 */
export const CONTROL_SOURCES: Readonly<Record<"aftertouch" | "modwheel" | "breath" | "controller1" | "controller2" | "pitchbend", number>> = {
  aftertouch: (1 << 7) | (1 << 8),
  modwheel: 1 << 12,
  breath: 1 << 10,
  controller1: 1 << 9,
  controller2: 1 << 5,
  pitchbend: 1 << 6,
};
export type Fm8ControlSource = keyof typeof CONTROL_SOURCES;
/** Those that go up from a rest; the pitch bend goes both ways and is on the pitch and the filter's corner alone. */
export const FM8_CONTROL_SOURCES = (Object.keys(CONTROL_SOURCES) as Fm8ControlSource[]).filter((source) => source !== "pitchbend");

/** Something a controller is to do on a part. */
export interface Fm8ControlWish {
  from: Fm8ControlSource;
  to: number;
  /** The control set's Depth, -64 to 63. */
  depth: number;
  /** How much it counts beside the others, when the performance's eight sets do not hold them all. */
  counts: number;
}

export interface Fm8MotionNote {
  item: string;
  outcome: "dropped" | "approximated";
  weight: "major" | "minor";
  text: string;
}

/** An operator of a part, as far as its movement goes. */
export interface Fm8MovingOperator {
  /** 0 to 5: A to F; 6 is X, for its noise. */
  operator: number;
  carrier: boolean;
  /** Its frequency goes with the note: it has a ratio. */
  pitched: boolean;
  /** What the saturator makes of its level, where it passes X. */
  lift: Fm8LevelLift | null;
}

export interface Fm8PartLfo {
  wave: number;
  speed: number;
  delay: number;
  keySync: boolean;
  pitchDepth: number;
  ampDepth: number;
}

export interface Fm8PartMotion {
  lfo1: Fm8PartLfo | null;
  /** Pitch Mod Sens of the operators that have a ratio. */
  pitchModSens: number;
  /** The only operators that have it, where the others do not follow; null where all do. */
  pitchModOn: ReadonlySet<number> | null;
  /** Amp Mod Sens by FM8's operator, and the dB its level has to stand higher for the LFO to take off. */
  ampModSens: ReadonlyMap<number, number>;
  levelDb: ReadonlyMap<number, number>;
  /** What of that is for a stretch the envelopes repeat: over the stretch's mean level. */
  pulseDb?: ReadonlyMap<number, number>;
  /** What of it is for FM8's LFOs: an operator stands there for LFO1 to be over it as they are over FM8's, or at their mean where LFO1 is another. */
  lfoDb: ReadonlyMap<number, number>;
  /** Semitones for the voice's Note Shift, whole. */
  shift: number;
  /** Semitones an operator's ratio goes up by, by FM8's operator: those that follow FM8's pitch envelope alone. */
  ratioSemitones: ReadonlyMap<number, number>;
  pitchEg: PitchEgBytes & { velocitySens: number };
  /** Cents for the part's Detune. */
  detuneCents: number;
  /** The operators' own frequency envelopes, by FM8's operator. */
  freqEg: ReadonlyMap<number, FreqEgBytes>;
  wishes: Fm8ControlWish[];
  notes: Fm8MotionNote[];
}

/** A modulator's movement counts for this much of a carrier's. */
const MODULATOR_COUNTS = 0.4;
/** A semitone of vibrato counts as many dB of tremolo. */
const SEMITONE_COUNTS = 10;
/**
 * A stretch the envelopes repeat is LFO1's where a wave makes this share of it, it is this many dB deep, this much more
 * than an LFO of FM8's that would have LFO1, at a rate LFO1 has to within this, and not so slow that a note is over
 * before the wave has gone round.
 */
const PULSE_LIKE = 0.7;
const PULSE_FROM_HZ = 0.5;
const PULSE_HEARD_DB = 1.5;
const PULSE_OVER_LFO = 1.5;
const PULSE_RATE_OFF = 0.1;
/** Whether LFO1 can have a stretch that envelopes repeat, by its shape and rate. */
export const fs1rPulses = (pulse: Fm8LoopFit | null): boolean => pulse !== null && pulse.share >= PULSE_LIKE && pulse.hz >= PULSE_FROM_HZ;
/** An LFO that moves less than this, in those dB, is not heard. */
const UNHEARD = 0.25;
/** A wave that makes less of FM8's movement than this gets a word. */
const WAVE_NEAR = 0.9;
/** Turns a second from which a pitch envelope's repeated stretch is heard as going round and not as a course. */
const GOES_ROUND_HZ = 3;
/** Semitones of vibrato and dB of tremolo from which what is missing of them is a major matter. */
const MAJOR_SEMITONES = 0.3;
const MAJOR_DB = 3;
/** Cents rms off FM8's pitch over a note: under the first nothing is said, over the second it is a major matter. */
const PITCH_NEAR_CENTS = 12;
const PITCH_FAR_CENTS = 60;
/**
 * A vibrato or a tremolo that a controller brings in on FM8's other LFO is made by the one that is LFO1, where the two
 * turn at rates within this factor. One further off takes LFO1 where the one at rest is heard no more than this, in those
 * dB, and less than this share of it.
 */
const LFO_FOR_OTHER = 3;
const LFO_GIVES_WAY = 1.2;
const LFO_GIVES_WAY_SHARE = 0.25;
/** An LFO whose rate goes by the key or the velocity by less than this factor gets no word of it. */
const RATE_MOVES_FROM = 1.15;
/** The Note Shift of a voice and of its part together reach this many semitones. */
const SHIFT_MOST = 48;

const at = (base: Fm8Controllers, source: Fm8ControlSource): Fm8Controllers => ({ ...base, [source]: 1 });

/** What FM8's LFO `n` does on a part with the controllers somewhere: its share on the pitch and dB on each operator. */
interface Demand {
  pitch: number;
  level: number[];
}

function demandOf(preset: Fm8Preset, n: 1 | 2, operators: readonly Fm8MovingOperator[], controllers: Fm8Controllers): Demand {
  const x = fm8LfoDepth(preset.operators.X.parameters, n, controllers);
  return {
    pitch: operators.some((one) => one.pitched) ? fm8LfoDepth(preset.operators.Pitch.parameters, n, controllers) : 0,
    level: operators.map(({ operator, lift }) => {
      const own = fm8LfoDepth(preset.operators[FM8_OPERATORS[operator]!].parameters, n, controllers);
      if (!lift) return Math.sign(own) * lfoLevelDb(own);
      // Behind X: what is left of the operator's own movement once the saturator has held it, and X's own.
      const down = (share: number, ofX: number): number => {
        const [from, behind] = [-Math.sign(share) * lfoLevelDb(share), -Math.sign(ofX) * lfoLevelDb(ofX)];
        return -(from + lift.db(from, behind) - lift.db(0, 0));
      };
      return own === 0 && x === 0 ? 0 : down(own, x);
    }),
  };
}

/** One of FM8's LFOs with what it moves on a part, at rest and with each controller up, and how much is heard of it. */
interface LfoMoves {
  n: 1 | 2;
  setting: Fm8LfoSetting;
  rest: Demand;
  moved: { source: Fm8ControlSource; demand: Demand }[];
  restHeard: number;
  topHeard: number;
}

/** Whether two LFOs run together on every note, one of them upside down or not. */
const inStep = (one: Fm8LfoSetting, other: Fm8LfoSetting): boolean =>
  one.waveform !== FM8_LFO_RANDOM && (Object.keys(one) as (keyof Fm8LfoSetting)[]).every((key) => key === "invert" || one[key] === other[key]);

const heard = (demand: Demand, operators: readonly Fm8MovingOperator[]): number =>
  Math.abs(demand.pitch) * FM8_LFO_PITCH_SEMITONES * SEMITONE_COUNTS + Math.max(0, ...demand.level.map((down, i) => Math.abs(down) * (operators[i]!.carrier ? 1 : MODULATOR_COUNTS)));

const names = (operators: readonly Fm8MovingOperator[]): string => operators.map(({ operator }) => FM8_OPERATORS[operator]!).join(", ");

/**
 * A part's movement.
 * @param operators the part's operators
 * @param course FM8's pitch envelope (`fm8PitchCourse`), null for none
 * @param controllers where the controllers stand
 * @param audible how much of the part is heard at a time
 * @param pitch the note FM8 plays middle C at, its Transpose in it
 * @param held the envelopes stand on their level and repeat nothing
 */
export function planPartMotion(preset: Fm8Preset, operators: readonly Fm8MovingOperator[], course: Fm8PitchCourse | null, controllers: Fm8Controllers, audible: Fm8Audible, pitch: number, held = false): Fm8PartMotion {
  const notes: Fm8MotionNote[] = [];
  const wishes: Fm8ControlWish[] = [];
  const ampModSens = new Map<number, number>();
  const levelDb = new Map<number, number>();
  const sources = FM8_CONTROL_SOURCES.filter((source) => controllers[source] === 0);

  // ---- which of FM8's LFOs is LFO1
  /** Two LFOs that are the same one are one here, with what both move: Talk Talk's two. */
  const together = (one: LfoMoves, other: LfoMoves): LfoMoves => {
    const turned = one.setting.invert === other.setting.invert ? 1 : -1;
    const sum = (a: Demand, b: Demand): Demand => ({ pitch: a.pitch + turned * b.pitch, level: a.level.map((down, i) => down + turned * b.level[i]!) });
    const rest = sum(one.rest, other.rest);
    const moved = one.moved.map(({ source, demand }, i) => ({ source, demand: sum(demand, other.moved[i]!.demand) }));
    const restHeard = heard(rest, operators);
    return { ...one, rest, moved, restHeard, topHeard: Math.max(restHeard, ...moved.map(({ demand }) => heard(demand, operators))) };
  };
  const both = ([1, 2] as const).flatMap((n): LfoMoves[] => {
    const setting = fm8Lfo(preset, n);
    if (!setting) return [];
    const rest = demandOf(preset, n, operators, controllers);
    const moved = sources.map((source) => ({ source, demand: demandOf(preset, n, operators, at(controllers, source)) }));
    const restHeard = heard(rest, operators);
    const topHeard = Math.max(restHeard, ...moved.map(({ demand }) => heard(demand, operators)));
    return [{ n, setting, rest, moved, restHeard, topHeard }];
  });
  const lfos = both.length === 2 && inStep(both[0]!.setting, both[1]!.setting) ? [together(both[0]!, both[1]!)] : both;
  type Lfo = (typeof lfos)[number];
  // At rest first, and an LFO that only a controller brings in where none is heard at rest.
  const resting = lfos.filter((lfo) => lfo.restHeard >= UNHEARD).sort((a, b) => b.restHeard - a.restHeard);
  const waiting = lfos.filter((lfo) => lfo.topHeard >= UNHEARD).sort((a, b) => b.topHeard - a.topHeard);
  const loop = course?.loop ?? null;
  const follow = operators.filter((one) => one.pitched && fm8FollowsPitchEnvelope(preset, FM8_OPERATORS[one.operator]!));
  const pitched = operators.filter((one) => one.pitched);
  const allFollow = follow.length > 0 && follow.length === pitched.length;
  let chosen: Lfo | null = resting[0] ?? null;
  /** What a controller brings in on the LFO that is not LFO1, by LFO1. */
  let stoodInFor = false;
  /** An LFO with what a controller brings in on the other, where the two turn at rates near enough for that. */
  const withOther = (one: Lfo, other: Lfo): Lfo | null => {
    const near = Math.abs(Math.log(fm8LfoHz(other.setting, pitch) / fm8LfoHz(one.setting, pitch))) <= Math.log(LFO_FOR_OTHER);
    if (!near || [other, one].some(({ setting }) => setting.waveform === FM8_LFO_RANDOM)) return null;
    const { rest } = one;
    const signOf = (value: number, at: number): number => (value !== 0 ? Math.sign(value) : at !== 0 ? Math.sign(at) : 1);
    const moved = one.moved.map(({ source, demand }, i) => {
      const brought = other.moved[i]!.demand;
      const pitched = brought.pitch - other.rest.pitch;
      return {
        source,
        demand: {
          pitch: demand.pitch + signOf(rest.pitch, pitched) * Math.abs(pitched),
          level: demand.level.map((down, at) => down + signOf(rest.level[at]!, brought.level[at]!) * Math.abs(brought.level[at]! - other.rest.level[at]!)),
        },
      };
    });
    return { ...one, moved, topHeard: Math.max(one.topHeard, ...moved.map(({ demand }) => heard(demand, operators))) };
  };
  if (chosen && lfos.length === 2) {
    const other = lfos.find((lfo) => lfo !== chosen)!;
    if (other.restHeard < UNHEARD && other.topHeard >= UNHEARD) {
      const stoodIn = withOther(chosen, other);
      if (stoodIn) {
        chosen = stoodIn;
        stoodInFor = true;
      } else if (chosen.restHeard < LFO_GIVES_WAY && chosen.restHeard < LFO_GIVES_WAY_SHARE * other.topHeard) chosen = other;
    }
  }
  const loopTakesIt = chosen === null && loop !== null && follow.length > 0;
  // A level that goes up and down for as long as the key is held is LFO1's before an LFO that moves less, and before one
  // that waits for a controller.
  const weightOf = (one: Fm8MovingOperator): number => (one.carrier ? 1 : MODULATOR_COUNTS);
  const pulse = held || loopTakesIt ? null : fitLevelLoops(operators.map(({ operator, lift }) => {
    const { envelope, parameters } = preset.operators[FM8_OPERATORS[operator]!];
    return lift ? null : fm8LevelLoop(fm8EnvelopeShape(envelope, parameters));
  }), operators.map(weightOf));
  const pulseHeard = pulse && fs1rPulses(pulse) ? Math.max(...pulse.downDb.map((down, i) => down * weightOf(operators[i]!))) : 0;
  const pulses = pulseHeard >= PULSE_HEARD_DB && pulseHeard > PULSE_OVER_LFO * (chosen?.restHeard ?? 0) && Math.abs(lfo1Hz(lfo1SpeedFor(pulse!.hz)) / pulse!.hz - 1) < PULSE_RATE_OFF;
  if (pulses) chosen = null;
  if (!chosen && !loopTakesIt && !pulses) {
    chosen = waiting[0] ?? null;
    // Both wait for a controller: one of them does what both do, as where one is heard at rest.
    const stoodIn = waiting.length === 2 ? withOther(waiting[0]!, waiting[1]!) : null;
    if (stoodIn) {
      chosen = stoodIn;
      stoodInFor = true;
    }
  }

  let lfo1: Fm8PartLfo | null = null;
  const pulseDb = new Map<number, number>();
  let pitchModSens = 0;
  /** What the operators that follow a repeated stretch are off by for good, where the others do not follow it. */
  let loopOffset = 0;
  let offCents = 100 * fm8ControllerSemitones(preset.operators.Pitch.parameters, controllers);

  if (pulses) {
    const { wave, hz, downDb, riseDb, share } = pulse!;
    const tremolo = fitTremolo({ wave, gain: 1 }, downDb, downDb, operators.map(weightOf));
    operators.forEach((one, i) => {
      ampModSens.set(one.operator, tremolo.sens[i]!);
      if (downDb[i]! > 0) {
        levelDb.set(one.operator, riseDb[i]!);
        pulseDb.set(one.operator, riseDb[i]!);
      }
    });
    const speed = lfo1SpeedFor(hz);
    lfo1 = { wave, speed, delay: 0, keySync: true, pitchDepth: 0, ampDepth: tremolo.depth };
    notes.push({
      item: "envelope that repeats",
      outcome: "approximated",
      weight: "minor",
      text: `LFO1 plays it at ${lfo1Hz(speed).toFixed(2)} Hz on ${names(operators.filter((_, i) => downDb[i]! > 0))}, with a wave that makes ${(100 * share).toFixed(0)}% of its movement`,
    });
    for (const other of lfos) {
      if (other.topHeard < UNHEARD) continue;
      const stands = fm8LfoStands(other.setting, fm8LfoHz(other.setting, pitch));
      offCents += 100 * FM8_LFO_PITCH_SEMITONES * other.rest.pitch * stands.value;
      operators.forEach((one, i) => {
        if (other.rest.level[i] !== 0) levelDb.set(one.operator, (levelDb.get(one.operator) ?? 0) - other.rest.level[i]! * stands.away);
      });
      notes.push({ item: `LFO ${other.n}`, outcome: "dropped", weight: other.restHeard > MAJOR_DB ? "major" : "minor", text: "LFO1 has the stretch that the envelopes repeat" });
    }
  }
  if (chosen) {
    const { n, setting, rest, moved } = chosen;
    const rests = chosen.restHeard >= UNHEARD;
    const strongest = [...moved].sort((a, b) => heard(b.demand, operators) - heard(a.demand, operators))[0] ?? null;
    const shown = rests ? rest : strongest!.demand;
    // The sign: the levels' where they move, since a level only falls by LFO1, and else the pitch's.
    const levels = shown.level.reduce((sum, down, i) => sum + down * (operators[i]!.carrier ? 1 : MODULATOR_COUNTS), 0);
    const sign = levels !== 0 ? (levels > 0 ? 1 : -1) : shown.pitch < 0 ? -1 : 1;
    const hz = fm8LfoHz(setting, pitch);
    const wave = fitLfoWave(setting, 1, sign, hz);
    const plain = fitLfoWave(setting, 1, shown.pitch < 0 ? -1 : 1, hz);
    if (wave.share < WAVE_NEAR) {
      notes.push({ item: `LFO ${n} waveform`, outcome: "approximated", weight: "minor", text: `the nearest of LFO1's waves makes ${(100 * wave.share).toFixed(0)}% of its movement` });
    }
    const speed = lfo1SpeedFor(hz);
    sayRate(notes, n, setting, hz, lfo1Hz(speed), pitch);
    const half = fitLfoDelay(fm8LfoHalfSeconds(setting.delay));

    // The pitch: its swing by the wave, and what the wave's middle is off by for good.
    const cents = (demand: Demand): number => 100 * FM8_LFO_PITCH_SEMITONES * Math.abs(demand.pitch) * wave.gain;
    const byPitch = moved.filter(({ demand }) => Math.abs(demand.pitch - rest.pitch) > 1e-6);
    const most = [...byPitch].sort((a, b) => Math.abs(b.demand.pitch) - Math.abs(a.demand.pitch))[0];
    const vibrato = fitVibrato(cents(rest), most ? cents(most.demand) : cents(rest));
    pitchModSens = vibrato.sens;
    offCents += 100 * FM8_LFO_PITCH_SEMITONES * rest.pitch * (shown.pitch < 0 ? -1 : 1) * plain.offset;
    for (const { source, demand } of byPitch) {
      const own = fitVibratoControl(vibrato, cents(demand));
      if (own !== 0) wishes.push({ from: source, to: CONTROL_TO.vibrato, depth: own, counts: Math.abs(demand.pitch - rest.pitch) * FM8_LFO_PITCH_SEMITONES * SEMITONE_COUNTS });
    }
    const beyond = Math.abs(rest.pitch) * FM8_LFO_PITCH_SEMITONES * wave.gain - vibrato.cents / 100;
    if (beyond > 0.1 * vibrato.cents / 100 + 0.02) {
      notes.push({ item: `LFO ${n} on the pitch`, outcome: "approximated", weight: "major", text: `it moves the pitch ${(vibrato.cents / 100).toFixed(1)} semitones either way where FM8's moves it ${(beyond + vibrato.cents / 100).toFixed(1)}` });
    }

    // The levels: those that move with the sign fall by LFO1, the others keep the middle of their movement.
    const weights = operators.map((one) => (one.carrier ? 1 : MODULATOR_COUNTS));
    const downs = (demand: Demand): number[] => demand.level.map((down) => Math.max(0, down * sign));
    const byLevel = moved.filter(({ demand }) => demand.level.some((down, i) => Math.abs(down - rest.level[i]!) > 0.05));
    const mostLevel = [...byLevel].sort((a, b) => Math.max(...b.demand.level.map(Math.abs)) - Math.max(...a.demand.level.map(Math.abs)))[0];
    const tremolo = fitTremolo(wave, downs(rest), mostLevel ? downs(mostLevel.demand) : downs(rest), weights);
    const against: Fm8MovingOperator[] = [];
    const stands = fm8LfoStands(setting, hz);
    let missing = 0;
    operators.forEach((one, i) => {
      const down = rest.level[i]!;
      ampModSens.set(one.operator, tremolo.sens[i]!);
      if (down === 0) return;
      if (down * sign > 0) {
        // FM8's course is `down * (1 - value) / 2`, and the fit has the part of it that is the wave's; the rest stands.
        levelDb.set(one.operator, (-Math.abs(down) / 2) * (sign - wave.gain - wave.offset));
      } else {
        levelDb.set(one.operator, -down * stands.away);
        against.push(one);
        missing = Math.max(missing, Math.abs(down) * weights[i]!);
      }
    });
    if (against.length > 0) {
      notes.push({
        item: `LFO ${n} on ${names(against)}`,
        outcome: "dropped",
        weight: missing > MAJOR_DB ? "major" : "minor",
        text: `it takes the level of ${names(against)} the other way from the rest, by up to ${Math.max(...against.map((one) => Math.abs(rest.level[operators.indexOf(one)]!))).toFixed(1)} dB; LFO1 goes one way, and ${names(against)} stands at the middle`,
      });
    }
    const worst = Math.max(0, ...tremolo.rmsDb.map((rms, i) => rms * weights[i]!));
    if (worst > 1) {
      notes.push({ item: `LFO ${n} on the level`, outcome: "approximated", weight: worst > MAJOR_DB ? "major" : "minor", text: `LFO1's fall is slow at first where FM8's is even in dB: ${worst.toFixed(1)} dB rms off over a turn` });
    }
    if (mostLevel && tremolo.control !== 0) {
      wishes.push({ from: mostLevel.source, to: CONTROL_TO.tremolo, depth: tremolo.control, counts: Math.max(...mostLevel.demand.level.map(Math.abs)) });
    }
    lfo1 = { wave: wave.wave, speed, delay: half.delay, keySync: setting.keySync, pitchDepth: vibrato.depth, ampDepth: tremolo.depth };

    for (const other of lfos) {
      if (other.n === chosen.n || other.topHeard < UNHEARD) continue;
      // What it does on the mean stays.
      const stands = fm8LfoStands(other.setting, fm8LfoHz(other.setting, pitch));
      offCents += 100 * FM8_LFO_PITCH_SEMITONES * other.rest.pitch * stands.value;
      operators.forEach((one, i) => {
        if (other.rest.level[i] !== 0) levelDb.set(one.operator, (levelDb.get(one.operator) ?? 0) - other.rest.level[i]! * stands.away);
      });
      const by = other.restHeard >= UNHEARD;
      const semitones = Math.abs(other.rest.pitch) * FM8_LFO_PITCH_SEMITONES;
      const dB = Math.max(0, ...other.rest.level.map(Math.abs));
      notes.push({
        item: `LFO ${other.n}`,
        outcome: stoodInFor ? "approximated" : "dropped",
        weight: by && (semitones > MAJOR_SEMITONES || dB > MAJOR_DB) ? "major" : "minor",
        text: by
          ? `${semitones > 0 ? `${semitones.toFixed(2)} semitones on the pitch` : ""}${semitones > 0 && dB > 0 ? " and " : ""}${dB > 0 ? `${dB.toFixed(1)} dB on a level` : ""} beside LFO ${n}: a voice has one LFO for both`
          : `a controller brings it in on the pitch or the levels beside LFO ${n}: a voice has one LFO for both${stoodInFor ? `, and the controller deepens LFO ${n} in its place` : ""}`,
      });
    }
  }

  // ---- the pitch envelope
  const item = "pitch envelope";
  const ratioSemitones = new Map<number, number>();
  const freqEg = new Map<number, FreqEgBytes>();
  if (loop && follow.length > 0) {
    const wave = fitStretch(loop.turn);
    const swing = Math.max(...loop.turn.map(Math.abs));
    if (loopTakesIt && swing > 0.03) {
      const vibrato = fitVibrato(100 * wave.gain);
      const hz = wave.times * loop.hz;
      const speed = lfo1SpeedFor(hz);
      lfo1 = { wave: wave.wave, speed, delay: fitLfoDelay(loop.fromSeconds).delay, keySync: true, pitchDepth: vibrato.depth, ampDepth: 0 };
      pitchModSens = vibrato.sens;
      if (allFollow) offCents += 100 * wave.offset;
      else loopOffset = wave.offset;
      const left = Math.hypot(Math.sqrt(1 - wave.share) * swing, Math.abs(wave.gain - vibrato.cents / 100));
      notes.push({
        item,
        outcome: "approximated",
        weight: left > MAJOR_SEMITONES || Math.abs(lfo1Hz(speed) / hz - 1) > 0.05 ? "major" : "minor",
        text: `it repeats a stretch of ${swing.toFixed(1)} semitones ${loop.hz.toFixed(2)} times a second${wave.times > 1 ? `, with ${wave.times} swings in it` : ""}, which LFO1 plays at ${lfo1Hz(speed).toFixed(2)} Hz with a wave that makes ${(100 * wave.share).toFixed(0)}% of it${allFollow ? "" : `, on ${names(follow)} alone`}`,
      });
      if (waiting.length > 0) notes.push({ item: `LFO ${waiting[0]!.n}`, outcome: "dropped", weight: "minor", text: "a controller brings it in, and LFO1 has the pitch envelope's repeated stretch" });
    } else if (swing > 0.03) {
      notes.push({
        item,
        outcome: "dropped",
        weight: swing > MAJOR_SEMITONES ? "major" : "minor",
        text: `it repeats a stretch of ${swing.toFixed(1)} semitones ${loop.hz.toFixed(2)} times a second and LFO1 is taken: the pitch stays at its mean`,
      });
    }
  }
  // A quick repeat nothing plays stands at its mean from the start: an envelope through its first turn is one long
  // glide where FM8 goes round.
  const goesRound = loop !== null && !loopTakesIt && loop.hz > GOES_ROUND_HZ;
  const played = course && (goesRound || (loopTakesIt && lfo1)) ? withoutStretch(course, goesRound) : course;
  const whole = played && allFollow ? played : null;
  const byVelocity = whole !== null && whole.atHardest >= 1.2;
  // A Note Shift has the semitones the pitch is off for good, and the envelope and the Detune what is left.
  const standing = offCents / 100 + (whole && !byVelocity ? whole.held : 0);
  const shift = Math.max(-SHIFT_MOST, Math.min(SHIFT_MOST, Math.round(standing)));
  const fit = fitPitchEnvelope(whole, 100 * (standing - shift), audible);
  if (whole) {
    if (fit.freqEg) for (const { operator } of pitched) freqEg.set(operator, fit.freqEg);
    if (fit.rmsCents > PITCH_NEAR_CENTS) {
      notes.push({
        item,
        outcome: "approximated",
        weight: fit.rmsCents > PITCH_FAR_CENTS ? "major" : "minor",
        text: `the FS1R's pitch envelope${fit.freqEg ? " and the operators' own together are" : " is"} ${fit.rmsCents.toFixed(0)} cents rms off FM8's over a held key and its release, where one that stands still is ${fit.stillCents.toFixed(0)} off`,
      });
    }
  } else if (played && follow.length > 0) {
    const own = fitOperatorPitch(played, audible);
    const moves = own.bytes.fegInit !== 50 || own.bytes.fegAttack !== 50;
    for (const { operator } of follow) {
      ratioSemitones.set(operator, played.held + loopOffset);
      if (moves) freqEg.set(operator, own.bytes);
    }
    if (own.rmsCents > PITCH_NEAR_CENTS) {
      notes.push({
        item,
        outcome: "approximated",
        weight: own.rmsCents > PITCH_FAR_CENTS ? "major" : "minor",
        text: `only ${names(follow)} follow${follow.length === 1 ? "s" : ""} it; the operators' own frequency envelopes are ${own.rmsCents.toFixed(0)} cents rms off it over a held key, where a frequency that stands still is ${own.stillCents.toFixed(0)} off`,
      });
    }
  }

  // ---- the controllers on the pitch itself
  const rest = fm8ControllerSemitones(preset.operators.Pitch.parameters, controllers);
  for (const source of sources) {
    const semitones = fm8ControllerSemitones(preset.operators.Pitch.parameters, at(controllers, source)) - rest;
    const depth = Math.max(-24, Math.min(24, Math.round(semitones)));
    if (depth !== 0 && pitched.length > 0) wishes.push({ from: source, to: CONTROL_TO.pitch, depth, counts: Math.abs(semitones) * SEMITONE_COUNTS });
  }

  return {
    lfo1,
    pitchModSens,
    pitchModOn: loopTakesIt && !allFollow ? new Set(follow.map(({ operator }) => operator)) : null,
    ampModSens,
    levelDb,
    pulseDb,
    lfoDb: new Map([...levelDb].map(([operator, level]) => [operator, level - (pulseDb.get(operator) ?? 0)])),
    shift,
    ratioSemitones,
    pitchEg: pitched.length > 0 ? { ...fit.bytes, velocitySens: fit.byVelocity ? 1 : 0 } : { ...FLAT_PITCH_EG, velocitySens: 0 },
    detuneCents: fit.leftCents,
    freqEg,
    wishes,
    notes,
  };
}

/** The Depth of a control set on LFO1 Pitch Mod that brings a fitted vibrato nearest `cents` at the controller's top. */
function fitVibratoControl(vibrato: ReturnType<typeof fitVibrato>, cents: number): number {
  if (Math.abs(cents - vibrato.controlCents) < 1) return vibrato.control;
  const span = vibrato.controlCents - vibrato.cents;
  return span === 0 ? 0 : Math.max(-32, Math.min(32, Math.round((vibrato.control * (cents - vibrato.cents)) / span)));
}

/** What is said of an LFO's rate: how far the nearest speed is off, and what moves it in FM8 and not here. */
export function sayRate(notes: Fm8MotionNote[], n: 1 | 2, setting: Fm8LfoSetting, hz: number, got: number, pitch = 60): void {
  const off = got / hz - 1;
  if (Math.abs(off) > 0.03) {
    notes.push({ item: `LFO ${n} rate`, outcome: "approximated", weight: Math.abs(off) > 0.15 ? "major" : "minor", text: `${got.toFixed(2)} Hz where FM8's turns at ${hz.toFixed(2)}` });
  }
  const by = [
    { what: "two octaves up", hz: fm8LfoHz(setting, pitch + 24) },
    { what: "two octaves down", hz: fm8LfoHz(setting, pitch - 24) },
    { what: "at velocity 127", hz: fm8LfoHz(setting, pitch, 127) },
    { what: "at velocity 40", hz: fm8LfoHz(setting, pitch, 40) },
  ].sort((a, b) => Math.abs(Math.log(b.hz / hz)) - Math.abs(Math.log(a.hz / hz)))[0]!;
  if (Math.abs(Math.log(by.hz / hz)) > Math.log(RATE_MOVES_FROM)) {
    notes.push({ item: `LFO ${n} rate`, outcome: "dropped", weight: "minor", text: `it goes by the key or the velocity in FM8, to ${by.hz.toFixed(2)} Hz ${by.what}, and stays at ${got.toFixed(2)} here` });
  }
}

