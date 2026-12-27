// FM8 to FS1R, by Wouter van Nifterick
/**
 * An operator's level by key velocity: FM8's law and the FS1R's, and the FS1R sensitivity that follows an FM8
 * sensitivity best.
 *
 * FM8's law is measured through its VST3: a note's velocity counts from 0 to
 * 100, whole, and the gain is `(v * 0.0156) ^ (0.0245 * sensitivity)`, so the level is as set at a MIDI velocity
 * of 81, not 64. A negative sensitivity takes `127 - v` for v on that same scale: the softest note is the
 * loudest, and the hardest still sounds.
 *
 * The FS1R's is the firmware's (`velAtt`; in TypeScript
 * `unvoicedLevelVelTerm` of `play`, the same term for a voiced operator): a sensitivity of -7 to 7
 * adds steps of 0.376 dB to the operator's level register, 15 of them at no sensitivity.
 */

import { unvoicedLevelVelTerm } from "../play/voice/formantFreq";
import { LEVEL_REGISTER_DB } from "../spectrum/envelope/level";

/** The velocity FM8's laws count with, 0 to 100, for a MIDI velocity 0 to 127. */
export const fm8Velocity = (velocity: number): number => Math.round((100 * velocity) / 127);

/** The gain a MIDI velocity gives an FM8 operator with a velocity sensitivity of -100 to 100. Measured. */
export function fm8VelocityGain(velocity: number, sensitivity: number): number {
  if (sensitivity === 0) return 1;
  const v = fm8Velocity(velocity);
  return ((sensitivity > 0 ? v : 127 - v) * 0.0156) ** (0.0245 * Math.abs(sensitivity));
}

/** The register steps of an operator at no velocity sensitivity. */
const NEUTRAL_STEPS = 15;

/** dB a MIDI velocity moves an FS1R operator with Amp Velocity Sens -7 to 7, against one with none. */
export const fs1rVelocityDb = (sens: number, velocity: number): number =>
  LEVEL_REGISTER_DB * (NEUTRAL_STEPS - unvoicedLevelVelTerm(Math.round(sens) + 7, velocity));

/** The velocities the fit is made over: a played note, from soft to the hardest. */
const FIT_FROM = 32;
const FIT_TO = 127;

export interface Fm8VelocityFit {
  /** The FS1R operator's Amp Velocity Sens as the voice holds it, 0 to 14 with 7 none. */
  ampVelSens: number;
  /** dB to add to the operator's level so that the FS1R's curve lies on FM8's, as far as the level has room. */
  shiftDb: number;
  /** rms dB between the two curves over the velocities 32 to 127, the shift taken. */
  rmsDb: number;
  /** dB the FS1R operator stands above its level at no sensitivity at velocity 127, the shift not counted. */
  topDb: number;
  /** Whether the level's room held the shift back: the operator is at the top of its level. */
  held: boolean;
}

const NONE: Fm8VelocityFit = { ampVelSens: 7, shiftDb: 0, rmsDb: 0, topDb: 0, held: false };

/** An FS1R sensitivity against an FM8 one: the mean distance of the two curves in dB and what is left of it. */
interface Candidate {
  sens: number;
  mean: number;
  variance: number;
  topDb: number;
}
const candidates = new Map<string, Candidate[]>();
const CANDIDATES_KEPT = 4000;

function candidatesFor(sensitivity: number, lift?: Fm8LevelLift, behind = 0): Candidate[] {
  const key = lift ? `${Math.round(sensitivity * 100)} ${lift.key} ${Math.round(behind * 100)}` : String(Math.round(sensitivity * 100));
  const known = candidates.get(key);
  if (known) return known;
  const sign = sensitivity > 0 ? 1 : -1;
  // Behind a lift what is heard need not go the way the operator's own sensitivity does: either way is tried.
  const tried = lift ? [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 3, 4, 5, 6, 7].map((magnitude) => sign * magnitude);
  const made: Candidate[] = [];
  for (const sens of tried) {
    let sum = 0;
    let squares = 0;
    let count = 0;
    for (let velocity = FIT_FROM; velocity <= FIT_TO; velocity++) {
      const fm8 = 20 * Math.log10(fm8VelocityGain(velocity, sensitivity));
      const heard = lift ? fm8 + lift.db(fm8, 20 * Math.log10(fm8VelocityGain(velocity, behind))) : fm8;
      const off = heard - fs1rVelocityDb(sens, velocity);
      sum += off;
      squares += off * off;
      count++;
    }
    const mean = sum / count;
    made.push({ sens, mean, variance: Math.max(0, squares / count - mean * mean), topDb: fs1rVelocityDb(sens, 127) });
  }
  if (candidates.size >= CANDIDATES_KEPT) candidates.clear();
  candidates.set(key, made);
  return made;
}

/**
 * What stands between an operator and where it is heard and does not pass every level alike: X's saturator, and
 * X's own gain behind it. `db` is by how much a level comes through louder than a wire would have it, by the
 * level in dB against the operator's top, where what stands behind the saturator has a gain of `behindDb`.
 * `key` names the curve, for whoever keeps fits.
 */
export interface Fm8LevelLift {
  key: string;
  db(levelDb: number, behindDb?: number): number;
}

/**
 * The FS1R sensitivity whose curve is nearest an FM8 sensitivity's over velocities 32 to 127, and how far the
 * operator's level has to move for the two to lie on each other. FM8's gain is 1 at velocity 81 and the FS1R's
 * register neutral nowhere in particular, so the shift is part of the fit.
 *
 * `roomDb` is how far the level can still go up: what a modulator's index is under Output Level 99's, negative
 * where it is over. The shift stops there, and the sensitivity is the one that is nearest with the shift it can
 * have, which is a lower one than with room: a high sensitivity takes the level down at every velocity but the
 * hardest.
 *
 * With `lift` FM8's curve is the one that is heard behind it: the operator's gain by velocity, what the lift
 * adds at that level, and the gain by velocity of what stands behind it, whose sensitivity is `behind`.
 */
export function fitVelocity(sensitivity: number, roomDb = Infinity, lift?: Fm8LevelLift, behind = 0): Fm8VelocityFit {
  if (sensitivity === 0 && (!lift || behind === 0)) return NONE;
  let best = NONE;
  let bestRms = Infinity;
  for (const candidate of candidatesFor(sensitivity, lift, behind)) {
    const shift = Math.min(candidate.mean, roomDb);
    const rms = Math.sqrt(candidate.variance + (candidate.mean - shift) ** 2);
    if (rms < bestRms - 1e-9) {
      bestRms = rms;
      best = { ampVelSens: candidate.sens + 7, shiftDb: shift, rmsDb: rms, topDb: candidate.topDb, held: shift < candidate.mean };
    }
  }
  return best;
}
