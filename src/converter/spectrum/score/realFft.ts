// FM8 to FS1R, by Wouter van Nifterick
/**
 * Magnitude spectra of real frames of a power of two, two frames through one transform, the twiddles and the order kept.
 *
 * The scorer reads some 1500 windows of every render it scores, and the search scores hundreds of renders a note:
 * `rfftMag`, which is any length's and makes its twiddles by a recurrence as it goes,
 * was two thirds of the scorer's time. The magnitudes are the same within 1e-12 of the largest (`test/realFft.test.ts`).
 */

interface Plan {
  order: Uint32Array;
  cos: Float64Array;
  sin: Float64Array;
  re: Float64Array;
  im: Float64Array;
}

const plans = new Map<number, Plan>();

function planOf(n: number): Plan {
  let plan = plans.get(n);
  if (!plan) {
    const bits = Math.log2(n);
    if (!Number.isInteger(bits) || n < 4) throw new Error(`a frame of ${n} is not a power of two`);
    const order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = (order[i >> 1]! >> 1) | (i & 1 ? n >> 1 : 0);
    plan = { order, cos: Float64Array.from({ length: n / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / n)), sin: Float64Array.from({ length: n / 2 }, (_, k) => -Math.sin((2 * Math.PI * k) / n)), re: new Float64Array(n), im: new Float64Array(n) };
    plans.set(n, plan);
  }
  return plan;
}

/** The transform of `re + i im` in place, forward, already in bit-reversed order. */
function transform(plan: Plan): void {
  const { re, im, cos, sin } = plan;
  const n = re.length;
  // The first two ranks as one: no multiplications.
  for (let i = 0; i < n; i += 4) {
    const aR = re[i]! + re[i + 1]!;
    const aI = im[i]! + im[i + 1]!;
    const bR = re[i]! - re[i + 1]!;
    const bI = im[i]! - im[i + 1]!;
    const cR = re[i + 2]! + re[i + 3]!;
    const cI = im[i + 2]! + im[i + 3]!;
    const dR = re[i + 2]! - re[i + 3]!;
    const dI = im[i + 2]! - im[i + 3]!;
    re[i] = aR + cR;
    im[i] = aI + cI;
    re[i + 2] = aR - cR;
    im[i + 2] = aI - cI;
    re[i + 1] = bR + dI;
    im[i + 1] = bI - dR;
    re[i + 3] = bR - dI;
    im[i + 3] = bI + dR;
  }
  for (let len = 8; len <= n; len <<= 1) {
    const half = len >> 1;
    const stride = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0, t = 0; k < half; k++, t += stride) {
        const wr = cos[t]!;
        const wi = sin[t]!;
        const p = i + k;
        const q = p + half;
        const tR = re[q]! * wr - im[q]! * wi;
        const tI = re[q]! * wi + im[q]! * wr;
        re[q] = re[p]! - tR;
        im[q] = im[p]! - tI;
        re[p] = re[p]! + tR;
        im[p] = im[p]! + tI;
      }
    }
  }
}

/** What two real frames of the same power of two have in common, bins 0 to half of it: the second's spectrum times the first's conjugate. */
export function crossOfTwo(x: Float64Array, y: Float64Array, crossRe: Float64Array, crossIm: Float64Array): void {
  const n = x.length;
  const plan = planOf(n);
  const { order, re, im } = plan;
  for (let i = 0; i < n; i++) {
    re[order[i]!] = x[i]!;
    im[order[i]!] = y[i]!;
  }
  transform(plan);
  const half = n >> 1;
  for (let k = 0; k <= half; k++) {
    const m = k === 0 ? 0 : n - k;
    const xr = re[k]! + re[m]!;
    const xi = im[k]! - im[m]!;
    const yr = im[k]! + im[m]!;
    const yi = re[m]! - re[k]!;
    crossRe[k] = (xr * yr + xi * yi) / 4;
    crossIm[k] = (xr * yi - xi * yr) / 4;
  }
}

/** The magnitudes of two real frames of the same power of two, bins 0 to half of it, into `a` and `b`. */
export function magnitudesOfTwo(x: Float64Array, y: Float64Array, a: Float64Array, b: Float64Array): void {
  const n = x.length;
  const plan = planOf(n);
  const { order, re, im } = plan;
  for (let i = 0; i < n; i++) {
    re[order[i]!] = x[i]!;
    im[order[i]!] = y[i]!;
  }
  transform(plan);
  const half = n >> 1;
  for (let k = 0; k <= half; k++) {
    const m = k === 0 ? 0 : n - k;
    const pr = re[k]!;
    const pi = im[k]!;
    const qr = re[m]!;
    const qi = im[m]!;
    const xr = pr + qr;
    const xi = pi - qi;
    const yr = pi + qi;
    const yi = qr - pr;
    a[k] = Math.sqrt(xr * xr + xi * xi) / 2;
    b[k] = Math.sqrt(yr * yr + yi * yi) / 2;
  }
}
