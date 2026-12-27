// FM8 to FS1R, by Wouter van Nifterick
/**
 * The FS1R's voice filter: what its bytes do to a frequency, and where its envelope moves its corner.
 *
 * The laws are the code's. A voice's cutoff is a word, 169 to a semitone (`setCutoff`), the envelope and
 * LFO2 add to it, and the chip makes its coefficients of the word by three squarings (`filter_bank`,
): a resonant two-pole section and two one-poles after it. Here the recurrence is
 * read as a transfer function, which it is while nothing in it saturates.
 *
 * The envelope approaches an aim that is half its swing past its target, so a segment is ln 3 of its time constants whatever it swings
 * (`FEG_SEG_S`): from L4 to L1 in T1, to L2 in T2, then towards L3 without overshoot at T3's rate, and
 * from the key's end towards L4 at T4's. A segment without a swing holds 0.78 s.
 */

import { HW_RATE } from "./eg";

export const FILTER_TYPES = ['LPF24', 'LPF18', 'LPF12', 'HPF', 'BPF', 'BEF'] as const;
export type FilterType = (typeof FILTER_TYPES)[number];

/** The two resonance constants of a byte, as shares: both tables (`RESONANCE_A`, `RESONANCE_B`) are these laws, every entry of them. */
const resonanceA = (r: number): number => Math.floor(0x8000 * (1 - 2 ** (-r / 16))) / 32768;
const resonanceB = (r: number): number => (r <= 16 ? 0 : Math.floor(0x4000 * (1 - 2 ** (-(r - 16) / 8))) / 32768);
const RESONANCE_MOST = 116;

/** The word's places: the corner of cutoff byte 0, a semitone, and the most it may be. */
const WORD_ZERO = 3085;
const WORD_SEMITONE = 169;
const WORD_MOST = 24576;
/** The program's constants. */
const EXP_SLOPE = 0x4cab / 32768;
const C62 = (128 * (0xed46 - 65536)) / 32768;
const C61 = (128 * 0x1616) / 32768;
const EG_ZERO = 16;
const FB_SCALE = -0.5;
const POLE_K = (0x9df8 - 65536) / 32768;

const sat = (v: number) => Math.max(-128, Math.min(128 - 1 / 256, v));
const pos = (v: number) => Math.max(0, sat(v));
const q15 = (v: number) => Math.max(-1, Math.min(32767 / 32768, v / 128));

/** The corner's place as the program has it, of a cutoff byte and what is added to it, in semitones. */
export const cutoffPlace = (cutoff: number, semitones = 0): number => pos((128 * Math.max(WORD_ZERO, Math.min(WORD_MOST, WORD_ZERO + WORD_SEMITONE * cutoff))) / 32768 + 2 * EG_ZERO + (128 * WORD_SEMITONE * semitones) / 32768);

/** Semitones an envelope level of one byte over 50 is, at one step of depth: `2 * 288 / 32768 * (256 / 50) * (128 / 512)` of the program's, of which a semitone is `128 * 169 / 32768`. */
export const EG_SEMITONES = ((2 * 288) / 32768) * (256 / 50) * (128 / 512) / ((128 * WORD_SEMITONE) / 32768);

interface Coefs {
  kf: number;
  kb: number;
  kp: number;
}

/** What the program makes of a place: the two-pole section's gain and damping, and the one-poles'. */
function coefsOf(place: number, resonance: number): Coefs {
  const a = pos((EXP_SLOPE * place + C62) * 2);
  const b = pos(q15(a) * a + C61);
  const c = pos(q15(b) * b);
  const g1 = pos(q15(c) * c);
  const r2 = sat(resonanceA(Math.max(0, Math.min(RESONANCE_MOST, Math.round(resonance)))) * sat(128) - 128);
  const fb = q15(sat(FB_SCALE * sat(-r2 * 2)));
  const g2 = sat(q15(g1) * g1);
  const fg = pos(fb * g2 + g1);
  return { kf: q15(fg), kb: q15(sat(fg + sat(r2 - fg))), kp: q15(pos((POLE_K * g2 + g1) * 4)) };
}

