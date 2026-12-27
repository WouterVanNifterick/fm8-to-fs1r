// FM8 to FS1R, by Wouter van Nifterick
/**
 * A part's pan and its volume: what each byte leaves, in dB, as the engine has it (`Machine::refreshPan`,
; `balanceLevels`).
 */

import { FS1R_PANL, FS1R_PANR, FS1R_VNBAL } from "../../fs1r/data/egTables.generated";

import { LEVEL_REGISTER_DB } from "./level";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The dB a pan byte 1 to 127 takes off each side, 64 the middle. */
export function panSideDb(pan: number): { left: number; right: number } {
  const at = clamp(Math.round(pan), 0, 127);
  return { left: -LEVEL_REGISTER_DB * FS1R_PANL[at]!, right: -LEVEL_REGISTER_DB * FS1R_PANR[at]! };
}

/** The dB a part's Volume byte 0 to 127 takes off its voiced operators at full expression and the middle balance. */
export function partVolumeDb(volume: number): number {
  const at = (byte: number): number => FS1R_VNBAL[clamp((((clamp(Math.round(byte), 0, 127) + 1) * 254) >> 8) + 1, 0, 127)]!;
  return -LEVEL_REGISTER_DB * (at(volume) - at(127));
}
