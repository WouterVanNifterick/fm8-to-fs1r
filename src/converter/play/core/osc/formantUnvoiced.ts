// FM8 to FS1R, by Wouter van Nifterick
/**
 * FS1R unvoiced operator: the noise formant as the unit makes it.
 *
 * NOT SoftFMX. The S-YXG100 SG's unvoiced formant (the Yamaha patents' "correlative noise") on the kernel's
 * carrier: white noise from the lane's LCG, one one-pole whose coefficient is the skirt's, a drift from the
 * resonance added to the drive, a random walk stepped by the bandwidth register's width and clamped to
 * [-1, 1], that walk's value times the centre sine, then the two-sample mean the FS1R's output has. The
 * tables are the unit's (data/fs1rNoise.generated.ts, tools/fs1r/hw/gen_noise_tables.py). Sysex bandwidth maps
 * through `eb70`. The caller applies the amplitude envelope after the mean. Nothing here resets at key-on:
 * a lane is seeded once and its generator, walk and carrier run on across notes.
 */

import { ATTEN_CLAMP, ATTEN_EXP_SHIFT, MANTISSA_MASK, cyclesToPhaseAcc, PAGE_LEN, PHASE_ACC_MASK, PHASE_FRAC_BITS, PHASE_MASK } from "../constants";
import { FS1R_NOISE_COEF_BY_SKIRT, FS1R_NOISE_DRIFT_BY_RES, FS1R_NOISE_GAIN, FS1R_NOISE_WIDTH_BY_REGISTER } from "../data/fs1rNoise.generated";
import { clampInt, sar } from "../numeric/int32";
import { EXP_TABLE } from "./tables";
import { decodeSineSample } from "./operatorDecode";

/** The LCG word as a signed 32-bit value on [-1, 1). */
const UNIFORM_SCALE = 1 / 2147483648;
/** The tables are the unit's at its 48 kHz; the kernel's rate. */
const HW_RATE = 48000;
const KERNEL_RATE = 44100;

/** `(byte << 1) * 0xA5 >> 8`: the bandwidth byte onto the register. */
export function eb70(byte: number): number {
  return ((((byte & 0xff) << 1) * 0xa5) >> 8) | 0;
}

/** Per-lane noise formant. Indexed `operator * lanes + lane`. */
export interface FormantUnvoicedState {
  rngState: Uint32Array;
  /** Carrier phase, 23-bit accumulator units. */
  formantAcc: Int32Array;
  /** The drive's one-pole: its last value. */
  lp0: Float64Array;
  /** The drive's one-pole: the value before, which the walk reads (the SG reads the slot before the shift). */
  lp1: Float64Array;
  /** Previous ring-mod product, before the two-sample mean. */
  uPrev: Float64Array;
  /** The walk's value, in [-1, 1]. */
  walk: Float64Array;
  /** The drive's one-pole coefficient, the skirt's. */
  coef: Float64Array;
  /** The walk's step, the bandwidth register's; 0 freezes the walk. */
  width: Float64Array;
  /** The drift added to the drive, the resonance's. */
  drift: Float64Array;
  /** The output gain, one constant. */
  gain: Float64Array;
}

export function createFormantUnvoicedState(count: number): FormantUnvoicedState {
  return {
    rngState: new Uint32Array(count),
    formantAcc: new Int32Array(count),
    lp0: new Float64Array(count),
    lp1: new Float64Array(count),
    uPrev: new Float64Array(count),
    walk: new Float64Array(count),
    coef: new Float64Array(count),
    width: new Float64Array(count),
    drift: new Float64Array(count),
    gain: new Float64Array(count),
  };
}

/**
 * Bandwidth 0..99, Skirt 0..7, Resonance 0..7 for one lane, at `rate` samples per second (the kernel's
 * 44.1 kHz by default): the drive's pole matched and the walk's step scaled to keep its diffusion per second,
 * as the C++ kinds do.
 */
export function setFormantUnvoicedShape(
  state: FormantUnvoicedState,
  index: number,
  bandwidth: number,
  skirt: number,
  resonance = 0,
  rate = KERNEL_RATE,
): void {
  const bw = clampInt(bandwidth, 0, 99);
  const sk = clampInt(skirt, 0, 7);
  const res = clampInt(resonance, 0, 7);
  const reg = clampInt(eb70(bw), 0, 127);
  const ratio = HW_RATE / rate;
  const coef = FS1R_NOISE_COEF_BY_SKIRT[sk]!;
  state.coef[index] = ratio === 1 ? coef : 1 - Math.pow(1 - coef, ratio);
  state.width[index] = FS1R_NOISE_WIDTH_BY_REGISTER[reg]! * (ratio === 1 ? 1 : Math.sqrt(ratio));
  state.drift[index] = FS1R_NOISE_DRIFT_BY_RES[res]!;
  state.gain[index] = FS1R_NOISE_GAIN;
}

