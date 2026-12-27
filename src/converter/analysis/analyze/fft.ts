// FM8 to FS1R, by Wouter van Nifterick
/**
 * Transforms matching numpy's `np.fft` semantics, at any length.
 *
 * From fs1r-edit's `core/wav2syx/Fft.ts`, itself matching the Python original. The awkward
 * requirement is the arbitrary length: an analysis frame is `SAMPLE_RATE * window_ms / 1000`
 * samples, which is almost never a power of two, and rounding it to one would move every window
 * boundary and quietly change the pitch and formant numbers a conversion produces.
 *
 * So there are two paths. Power-of-two lengths go through radix-2 Cooley-Tukey. Everything else goes
 * through Bluestein, which re-expresses the DFT as a convolution and runs that convolution on a
 * padded power-of-two FFT. Same answers, and only the second path pays for the padding.
 */

const isPow2 = (n: number): boolean => (n & (n - 1)) === 0 && n > 0;

const nextPow2 = (n: number): number => {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
};

/** The half turn of cosines and sines a rank of `len` goes through, kept: one transform of a length is followed by many. */
const turnTables = new Map<number, { cos: Float64Array; sin: Float64Array }>();

function turnsOf(len: number): { cos: Float64Array; sin: Float64Array } {
  let tables = turnTables.get(len);
  if (!tables) {
    const half = len >> 1;
    const cos = new Float64Array(half);
    const sin = new Float64Array(half);
    for (let k = 0; k < half; k++) {
      cos[k] = Math.cos((2 * Math.PI * k) / len);
      sin[k] = Math.sin((2 * Math.PI * k) / len);
    }
    tables = { cos, sin };
    turnTables.set(len, tables);
  }
  return tables;
}

/**
 * In-place radix-2 Cooley-Tukey. Length must be a power of two.
 *
 * `sign` is -1 forward and +1 inverse, and the inverse is deliberately left unscaled: Bluestein
 * divides by the padded length itself, so scaling here would mean scaling twice.
 */
export function fftRadix2(re: Float64Array, im: Float64Array, sign: number): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  // The first two ranks turn by quarters alone.
  if (n === 2) {
    const tr = re[0]! - re[1]!;
    const ti = im[0]! - im[1]!;
    re[0] = re[0]! + re[1]!;
    im[0] = im[0]! + im[1]!;
    re[1] = tr;
    im[1] = ti;
    return;
  }
  for (let i = 0; i + 4 <= n; i += 4) {
    const aR = re[i]! + re[i + 1]!;
    const aI = im[i]! + im[i + 1]!;
    const bR = re[i]! - re[i + 1]!;
    const bI = im[i]! - im[i + 1]!;
    const cR = re[i + 2]! + re[i + 3]!;
    const cI = im[i + 2]! + im[i + 3]!;
    const dR = sign * (re[i + 2]! - re[i + 3]!);
    const dI = sign * (im[i + 2]! - im[i + 3]!);
    re[i] = aR + cR;
    im[i] = aI + cI;
    re[i + 2] = aR - cR;
    im[i + 2] = aI - cI;
    re[i + 1] = bR - dI;
    im[i + 1] = bI + dR;
    re[i + 3] = bR + dI;
    im[i + 3] = bI - dR;
  }
  for (let len = 8; len <= n; len <<= 1) {
    const half = len >> 1;
    const { cos, sin } = turnsOf(len);
    for (let i = 0; i < n; i += len) {
      for (let k = 0, p = i, q = i + half; k < half; k++, p++, q++) {
        const wr = cos[k]!;
        const wi = sign * sin[k]!;
        const bR = re[q]!;
        const bI = im[q]!;
        const tR = bR * wr - bI * wi;
        const tI = bR * wi + bI * wr;
        const aR = re[p]!;
        const aI = im[p]!;
        re[p] = aR + tR;
        im[p] = aI + tI;
        re[q] = aR - tR;
        im[q] = aI - tI;
      }
    }
  }
}

/**
 * Everything a Bluestein transform at a given `n` needs, other than the signal itself. `cos`/`sin`
 * are the chirp, `bRe`/`bIm` the kernel already carried through its own forward FFT - the expensive
 * part, and the whole reason to cache. `aRe`/`aIm` are per-call scratch of the same length `m`,
 * kept here purely as a buffer pool: see the reuse note in `dftOfReal`.
 */
interface BluesteinPlan {
  readonly m: number;
  readonly cos: Float64Array;
  readonly sin: Float64Array;
  readonly bRe: Float64Array;
  readonly bIm: Float64Array;
  readonly aRe: Float64Array;
  readonly aIm: Float64Array;
}

// One plan per distinct signal length. A power-of-two-only workload never populates this; a
// praat-style import that runs many window lengths would otherwise redo the kernel's forward FFT
// on every single call. Bounded so a caller that sweeps many distinct lengths cannot grow this
// without limit: `n` is re-inserted on every hit, so Map order tracks recency, and the oldest
// entry is dropped once the cache is full. 16 comfortably covers a praat band set reused across
// frames while staying trivial in memory.
export const BLUESTEIN_CACHE_LIMIT = 16;
const bluesteinCache = new Map<number, BluesteinPlan>();

