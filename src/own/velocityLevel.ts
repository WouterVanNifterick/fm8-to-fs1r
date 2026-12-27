// FM8 to FS1R, by Wouter van Nifterick
/** What a velocity takes off an unvoiced operator, as the FS1R's firmware has it. */

import { FSEQ_SPEED_LUT } from "../fseq/fseqSpeedLut";

/** The firmware reads one table for both: a sequence's speed and a level by velocity. */
const BY_VELOCITY = FSEQ_SPEED_LUT;

/** Steps of attenuation for a stored velocity sensitivity (0 to 14, 7 none) at a velocity. */
export function unvoicedLevelVelTerm(sensitivity: number, velocity: number): number {
  const byte = sensitivity & 0xff;
  const struck = Math.max(0, Math.min(127, velocity | 0));
  const louder = (byte & 8) !== 0;
  const depth = louder ? (byte & 7) + 1 : ~byte & 7;
  const term = ((depth << 5) * BY_VELOCITY[louder ? struck : 127 - struck]! & 0xffff) >> 8;
  return Math.min(255, (~((depth << 1) | 0xf0) & 0xff) + term);
}
