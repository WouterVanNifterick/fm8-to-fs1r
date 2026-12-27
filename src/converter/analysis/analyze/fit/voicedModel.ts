// FM8 to FS1R, by Wouter van Nifterick
/**
 * What an FS1R voiced formant operator (spectral form Frmt) puts into the spectrum.
 *
 * The operator is a grain train: at every wrap of the grain-rate accumulator a grain starts, a sine
 * at the formant centre under one traversal of window page `skirt`, and up to four grains overlap
 *. The page is traversed in `T = min(1 / windowHz(bw), 2 / fw)` seconds: the window's width
 * in Hz follows the Band Width byte and the window never runs longer than two periods of the grain
 * rate `fw` (`refreshCtl`, `fs1r.h` `formantWindowHz`,
 * `FRMT_WL_MAX`). Every grain's sine starts in phase with its trigger, so
 * the train is periodic at `fw` and its spectrum is lines at the harmonics of `fw`, each with the power
 * of the grain's transform there: `|W(k fw - fc)|^2 + |W(k fw + fc)|^2`, `W` the window's transform
 * for a window `T` long. A window `T` long at rate `fw` has `fw T` periods under it, which is the
 * line's amplitude relative to one grain per period, so the power carries `(fw T)^2`.
 *
 * The page's shape is read from the table itself: amplitude `2^(-w / 1024)` at each of the 4096
 * entries (page 0 is `sin^2`; family 0 page `k` raises the rising half to `sin^(2 * 2^k)`,
). The sine's amplitude is the same as the unvoiced operator's, and the level byte's law the
 * same (`levelLaw.ts`), so the two banks' templates share one scale.
 *
 * Open: whether the operator's Transpose moves the grain rate (as the engine has it) or the
 * centre; the model follows the engine.
 */

import { PAGE_LEN } from "../../../play/core/constants";
import { WINDOW_TABLE } from "../../../play/core/osc/tables";

import { fftRadix2, rfftMag } from "../fft";
import { lineKernelAt, type LineKernel } from "./analysisKernel";
import type { BandGrid } from "./grid";

/** `cal::FRMT_WIN_HZ0`, `cal::FRMT_WL_MAX` (`fs1r.h`). */
export const FRMT_WIN_HZ0 = 2.927;
export const FRMT_WL_MAX = 2;

/**
 * The window's rate in Hz for a Band Width byte, `fs1r.h` `formantWindowHz`: a linear mantissa,
 * `FRMT_WIN_HZ0 * (8 + (bw & 7)) / 8 * 2^(bw >> 3)`, measured on the unit. Between whole
 * bytes it runs on the same straight line within the octave, so a search over a fractional Band Width
 * sees a continuous law that lands on the engine's at every byte.
 */
export function windowHz(bandwidth: number): number {
  const b = Math.max(0, Math.min(99, bandwidth));
  const octave = Math.floor(b / 8);
  return FRMT_WIN_HZ0 * (1 + (b - 8 * octave) / 8) * 2 ** octave;
}

/** How long one grain lasts, in seconds, for a Band Width byte at a grain rate. */
export function grainSeconds(bandwidth: number, grainRateHz: number): number {
  const byWidth = 1 / windowHz(bandwidth);
  return grainRateHz > 0 ? Math.min(byWidth, FRMT_WL_MAX / grainRateHz) : byWidth;
}

export interface WindowSpectrum {
  /** `|W(u)|^2` at `u = i * uStep` cycles over the window's length, `W(0)` the window's mean. */
  readonly power: Float64Array;
  readonly uStep: number;
}

/** Zero-padding of the 4096-entry page: 16 points per cycle of `u`. */
const PAD = 16;

const spectra = new Map<number, WindowSpectrum>();

/** The transform of window page `skirt` (family 0), once per skirt. */
export function windowSpectrum(skirt: number): WindowSpectrum {
  const page = Math.max(0, Math.min(7, skirt | 0));
  const cached = spectra.get(page);
  if (cached) return cached;
  const n = PAGE_LEN * PAD;
  const buffer = new Float64Array(n);
  for (let p = 0; p < PAGE_LEN; p++) {
    const w = WINDOW_TABLE[page * PAGE_LEN + p]!;
    buffer[p] = Math.pow(2, -w / 1024);
  }
  const mag = rfftMag(buffer);
  const power = new Float64Array(mag.length);
  for (let i = 0; i < mag.length; i++) {
    const a = mag[i]! / PAGE_LEN;
    power[i] = a * a;
  }
  const out: WindowSpectrum = { power, uStep: 1 / PAD };
  spectra.set(page, out);
  return out;
}

