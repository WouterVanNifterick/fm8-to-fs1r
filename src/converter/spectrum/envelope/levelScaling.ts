// FM8 to FS1R, by Wouter van Nifterick
/**
 * An operator's level against the key: the firmware's level scaling as a function of its bytes, and the bytes for
 * a slope that is wanted.
 *
 * A voiced operator has a break point, a depth and a curve either side of it
 *. Keys are taken three at a time (`keygroup`): the distance from
 * the break point's group, plus one, picks a step of the curve, and the step times the depth is added to or taken
 * off the operator's attenuation, 0.7526 dB a unit. The straight curves are eight a group, so a depth of 99 is 24 dB
 * an octave; the bent ones (the DX7's) are not modelled here and not used. The key's own group is no step only on
 * the left side, so a zone's own key is put a group under the break point, and its level stays what it was.
 *
 * An unvoiced operator has one number, -7 to 7, a straight slope over the whole keyboard about key 60: a quarter
 * of a register step a key for each (`unvoicedLevel`), 1.13 dB an
 * octave.
 */

import { LEVEL_REGISTER_DB } from "./level";

/** dB a unit of a voiced operator's attenuation: two register steps. */
const UNIT_DB = 2 * LEVEL_REGISTER_DB;

/** A depth byte 0 to 99 as the firmware widens it to 0 to 255 (`eb86`). */
const widened = (depth: number): number => Math.min(255, (((Math.max(0, Math.min(99, Math.round(depth))) & 0xff) << 1) * 0xa5) >> 7);

/** The note's key factor: four thirds of the key from the second key up, whole (`KEYFACT`). */
const keyFactor = (note: number): number => {
  const n = Math.max(0, Math.min(127, Math.round(note)));
  return n ? Math.floor((4 * (n - 1)) / 3) : 0;
};

/** The group of three keys a note is in, as the level scaling counts them (`keygroup`). */
export const keyGroup = (note: number): number => Math.max(0, (keyFactor(note) >> 2) - 3);

export interface VoicedScaling {
  /** 0..99: the break point is this key plus 21. */
  breakPoint: number;
  leftDepth: number;
  rightDepth: number;
  /** 0 falls away in a straight line, 3 rises in one; 1 and 2 are the bent curves, which are not modelled. */
  leftCurve: number;
  rightCurve: number;
}

/**
 * dB a voiced operator's level is moved at `note` by its level scaling, the straight curves only. Positive is
 * louder. The firmware clamps the attenuation at none and at 127, which is left to the caller: an operator at
 * Output Level 99 has no room to rise.
 */
export function voicedScalingDb(scaling: VoicedScaling, note: number): number {
  const distance = keyGroup(note) - keyGroup(scaling.breakPoint + 21) + 1;
  const left = distance <= 0;
  const step = Math.min(255, 8 * Math.min(39, left ? -distance : distance));
  const units = Math.min(127, (step * widened(left ? scaling.leftDepth : scaling.rightDepth)) >> 8);
  const rises = (left ? scaling.leftCurve : scaling.rightCurve) >= 2;
  return units ? (rises ? units : -units) * UNIT_DB : 0;
}

/**
 * The level scaling that leaves `centre` where it is and moves the level by `leftDbPerOctave` going down from it
 * and by `rightDbPerOctave` going up (positive: louder away from the centre).
 */
export function voicedScalingFor(centre: number, leftDbPerOctave: number, rightDbPerOctave: number): VoicedScaling {
  // An octave is four groups, 32 steps of the straight curve: a depth's widened value over eight, in units.
  const depthFor = (dbPerOctave: number) => {
    const wanted = (Math.abs(dbPerOctave) / UNIT_DB) * 8;
    let best = 0;
    for (let depth = 1; depth <= 99; depth++) if (Math.abs(widened(depth) - wanted) < Math.abs(widened(best) - wanted)) best = depth;
    return best;
  };
  // The centre a group under the break point: its own group is then no step.
  return {
    breakPoint: Math.max(0, Math.min(99, Math.round(centre) + 3 - 21)),
    leftDepth: depthFor(leftDbPerOctave),
    rightDepth: depthFor(rightDbPerOctave),
    leftCurve: leftDbPerOctave >= 0 ? 3 : 0,
    rightCurve: rightDbPerOctave >= 0 ? 3 : 0,
  };
}

/** dB an unvoiced operator's level is moved at `note` by its Level Scaling byte 0 to 14 (7: none). Positive is louder. */
export function unvoicedScalingDb(levelScaling: number, note: number): number {
  const slope = Math.max(0, Math.min(14, Math.round(levelScaling))) - 7;
  // The firmware adds -(slope * 64 * (note - 60)) >> 8 register steps of attenuation.
  const steps = (-(slope * 64 * (Math.round(note) - 60))) >> 8;
  return steps ? -steps * LEVEL_REGISTER_DB : 0;
}

/** The Level Scaling byte whose slope is nearest `dbPerOctave` (positive: louder up the keyboard). */
export function unvoicedScalingFor(dbPerOctave: number): number {
  return 7 + Math.max(-7, Math.min(7, Math.round(dbPerOctave / (3 * LEVEL_REGISTER_DB))));
}
