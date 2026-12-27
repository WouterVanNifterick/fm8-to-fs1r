// FM8 to FS1R, by Wouter van Nifterick
/**
 * EG Bias: how far a control set on destination 35 holds an operator down, in dB, by its Depth, the controller and the
 * operator's EG Bias Sens.
 *
 * The law is the code's (`ctrlEgBias` and `refreshBias`). The set makes
 * a number of 255 at the controller's rest at the most and near 0 at its top; a table bends it into steps of a level
 * and the operator takes eighths of them by its sensitivity. With a sensitivity over 0 the operator is down at rest
 * and opens as the controller goes up; with one under 0 it is as set at rest and goes down, which holds only where
 * the number is 255 at rest, at a Depth of 32 or more. With no set on 35 an operator with a sensitivity under 0 is
 * shut.
 */

import { FS1R_EGBIAS } from "../../fs1r/data/egTables.generated";

import { LEVEL_REGISTER_DB } from "./level";

/** What a Depth of 0 to 31 leaves of the number at the controller's rest. */
const depthTerm = (depth: number): number => (depth === 0 ? 127 : depth >= 31 ? 0 : 123 - 4 * depth);

const plusOne = (v: number): number => v + (v > 0 ? 1 : 0);

/** The number an EG Bias set makes at a Depth of 0 to 63 and its sources' sum 0 to 127. */
export function egBiasAt(depth: number, sum: number): number {
  const moved = Math.min(127, (plusOne(sum) * plusOne(depth) * 2) >> 6);
  const r = (moved + depthTerm(depth)) * 2;
  return r > 0xfd ? 0 : 255 - r;
}

/** dB an operator with EG Bias Sens -7 to 7 is down at such a number. */
export function egBiasDb(sens: number, bias: number): number {
  if (sens === 0) return 0;
  return LEVEL_REGISTER_DB * Math.min(255, (Math.abs(sens) * FS1R_EGBIAS[sens < 0 ? 255 - bias : bias]!) >> 3);
}
