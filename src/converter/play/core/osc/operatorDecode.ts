// FM8 to FS1R, by Wouter van Nifterick
/**
 * Shared logsin + window + envelope decode for one operator sample.
 *
 * SoftFMX path: GHIDRA:0x1807ffe10.
 * Formant overlay uses the same tail. It must not subtract from the summed attenuation:
 * atten 0 is already the table floor, and flooring a -1024 bias there rails every sample within
 * 6 dB of a full-scale sine, which is a clipped carrier with the window only on the skirts.
 */

import { ATTEN_CLAMP, ATTEN_EXP_SHIFT, MANTISSA_MASK, SIGN_THRESHOLD } from "../constants";
import { sar } from "../numeric/int32";
import { EXP_TABLE, LOGSIN_LOOKUP, WINDOW_TABLE } from "./tables";

/**
 * Look up logsin and window, sum with the envelope in the log domain, decode through EXP_TABLE.
 */
export function decodeOperatorSample(idxA: number, idxB: number, envelope: number): number {
  const a = LOGSIN_LOOKUP[idxA]!;
  const b = WINDOW_TABLE[idxB]!;
  return decodeLogsin(a, (a & 0xffff) + b, envelope);
}

/**
 * Logsin plus envelope, without a window lookup.
 *
 * The unvoiced carrier uses the zero window page, so the window term is 0.
 */
export function decodeSineSample(idxA: number, envelope: number): number {
  const a = LOGSIN_LOOKUP[idxA]!;
  return decodeLogsin(a, a & 0xffff, envelope);
}

/** A log-sine word, its magnitude with the window's added, under the envelope's attenuation. */
export function decodeLogsin(a: number, mag: number, envelope: number): number {
  const sign = a > SIGN_THRESHOLD ? -1 : 0;
  let atten = Math.min(mag | 0, ATTEN_CLAMP);
  atten = Math.min((atten + envelope) | 0, ATTEN_CLAMP);
  const v0 = sar(EXP_TABLE[atten & MANTISSA_MASK]!, atten >> ATTEN_EXP_SHIFT);
  return ((v0 ^ sign) - sign) | 0;
}
