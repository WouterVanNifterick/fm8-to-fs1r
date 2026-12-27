// FM8 to FS1R, by Wouter van Nifterick
/** The log-domain tables of the FS1R operator model, computed from the laws they follow. */

import { ATTEN_CLAMP, MANTISSA_MASK, PAGE_LEN, SIGN_THRESHOLD } from "../constants";

/** A 1024th of an octave down a step. */
export const EXP_TABLE = Int32Array.from({ length: MANTISSA_MASK + 1 }, (_, i) => 8 * Math.floor(4096 * 2 ** (-(i + 1) / 1024)));

/** The attenuation of a sine squared over half a turn: a grain's window at skirt 0. */
const window0 = Int32Array.from({ length: PAGE_LEN }, (_, p) => Math.min(ATTEN_CLAMP, Math.floor(-2048 * Math.log2(Math.sin((Math.PI * (p + 0.5)) / PAGE_LEN)))));
/** The last point on the way up; a step of the skirt doubles the attenuation up to here. */
const RISES_TO = window0.lastIndexOf(0);

/** The eight windows by skirt, one after the other. */
export const WINDOW_TABLE = Int32Array.from({ length: 8 * PAGE_LEN }, (_, i) => {
  const [skirt, p] = [Math.floor(i / PAGE_LEN), i % PAGE_LEN];
  return Math.min(ATTEN_CLAMP, p <= RISES_TO ? window0[p]! << skirt : window0[p]!);
});

/** A sine as attenuation in 1024ths of an octave, the sign in bit 16, and a page of none after it. */
export const LOGSIN_LOOKUP = Int32Array.from({ length: 2 * PAGE_LEN }, (_, p) => {
  if (p >= PAGE_LEN) return 0;
  const sine = Math.sin((2 * Math.PI * (p + 0.5)) / PAGE_LEN);
  return Math.floor(-1024 * Math.log2(Math.abs(sine))) + (sine < 0 ? SIGN_THRESHOLD + 1 : 0);
});
