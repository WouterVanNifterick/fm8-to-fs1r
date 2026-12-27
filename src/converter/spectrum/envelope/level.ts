// FM8 to FS1R, by Wouter van Nifterick
/**
 * An operator's Output Level in dB, and back.
 *
 * The firmware turns the byte into a level register through its level table, two register steps a table step
 * (`setupOps`), and a register step is 0.376287 dB
 * (`LEVEL_DB`; measured on the engine). The table is one step
 * a byte from 99 down to 20 and coarser under it. Key scaling, velocity and the controllers add to the same
 * register and are not in here.
 */

import { FS1R_LEVTAB } from "../../fs1r/data/egTables.generated";

/** dB a level register step. */
export const LEVEL_REGISTER_DB = 0.376287;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** dB an Output Level 0 to 99 is under Output Level 99: 0 at 99, 0.7526 a step down to 20. */
export const outputLevelDb = (level: number): number => 0 - 2 * LEVEL_REGISTER_DB * FS1R_LEVTAB[clamp(Math.round(level), 0, 99)]!;

/** The Output Level nearest `db` under Output Level 99. */
export function outputLevelFor(db: number): number {
  let best = 99;
  for (let level = 0; level <= 99; level++) if (Math.abs(outputLevelDb(level) - db) < Math.abs(outputLevelDb(best) - db)) best = level;
  return best;
}