/** The magnitude of the filter at some frequencies, `place` its corner's (`cutoffPlace`), over what passes it untouched. */
export function filterResponse(place: number, resonance: number, type: number, hz: ArrayLike<number>, out = new Float64Array(hz.length)): Float64Array {
  const { kf, kb, kp } = coefsOf(place, resonance);
  const rb = type === 3 || type === 5 ? 0 : resonanceB(Math.round(resonance));
  for (let i = 0; i < hz.length; i++) {
    const w = (2 * Math.PI * hz[i]!) / HW_RATE;
    // z to the minus one.
    const c = Math.cos(w);
    const s = -Math.sin(w);
    // The input less its resonance: 1 - rb + rb z^-1.
    const dr = 1 - rb + rb * c;
    const di = rb * s;
    // n2 (1 - z1 - 4 kf kb z1 + 4 kf^2 z1 / (1 - z1)) = 4 kf d: both sides by 1 - z1.
    const ur = 1 - c;
    const ui = -s;
    const fr = 1 - c - 4 * kf * kb * c;
    const fi = -s - 4 * kf * kb * s;
    const br = fr * ur - fi * ui + 4 * kf * kf * c;
    const bi = fr * ui + fi * ur + 4 * kf * kf * s;
    const b2 = br * br + bi * bi;
    // |n2| over the input.
    const d2 = dr * dr + di * di;
    const u2 = ur * ur + ui * ui;
    let p: number;
    if (type <= 2) {
      // n3 = kf n2 / (1 - z1).
      p = (16 * kf * kf * kf * kf * d2) / b2;
      if (type < 2) {
        const e = (kp * kp) / ((1 - (1 - kp) * c) ** 2 + ((1 - kp) * s) ** 2);
        p *= type === 0 ? e * e : e;
      }
    } else if (type === 4) p = (16 * kf * kf * d2 * u2) / b2 / 4;
    else {
      // hp = kb z1 n2 + d - z1 n3, and the notch's tap is before the low pass is taken off: kb z1 n2 + d.
      const nr = 4 * kf * (dr * ur - di * ui);
      const ni = 4 * kf * (dr * ui + di * ur);
      const n2r = (nr * br + ni * bi) / b2;
      const n2i = (ni * br - nr * bi) / b2;
      let tr = kb * (c * n2r - s * n2i) + dr;
      let ti = kb * (c * n2i + s * n2r) + di;
      if (type === 3) {
        // less z1 n3.
        const q = u2 || 1e-12;
        const n3r = (kf * (n2r * ur + n2i * ui)) / q;
        const n3i = (kf * (n2i * ur - n2r * ui)) / q;
        tr -= c * n3r - s * n3i;
        ti -= c * n3i + s * n3r;
      }
      p = tr * tr + ti * ti;
    }
    out[i] = Math.sqrt(p);
  }
  return out;
}

