// FM8 to FS1R, by Wouter van Nifterick
/**
 * LFO1 on the level: what its Amp Mod Depth and an operator's Amp Mod Sens take off the operator, in dB.
 *
 * The law is the code's (`refreshRegs`; `amAtt`,
). The depth goes through the firmware's 0 to 255 scale, times the fade; that
 * times how far the LFO is from its top is a number of 0 to 255 that a table makes steps of a level, 0.376 dB each,
 * 127 at the most; the operator takes a share of them by its sensitivity. The table is bent: at half of its way the
 * LFO takes off about a third of what it does at its bottom. At the LFO's top the level is as set, and it is as set
 * until the LFO's delay is over.
 */

import { FS1R_EGBIAS } from "../../fs1r/data/egTables.generated";

import { LEVEL_REGISTER_DB } from "./level";

/** The share of the steps an operator takes for its Amp Mod Sens 0 to 7 (`AMS_W`). */
export const AMP_MOD_SHARE: readonly number[] = [0, 1 / 8, 2 / 8, 4 / 8, 5 / 8, 6 / 8, 7 / 8, 1];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A byte 0 to 99 on the firmware's 0 to 255 scale (`eb86`). */
const eb86 = (v: number): number => Math.min(255, (((v & 0xff) << 1) * 0xa5) >> 7);

/**
 * dB LFO1 takes off an operator.
 * @param value the LFO's, -128 to 127 (`lfo1Value`)
 * @param depth Amp Mod Depth, 0 to 99
 * @param sens the operator's Amp Mod Sens, 0 to 7
 * @param fade how far the LFO is in, 0 to 255
 * @param added what a controller adds to the depth, on the firmware's scale
 */
export function lfo1LevelDb(value: number, depth: number, sens: number, fade = 255, added = 0): number {
  const byte = clamp(eb86(clamp(Math.round(depth), 0, 99)) + added, 0, 255);
  const steps = Math.min(127, FS1R_EGBIAS[(((byte * clamp(fade + added, 0, 255)) >> 8) * ((127 - value) & 0xff)) >> 8]!);
  return steps * LEVEL_REGISTER_DB * AMP_MOD_SHARE[clamp(Math.round(sens), 0, 7)]!;
}
