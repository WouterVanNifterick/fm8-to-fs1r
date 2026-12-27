// FM8 to FS1R, by Wouter van Nifterick
/**
 * The FS1R performance's EQ, three bands on the whole output, and a fit of it to any curve (
 * the notes decision 15): FM8's Shelf EQ and Peak EQ become one curve and go here.
 *
 * The bands are the firmware's own designs, read from the engine's copy of its filter designer
 * (`masterEq` in `fx_master.cpp` beside it): the low
 * band a first-order shelf, or a peak where its shape is 1; the middle one a peak; the high band a second-order shelf.
 * The high band has a shape byte too, and the FS1R does not follow it: the firmware keeps ten EQ words where it uses
 * eleven, and reads the eleventh, that shape, back from two flags of the reverb's (`CODE:EffectHost::storeEq`). So a
 * fit asks for no peak there. The frequency steps are a table, 20 Hz to 20 kHz, which the firmware's tangents hold for a
 * rate of 44.1 kHz while the section runs at 48: a band stands 48/44.1 above the frequency it names.
 *
 * Most of the insertion's types carry an EQ of the same designs, one, two or three bands on all that goes through them
 * (`scripts/fs1rInsertionEq.ts`), and a fit can take those as well.
 */

const NAMED_RATE = 44100;
const SECTION_RATE = 48000;
/** The EQ frequency table, steps 0 to 60. */
const EQ_HZ: readonly number[] = [
  20, 22, 25, 28, 32, 36, 40, 45, 50, 56, 63, 70, 80, 90, 100, 110, 125, 140, 160, 180, 200, 225, 250, 280, 315, 355, 400, 450, 500, 560, 630, 700, 800,
  900, 1000, 1100, 1200, 1400, 1600, 1800, 2000, 2200, 2500, 2800, 3200, 3600, 4000, 4500, 5000, 5600, 6300, 7000, 8000, 9000, 10000, 11000, 12000,
  14000, 16000, 18000, 20000,
];

export interface Fs1rEqBand {
  shape: "shelf" | "peak";
  /** 52..76, dB over 64. */
  gain: number;
  /** A step of the frequency table. */
  freq: number;
  /** 1..120, ten times the Q. */
  q: number;
}

export interface Fs1rEq {
  low: Fs1rEqBand;
  mid: Fs1rEqBand;
  high: Fs1rEqBand;
}

export type Fs1rEqPlace = keyof Fs1rEq;
type Place = Fs1rEqPlace;
const PLACES: readonly Place[] = ["low", "mid", "high"];
/** The frequency steps each band takes. */
const STEPS: Record<Place, readonly [number, number]> = { low: [4, 40], mid: [14, 54], high: [28, 58] };
const FLAT = 64;
const GAIN_MOST = 12;

/** The band's frequency as it sounds, in hertz. */
export function fs1rEqHz(step: number): number {
  const t = Math.tan((Math.PI * EQ_HZ[step]!) / NAMED_RATE);
  return (Math.atan(t) * SECTION_RATE) / Math.PI;
}

/** The gain of one band at `hz`, in dB. */
export function fs1rEqBandDb(place: Place, band: Fs1rEqBand, hz: number): number {
  const db = band.gain - FLAT;
  if (db === 0) return 0;
  // A cut is its boost upside down in every design, so the boost is taken and the sign put back.
  const up = 10 ** (Math.abs(db) / 20);
  const t = Math.tan((Math.PI * EQ_HZ[band.freq]!) / NAMED_RATE);
  const s = Math.tan((Math.PI * Math.min(hz, 0.49 * SECTION_RATE)) / SECTION_RATE);
  let gain: number;
  if (band.shape === "peak") {
    // (s^2 + w up s + t^2) / (s^2 + w s + t^2), w = 10 t / q.
    const w = (10 * t) / band.q;
    const still = t * t - s * s;
    gain = Math.hypot(still, w * up * s) / Math.hypot(still, w * s);
  } else if (place === "low") {
    gain = Math.hypot(s, t * up) / Math.hypot(s, t);
  } else {
    // (sqrt(up) s + t)^2 / (s + t)^2.
    gain = (up * s * s + t * t) / (s * s + t * t);
  }
  return Math.sign(db) * 20 * Math.log10(gain);
}

