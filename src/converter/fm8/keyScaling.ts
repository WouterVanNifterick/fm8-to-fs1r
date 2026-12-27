// FM8 to FS1R, by Wouter van Nifterick
/**
 * An operator's level by key: the FS1R's level scaling as a function of its bytes, and the bytes that follow an
 * FM8 key scaling curve best.
 *
 * FM8's curve is `fm8KeyScalingDb`: points of a note and a level in dB, with a line between them.
 *
 * The FS1R's is the firmware's (`setupOps`): a break point, and a depth
 * and a curve either side of it. Keys are taken three at a time; the distance from the break point's group picks
 * a step of the curve, and the step times the depth is added to the operator's attenuation or taken off it, 0.7526
 * dB a unit. A curve is straight (eight a group, 24 dB an octave at depth 99) or bent (the DX7's, which starts
 * slow and doubles every four groups), and falls or rises away from the break point. The attenuation stops at
 * none, so an operator at Output Level 99 has no room to rise.
 */

import { LEVEL_REGISTER_DB } from "../spectrum/envelope/level";
import { keyGroup } from "../spectrum/envelope/levelScaling";

import { fm8KeyScalingDb } from "./fm8Laws";
import type { Fm8KeyScaling } from "./model";
import type { Fm8LevelLift } from "./velocity";

/** dB a unit of a voiced operator's attenuation: two register steps. */
const UNIT_DB = 2 * LEVEL_REGISTER_DB;

/** The bent curve by the distance in groups of three keys (`KSEXP`). */
export const FS1R_BENT_SCALING: readonly number[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 14, 16, 19, 23, 28, 33, 39, 47, 57, 67, 80, 95, 113, 134, 160, 190, 224, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
  255, 255,
];
/** The straight curve: eight a group (`KSLIN`). */
const straight = (distance: number): number => Math.min(255, 8 * distance);

/** A depth byte 0 to 99 as the firmware widens it to 0 to 255 (`eb86`). */
const widened = (depth: number): number => Math.min(255, ((Math.max(0, Math.min(99, Math.round(depth))) << 1) * 0xa5) >> 7);

/** The curves as the voice holds them: 0 falls straight, 1 falls bent, 2 rises bent, 3 rises straight. */
export type Fs1rScalingCurve = 0 | 1 | 2 | 3;
const CURVES: readonly Fs1rScalingCurve[] = [0, 1, 2, 3];
const bent = (curve: number): boolean => curve === 1 || curve === 2;
const rises = (curve: number): boolean => curve >= 2;

export interface Fs1rLevelScaling {
  /** 0 to 99: the break point is this key plus 21. */
  breakPoint: number;
  leftDepth: number;
  rightDepth: number;
  leftCurve: Fs1rScalingCurve;
  rightCurve: Fs1rScalingCurve;
}

/** dB a side's curve moves the level at a distance of so many groups from the break point's. Positive is louder. */
function sideDb(curve: number, depth: number, distance: number): number {
  const at = Math.min(39, distance);
  const units = Math.min(127, ((bent(curve) ? FS1R_BENT_SCALING[at]! : straight(at)) * widened(depth)) >> 8);
  return units === 0 ? 0 : (rises(curve) ? units : -units) * UNIT_DB;
}

/**
 * dB a voiced operator's level is moved at `note` by its level scaling. Positive is louder. The firmware stops
 * the attenuation at none and at 127 units, which is left to the caller.
 */
export function fs1rLevelScalingDb(scaling: Fs1rLevelScaling, note: number): number {
  const distance = keyGroup(note) - keyGroup(scaling.breakPoint + 21) + 1;
  return distance <= 0 ? sideDb(scaling.leftCurve, scaling.leftDepth, -distance) : sideDb(scaling.rightCurve, scaling.rightDepth, distance);
}

/** The keys the fit is made over, C1 to C7: where a preset is played. */
const FIT_FROM = 24;
const FIT_TO = 96;
/** rms dB within which a curve is followed over all of its keys, the soft ones as the loud ones. */
const FOLLOWED_DB = 3;
/**
 * What lies this far under the curve's loudest key is not heard there, however much further it is: FM8 splits the
 * keyboard with a fall of 80 dB from one key to the next, and held to all of that the FS1R's 6 dB a step of three
 * keys was 33 dB off on the keys beside it.
 */
const UNHEARD_DB = 40;
/**
 * What a key counts for where FM8's level is that far down, against 1 where it is loudest. A key that should be silent
 * and is faint is a smaller fault than one that should sound and is not: where the keyboard is split the other side's
 * operators play there, and counted alike the two sides leave a hole of 16 dB between them.
 */
const SILENT_COUNTS = 0.03;

export interface Fm8KeyScalingFit {
  scaling: Fs1rLevelScaling;
  /** dB to add to the operator's level so that the FS1R's curve lies on FM8's. */
  shiftDb: number;
  /** rms dB between the two curves over the keys 24 to 96, the shift taken, both no lower than `UNHEARD_DB` under FM8's loudest. */
  rmsDb: number;
  /** dB the FS1R's curve rises above the level at its break point at the most, over those keys: the room the level needs. */
  riseDb: number;
}

const FLAT: Fs1rLevelScaling = { breakPoint: 39, leftDepth: 0, rightDepth: 0, leftCurve: 0, rightCurve: 0 };
const NONE: Fm8KeyScalingFit = { scaling: FLAT, shiftDb: 0, rmsDb: 0, riseDb: 0 };
const fits = new Map<string, Fm8KeyScalingFit>();

