// FM8 to FS1R, by Wouter van Nifterick
/** The word lengths of the FS1R operator model. */

/** The 12-bit phase index into a page of a table. */
export const PHASE_MASK = 0x0fff;
export const PAGE_LEN = 4096;
/** Above this a word of the sine table stands for a negative value. */
export const SIGN_THRESHOLD = 0xffff;
/** Attenuation: 14 bits in 1024ths of an octave, so the low ten are the exponent table's index. */
export const ATTEN_CLAMP = 0x3fff;
export const MANTISSA_MASK = 0x03ff;
export const ATTEN_EXP_SHIFT = 10;
/** The phase accumulator, 23 bits with 11 below the index. */
export const PHASE_ACC_MASK = 0x7fffff;
export const PHASE_FRAC_BITS = 11;

export const cyclesToPhaseAcc = (cycles: number): number => Math.round(cycles * (PHASE_ACC_MASK + 1)) | 0;