/** The whole EQ's gain at `hz`, in dB. */
export function fs1rEqDb(eq: Fs1rEq, hz: number): number {
  return PLACES.reduce((sum, place) => sum + fs1rEqBandDb(place, eq[place], hz), 0);
}

/**
 * The low pass that the insertion's Distortion and Overdrive have behind the drive, at LPF Cutoff 34..60, in dB: two
 * poles at a Q of 0.7, the firmware's own design (`EffectHost::designFilter`, LPF2), over the bands' frequencies. At 60
 * it stands open.
 */
export function fs1rLowPassDb(step: number, hz: number): number {
  const t = Math.tan((Math.PI * EQ_HZ[step]!) / NAMED_RATE);
  const s = Math.tan((Math.PI * Math.min(hz, 0.49 * SECTION_RATE)) / SECTION_RATE);
  return 20 * Math.log10((t * t) / Math.hypot(t * t - s * s, (t * s) / 0.7));
}
export const LOW_PASS_OPEN = 60;
const LOW_PASS_LEAST = 34;
/** What of a curve is this far under its top is as good as silent, and a fit does not reach for it. */
const CURVE_FLOOR_DB = 45;
/** The low pass is taken where it brings the fit this much nearer, in dB rms. */
const WORTH_LOW_PASS_DB = 0.3;

/** Where a fit is held to the curve: 32 frequencies from 40 Hz to 14 kHz, the ends for less: few notes have a partial under 58 Hz. */
const GRID: readonly number[] = Array.from({ length: 32 }, (_, k) => 40 * (14000 / 40) ** (k / 31));
const WEIGHT: readonly number[] = GRID.map((hz) => (hz < 58 ? 0.1 : hz > 9000 ? 0.4 : 1));
/** What a curve leaves loud counts for more than its holes: a tenth as much for every so many dB under its top. */
const HEARD_DB = 40;
/** The Q bytes a fit tries. */
const QS = [3, 5, 7, 10, 14, 20, 28, 40, 57, 80, 120] as const;
/** A shelf's Q byte, which its design does not read. */
const SHELF_Q = 7;
/** What a decibel of gain costs a fit, in squared decibels: between two fits as good, the one that turns less. */
const GAIN_COST = 0.002;
const ROUNDS = 12;

interface Curve {
  band: Fs1rEqBand;
  db: Float32Array;
}

/** A band of the insertion's that a fit may take, and how many steps under the one it is set to its corner stands. */
export interface Fs1rInsertionBand {
  place: Fs1rEqPlace;
  under: number;
}

/**
 * The most a band of the insertion's lifts, in dB. The insertion clips 9 dB over full scale and the performance's EQ does
 * not, so what has to go up goes up there.
 */
const INSERTION_MOST = 3;
/** The insertion's lowest Q byte. */
const INSERTION_LEAST_Q = 10;
/** A second EQ is taken where it brings the fit this much nearer, in dB rms. */
const WORTH_INSERTION_DB = 0.15;

const curves = new Map<Place, Curve[]>();
/** Every boost a band can make, on the grid. */
function boosts(place: Place): Curve[] {
  const known = curves.get(place);
  if (known) return known;
  const list: Curve[] = [];
  const [from, to] = STEPS[place];
  for (let freq = from; freq <= to; freq++) {
    for (let up = 1; up <= GAIN_MOST; up++) {
      const add = (shape: Fs1rEqBand["shape"], q: number): void => {
        const band: Fs1rEqBand = { shape, gain: FLAT + up, freq, q };
        list.push({ band, db: Float32Array.from(GRID, (hz) => fs1rEqBandDb(place, band, hz)) });
      };
      if (place !== "mid") add("shelf", SHELF_Q);
      if (place !== "high") for (const q of QS) add("peak", q);
    }
  }
  curves.set(place, list);
  return list;
}

const flatBand = (place: Place): Fs1rEqBand => ({ shape: place === "mid" ? "peak" : "shelf", gain: FLAT, freq: place === "low" ? 12 : place === "mid" ? 34 : 50, q: SHELF_Q });