/** `|W(u)|^2` at any `u`, linear between the points, zero past the last. */
export function windowPower(ws: WindowSpectrum, u: number): number {
  const x = Math.abs(u) / ws.uStep;
  const i = Math.floor(x);
  if (i >= ws.power.length - 1) return 0;
  const f = x - i;
  return ws.power[i]! * (1 - f) + ws.power[i + 1]! * f;
}

/** `Ŵ(u)` as re and im at `u = i * uStep`, `u` in cycles over the window's length, the window's mean at 0. */
export interface WindowTransform {
  readonly re: Float64Array;
  readonly im: Float64Array;
  readonly uStep: number;
}

const transforms = new Map<number, WindowTransform>();

/**
 * The complex transform of window page `skirt`, once per skirt. The phase is what two operators on one
 * comb need: they fire their grains together and restart their carriers with each grain
 * (`formantVoiced.ts`), so where their lines meet they add as amplitudes, not as powers.
 */
export function windowTransform(skirt: number): WindowTransform {
  const page = Math.max(0, Math.min(7, skirt | 0));
  const cached = transforms.get(page);
  if (cached) return cached;
  const n = PAGE_LEN * PAD;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let p = 0; p < PAGE_LEN; p++) re[p] = Math.pow(2, -WINDOW_TABLE[page * PAGE_LEN + p]! / 1024) / PAGE_LEN;
  fftRadix2(re, im, -1);
  const half = n / 2 + 1;
  const out: WindowTransform = { re: re.slice(0, half), im: im.slice(0, half), uStep: 1 / PAD };
  transforms.set(page, out);
  return out;
}

/** `Ŵ(u)` at any `u`, linear between the points; a real window's transform at `-u` is the conjugate. */
export function windowAt(wt: WindowTransform, u: number): [number, number] {
  const x = Math.abs(u) / wt.uStep;
  const i = Math.floor(x);
  if (i >= wt.re.length - 1) return [0, 0];
  const f = x - i;
  const re = wt.re[i]! * (1 - f) + wt.re[i + 1]! * f;
  const im = wt.im[i]! * (1 - f) + wt.im[i + 1]! * f;
  return [re, u < 0 ? -im : im];
}

export interface VoicedAmps {
  readonly hz: Float64Array;
  /** The line's complex amplitude, scaled so that `re^2 + im^2` is the line's power in `voicedLines`' terms. */
  readonly re: Float64Array;
  readonly im: Float64Array;
}

/**
 * `voicedLines` with each line's phase: `c_k = fw T (Ŵ((k fw - fc) T) - Ŵ((k fw + fc) T)) / 2i`, scaled
 * by the square root of two so that a line's power is `|c|^2`. The cross term between the two images
 * is kept here; `voicedLines` leaves it out, which matters only for a centre near zero.
 */
export function voicedAmps(
  setting: VoicedSetting,
  fcHz: number,
  grainRateHz: number,
  maxHz: number,
  /** The channel's two-sample mean on the voiced sum; false reads the operator's kernel alone. */
  outputMean = true,
): VoicedAmps {
  if (!(grainRateHz > 0)) return { hz: new Float64Array(0), re: new Float64Array(0), im: new Float64Array(0) };
  const wt = windowTransform(setting.skirt);
  const T = grainSeconds(setting.bandwidth, grainRateHz);
  const scale = (grainRateHz * T) / Math.SQRT2;
  const count = Math.max(0, Math.floor(maxHz / grainRateHz));
  const hz = new Float64Array(count);
  const re = new Float64Array(count);
  const im = new Float64Array(count);
  for (let k = 1; k <= count; k++) {
    const f = k * grainRateHz;
    const [ar, ai] = windowAt(wt, (f - fcHz) * T);
    const [br, bi] = windowAt(wt, (f + fcHz) * T);
    // (a - b) / 2i = (im(a - b) - i re(a - b)) / 2, times 2 for the one-sided line: (im, -re) of a - b.
    // The mean's phase is the same for every operator on the line, so only its size is kept.
    const mean = outputMean ? Math.abs(Math.cos((Math.PI * f) / OUTPUT_MEAN_RATE_HZ)) : 1;
    hz[k - 1] = f;
    re[k - 1] = mean * scale * (ai - bi);
    im[k - 1] = -mean * scale * (ar - br);
  }
  return { hz, re, im };
}

