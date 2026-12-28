// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's two LFOs: how fast they turn, how they come in, what wave they are, and what a depth does to a pitch, to
 * an operator's level and to Z's corner.
 *
 * The laws were read in FM8's code and are held to FM8's own sound by
 * `scripts/motion.ts`; the comment on each says what was measured.
 */

import type { Fm8OperatorParameterKey, Fm8Preset } from "./model";
import { fm8Velocity } from "./velocity";

export interface Fm8LfoSetting {
  /** 0 to 31 the operators' waveforms, 32 a new random value every turn. */
  waveform: number;
  /** 0 to 100. */
  rate: number;
  delay: number;
  keySync: boolean;
  tempoSync: boolean;
  /** 0 to 100: how far the rate goes by the velocity and by the key. */
  rateVelocityScaling: number;
  rateKeyScaling: number;
  invert: boolean;
}

/**
 * LFO 1 or 2 of a preset, or null where it is off. Bladewalker of the factory's has waveform 33, past the last:
 * FM8 reads a sound buffer behind its waveforms there, which is no wave to translate, so that LFO is off too.
 */
export function fm8Lfo(preset: Fm8Preset, n: 1 | 2): Fm8LfoSetting | null {
  const g = preset.globals;
  const waveform = Math.round(g[`lfo${n}Waveform`]);
  if (g[`lfo${n}On`] === 0 || waveform < 0 || waveform > FM8_LFO_RANDOM) return null;
  return {
    waveform,
    rate: g[`lfo${n}Rate`],
    delay: g[`lfo${n}DelayTime`],
    keySync: g[`lfo${n}KeySync`] !== 0,
    tempoSync: g[`lfo${n}TempoSync`] !== 0,
    rateVelocityScaling: g[`lfo${n}RateVelocityScaling`],
    rateKeyScaling: g[`lfo${n}RateKeyScaling`],
    // Some 180 presets store 0.5 here, which FM8 reads as off.
    invert: g[`lfo${n}Invert`] > 0.5,
  };
}

/** The random wave's number. */
export const FM8_LFO_RANDOM = 32;

/** The rate as a note number: two semitones a step at the ends of the range and half a one between. */
function ratePitch(rate: number): number {
  const pitch = rate < 112 / 3 ? 2 * rate - 88 : rate < 272 / 3 ? (rate - 50) / 2 - 7 : 2 * (rate - 100) + 32;
  return Math.max(-88, Math.min(32, pitch));
}

/** The note number that is 8 Hz, a sixteenth at 120 BPM: what a synced rate is whole octaves from. */
const EIGHT_HZ_PITCH = 12 * Math.log2(8 / 8.1758);

/**
 * Turns a second.
 * @param pitch the note after the Transpose
 * @param velocity the MIDI velocity, 1 to 127: 81 leaves the rate as it is set, as it does a level
 */
export function fm8LfoHz(lfo: Fm8LfoSetting, pitch = 60, velocity = 81, bpm = 120): number {
  let at = ratePitch(lfo.rate) + ((pitch - 60) * lfo.rateKeyScaling) / 100 + (fm8Velocity(velocity) - 64) * 0.001875 * lfo.rateVelocityScaling;
  if (!lfo.tempoSync) return 8.1758 * 2 ** (at / 12);
  at = EIGHT_HZ_PITCH + 12 * Math.round((at - EIGHT_HZ_PITCH) / 12);
  return (8.1758 * 2 ** (at / 12) * bpm) / 120;
}

/** Seconds from the key on until the LFO starts to come in. */
export const fm8LfoWaitSeconds = (delay: number): number => (delay > 0 ? 10 ** ((0.375 * delay - 30) / 20) : 0);

/** Seconds it then takes to come in, along a straight line. */
export const fm8LfoFadeSeconds = (delay: number): number => 10 ** ((0.5 * delay - 60) / 20);

/** How far the LFO has come in at a time after the key on, 0 to 1. */
export function fm8LfoFadeAt(delay: number, seconds: number): number {
  return Math.max(0, Math.min(1, (seconds - fm8LfoWaitSeconds(delay)) / fm8LfoFadeSeconds(delay)));
}

const TURN = 2 * Math.PI;
const FORMANTS = [2, 3, 4, 5, 6, 8, 10];
const peaks = new Map<number, number>();

/** The sum of two sines, or a decaying one, at its own size; the table's peak is 1. */
function unscaled(waveform: number, phase: number): number {
  const x = TURN * phase;
  if (waveform >= 11 && waveform <= 17) {
    const n = waveform - 9;
    return Math.sin(x) + Math.sin(n * x) / Math.sqrt(n);
  }
  const n = FORMANTS[waveform - 18]!;
  return Math.sin(n * x) * Math.exp(-0.084 * n * x);
}

