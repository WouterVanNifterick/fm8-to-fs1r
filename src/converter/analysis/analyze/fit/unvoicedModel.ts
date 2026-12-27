// FM8 to FS1R, by Wouter van Nifterick
/**
 * What an FS1R unvoiced operator puts into the spectrum, per setting and centre.
 *
 * The operator is a clamped random walk times a sine at the centre, then a two-sample mean. The walk is non-linear, so its spectrum has no closed
 * form; it is measured instead, once per (bandwidth, skirt, resonance), by running the kernel itself at
 * the hardware's 48 kHz and taking Welch's estimate of the walk's density. That follows whatever
 * leaves in the kernel, and it never copies a table.
 *
 * The centre then enters by arithmetic alone. A stationary process `a(t)` times `sin(2 pi fc t)` has
 * the one-sided density `[D(|f - fc|) + D(f + fc)] / 4`, with `D` the one-sided density of `a` about its
 * mean, and the mean itself becomes a line of power `mean^2 / 2` at `fc` (the carrier line the
 * resonance's drift raises). The two-sample mean after the product multiplies the density by
 * `cos^2(pi f / fs)`. The kernel's output gain on the walk is kept (it is read off the lane), so that
 * the unvoiced and the voiced templates share one scale; the sine's amplitude is the same for every
 * operator of either bank and is left out. The level byte's law is `levelLaw.ts`.
 *
 * Bandwidth 0 freezes the walk: the operator is then a sine at whatever level the walk stood
 * at, which no byte decides. The model gives it the mean of a frozen walk, which is not a prediction;
 * a fit should not place an operator there.
 */

import { advanceFormantUnvoiced, createFormantUnvoicedState, resetFormantUnvoiced, setFormantUnvoicedShape } from "../../../play/core/osc/formantUnvoiced";
import { cyclesToPhaseAcc } from "../../../play/core/constants";

import { integrateDensity, type BandGrid } from "./grid";
import { psdAt, welchPsd, type Psd } from "./psd";

/** The FS1R machine's rate, where the kernel's tables are defined (`fs1r.h`). */
export const FS1R_RATE_HZ = 48000;

export interface UnvoicedSetting {
  /** Sysex Band Width 0..99. */
  readonly bandwidth: number;
  /** 0..7. */
  readonly skirt: number;
  /** 0..7. */
  readonly resonance: number;
}

export interface UnvoicedBaseband {
  readonly setting: UnvoicedSetting;
  /** Welch density of the walk about its mean, at 48 kHz, through the kernel's output gain. */
  readonly psd: Psd;
  /** The walk's mean through the gain: the carrier line's amplitude. */
  readonly mean: number;
  /** The walk's variance through the gain: the noise band's total power. */
  readonly variance: number;
  /** The kernel's output gain on the walk, as the lane holds it. */
  readonly gain: number;
}

/** Samples the walk runs before the estimate starts; the walk settles within milliseconds. */
const WARMUP_SAMPLES = 24000;
/** 2^18 samples, 5.5 s: about 125 Welch segments of 4096, a third of a decibel per bin. */
const ESTIMATE_SAMPLES = 1 << 18;
const WELCH_SEGMENT = 4096;
/** One seed for every setting, so a template is the same from one run to the next. */
const SEED = 0x5eed;

function settingKey(s: UnvoicedSetting): string {
  return `${s.bandwidth | 0}:${s.skirt | 0}:${s.resonance | 0}`;
}

const basebands = new Map<string, UnvoicedBaseband>();

/**
 * The walk's density for one setting, measured on the kernel and cached.
 *
 * The carrier is run too, at an arbitrary rate, because the kernel advances both in one call; only the
 * walk is read.
 */
export function unvoicedBaseband(setting: UnvoicedSetting): UnvoicedBaseband {
  const key = settingKey(setting);
  const cached = basebands.get(key);
  if (cached) return cached;

  const state = createFormantUnvoicedState(1);
  resetFormantUnvoiced(state, 0, 0, SEED);
  setFormantUnvoicedShape(state, 0, setting.bandwidth, setting.skirt, setting.resonance, FS1R_RATE_HZ);
  const inc = cyclesToPhaseAcc(1000 / FS1R_RATE_HZ);
  const gain = state.gain[0]!;
  for (let i = 0; i < WARMUP_SAMPLES; i++) advanceFormantUnvoiced(state, 0, inc);
  const walk = new Float64Array(ESTIMATE_SAMPLES);
  let sum = 0;
  for (let i = 0; i < ESTIMATE_SAMPLES; i++) {
    advanceFormantUnvoiced(state, 0, inc);
    const a = state.walk[0]! * gain;
    walk[i] = a;
    sum += a;
  }
  const mean = sum / ESTIMATE_SAMPLES;
  let variance = 0;
  for (let i = 0; i < ESTIMATE_SAMPLES; i++) {
    walk[i] -= mean;
    variance += walk[i]! * walk[i]!;
  }
  variance /= ESTIMATE_SAMPLES;
  const psd = welchPsd(walk, FS1R_RATE_HZ, WELCH_SEGMENT);
  const out: UnvoicedBaseband = { setting: { ...setting }, psd, mean, variance, gain };
  basebands.set(key, out);
  return out;
}

/** The two-sample mean's magnitude response, `cos^2(pi f / fs)`, at the hardware rate. */
export function meanFilterPower(hz: number): number {
  const c = Math.cos((Math.PI * hz) / FS1R_RATE_HZ);
  return c * c;
}

/** One-sided density of the operator's noise at `hz`, for a centre `fcHz`, without the carrier line. */
export function unvoicedNoiseDensity(baseband: UnvoicedBaseband, fcHz: number, hz: number): number {
  const d = psdAt(baseband.psd, hz - fcHz) + psdAt(baseband.psd, hz + fcHz);
  return 0.25 * d * meanFilterPower(hz);
}

/** The carrier line's power at the centre: the walk's mean on the sine, through the mean filter. */
export function unvoicedLinePower(baseband: UnvoicedBaseband, fcHz: number): number {
  return 0.5 * baseband.mean * baseband.mean * meanFilterPower(fcHz);
}

const templates = new WeakMap<BandGrid, Map<string, Float64Array>>();

/**
 * Band powers of one operator at centre `fcHz` on `grid`, cached per grid, setting and centre.
 *
 * The centre is keyed to a thousandth of a Hz, so a fit that walks a candidate ladder pays for each
 * rung once.
 */
export function unvoicedTemplate(setting: UnvoicedSetting, fcHz: number, grid: BandGrid): Float64Array {
  let perGrid = templates.get(grid);
  if (!perGrid) {
    perGrid = new Map();
    templates.set(grid, perGrid);
  }
  const key = `${settingKey(setting)}@${fcHz.toFixed(3)}`;
  const cached = perGrid.get(key);
  if (cached) return cached;
  const baseband = unvoicedBaseband(setting);
  const out = integrateDensity((hz) => unvoicedNoiseDensity(baseband, fcHz, hz), grid);
  const line = unvoicedLinePower(baseband, fcHz);
  if (line > 0) {
    const edges = grid.edgesHz;
    for (let b = 0; b < grid.count; b++) {
      if (fcHz >= edges[b]! && fcHz < edges[b + 1]!) {
        out[b] += line;
        break;
      }
    }
  }
  perGrid.set(key, out);
  return out;
}