/** The weighted mean of `values`, the level a fit leaves to the volume. */
const levelOf = (values: ArrayLike<number>, weight: readonly number[]): number => weight.reduce((sum, w, k) => sum + w * values[k]!, 0);

export interface Fs1rEqFit {
  eq: Fs1rEq;
  /** The insertion's bands that are not flat, as they are set. */
  insertion: Partial<Fs1rEq>;
  /** The insertion's LPF Cutoff, `LOW_PASS_OPEN` where it does nothing. */
  lowPass: number;
  /** The level the EQ leaves over, in dB: the curve is the EQ plus this. */
  levelDb: number;
  /** What the bands do together at `hz`, in dB. */
  at: (hz: number) => number;
  /** What the fit misses by, rms dB over 40 Hz to 14 kHz. */
  rmsDb: number;
  /** The furthest it is off between 70 Hz and 9 kHz, in dB, and where. */
  worst: { db: number; hz: number };
}

/** A band in a fit: what it can do, how far it goes up, and how it stands now. */
interface Seat {
  place: Place;
  choices: readonly Curve[];
  most: number;
}

/** One band at a time against what the others leave, round and round, the seats taken in `order`. */
function settle(wanted: readonly number[], seats: readonly Seat[], order: readonly number[], weight: readonly number[]): { bands: Fs1rEqBand[]; error: number } {
  const bands = seats.map(({ place }) => flatBand(place));
  const made = seats.map(() => new Float32Array(GRID.length));
  let error = Infinity;
  for (let round = 0; round < ROUNDS; round++) {
    const before = error;
    for (const seat of order) {
      const { place, choices, most } = seats[seat]!;
      const rest = wanted.map((v, k) => v - made.reduce((sum, other, at) => sum + (at === seat ? 0 : other[k]!), 0));
      const others = bands.reduce((sum, other, at) => sum + (at === seat ? 0 : (other.gain - FLAT) ** 2), 0);
      const mean = levelOf(rest, weight);
      const flat = rest.reduce((sum, v, k) => sum + weight[k]! * (v - mean) ** 2, 0);
      let least = flat + GAIN_COST * others;
      let chosen: { curve: Curve; sign: 1 | -1 } | null = null;
      for (const one of choices) {
        // sum w (r - s c - m)^2 with m the level: from the three products.
        let c1 = 0;
        let c2 = 0;
        let rc = 0;
        for (let k = 0; k < GRID.length; k++) {
          const w = weight[k]!;
          const c = one.db[k]!;
          c1 += w * c;
          c2 += w * c * c;
          rc += w * c * (rest[k]! - mean);
        }
        const own = c2 - c1 ** 2;
        const cross = rc;
        const sign = cross >= 0 ? 1 : -1;
        if (sign > 0 && one.band.gain - FLAT > most) continue;
        const e = flat - 2 * sign * cross + own + GAIN_COST * (others + (one.band.gain - FLAT) ** 2);
        if (e < least - 1e-9) (least = e), (chosen = { curve: one, sign });
      }
      bands[seat] = chosen ? { ...chosen.curve.band, gain: FLAT + chosen.sign * (chosen.curve.band.gain - FLAT) } : flatBand(place);
      made[seat] = chosen ? chosen.curve.db.map((v) => v * chosen!.sign) : new Float32Array(GRID.length);
      error = least;
    }
    if (!(error < before - 1e-6)) break;
  }
  return { bands, error };
}

/** The insertion's bands as seats of a fit. */
const seatsOf = (beside: readonly Fs1rInsertionBand[]): Seat[] =>
  beside.map(({ place, under }): Seat => {
    const to = STEPS[place][1] - under;
    const from = STEPS[place][0] - under;
    return { place, choices: boosts(place).filter(({ band }) => band.shape === (place === "mid" ? "peak" : "shelf") && band.freq >= from && band.freq <= to && (place !== "mid" || band.q >= INSERTION_LEAST_Q)), most: INSERTION_MOST };
  });

/** Three orders of the EQ's own bands: the first band taken has the widest choice. */
const ORDERS: readonly (readonly number[])[] = [
  [0, 2, 1],
  [1, 0, 2],
  [2, 1, 0],
];

