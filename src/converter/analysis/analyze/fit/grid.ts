// FM8 to FS1R, by Wouter van Nifterick
/**
 * The frequency grid the spectrum fit works on: band powers on a log-frequency ladder.
 *
 * The fit compares spectra as powers in bands of a fraction of an octave rather than as FFT bins. It
 * is what the hardware comparison does (`tools/fs1r/hw/hwlib.py` `bands`, sixth-octave bands from
 * 100 Hz), it weighs the octaves evenly, which is nearer to how the result is heard than
 * 1025 linear bins are, and it makes the per-frame search cheap. The default ladder has 24 bands per
 * octave from 100 Hz, so four of its bands tile one of the hardware comparison's exactly and a model
 * can be checked against `data/fs1r_hw/*.results.json` by rebinning.
 *
 * A band power here is the integral of a power density over the band, so a sine of power P that
 * falls inside a band contributes P to it, whatever the band's width.
 */

export interface BandGrid {
  /** `count + 1` ascending edges in Hz. */
  readonly edgesHz: Float64Array;
  /** Geometric centre of each band. */
  readonly centresHz: Float64Array;
  readonly widthsHz: Float64Array;
  readonly count: number;
}

function gridFromEdges(edges: number[]): BandGrid {
  const count = edges.length - 1;
  const centres = new Float64Array(count);
  const widths = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    centres[i] = Math.sqrt(edges[i]! * edges[i + 1]!);
    widths[i] = edges[i + 1]! - edges[i]!;
  }
  return { edgesHz: Float64Array.from(edges), centresHz: centres, widthsHz: widths, count };
}

/**
 * Edges at `minHz * 2^(i / bandsPerOctave)`, the last band cut at `maxHz`.
 *
 * 100 Hz and 24 per octave by default: the hardware comparison's sixth-octave ladder starts at 100 Hz
 * too (`hwlib.bands`), so its edges are every fourth edge here.
 */
export function logBandGrid(minHz = 100, maxHz = 11025, bandsPerOctave = 24): BandGrid {
  if (!(minHz > 0) || !(maxHz > minHz) || !(bandsPerOctave > 0)) {
    throw new Error(`logBandGrid: bad range ${minHz}..${maxHz} at ${bandsPerOctave} per octave`);
  }
  const edges: number[] = [];
  for (let i = 0; ; i++) {
    const edge = minHz * Math.pow(2, i / bandsPerOctave);
    if (edge >= maxHz) {
      edges.push(maxHz);
      break;
    }
    edges.push(edge);
  }
  return gridFromEdges(edges);
}

/**
 * One cell per centre, the cell edges at the geometric midpoints between neighbours; the end cells
 * extend by the same ratio as their inner edge. For a picture's rows: the UI passes the frequency of
 * each row and gets one band power per row back.
 */
export function bandGridFromCentres(hz: ArrayLike<number>): BandGrid {
  const n = hz.length;
  if (n === 0) {
    return { edgesHz: new Float64Array(0), centresHz: new Float64Array(0), widthsHz: new Float64Array(0), count: 0 };
  }
  const centres = Array.from({ length: n }, (_, i) => hz[i]!);
  const ascending = centres[0]! <= centres[n - 1]!;
  const sorted = ascending ? centres : centres.slice().reverse();
  const edges: number[] = new Array(n + 1);
  for (let i = 1; i < n; i++) edges[i] = Math.sqrt(sorted[i - 1]! * sorted[i]!);
  if (n === 1) {
    edges[0] = sorted[0]! / Math.SQRT2;
    edges[1] = sorted[0]! * Math.SQRT2;
  } else {
    edges[0] = (sorted[0]! * sorted[0]!) / edges[1]!;
    edges[n] = (sorted[n - 1]! * sorted[n - 1]!) / edges[n - 1]!;
  }
  for (let i = 0; i <= n; i++) if (!(edges[i]! > 0)) edges[i] = i === 0 ? 1e-3 : edges[i - 1]! * 1.0001;
  return gridFromEdges(edges);
}

/**
 * Band powers of a magnitude spectrum: `|X_k|^2` taken as a constant density over the bin's span
 * `[(k - 1/2) df, (k + 1/2) df)`, weighted by how much of the span falls in each band. A band narrower
 * than a bin gets that fraction of the bin's power rather than nothing or all of it.
 *
 * `mag` is as `spectrogram` gives it: `fftSize / 2 + 1` magnitudes. The absolute scale follows the
 * input's; the fit only ever compares band powers with each other.
 */
export function bandPowers(
  mag: ArrayLike<number>,
  fftSize: number,
  sampleRateHz: number,
  grid: BandGrid,
): Float64Array {
  const out = new Float64Array(grid.count);
  const df = sampleRateHz / fftSize;
  const edges = grid.edgesHz;
  let band = 0;
  for (let k = 0; k < mag.length; k++) {
    const lo = (k - 0.5) * df;
    const hi = (k + 0.5) * df;
    if (hi <= edges[0]!) continue;
    if (lo >= edges[grid.count]!) break;
    const power = mag[k]! * mag[k]!;
    while (band < grid.count && edges[band + 1]! <= lo) band++;
    for (let b = band; b < grid.count && edges[b]! < hi; b++) {
      const overlap = Math.min(hi, edges[b + 1]!) - Math.max(lo, edges[b]!);
      if (overlap > 0) out[b] += (power * overlap) / df;
    }
  }
  return out;
}

/** Band powers of a continuous one-sided density, by midpoint rule with `sub` steps per band. */
export function integrateDensity(
  density: (hz: number) => number,
  grid: BandGrid,
  sub = 8,
): Float64Array {
  const out = new Float64Array(grid.count);
  for (let b = 0; b < grid.count; b++) {
    const lo = grid.edgesHz[b]!;
    const step = grid.widthsHz[b]! / sub;
    let sum = 0;
    for (let j = 0; j < sub; j++) sum += density(lo + (j + 0.5) * step);
    out[b] = sum * step;
  }
  return out;
}

/** Band powers moved onto another grid, each source band spread evenly over its span. */
export function rebin(powers: ArrayLike<number>, from: BandGrid, to: BandGrid): Float64Array {
  const out = new Float64Array(to.count);
  let t = 0;
  for (let s = 0; s < from.count; s++) {
    const lo = from.edgesHz[s]!;
    const hi = from.edgesHz[s + 1]!;
    const width = hi - lo;
    if (!(width > 0)) continue;
    while (t < to.count && to.edgesHz[t + 1]! <= lo) t++;
    for (let b = t; b < to.count && to.edgesHz[b]! < hi; b++) {
      const overlap = Math.min(hi, to.edgesHz[b + 1]!) - Math.max(lo, to.edgesHz[b]!);
      if (overlap > 0) out[b] += (powers[s]! * overlap) / width;
    }
  }
  return out;
}

/** `10 log10` with a floor, so an empty band reads a number rather than minus infinity. */
export function powerDb(power: number, floor = 1e-30): number {
  return 10 * Math.log10(Math.max(power, floor));
}