function peakOf(waveform: number): number {
  let peak = peaks.get(waveform);
  if (peak === undefined) {
    peak = 0;
    for (let i = 0; i < 1024; i++) peak = Math.max(peak, Math.abs(unscaled(waveform, i / 1024)));
    peaks.set(waveform, peak);
  }
  return peak;
}

/** A pulse of a quarter turn that the tristate waves are made of: up, down and at rest. */
const pulse = (at: number): number => (at > 0 && at < 1 ? 0.853 * Math.sin(Math.PI * at) ** 2 : 0);

/**
 * The LFO's value at a phase of 0 to 1, about -1 to 1. The waves are the operators': a Sawtooth falls, a Triangle
 * starts at its middle going up. The rounded edges of the Square, the Sawtooth and the ramp are left square, and
 * the two tristates are near, not exact: the bend of an LFO's edge is a few milliseconds.
 */
export function fm8LfoValue(waveform: number, phase: number): number {
  const at = phase - Math.floor(phase);
  const x = TURN * at;
  const sine = Math.sin(x);
  switch (waveform) {
    case 0:
      return sine;
    case 1:
      return (Math.PI ** 3 / 32) * (at < 0.5 ? 16 * at * (0.5 - at) : -16 * (at - 0.5) * (1 - at));
    case 2:
      return at < 0.25 ? 4 * at : at < 0.75 ? 2 - 4 * at : 4 * at - 4;
    case 3:
      return at < 0.5 ? 0.787 : -0.787;
    case 4:
      return 0.922 * (1 - 2 * at);
    case 5:
      return 0.883 * Math.tanh(2.1 * sine);
    case 6:
      return at < 0.5 ? pulse(2 * at) : -pulse(2 * at - 1);
    case 7:
      return at < 0.25 ? pulse(4 * at) : at < 0.5 ? -pulse(4 * at - 1) : 0;
    case 8:
      return -0.938 * at;
    case 9:
      return sine + Math.sin(3 * x) / 3 + Math.sin(5 * x) / 5;
    case 10:
      return 0.6931 * (sine + Math.sin(2 * x) / 2 + Math.sin(3 * x) / 3);
    case 25:
      return sine * Math.abs(sine);
    case 26:
      return Math.max(0, sine);
    case 27:
      return at < 0.5 ? sine * sine : 0;
    case 28:
      return at < 0.5 ? Math.sin(2 * x) : 0;
    case 29:
      return at < 0.5 ? Math.sin(2 * x) * Math.abs(Math.sin(2 * x)) : 0;
    case 30:
      return at < 0.5 ? Math.abs(Math.sin(2 * x)) : 0;
    case 31:
      return at < 0.5 ? Math.sin(2 * x) ** 2 : 0;
    default:
      return waveform >= 11 && waveform <= 24 ? unscaled(waveform, at) / peakOf(waveform) : 0;
  }
}

/** The value with the Invert switch in it, at `seconds` into the LFO's run from phase zero. */
export function fm8LfoAt(lfo: Fm8LfoSetting, hz: number, seconds: number): number {
  const value = fm8LfoValue(lfo.waveform, hz * seconds);
  return lfo.invert ? -value : value;
}

/** A turn this long, in seconds, is heard where it is after the key and not as its mean. */
const SLOW_TURN = 1;
/** The seconds of a note a slow LFO is looked at over. */
const SLOW_LOOK = 2;

/**
 * Where an LFO stands that nothing plays: the mean of its value and of how far it has a level or a corner off
 * (`fm8LfoAway`), over a turn, or over a note's first seconds where the key starts it and a turn is longer than a note.
 */
export function fm8LfoStands(lfo: Fm8LfoSetting, hz: number): { value: number; away: number } {
  const slow = lfo.keySync && hz < 1 / SLOW_TURN && lfo.waveform !== FM8_LFO_RANDOM;
  const steps = 200;
  let [value, away] = [0, 0];
  for (let i = 0; i < steps; i++) {
    const at = (i + 0.5) / steps;
    const seconds = slow ? at * SLOW_LOOK : at / hz;
    const fade = slow ? fm8LfoFadeAt(lfo.delay, seconds) : 1;
    const here = lfo.waveform === FM8_LFO_RANDOM ? 0 : fm8LfoAt(lfo, hz, slow ? Math.max(0, seconds - fm8LfoWaitSeconds(lfo.delay)) : seconds);
    value += (fade * here) / steps;
    away += (fade * (1 - here)) / 2 / steps;
  }
  return { value, away };
}