/**
 * The three bands nearest `curve`, a gain in dB by frequency, whose level is free; and with `beside`, the insertion's
 * bands as well, where they bring it nearer, and with `withLowPass` its low pass.
 */
export function fitFs1rEq(curve: (hz: number) => number, beside: readonly Fs1rInsertionBand[] = [], withLowPass = false): Fs1rEqFit {
  const highest = Math.max(...GRID.map(curve));
  const floor = highest - CURVE_FLOOR_DB;
  const heard = GRID.map((hz, k) => WEIGHT[k]! * 10 ** ((Math.max(floor, curve(hz)) - highest) / HEARD_DB));
  const weight = heard.map((w) => w / heard.reduce((a, b) => a + b, 0));
  const own: Seat[] = PLACES.map((place) => ({ place, choices: boosts(place), most: GAIN_MOST }));
  const nearest = (seats: readonly Seat[], orders: readonly (readonly number[])[], lowPass = LOW_PASS_OPEN): Fs1rEqFit => {
    const past = (hz: number): number => (lowPass === LOW_PASS_OPEN ? 0 : fs1rLowPassDb(lowPass, hz));
    // Under the floor nothing makes up for what the low pass takes off, and nothing is taken off besides.
    const wanted = GRID.map((hz) => (curve(hz) < floor ? Math.max(curve(hz), Math.min(floor, highest + past(hz))) : curve(hz)) - past(hz));
    const { bands } = orders.map((order) => settle(wanted, seats, order, weight)).reduce((a, b) => (b.error < a.error ? b : a));
    const eq: Fs1rEq = { low: bands[0]!, mid: bands[1]!, high: bands[2]! };
    const more = bands.slice(PLACES.length);
    const at = (hz: number): number => more.reduce((sum, band, k) => sum + fs1rEqBandDb(seats[PLACES.length + k]!.place, band, hz), fs1rEqDb(eq, hz) + past(hz));
    const left = GRID.map((hz, k) => wanted[k]! + past(hz) - at(hz));
    const levelDb = levelOf(left, weight);
    let worst = { db: 0, hz: 1000 };
    let square = 0;
    left.forEach((v, k) => {
      square += weight[k]! * (v - levelDb) ** 2;
      if (WEIGHT[k] === 1 && Math.abs(v - levelDb) > Math.abs(worst.db)) worst = { db: v - levelDb, hz: GRID[k]! };
    });
    const insertion: Partial<Fs1rEq> = {};
    more.forEach((band, k) => {
      if (band.gain !== FLAT) insertion[beside[k]!.place] = { ...band, freq: band.freq + beside[k]!.under };
    });
    return { eq, insertion, lowPass, levelDb, at, rmsDb: Math.sqrt(square), worst };
  };
  const alone = nearest(own, ORDERS);
  if (withLowPass && alone.rmsDb >= WORTH_LOW_PASS_DB) {
    const seats = [...own, ...seatsOf(beside)];
    const last = seats.slice(own.length).map((_, k) => own.length + k);
    const quick = [[...ORDERS[0]!, ...last]];
    const better = (a: Fs1rEqFit, b: Fs1rEqFit): Fs1rEqFit => (b.rmsDb < a.rmsDb ? b : a);
    let best = alone;
    for (let step = LOW_PASS_LEAST; step < LOW_PASS_OPEN; step += 3) best = better(best, nearest(seats, quick, step));
    if (best.lowPass !== LOW_PASS_OPEN) {
      const middle = best.lowPass;
      for (const step of [middle - 1, middle, middle + 1]) if (step >= LOW_PASS_LEAST) best = better(best, nearest(seats, ORDERS.flatMap((order) => [[...order, ...last], [...last, ...order]]), step));
    }
    const without = fitFs1rEq(curve, beside);
    return best.rmsDb < without.rmsDb - WORTH_LOW_PASS_DB ? best : without;
  }
  if (beside.length === 0 || alone.rmsDb < WORTH_INSERTION_DB) return alone;
  const more = seatsOf(beside);
  const last = more.map((_, k) => PLACES.length + k);
  const both = nearest([...own, ...more], ORDERS.flatMap((order) => [[...order, ...last], [...last, ...order]]));
  return both.rmsDb < alone.rmsDb - WORTH_INSERTION_DB ? both : alone;
}

