// FM8 to FS1R, by Wouter van Nifterick
/**
 * The release of an FS1R envelope, by what FM8's does when the key comes up while the note still sounds.
 *
 * An envelope is fitted over a key held until FM8's has settled. A sound that dies away under the key is silent by
 * then, and its release has nothing to be fitted to; a player lets go long before. So T4 is chosen again: for a few
 * key offs, FM8's level after each against the FS1R's, which falls at one rate in dB from the level it has. L4 is the
 * level the envelope starts on as well and stays as it was fitted.
 */

import { egRate, egRegistersOf, HW_RATE, type EgBytes } from "../spectrum/envelope/eg";
import { egEndOf, egLevels, egSegments } from "../spectrum/envelope/egCurve";

/** When the key comes up, in seconds after it went down. */
const KEY_OFFS = [0.15, 0.3, 0.6, 1.2, 2.4, 4.8];
/** The instants after a key off that count. */
const AFTER = [0.02, 0.04, 0.08, 0.15, 0.3, 0.6, 1.2, 2.4, 4.8];
/** An envelope this far under its full scale at the key off is not heard, and neither is what lies this far under that. */
const HEARD_DB = 45;
const FALL_DB = 40;

/** How much later the next instant is at which a held key's envelope is looked at. */
const HELD_RATIO = 1.05;
/** Under this, against the envelope's full scale, both are taken to be silent. */
const HELD_FLOOR_DB = 60;

/**
 * How far the bytes are off FM8's envelope while the key is down, in dB rms over instants that lie further apart the
 * later they are: a start counts for as much as the seconds after it.
 * @param levels FM8's level by steps of `stepSeconds`, the first a step after the key on, in dB
 * @param gainDb the envelope's full scale among them
 */
export function heldRmsDb(bytes: EgBytes, rateScale: number, levels: ArrayLike<number>, stepSeconds: number, gainDb: number, weights?: ArrayLike<number>): number {
  const frames: number[] = [];
  for (let frame = 0; frame < levels.length; frame = Math.max(frame + 1, Math.ceil(frame * HELD_RATIO))) frames.push(frame);
  const ours = egLevels(egSegments(egRegistersOf(bytes, rateScale)), frames.map((frame) => Math.round((frame + 1) * stepSeconds * HW_RATE)));
  const weightOf = (frame: number): number => weights?.[frame] ?? 1;
  const sum = frames.reduce((all, frame, k) => all + weightOf(frame) * (Math.max(levels[frame]! - gainDb, -HELD_FLOOR_DB) - Math.max(ours[k]!, -HELD_FLOOR_DB)) ** 2, 0);
  return Math.sqrt(sum / frames.reduce((all, frame) => all + weightOf(frame), 0));
}

/**
 * The bytes with the T4 that is nearest FM8's release, and how far that is, in dB rms; null where the envelope is
 * silent at every key off.
 * @param rateScale the rate steps the key adds, as in `fitEg`
 * @param settled the key off the envelope was fitted with
 * @param levelsAt FM8's level, in dB under the envelope's full scale, at `seconds` after a key on, with the key off at `keyOff`
 * @param othersEnd seconds from the key off to the end of the voice's other envelopes, where this one may end over
 *   silence: a voice stops with the last of its envelopes, whatever level each is on
 */
export function fitRelease(bytes: EgBytes, rateScale: number, settled: number, levelsAt: (seconds: readonly number[], keyOff: number) => ArrayLike<number>, othersEnd: number | null = null): { bytes: EgBytes; rmsDb: number } | null {
  const wanted = [...new Set([...KEY_OFFS, settled])].flatMap((keyOff) => {
    const [at, ...after] = Array.from(levelsAt([keyOff - 0.002, ...AFTER.map((second) => keyOff + second)], keyOff));
    if (at! < -HEARD_DB) return [];
    const floor = at! - FALL_DB;
    return [{ keyOff, floor, after: after.map((db) => Math.max(db, floor)) }];
  });
  if (wanted.length === 0) return null;
  const errorOf = (time: number): number => {
    const [t1, t2, t3] = bytes.egTimes;
    const registers = egRegistersOf({ ...bytes, egTimes: [t1, t2, t3, time] }, rateScale);
    let sum = 0;
    for (const { keyOff, floor, after } of wanted) {
      const segments = egSegments(registers, Math.round(keyOff * HW_RATE));
      const ours = egLevels(segments, AFTER.map((second) => Math.round((keyOff + second) * HW_RATE)));
      const over = othersEnd === null ? Infinity : Math.max(othersEnd, egEndOf(segments) / HW_RATE - keyOff);
      after.forEach((db, k) => (sum += (db - (AFTER[k]! > over ? floor : Math.max(ours[k]!, floor))) ** 2));
    }
    return Math.sqrt(sum / (wanted.length * AFTER.length));
  };
  let best = bytes.egTimes[3];
  let least = errorOf(best);
  for (let time = 0; time <= 99; time++) {
    // Two or three times share a rate.
    if (time > 0 && egRate(time) === egRate(time - 1)) continue;
    const error = errorOf(time);
    if (error < least - 1e-9) (least = error), (best = time);
  }
  const [t1, t2, t3] = bytes.egTimes;
  return { bytes: { ...bytes, egTimes: [t1, t2, t3, best] }, rmsDb: least };
}