/** What a depth of -100 to 100 counts for: its square, with its sign. */
export const fm8Share = (depth: number): number => (Math.sign(depth) * depth * depth) / 10000;

/** Where the controllers stand: the pitch bend -1 to 1, the others 0 to 1. */
export interface Fm8Controllers {
  pitchbend: number;
  aftertouch: number;
  modwheel: number;
  breath: number;
  controller1: number;
  controller2: number;
}

export const FM8_CONTROLLERS_AT_REST: Fm8Controllers = { pitchbend: 0, aftertouch: 0, modwheel: 0, breath: 0, controller1: 0, controller2: 0 };

type Parameters = Readonly<Record<Fm8OperatorParameterKey, number>>;

/** The depth an LFO has on an operator, Z or the pitch, as a share of full: its own, and what each controller adds. */
export function fm8LfoDepth(parameters: Parameters, n: 1 | 2, at: Fm8Controllers = FM8_CONTROLLERS_AT_REST): number {
  const p = parameters;
  const own = n === 1 ? p.modulationLfo1 : p.modulationLfo2;
  const by = n === 1
    ? [p.modulationLfo1Aftertouch, p.modulationLfo1Modwheel, p.modulationLfo1Breath, p.modulationLfo1Controller1, p.modulationLfo1Controller2]
    : [p.modulationLfo2Aftertouch, p.modulationLfo2Modwheel, p.modulationLfo2Breath, p.modulationLfo2Controller1, p.modulationLfo2Controller2];
  const where = [at.aftertouch, at.modwheel, at.breath, at.controller1, at.controller2];
  return by.reduce((sum, depth, i) => sum + fm8Share(depth) * where[i]!, fm8Share(own));
}

/**
 * The gain the controllers leave an operator. A positive amount opens it: at the controller's rest the operator is
 * down by the amount's share, at its top it is as set. A negative one closes it from as set.
 */
export function fm8ControllerGain(parameters: Parameters, at: Fm8Controllers = FM8_CONTROLLERS_AT_REST): number {
  const p = parameters;
  const factor = (amount: number, where: number): number => {
    const share = fm8Share(amount);
    return Math.max(0.001, share >= 0 ? 1 + share * (where - 1) : 1 + share * where);
  };
  const bend = at.pitchbend >= 0 ? fm8Share(p.modulationPitchbendUp) * at.pitchbend : -fm8Share(p.modulationPitchbendDown) * at.pitchbend;
  return (
    Math.max(0, 1 + bend) *
    factor(p.modulationAftertouch, at.aftertouch) *
    factor(p.modulationModwheel, at.modwheel) *
    factor(p.modulationBreath, at.breath) *
    factor(p.modulationController1, at.controller1) *
    factor(p.modulationController2, at.controller2)
  );
}

/** Semitones the controllers move the pitch, or Z's corner, by. The breath controller does nothing at its middle, not at rest. */
export function fm8ControllerSemitones(parameters: Parameters, at: Fm8Controllers = FM8_CONTROLLERS_AT_REST): number {
  const p = parameters;
  const bend = at.pitchbend >= 0 ? at.pitchbend * p.modulationPitchbendUp : -at.pitchbend * p.modulationPitchbendDown;
  return (
    bend +
    48 *
      (fm8Share(p.modulationAftertouch) * at.aftertouch +
        fm8Share(p.modulationModwheel) * at.modwheel +
        fm8Share(p.modulationBreath) * (2 * at.breath - 1) +
        fm8Share(p.modulationController1) * at.controller1 +
        fm8Share(p.modulationController2) * at.controller2)
  );
}

/** Semitones an LFO moves the pitch either way at a depth of full and a value of 1. */
export const FM8_LFO_PITCH_SEMITONES = 12;

/** dB an operator's level falls at a value of -1 with a full depth on it; at a value of 1 the level is as set. */
export const FM8_LFO_LEVEL_DB = 16;

/** Semitones Z's corner goes up at a value of -1 with a full depth on it: 63.8 octaves, which only small depths are for. */
export const FM8_LFO_CORNER_SEMITONES = 765.6;

/**
 * How far an LFO has an operator's level or Z's corner off where it is set, as a share of the depth: none at the LFO's
 * top, all of it at its bottom, once the LFO is in.
 */
export const fm8LfoAway = (value: number, fade = 1): number => (fade * (1 - value)) / 2;