/**
 * The FS1R channel takes a two-sample mean of its voiced sum at its DAC clock, `cos(pi f / 48000)` in
 * amplitude, 2.0 dB down at 10 kHz and 4.3 at 14 (measured on the unit; the engine takes it at
 * the same 48 kHz, where its FS1R machine renders in every build, `Fs1rMachine`). The noise carries its own mean already, in its density.
 */
export const OUTPUT_MEAN_RATE_HZ = 48000;

export interface VoicedSetting {
  /** 0..7. */
  readonly skirt: number;
  /** 0..99, the voice's Band Width. */
  readonly bandwidth: number;
}

export interface VoicedLines {
  /** `k * grainRateHz` for `k = 1..`, up to `maxHz`. */
  readonly hz: Float64Array;
  readonly power: Float64Array;
}

/**
 * The operator's lines for a centre `fcHz` at a grain rate `grainRateHz`.
 *
 * A train of grains `g(t) = w(t) sin(2 pi fc t)` every `1 / fw` seconds has the Fourier coefficients
 * `c_k = fw G(k fw)` with `G(v) = (W(v - fc) - W(v + fc)) / 2i`, and a real line's power is `2 |c_k|^2`,
 * so with `W(v) = T Ŵ(v T)` the line at `k fw` carries `(fw T)^2 / 2 (|Ŵ((k fw - fc) T)|^2 + |Ŵ((k fw + fc) T)|^2)`:
 * the same footing as the noise density, which is the one-sided density of a unit sine times the walk.
 */
export function voicedLines(setting: VoicedSetting, fcHz: number, grainRateHz: number, maxHz: number, outputMean = true): VoicedLines {
  // Each line's power from its complex amplitude: the two images of the window's transform, at the
  // difference and at the sum, interfere where they meet. A sum of their powers left that out, which
  // is right for a centre well above the window's bandwidth and wrong near zero: at C5 the fit took a
  // formant at 126 Hz for the first harmonic on the strength of it, and the engine played it 6 to 8 dB
  // per band away from what the fit expected.
  const amps = voicedAmps(setting, fcHz, grainRateHz, maxHz, outputMean);
  const power = new Float64Array(amps.hz.length);
  for (let i = 0; i < power.length; i++) power[i] = amps.re[i]! * amps.re[i]! + amps.im[i]! * amps.im[i]!;
  return { hz: amps.hz, power };
}

/** The band that holds `hz`, or -1 outside the grid. */
export function bandOf(grid: BandGrid, hz: number): number {
  const edges = grid.edgesHz;
  if (hz < edges[0]! || hz >= edges[grid.count]!) return -1;
  let lo = 0;
  let hi = grid.count;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (edges[mid]! <= hz) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Add one line's power to the bands, spread over the bins the analysis window puts it on; each bin
 * is a constant density over its span, as `bandPowers` reads the sample's bins.
 */
export function addLine(out: Float64Array, grid: BandGrid, hz: number, power: number, kernel: LineKernel | null): void {
  if (!kernel) {
    const b = bandOf(grid, hz);
    if (b >= 0) out[b] += power;
    return;
  }
  const df = kernel.binHz;
  const centre = hz / df;
  const edges = grid.edgesHz;
  for (let k = Math.ceil(centre - kernel.halfBins); k <= Math.floor(centre + kernel.halfBins); k++) {
    if (k < 0) continue;
    const share = lineKernelAt(kernel, k - centre);
    if (!(share > 0)) continue;
    const lo = (k - 0.5) * df;
    const hi = (k + 0.5) * df;
    let b = bandOf(grid, Math.max(lo, edges[0]!));
    if (b < 0) continue;
    for (; b < grid.count && edges[b]! < hi; b++) {
      const overlap = Math.min(hi, edges[b + 1]!) - Math.max(lo, edges[b]!);
      if (overlap > 0) out[b] += (power * share * overlap) / df;
    }
  }
}

/** Band powers of one operator's lines on `grid`, through the analysis window when a kernel is given. */
export function voicedTemplate(
  setting: VoicedSetting,
  fcHz: number,
  grainRateHz: number,
  grid: BandGrid,
  kernel: LineKernel | null = null,
): Float64Array {
  const out = new Float64Array(grid.count);
  const lines = voicedLines(setting, fcHz, grainRateHz, grid.edgesHz[grid.count]!);
  for (let i = 0; i < lines.hz.length; i++) addLine(out, grid, lines.hz[i]!, lines.power[i]!, kernel);
  return out;
}