/** A lift may bend the curve by this much, in dB rms. */
const LIFT_OFF_DB = 0.7;
let every: Record<Place, Curve[]> | null = null;
/** Every boost and every cut a band can make, and the band standing flat. */
function settings(): Record<Place, Curve[]> {
  if (every) return every;
  const of = (place: Place): Curve[] => [
    { band: { shape: place === "mid" ? "peak" : "shelf", gain: FLAT, freq: STEPS[place][0], q: SHELF_Q }, db: new Float32Array(GRID.length) },
    ...boosts(place).flatMap(({ band, db }) => [
      { band, db },
      { band: { ...band, gain: 2 * FLAT - band.gain }, db: db.map((value) => -value) },
    ]),
  ];
  return (every = { low: of("low"), mid: of("mid"), high: of("high") });
}

/**
 * The EQ with the same curve and more gain everywhere: the FS1R has no output gain that a performance holds, and its EQ
 * lifts a sound as a whole by up to some 13 dB with both shelves up and the middle down.
 * The least lift from `db` on that keeps the curve, or the most there is.
 */
export function liftFs1rEq(eq: Fs1rEq, db: number): { eq: Fs1rEq; liftDb: number } {
  const curve = GRID.map((hz) => fs1rEqDb(eq, hz));
  const weights = WEIGHT.reduce((sum, weight) => sum + weight, 0);
  const all = settings();
  const flat: Fs1rEq = {
    low: { shape: "shelf", gain: 76, freq: 40, q: SHELF_Q },
    mid: { shape: "peak", gain: 55, freq: 36, q: 5 },
    high: { shape: "shelf", gain: 76, freq: 28, q: SHELF_Q },
  };
  const at = (lift: number): { eq: Fs1rEq; off: number; liftDb: number } => {
    let best = { eq, off: Infinity, liftDb: 0 };
    for (const start of [flat, eq]) {
      const now: Record<Place, Curve> = {
        low: { band: start.low, db: Float32Array.from(GRID, (hz) => fs1rEqBandDb("low", start.low, hz)) },
        mid: { band: start.mid, db: Float32Array.from(GRID, (hz) => fs1rEqBandDb("mid", start.mid, hz)) },
        high: { band: start.high, db: Float32Array.from(GRID, (hz) => fs1rEqBandDb("high", start.high, hz)) },
      };
      let off = Infinity;
      for (let round = 0; round < ROUNDS; round++) {
        const before = off;
        for (const place of PLACES) {
          const others = PLACES.filter((other) => other !== place);
          const left = curve.map((value, k) => value + lift - others.reduce((sum, other) => sum + now[other].db[k]!, 0));
          let least = Infinity;
          for (const setting of all[place]) {
            let sum = 0;
            for (let k = 0; k < left.length && sum < least; k++) sum += WEIGHT[k]! * (left[k]! - setting.db[k]!) ** 2;
            if (sum < least) [least, now[place]] = [sum, setting];
          }
          off = Math.sqrt(least / weights);
        }
        if (off > before - 0.005) break;
      }
      if (off < best.off) {
        const mean = GRID.reduce((sum, _, k) => sum + WEIGHT[k]! * (PLACES.reduce((all3, place) => all3 + now[place].db[k]!, 0) - curve[k]!), 0) / weights;
        best = { eq: { low: now.low.band, mid: now.mid.band, high: now.high.band }, off, liftDb: mean };
      }
    }
    return best;
  };
  // From what is asked for a little further up, then down to where it holds.
  const wanted = Math.min(13, Math.ceil(db));
  for (const lift of [wanted, wanted + 1, ...Array.from({ length: Math.max(0, wanted - 1) }, (_, k) => wanted - 1 - k)]) {
    const found = at(lift);
    if (found.off <= LIFT_OFF_DB) return { eq: found.eq, liftDb: found.liftDb };
  }
  return { eq, liftDb: 0 };
}
