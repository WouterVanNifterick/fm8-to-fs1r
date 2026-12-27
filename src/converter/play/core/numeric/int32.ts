// FM8 to FS1R, by Wouter van Nifterick
/**
 * Variable shifts with AVX2 semantics.
 *
 * `VPSRAVD` and `VPSLLVD` take the shift count from a register, treat it as unsigned, and saturate: a count
 * above 31 fills with the sign bit for a right shift and zeroes for a left shift. JavaScript's `>>` and `<<`
 * instead mask the count to five bits, so `x >> 32` is `x` rather than `0`.
 *
 * That difference is not theoretical here. The phase generator computes its shift count as
 * `31 - (pitch >> 11)`, and pitch is only clamped from above, so a negative pitch produces a count well past
 * 31. Reproducing the saturation is the difference between a frozen phase and a running one.
 *
 * Use these wherever the original takes its count from a register. Shifts by a literal in the disassembly
 * are `VPSRAD`/`VPSLLD` with an immediate below 32, where plain `>>` and `<<` are already exact.
 */

/** `value | 0` clamped to `[lo, hi]`: the shape of every UI and table-index clamp in the ports. */
export function clampInt(value: number, lo: number, hi: number): number {
  const n = value | 0;
  return n < lo ? lo : n > hi ? hi : n;
}

/** `VPSRAVD`: arithmetic right shift, saturating the count at 31. */
export function sar(value: number, count: number): number {
  return count >>> 0 > 31 ? value >> 31 : value >> count;
}

/** `VPSLLVD`: left shift, zeroing when the count exceeds 31. */
export function shl(value: number, count: number): number {
  return count >>> 0 > 31 ? 0 : (value << count) | 0;
}
