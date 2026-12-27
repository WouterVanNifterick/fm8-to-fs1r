// FM8 to FS1R, by Wouter van Nifterick
/**
 * An FM8 envelope's times by the key on the FS1R's Time Scaling.
 *
 * FM8's Keyboard Scaling makes an envelope's segments shorter by a steady factor a key, up to a half an octave, and a
 * negative one longer (measured). The FS1R's Time Scaling adds steps to the rates by
 * the key, a quarter of a factor of two a step, and only ever makes them shorter going up. At middle C it adds some
 * steps already, which the envelope's bytes are fitted with (`fitEg`, `rateScale`).
 */

import { egKeyCode, egRateScale } from "../spectrum/envelope/eg";

import { FM8_OPERATORS, type Fm8Preset } from "./model";

/** The factor FM8's Keyboard Scaling has on the seconds of every segment at a note, the note after the Transpose. */
export const fm8KeyTimes = (scaling: number, pitch: number): number => 10 ** ((-(pitch - 60) * scaling) / 4000);

/** The factor FM8's Velocity Scaling has on a segment, at a velocity on FM8's scale of 0 to 100. */
export const fm8VelocityTimes = (scaling: number, velocity: number, rising: boolean): number => 10 ** (((rising ? -1 : 1) * (velocity - 64) * scaling) / 8000);

/**
 * A preset with every envelope's times as they are at middle C: with a Transpose that is another note to FM8 than 60,
 * and its Keyboard Scaling has the times shorter or longer there.
 */
export function fm8TimesAtMiddleC(preset: Fm8Preset): Fm8Preset {
  const transpose = Math.round(preset.globals.pitchTranspose);
  if (transpose === 0 || FM8_OPERATORS.every((name) => preset.operators[name].parameters.envelopeKeyboardScaling === 0)) return preset;
  const operators = { ...preset.operators };
  for (const name of FM8_OPERATORS) {
    const operator = operators[name];
    const byKey = fm8KeyTimes(operator.parameters.envelopeKeyboardScaling, 60 + transpose);
    // Times that go by the tempo stay on the beat: they are doubled and halved.
    const factor = operator.parameters.envelopeTempoSync !== 0 ? 2 ** Math.round(Math.log2(byKey)) : byKey;
    if (factor !== 1) operators[name] = { ...operator, envelope: { ...operator.envelope, time: operator.envelope.time.map((time) => time * factor) } };
  }
  return { ...preset, operators };
}

export interface Fm8TimeScalingFit {
  /** Time Scaling, 0 to 7. */
  timeScaling: number;
  /** The rate steps it adds at middle C. */
  rateScale: number;
  /** The factor the times are off by, rms over the keys. */
  off: number;
}

/** The keys the times are compared on: those a level's key scaling is fitted on. */
const KEYS = Array.from({ length: 25 }, (_, i) => 24 + 3 * i);
/** A rate step is a quarter of a factor of two. */
const STEPS_AN_OCTAVE = 4;

/**
 * The Time Scaling nearest FM8's Keyboard Scaling.
 * @param shift semitones the part's notes are moved up by, the Transpose in it
 */
export function fitTimeScaling(scaling: number, shift: number): Fm8TimeScalingFit {
  const steps = (timeScaling: number, key: number): number => egRateScale(timeScaling, egKeyCode(key + shift));
  const octaves = (scaling * Math.log2(10)) / 4000;
  const of = (timeScaling: number): Fm8TimeScalingFit => {
    const rateScale = steps(timeScaling, 60);
    let sum = 0;
    for (const key of KEYS) sum += ((steps(timeScaling, key) - rateScale) / STEPS_AN_OCTAVE - (key - 60) * octaves) ** 2;
    return { timeScaling, rateScale, off: 2 ** Math.sqrt(sum / KEYS.length) };
  };
  let best = of(0);
  for (let timeScaling = 1; timeScaling <= 7; timeScaling++) {
    const at = of(timeScaling);
    if (at.off < best.off - 1e-9) best = at;
  }
  return best;
}