function getBluesteinPlan(n: number, m: number): BluesteinPlan {
  const cached = bluesteinCache.get(n);
  if (cached) {
    bluesteinCache.delete(n);
    bluesteinCache.set(n, cached);
    return cached;
  }

  // Chirp exp(-i pi j^2 / n). Reducing j squared modulo 2n before the multiply keeps the angle
  // small, which is what stops the phase drifting at large n.
  const cos = new Float64Array(n);
  const sin = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const ang = (Math.PI * ((j * j) % (2 * n))) / n;
    cos[j] = Math.cos(ang);
    sin[j] = Math.sin(ang);
  }

  // The kernel is symmetric about m, so the tail mirrors the head and the convolution comes out
  // circular rather than linear. Transformed once here and cached: the multiply in `dftOfReal`
  // only ever reads bRe/bIm afterwards, never writes them, so it is safe to share across calls.
  const bRe = new Float64Array(m);
  const bIm = new Float64Array(m);
  bRe[0] = cos[0]!;
  bIm[0] = sin[0]!;
  for (let j = 1; j < n; j++) {
    bRe[j] = cos[j]!;
    bIm[j] = sin[j]!;
    bRe[m - j] = cos[j]!;
    bIm[m - j] = sin[j]!;
  }
  fftRadix2(bRe, bIm, -1);

  const plan: BluesteinPlan = { m, cos, sin, bRe, bIm, aRe: new Float64Array(m), aIm: new Float64Array(m) };
  bluesteinCache.set(n, plan);
  if (bluesteinCache.size > BLUESTEIN_CACHE_LIMIT) {
    const oldest = bluesteinCache.keys().next().value;
    if (oldest !== undefined) bluesteinCache.delete(oldest);
  }
  return plan;
}

/** Complex DFT of a real signal, any length. Radix-2 where it can, Bluestein where it cannot. */
function dftOfReal(x: Float64Array): { re: Float64Array; im: Float64Array } {
  const n = x.length;
  if (isPow2(n)) {
    const re = Float64Array.from(x);
    const im = new Float64Array(n);
    fftRadix2(re, im, -1);
    return { re, im };
  }

  const m = nextPow2(2 * n - 1);
  const { cos, sin, bRe, bIm, aRe, aIm } = getBluesteinPlan(n, m);

  for (let j = 0; j < n; j++) {
    aRe[j] = x[j]! * cos[j]!;
    aIm[j] = -x[j]! * sin[j]!;
  }
  // aRe/aIm are pooled scratch, reused across calls at this n rather than reallocated. Indices
  // [0, n) are unconditionally overwritten by the assignment above, but [n, m) - the Bluestein
  // zero-padding - are only ever written here, and a previous call leaves that range holding its
  // post-convolution values, not zero. So the pad has to be re-zeroed on every use; it cannot rely
  // on the all-zero state a fresh Float64Array would have had.
  aRe.fill(0, n, m);
  aIm.fill(0, n, m);

  fftRadix2(aRe, aIm, -1);
  for (let i = 0; i < m; i++) {
    const r = aRe[i]! * bRe[i]! - aIm[i]! * bIm[i]!;
    aIm[i] = aRe[i]! * bIm[i]! + aIm[i]! * bRe[i]!;
    aRe[i] = r;
  }
  fftRadix2(aRe, aIm, +1);

  const invM = 1 / m;
  // re/im are the returned result, not scratch: a caller (e.g. a spectrogram building up frames)
  // may keep a reference to it past this call, so unlike aRe/aIm above these are never pooled.
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const cr = aRe[k]! * invM;
    const ci = aIm[k]! * invM;
    re[k] = cr * cos[k]! + ci * sin[k]!;
    im[k] = ci * cos[k]! - cr * sin[k]!;
  }
  return { re, im };
}

/**
 * Magnitude spectrum, as `np.abs(np.fft.rfft(x))`. Length is `floor(n / 2) + 1`.
 *
 * `sqrt` rather than `hypot`: this runs once per bin per frame, which is hundreds of thousands of
 * calls for one import, and hypot's guard against intermediate overflow buys nothing on audio that
 * has already been peak-normalised.
 */
export function rfftMag(x: Float64Array | Float32Array): Float64Array {
  const input = x instanceof Float64Array ? x : Float64Array.from(x);
  const { re, im } = dftOfReal(input);
  const out = new Float64Array(Math.floor(input.length / 2) + 1);
  for (let k = 0; k < out.length; k++) out[k] = Math.sqrt(re[k]! * re[k]! + im[k]! * im[k]!);
  return out;
}

/** Bin centre frequencies, as `np.fft.rfftfreq(n, d)`. */
export function rfftFreq(n: number, d: number): Float64Array {
  const out = new Float64Array(Math.floor(n / 2) + 1);
  const step = 1 / (n * d);
  for (let i = 0; i < out.length; i++) out[i] = i * step;
  return out;
}

/** As `np.hanning(n)`: symmetric, and zero at both ends. */
export function hanning(n: number): Float64Array {
  const out = new Float64Array(n);
  if (n === 1) {
    out[0] = 1;
    return out;
  }
  for (let i = 0; i < n; i++) out[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return out;
}