/** One break point of each group of three keys, low to high. */
const BREAK_POINTS: readonly number[] = (() => {
  const points: number[] = [];
  let last = -1;
  for (let breakPoint = 0; breakPoint <= 99; breakPoint++) {
    const group = keyGroup(breakPoint + 21);
    if (group !== last) points.push(breakPoint);
    last = group;
  }
  return points;
})();

/**
 * The level scaling nearest an FM8 key scaling curve over the keys 24 to 96, by rms dB, and how far the
 * operator's level has to move for the two to lie on each other. Where no FS1R curve comes within `FOLLOWED_DB` of all
 * of it, what neither curve lets be heard is no difference between them.
 *
 * With `lift` the curve is the one that is heard behind it: the operator's level by key, what the lift adds at
 * that level, and the level by key of what stands behind it, whose key scaling is `behind`.
 */
export function fitKeyScaling(keyScaling: Fm8KeyScaling | null | undefined, lift?: Fm8LevelLift, behind?: Fm8KeyScaling | null): Fm8KeyScalingFit {
  const scales = (one: Fm8KeyScaling | null | undefined): one is Fm8KeyScaling => !!one && !one.level.every((level) => level === 0);
  const own = scales(keyScaling) ? keyScaling : null;
  const other = lift && scales(behind) ? behind : null;
  if (!own && !other) return NONE;
  const key = JSON.stringify([own?.pitch, own?.level, own?.slope, lift?.key ?? "", other?.pitch, other?.level, other?.slope]);
  const known = fits.get(key);
  if (known) return known;
  const notes: number[] = [];
  for (let note = FIT_FROM; note <= FIT_TO; note++) notes.push(note);
  const wanted = notes.map((note) => {
    const level = own ? fm8KeyScalingDb(own, note) : 0;
    return lift ? level + lift.db(level, other ? fm8KeyScalingDb(other, note) : 0) : level;
  });
  if (Math.max(...wanted) - Math.min(...wanted) < 0.05) {
    const flat: Fm8KeyScalingFit = { ...NONE, shiftDb: wanted[0]! };
    fits.set(key, flat);
    return flat;
  }
  const whole = nearestTo(notes, wanted);
  const fit = whole.rmsDb <= FOLLOWED_DB ? whole : nearestTo(notes, wanted, Math.max(...wanted) - UNHEARD_DB);
  fits.set(key, fit);
  return fit;
}

/**
 * The level scaling nearest a level by key. Every break point is tried; for each, the two sides are fitted apart and
 * the shift between them, three times over. Under `floor` a level is not heard, and a key counts for less the nearer
 * its level is to that.
 */
function nearestTo(notes: readonly number[], wanted: readonly number[], floor = -Infinity): Fm8KeyScalingFit {
  const heard = wanted.map((level) => Math.max(level, floor));
  const counts = heard.map((level) => (Number.isFinite(floor) ? SILENT_COUNTS + ((1 - SILENT_COUNTS) * (level - floor)) / UNHEARD_DB : 1));
  let best = NONE;
  let bestSquares = Infinity;
  for (const breakPoint of BREAK_POINTS) {
    const group = keyGroup(breakPoint + 21);
    const distances = notes.map((note) => keyGroup(note) - group + 1);
    const near = distances.map((distance, i) => (distance === 0 ? heard[i]! : NaN)).filter(Number.isFinite);
    let shift = near.length > 0 ? near.reduce((sum, value) => sum + value, 0) / near.length : distances[0]! > 0 ? heard[0]! : heard[heard.length - 1]!;
    let left: [Fs1rScalingCurve, number] = [0, 0];
    let right: [Fs1rScalingCurve, number] = [0, 0];
    let squares = Infinity;
    for (let round = 0; round < 3; round++) {
      const side = (isLeft: boolean): [Fs1rScalingCurve, number] => {
        let chosen: [Fs1rScalingCurve, number] = [0, 0];
        let least = Infinity;
        for (const curve of CURVES) {
          for (let depth = curve === 0 ? 0 : 1; depth <= 99; depth++) {
            let sum = 0;
            for (let i = 0; i < notes.length; i++) {
              const distance = distances[i]!;
              if (distance <= 0 !== isLeft) continue;
              sum += counts[i]! * (heard[i]! - Math.max(floor, shift + sideDb(curve, depth, Math.abs(distance)))) ** 2;
              if (sum >= least) break;
            }
            if (sum < least) {
              least = sum;
              chosen = [curve, depth];
            }
          }
        }
        return chosen;
      };
      left = side(true);
      right = side(false);
      const curve = distances.map((distance) => (distance <= 0 ? sideDb(left[0], left[1], -distance) : sideDb(right[0], right[1], distance)));
      // The shift that lays one on the other where they are heard: a key that is silent on both sides has no say.
      for (let settle = 0; settle < 4; settle++) {
        let sum = 0;
        let count = 0;
        for (let i = 0; i < notes.length; i++) {
          if (heard[i]! <= floor && shift + curve[i]! <= floor) continue;
          sum += counts[i]! * (heard[i]! - Math.max(floor, shift + curve[i]!));
          count += counts[i]!;
        }
        if (count > 0) shift += sum / count;
      }
      squares = curve.reduce((total, db, i) => total + counts[i]! * (heard[i]! - Math.max(floor, shift + db)) ** 2, 0);
    }
    if (squares < bestSquares - 1e-9) {
      bestSquares = squares;
      const scaling: Fs1rLevelScaling = { breakPoint, leftDepth: left[1], rightDepth: right[1], leftCurve: left[0], rightCurve: right[0] };
      best = {
        scaling,
        shiftDb: shift,
        rmsDb: Math.sqrt(squares / counts.reduce((sum, count) => sum + count, 0)),
        riseDb: Math.max(0, ...notes.map((note) => fs1rLevelScalingDb(scaling, note))),
      };
    }
  }
  return best;
}