/** The same filter with its phase: what a sound beside it that has the same partials adds up with. */
export function filterTransfer(place: number, resonance: number, type: number, hz: ArrayLike<number>): { re: Float64Array; im: Float64Array } {
  const { kf, kb, kp } = coefsOf(place, resonance);
  const rb = type === 3 || type === 5 ? 0 : resonanceB(Math.round(resonance));
  const out = { re: new Float64Array(hz.length), im: new Float64Array(hz.length) };
  type Complex = readonly [number, number];
  const times = ([a, b]: Complex, [c, d]: Complex): Complex => [a * c - b * d, a * d + b * c];
  const over = ([a, b]: Complex, [c, d]: Complex): Complex => {
    const size = c * c + d * d || 1e-12;
    return [(a * c + b * d) / size, (b * c - a * d) / size];
  };
  for (let i = 0; i < hz.length; i++) {
    const w = (2 * Math.PI * hz[i]!) / HW_RATE;
    const z1: Complex = [Math.cos(w), -Math.sin(w)];
    const u: Complex = [1 - z1[0], -z1[1]];
    const input: Complex = [1 - rb + rb * z1[0], rb * z1[1]];
    // The loop of `filterResponse`: its input over this is the low pass, before the gain of both integrators.
    const [fr, fi] = times([u[0] - 4 * kf * kb * z1[0], u[1] - 4 * kf * kb * z1[1]], u);
    const loop: Complex = [fr + 4 * kf * kf * z1[0], fi + 4 * kf * kf * z1[1]];
    const base = over([4 * kf * input[0], 4 * kf * input[1]], loop);
    const band = times(base, u);
    const low: Complex = [kf * base[0], kf * base[1]];
    let got: Complex;
    if (type <= 2) {
      const pole = over([kp, 0], [1 - (1 - kp) * z1[0], -(1 - kp) * z1[1]]);
      got = type === 2 ? low : type === 1 ? times(low, pole) : times(times(low, pole), pole);
    } else if (type === 4) got = [band[0] / 2, band[1] / 2];
    else {
      const left: Complex = type === 3 ? [kb * band[0] - low[0], kb * band[1] - low[1]] : [kb * band[0], kb * band[1]];
      const [r, j] = times(z1, left);
      got = [r + input[0], j + input[1]];
    }
    out.re[i] = got[0];
    out.im[i] = got[1];
  }
  return out;
}

/** The time of a segment at a time byte, in seconds. */
const rateWord = (time: number): number => {
  const t = Math.max(0, Math.min(99, Math.round(time)));
  // Ten early words, then three every two bytes.
  const early = [0xb, 0x17, 0x23, 0x2f, 0x3b, 0x46, 0x52, 0x5e, 0x6a, 0x76];
  return t < 10 ? early[t]! : 0x77 + Math.floor((3 * (t - 10) + 1) / 2);
};
export const filterSegmentSeconds = (time: number): number => 1.33e-4 * 2 ** (rateWord(time) / 15.5);
/** The time byte nearest a segment of so many seconds. */
export function filterTimeFor(seconds: number): number {
  let best = 0;
  for (let t = 1; t <= 99; t++) if (Math.abs(Math.log(filterSegmentSeconds(t) / seconds)) < Math.abs(Math.log(filterSegmentSeconds(best) / seconds))) best = t;
  return best;
}
const FLAT_SECONDS = 0.78;

export interface FilterEgBytes {
  /** L1, L2, L3 and L4, where it starts and ends: 0 to 100, 50 none. */
  egLevels: readonly [number, number, number, number];
  egTimes: readonly [number, number, number, number];
}

/** An envelope's level at some instants, in level bytes over 50. */
export function filterEgAt(eg: FilterEgBytes, seconds: ArrayLike<number>, keyOffSeconds = Infinity): Float64Array {
  const [l1, l2, l3, l4] = eg.egLevels;
  const [t1, t2, t3, t4] = eg.egTimes.map(filterSegmentSeconds) as [number, number, number, number];
  const end1 = l1 === l4 ? FLAT_SECONDS : t1;
  const end2 = end1 + (l2 === l1 ? FLAT_SECONDS : t2);
  const tau = (t: number) => t / Math.log(3);
  const at = (s: number): number => {
    if (s <= 0) return l4;
    if (s < end1) return l1 === l4 ? l1 : l4 + (l1 - l4) * 1.5 * (1 - Math.exp(-s / tau(t1)));
    if (s < end2) return l2 === l1 ? l1 : l1 + (l2 - l1) * 1.5 * (1 - Math.exp(-(s - end1) / tau(t2)));
    return l3 + (l2 - l3) * Math.exp(-(s - end2) / tau(t3));
  };
  const last = at(keyOffSeconds);
  return Float64Array.from({ length: seconds.length }, (_, i) => {
    const s = seconds[i]!;
    return (s < keyOffSeconds ? at(s) : l4 + (last - l4) * Math.exp(-(s - keyOffSeconds) / tau(t4))) - 50;
  });
}