/**
 * Seed one lane the first time it plays. Seed 0 becomes 1. A lane already seeded is left as it is: the
 * generator, the walk and the carrier run on across notes. `phase` is taken only on that
 * first seeding.
 */
export function resetFormantUnvoiced(
  state: FormantUnvoicedState,
  index: number,
  phase = 0,
  seed = 1,
): void {
  if (state.rngState[index] !== 0) return;
  state.rngState[index] = seed >>> 0 || 1;
  state.formantAcc[index] = cyclesToPhaseAcc(phase) & PHASE_ACC_MASK;
  state.lp0[index] = 0;
  state.lp1[index] = 0;
  state.uPrev[index] = 0;
  state.walk[index] = ((Math.imul(seed >>> 0 || 1, 0x9e3779b9) >>> 16) & 0xffff) / 32768 - 1;   // as if from a history
}

/** Seed every lane that has none yet, each with its own seed. */
export function resetAllFormantUnvoiced(
  state: FormantUnvoicedState,
  phase = 0,
  seed = 1,
): void {
  for (let i = 0; i < state.rngState.length; i++) resetFormantUnvoiced(state, i, phase, seed + i);
}

/** 12-bit logsin index after the last advance. */
function unvoicedPhaseIndex(state: FormantUnvoicedState, index: number, pmIndex = 0): number {
  return (((state.formantAcc[index]! >>> PHASE_FRAC_BITS) + pmIndex) | 0) & PHASE_MASK;
}

/**
 * Linear envelope after the two-sample mean.
 *
 * A zero-magnitude logsin plus the attenuation word, through the same `sar` as `operatorDecode`,
 * divided by `EXP_TABLE[0]`.
 */
export function unvoicedEnvelopeGain(attenuation: number): number {
  const atten = Math.min(attenuation | 0, ATTEN_CLAMP);
  return sar(EXP_TABLE[atten & MANTISSA_MASK]!, atten >> ATTEN_EXP_SHIFT) / EXP_TABLE[0]!;
}

/**
 * One sample. Returns the two-sample mean in sine-integer units, before the envelope.
 *
 * `formInc` is accumulator units. The generator, the drive, the walk, the 23-bit phase and `uPrev` all move.
 * Line for line src/engine/kinds/fs1x/operator/unvoiced.cpp `advanceFormantUnvoiced`.
 */
export function advanceFormantUnvoiced(
  state: FormantUnvoicedState,
  index: number,
  formInc: number,
  pmIndex = 0,
  coef = state.coef[index]!,
  width = state.width[index]!,
  drift = state.drift[index]!,
  gain = state.gain[index]!,
): number {
  const next = (Math.imul(state.rngState[index]!, 1664525) + 1013904223) >>> 0;
  state.rngState[index] = next;
  const white = (next | 0) * UNIFORM_SCALE;
  const y1 = state.lp0[index]!;
  const y2 = state.lp1[index]!;
  state.lp1[index] = y1;
  state.lp0[index] = y1 + coef * (white - y1);
  let t = y2 + drift;
  if (t > 1) t = 1;
  let lo = state.walk[index]! - width;
  if (lo < -1) lo = -1;
  let hi = state.walk[index]! + width;
  if (hi > 1) hi = 1;
  const amp = lo + (hi - lo) * (t + 1) * 0.5;
  state.walk[index] = amp;

  state.formantAcc[index] = (state.formantAcc[index]! + formInc) & PHASE_ACC_MASK;
  const sine = decodeSineSample(unvoicedPhaseIndex(state, index, pmIndex), 0);
  const u = amp * gain * sine;
  const mean = 0.5 * (u + state.uPrev[index]!);
  state.uPrev[index] = u;
  return mean;
}

/**
 * One sample for one lane. Carrier rate is cycles per sample. The mean is in sine-integer units.
 * The voice render path applies `unvoicedEnvelopeGain` after this.
 */
export function tickFormantUnvoiced(
  state: FormantUnvoicedState,
  index: number,
  carrierInc: number,
  pm = 0,
): number {
  return advanceFormantUnvoiced(state, index, cyclesToPhaseAcc(carrierInc), Math.round(pm * PAGE_LEN) | 0);
}
