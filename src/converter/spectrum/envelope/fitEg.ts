// FM8 to FS1R, by Wouter van Nifterick
/**
 * A measured level track back into envelope bytes.
 *
 * The track is one operator's (or one partial's) level in dB over a note. The answer is the operator envelope
 * that follows it best: four levels on the 1.5 dB grid a level byte reaches, four rates on the chip's ladder
 * of 64, a hold, and a gain in dB for the operator's own level. Nothing is rendered: the model is the envelope
 * in closed form (`egCurve.ts`), read through the same window the track was read through when one is named.
 *
 * How:
 * 1. Starts. The envelope before the key off is three segments and then a held level. Every choice of three
 *    instants out of a couple of dozen (spaced by a ratio from where the track first moves, the corners of the
 *    track drawn as a few straight lines, the loudest frame) gives a start: the levels are the track's at those
 *    instants and each rate is the one that takes the segment's time. A fourth kind lets the last segment fall
 *    to silence at the track's slope, for a sound that decays with the key down. The release rate comes from
 *    the slope after the key off. Where the track has no frame after a key off, the fourth level is silence: it
 *    is where the envelope returns at key off, and one set to the level a track starts at brought every operator
 *    back up at the end of a note whose release was never seen.
 * 2. Descent, from the best starts, while the error falls: first on the shape (a level a step, with its segments'
 *    rates set again so their times stay; a segment's time by a ratio; time handed from one segment to the
 *    next; the hold; the gain; the whole envelope a step down with the gain up), then on the registers (a rate a
 *    step, a level with its rate), since the ladder's steps leave the times a little off; and the two in turn
 *    until neither gains.
 *
 * 3. A last descent on the registers with every frame counted beside the chosen ones.
 *
 * The error is the rms dB difference over frames chosen thinner as time goes on from the key on and from the
 * key off (every frame at first, then by a ratio), so the attack and the start of the release count as much as
 * a long sustain. Both sides are floored 60 dB under the track's peak.
 */

import { egBytesOf, egHoldSeconds, egLevelRegister, rateSeconds, registerDb, type EgBytes, type EgRegisters } from "./eg";
import { egEndOf, egLevels, egSegments } from "./egCurve";

const RATE = 48000;
/** Frames before the key off, or the track's end, that are all counted in the error. */
const END_FRAMES = 20;
const EG_OVERSHOOT = 3.9;
const EG_ATTACK_FLOOR = -54.5;
const EG_ATTACK_K = 0.0625;

/** The level registers a level byte can give, loudest first (the table skips some under 54). */
export const EG_LEVEL_REGISTERS: readonly number[] = [...new Set(Array.from({ length: 100 }, (_, level) => egLevelRegister(level)))].sort((a, b) => a - b);

const SILENT = EG_LEVEL_REGISTERS.length - 1;

/** The index in `EG_LEVEL_REGISTERS` of the register nearest `db` under full. */
function levelIndexFor(db: number): number {
  if (db <= -91) return SILENT;
  let best = 0;
  for (let i = 0; i < SILENT; i++) if (Math.abs(registerDb(EG_LEVEL_REGISTERS[i]!) - db) < Math.abs(registerDb(EG_LEVEL_REGISTERS[best]!) - db)) best = i;
  return best;
}

const LOG_RATE_SECONDS = Float64Array.from({ length: 64 }, (_, q) => Math.log(rateSeconds(q)));

/** The rate whose 96 dB take nearest `seconds`. */
function rateFor(seconds: number, lo: number, hi: number): number {
  let best = lo;
  const want = Math.log(Math.max(seconds, 1e-6));
  for (let q = lo + 1; q <= hi; q++) if (Math.abs(LOG_RATE_SECONDS[q]! - want) < Math.abs(LOG_RATE_SECONDS[best]! - want)) best = q;
  return best;
}

export interface EgFitInput {
  /** The level in dB, one value a frame. */
  db: ArrayLike<number>;
  /** Seconds from one frame to the next. */
  frameSeconds: number;
  /** Seconds from the key on to the first frame; one frame when not given. */
  firstSeconds?: number;
  /** Seconds from the key on to the key off; not given, the key is down for the whole track. */
  keyOffSeconds?: number;
  /** The rate steps the key adds (Time Scaling): the bytes come out with them taken off. */
  rateScale?: number;
  /** How far under the track's peak both sides are floored, in dB. 60 when not given. */
  floorDb?: number;
  /**
   * A level on the track's own scale under which nothing is compared, when that is above the floor under the
   * peak: where the instrument that made the track stops being exact (the engine's operators are cut 89 dB
   * under full scale and follow the dB law loosely for the last 20 dB above that).
   */
  floorAtDb?: number;
  /** The gain, when it is not to be fitted. */
  gainDb?: number;
  /** The Hann window the track was read through, in seconds: the model is read through the same. */
  windowSeconds?: number;
  /**
   * Seconds from the key on to the end of the last of the voice's other envelopes. A channel stops when all its
   * envelopes are over, so the fitted one is silent from the later of this and its own end, whatever L4 is.
   * Not given, the operator is taken to be alone and the note ends with its release.
   */
  othersEndSeconds?: number;
  /**
   * The fourth level is silence whatever the track does after the key off: for a key off that was placed where
   * a sound ends and not read off an instrument, which has nothing to return to.
   */
  lastSilent?: boolean;
  /** What each frame counts in the error, one value a frame; every frame alike when not given. */
  weights?: ArrayLike<number>;
}

export interface EgFit {
  /** The registers, the rates as the bytes give them and the key's rate steps beside them. */
  registers: EgRegisters;
  bytes: EgBytes;
  /** The level of the envelope's full scale on the track's dB scale. */
  gainDb: number;
  /** rms dB over every frame, both sides floored. */
  rmsDb: number;
  /** The error the fit minimised: rms dB over the chosen frames. */
  errorDb: number;
  /** Whether the track had frames after the key off to fit the release to. */
  releaseSeen: boolean;
  evaluations: number;
}

/** The envelope by its segments' times: what the search moves first, since a level then moves without dragging every later segment along. */
interface Shape {
  lv: number[];
  /** Seconds each of the three segments takes. */
  d: number[];
  hold: number;
  gain: number;
  /** The release's rate. */
  q4: number;
}

interface Params {
  /** Indices into `EG_LEVEL_REGISTERS` for L1 to L4. */
  lv: number[];
  /** The rates as they run, the key's steps included. */
  rt: number[];
  hold: number;
  gain: number;
}

/**
 * A track read at chosen frames, and the model read the same way: through a Hann window as a few taps. The taps
 * are spaced a whole fraction of the frame step, so neighbouring frames share them and each is worked out once.
 */
class Reader {
  readonly ticks: Float64Array;
  private readonly slot: Int32Array;
  private readonly weights: Float64Array;
  private readonly levels: Float64Array;
  private readonly amplitudes: Float64Array;
  private readonly before: Uint8Array;
  readonly out: Float64Array;

  constructor(frameTicks: readonly number[], windowTicks: number, frameStepTicks: number) {
    const spacing = windowTicks > 0 ? frameStepTicks / Math.max(1, Math.round((frameStepTicks * 8) / windowTicks)) : 0;
    const taps = windowTicks > 0 ? Math.max(1, Math.round(windowTicks / spacing)) : 1;
    this.weights = Float64Array.from({ length: taps }, (_, j) => (taps === 1 ? 1 : 0.5 - 0.5 * Math.cos((2 * Math.PI * (j + 0.5)) / taps)));
    const all: { tick: number; at: number }[] = [];
    this.before = new Uint8Array(frameTicks.length * taps);
    frameTicks.forEach((tick, f) => {
      for (let j = 0; j < taps; j++) {
        const t = Math.round(tick + (j - (taps - 1) / 2) * spacing);
        if (t < 0) this.before[f * taps + j] = 1;
        all.push({ tick: Math.max(0, t), at: f * taps + j });
      }
    });
    all.sort((x, y) => x.tick - y.tick);
    const unique: number[] = [];
    this.slot = new Int32Array(all.length);
    for (const entry of all) {
      if (!unique.length || unique[unique.length - 1] !== entry.tick) unique.push(entry.tick);
      this.slot[entry.at] = unique.length - 1;
    }
    this.ticks = Float64Array.from(unique);
    this.levels = new Float64Array(unique.length);
    this.amplitudes = new Float64Array(unique.length);
    this.out = new Float64Array(frameTicks.length);
  }

  /**
   * The level of an operator with the envelope `registers` as the track's reader would have read it, in dB under
   * full; into `out`. After a key off the note ends with the envelope, or at `othersEndTick` if that is later.
   */
  read(registers: EgRegisters, keyOffTick: number | undefined, othersEndTick: number): Float64Array {
    const segments = egSegments(registers, keyOffTick);
    egLevels(segments, this.ticks, this.levels);
    if (keyOffTick !== undefined) {
      const end = Math.max(egEndOf(segments) + 1, othersEndTick);
      for (let u = this.ticks.length - 1; u >= 0 && this.ticks[u]! > end; u--) this.levels[u] = -200;
    }
    const taps = this.weights.length;
    if (taps === 1) {
      for (let f = 0; f < this.out.length; f++) this.out[f] = this.levels[this.slot[f]!]!;
      return this.out;
    }
    for (let u = 0; u < this.levels.length; u++) this.amplitudes[u] = Math.exp(this.levels[u]! * NEPERS_A_DB);
    let weight = 0;
    for (const w of this.weights) weight += w;
    for (let f = 0; f < this.out.length; f++) {
      let sum = 0;
      for (let j = 0; j < taps; j++) if (!this.before[f * taps + j]) sum += this.weights[j]! * this.amplitudes[this.slot[f * taps + j]!]!;
      this.out[f] = 20 * Math.log10(Math.max(sum / weight, 1e-10));
    }
    return this.out;
  }
}

/** The natural logarithm of an amplitude a dB. */
const NEPERS_A_DB = Math.LN10 / 20;

function descend<T>(start: T, error: number, steps: readonly ((x: T) => T | null)[], cost: (x: T) => number): { x: T; error: number } {
  let x = start;
  for (let sweep = 0; sweep < 80; sweep++) {
    let better = false;
    for (const step of steps) {
      const next = step(x);
      if (!next) continue;
      const e = cost(next);
      if (e < error - 1e-9) {
        x = next;
        error = e;
        better = true;
      }
    }
    if (!better) break;
  }
  return { x, error };
}

/** The envelope bytes whose level over time is nearest a measured track. */
export function fitEg(input: EgFitInput): EgFit {
  const n = input.db.length;
  if (!n) throw new Error('fitEg: an empty track');
  const first = input.firstSeconds ?? input.frameSeconds;
  const secondsOf = (frame: number) => first + frame * input.frameSeconds;
  const tickOf = (frame: number) => Math.round(secondsOf(frame) * RATE);
  const keyOffTick = input.keyOffSeconds === undefined ? undefined : Math.round(input.keyOffSeconds * RATE);
  const rs = input.rateScale ?? 0;
  const rateLo = Math.max(0, rs);
  const rateHi = Math.min(63, 63 + rs);
  const floorDb = input.floorDb ?? 60;
  let peak = -Infinity;
  for (let i = 0; i < n; i++) peak = Math.max(peak, input.db[i]!);
  const floorAbs = Math.max(peak - floorDb, input.floorAtDb ?? -Infinity);
  const gain0 = input.gainDb ?? peak;
  const gainFree = input.gainDb === undefined;
  // Frames before the release.
  let held = n;
  if (keyOffTick !== undefined) {
    held = 0;
    while (held < n && tickOf(held) <= keyOffTick) held++;
  }
  const releaseSeen = held < n;
  if (!held) throw new Error('fitEg: no frame before the key off');

  // The frames the error is taken over: every one at first, thinning by a ratio, from the key on and from the key off.
  const chosen: number[] = [];
  const thin = (from: number, to: number) => {
    for (let k = 0; from + k < to; k = Math.max(k + 1, Math.ceil(k * 1.04))) chosen.push(from + k);
  };
  thin(0, held);
  // The end of the key counts every frame too: how a sound falls away at its end is heard, and thinned frames
  // let an envelope end twice as slowly as its sound (Wouter, 2026-11-27: "at the end of the sample, the time
  // becomes too slow").
  for (let i = Math.max(0, held - END_FRAMES); i < held; i++) if (!chosen.includes(i)) chosen.push(i);
  chosen.sort((a, b) => a - b);
  thin(held, n);
  const windowTicks = (input.windowSeconds ?? 0) * RATE;
  const frameStepTicks = input.frameSeconds * RATE;
  const reader = new Reader(chosen.map(tickOf), windowTicks, frameStepTicks);
  // The starts are many: they are ranked on the same frames without the window, and the best read again with it.
  const rough = windowTicks > 0 ? new Reader(chosen.map(tickOf), 0, frameStepTicks) : reader;
  const othersEndTick = input.othersEndSeconds === undefined ? -1 : Math.round(input.othersEndSeconds * RATE);
  const target = Float64Array.from(chosen, (frame) => Math.max(input.db[frame]!, floorAbs));

  const weights = input.weights;
  const chosenWeights = Float64Array.from(chosen, (frame) => weights?.[frame] ?? 1);
  const chosenWeight = chosenWeights.reduce((sum, w) => sum + w, 0);
  const everyWeight = weights ? Array.from({ length: n }, (_, i) => weights[i]!).reduce((sum, w) => sum + w, 0) : n;

  let evaluations = 0;
  const registersOf = (p: Params): EgRegisters => ({
    levels: p.lv.map((i) => EG_LEVEL_REGISTERS[i]!) as unknown as [number, number, number, number],
    rates: p.rt as unknown as [number, number, number, number],
    hold: p.hold,
    rateScale: 0,
  });
  const errorThrough = (through: Reader, p: Params): number => {
    evaluations++;
    const model = through.read(registersOf(p), keyOffTick, othersEndTick);
    let sum = 0;
    for (let i = 0; i < target.length; i++) {
      const d = target[i]! - Math.max(p.gain + model[i]!, floorAbs);
      sum += chosenWeights[i]! * d * d;
    }
    return Math.sqrt(sum / chosenWeight);
  };
  // A descent comes back to envelopes it has measured (a step out and the step back): each is measured once.
  const paramsKey = (p: Params) => `${p.lv.join(',')} ${p.rt.join(',')} ${p.hold} ${p.gain}`;
  const measured = new Map<string, number>();
  const errorOf = (p: Params): number => {
    const key = paramsKey(p);
    let e = measured.get(key);
    if (e === undefined) {
      e = errorThrough(reader, p);
      measured.set(key, e);
    }
    return e;
  };

  // ---- starts ----
  const dbOf = (index: number) => registerDb(EG_LEVEL_REGISTERS[index]!);
  const riseRate = (from: number, to: number, seconds: number) => {
    const c0 = from < EG_ATTACK_FLOOR ? Math.min(to, EG_ATTACK_FLOOR) : from;
    if (to - c0 < 0.01 || seconds <= 0) return rateHi;
    return rateFor(seconds / Math.log((EG_OVERSHOOT - c0) / (EG_OVERSHOOT - to)) / EG_ATTACK_K, rateLo, rateHi);
  };
  const fallRate = (from: number, to: number, seconds: number) => (from - to < 0.01 || seconds <= 0 ? rateHi : rateFor((96 * seconds) / (from - to), rateLo, rateHi));
  const rateBetween = (from: number, to: number, seconds: number) => (to > from ? riseRate(from, to, seconds) : fallRate(from, to, seconds));
  /** A shape's rates: the ones that take each segment's time between its levels. */
  const paramsOf = (s: Shape): Params => {
    const l = s.lv.map(dbOf);
    return { lv: s.lv, rt: [rateBetween(l[3]!, l[0]!, s.d[0]!), rateBetween(l[0]!, l[1]!, s.d[1]!), rateBetween(l[1]!, l[2]!, s.d[2]!), s.q4], hold: s.hold, gain: s.gain };
  };

  /** The registers as a shape: each segment's time with the key held down. */
  const shapeOf = (p: Params): Shape => {
    const segments = egSegments(registersOf(p));
    const d = [1, 2, 3].map((stage) => {
      const segment = segments.find((s) => s.stage === stage && s.kind !== 0);
      return segment && Number.isFinite(segment.ticks) ? segment.ticks / RATE : 1 / RATE;
    });
    return { lv: p.lv, d, hold: p.hold, gain: p.gain, q4: p.rt[3]! };
  };

  // The hold: how long the track stays where it starts (under the floor, or within 0.75 dB of its first frame).
  const clipped = (frame: number) => Math.max(input.db[frame]!, floorAbs);
  // The first frames of a track read through a window see the silence before the note: the start level is
  // read half a window in.
  const smear = windowTicks > 0 ? Math.ceil(windowTicks / frameStepTicks) + 1 : 0;
  const startFrame = Math.min(held - 1, Math.ceil(smear / 2));
  const startsSounding = input.db[startFrame]! > floorAbs + 3;
  let moved = 0;
  while (moved < held - 1 && (moved < startFrame || Math.abs(clipped(moved) - clipped(startFrame)) <= 0.75)) moved++;
  const holdFor = (seconds: number) => {
    let best = 0;
    for (let h = 1; h <= 99; h++) if (Math.abs(egHoldSeconds(h) - seconds) < Math.abs(egHoldSeconds(best) - seconds)) best = h;
    return best;
  };
  const holds = [...new Set([0, ...(moved > 0 && secondsOf(moved - 1) >= 0.01 ? [holdFor(secondsOf(moved - 1))] : [])])];

  let loudest = 0;
  for (let i = 0; i < held; i++) if (input.db[i]! > input.db[loudest]!) loudest = i;

  // Knots: by a ratio from where the track first moves, the corners of the track as a few straight lines in dB,
  // the loudest frame and the last before the release.
  const knots: number[] = [loudest, held - 1];
  for (let offset = Math.max(1, Math.round(0.0015 / input.frameSeconds)); moved + offset < held - 1; offset = Math.max(offset + 1, Math.round(offset * 1.7))) knots.push(moved + offset);
  const corners = [0, held - 1];
  while (corners.length < 12) {
    let worst = 0;
    let at = -1;
    for (let c = 0; c + 1 < corners.length; c++) {
      const a = corners[c]!;
      const b = corners[c + 1]!;
      for (let i = a + 1; i < b; i++) {
        const deviation = Math.abs(clipped(i) - (clipped(a) + ((clipped(b) - clipped(a)) * (i - a)) / (b - a)));
        if (deviation > worst) {
          worst = deviation;
          at = i;
        }
      }
    }
    if (at < 0 || worst < 0.4) break;
    corners.push(at);
    corners.sort((x, y) => x - y);
  }
  knots.push(...corners);
  const knotList = [...new Set(knots)].filter((k) => k >= 0 && k < held).sort((a, b) => a - b);

  // The release: the slope from the key off over the first six tenths of what the track falls after it (20 dB at
  // the most), so that a release that ends above silence is not read as a slow one.
  let releaseRate = Math.min(rateHi, Math.max(rateLo, 40));
  // A release that settles above silence and is then cut (the note ended with another envelope): the
  // level it settled at is a candidate for L4, and its slope is read before the cut.
  let releaseEnd = n;
  let settled = -1;
  if (releaseSeen) {
    let sounding = n - 1;
    while (sounding >= held && clipped(sounding) <= floorAbs + 3) sounding--;
    const before = sounding - smear - 1;
    if (sounding < n - 2 - smear && before - smear - 2 >= held && Math.abs(clipped(before - smear - 2) - clipped(before)) < 1.5) {
      settled = before;
      releaseEnd = before + 1;
    }
  }
  if (releaseSeen) {
    const from = clipped(held - 1);
    let lowest = from;
    let highest = from;
    for (let i = held; i < releaseEnd; i++) {
      lowest = Math.min(lowest, clipped(i));
      highest = Math.max(highest, clipped(i));
    }
    const keyOff = input.keyOffSeconds ?? 0;
    if (from - lowest > 0.5) {
      const down = Math.min(20, 0.6 * (from - lowest));
      let j = held;
      while (j < releaseEnd - 1 && clipped(j) > from - down) j++;
      releaseRate = rateFor((96 * Math.max(input.frameSeconds, secondsOf(j) - keyOff)) / (from - clipped(j)), rateLo, rateHi);
    } else if (highest - from > 0.5) {
      let j = held;
      while (j < releaseEnd - 1 && clipped(j) < from + 0.6 * (highest - from)) j++;
      releaseRate = riseRate(from - gain0, clipped(j) - gain0, Math.max(input.frameSeconds, secondsOf(j) - keyOff));
    }
  }

  // The envelope's full scale may sit above the track's peak: a rise that stops well under full is nearly straight
  // in dB, one that reaches full bends over. Six heights are tried, 6 dB apart.
  const lifts = gainFree ? [0, 4, 8, 12, 16, 20] : [0];
  let starts: { s: Shape; error: number; lift: number }[] = [];
  let lifting = 0;
  // An envelope cannot stand still: a segment between two equal levels is over at once. A start that holds a
  // level for a while takes the next level a step off it, so that its rate is the one that takes the time (a
  // noise that is loud for a quarter second and then drops was fitted as one that never drops).
  const consider = (given: Shape) => {
    const lv = [...given.lv];
    for (const k of [1, 2]) {
      if (lv[k] === lv[k - 1] && lv[k]! < SILENT && given.d[k]! > 2 * input.frameSeconds) lv[k] = lv[k]! + 1 < SILENT ? lv[k]! + 1 : lv[k]! - 1;
    }
    const s = { ...given, lv };
    starts.push({ s, error: errorThrough(rough, paramsOf(s)), lift: lifting });
  };
  for (const lift of lifts) {
    lifting = lift;
    const gain = gain0 + 1.5 * lift;
    const level = (frame: number) => levelIndexFor(Math.min(0, input.db[frame]! - gain));
    const lastLevels = releaseSeen && !input.lastSilent ? [...new Set([SILENT, ...(startsSounding ? [level(startFrame)] : []), ...(settled >= 0 ? [level(settled)] : []), ...(input.db[n - 1]! > floorAbs + 3 ? [level(n - 1)] : [])])] : [SILENT];
    for (const hold of holds) {
      const holdEnd = egHoldSeconds(hold);
      for (const last of lastLevels) {
        for (let a = 0; a < knotList.length; a++) {
          const d1 = secondsOf(knotList[a]!) - holdEnd;
          if (d1 <= 0) continue;
          const l1 = level(knotList[a]!);
          for (let b = a + 1; b < knotList.length; b++) {
            const l2 = level(knotList[b]!);
            const d2 = secondsOf(knotList[b]!) - secondsOf(knotList[a]!);
            // The rest falls away at the track's slope from there on.
            const end = knotList[knotList.length - 1]!;
            const slope = (input.db[knotList[b]!]! - clipped(end)) / Math.max(1e-6, secondsOf(end) - secondsOf(knotList[b]!));
            if (slope > 0.5) consider({ lv: [l1, l2, SILENT, last], d: [d1, d2, (dbOf(l2) + 200) / slope], hold, gain, q4: releaseRate });
            for (let c = b + 1; c < knotList.length; c++) consider({ lv: [l1, l2, level(knotList[c]!), last], d: [d1, d2, secondsOf(knotList[c]!) - secondsOf(knotList[b]!)], hold, gain, q4: releaseRate });
          }
        }
      }
    }
  }
  if (!starts.length) {
    const only = levelIndexFor(Math.min(0, input.db[held - 1]! - gain0));
    consider({ lv: [levelIndexFor(Math.min(0, input.db[loudest]! - gain0)), only, only, SILENT], d: [0.001, 0.001, 0.001], hold: 0, gain: gain0, q4: releaseRate });
  }
  // The best few of each lift go on: the lifts differ in how the rises bend, and which bend is the track's shows
  // only after a descent.
  starts.sort((x, y) => x.error - y.error);
  const kept: typeof starts = [];
  for (const lift of lifts) kept.push(...starts.filter((start) => start.lift === lift).slice(0, 12));
  starts = kept;
  if (rough !== reader) for (const start of starts) start.error = errorOf(paramsOf(start.s));
  starts.sort((x, y) => x.error - y.error);

  // ---- descent ----
  const clampLevel = (i: number) => Math.max(0, Math.min(SILENT, i));
  const clampRate = (q: number) => Math.max(rateLo, Math.min(rateHi, q));

  // First on the shape: levels, the segments' times, the hold. A level moves and its segments keep their times.
  const shapeMoves: ((s: Shape) => Shape | null)[] = [];
  // The fourth level moves only where a release was seen to fit it to.
  const levelsMoved = releaseSeen && !input.lastSilent ? 4 : 3;
  const levelMoves = (k: number) => k < levelsMoved;
  for (let k = 0; k < 4; k++) if (levelMoves(k)) for (const d of [-1, 1, -2, 2]) shapeMoves.push((s) => ({ ...s, lv: s.lv.map((v, i) => (i === k ? clampLevel(v + d) : v)) }));
  for (let k = 0; k < 3; k++) for (const f of [1 / 1.12, 1.12, 1 / 1.5, 1.5]) shapeMoves.push((s) => ({ ...s, d: s.d.map((v, i) => (i === k ? v * f : v)) }));
  for (let k = 0; k < 2; k++) {
    for (const f of [-0.15, 0.15, -0.5, 0.5]) {
      shapeMoves.push((s) => {
        const give = f * Math.min(s.d[k]!, s.d[k + 1]!);
        return { ...s, d: s.d.map((v, i) => (i === k ? v + give : i === k + 1 ? v - give : v)) };
      });
    }
  }
  for (const d of [-1, 1, -3, 3, -8, 8]) shapeMoves.push((s) => ({ ...s, hold: Math.max(0, Math.min(99, s.hold + d)) }));
  shapeMoves.push((s) => (s.hold ? { ...s, hold: 0 } : null));
  for (const d of [-1, 1, -2, 2, -4, 4]) shapeMoves.push((s) => ({ ...s, q4: clampRate(s.q4 + d) }));
  if (gainFree) {
    for (const d of [-0.375, 0.375, -1.5, 1.5]) shapeMoves.push((s) => ({ ...s, gain: s.gain + d }));
    for (const d of [-1, 1, -4, 4]) shapeMoves.push((s) => (s.lv.slice(0, 3).some((v) => v + d < 0) ? null : { ...s, lv: s.lv.map((v) => (v >= SILENT ? v : clampLevel(v + d))), gain: s.gain + 1.5 * d }));
  }

  // Then on the registers themselves: a rate a step, a level with its rate.
  const moves: ((p: Params) => Params | null)[] = [];
  for (let k = 0; k < 4; k++) {
    for (const d of [-1, 1, -2, 2, -4, 4]) moves.push((p) => ({ ...p, rt: p.rt.map((v, i) => (i === k ? clampRate(v + d) : v)) }));
    if (!levelMoves(k)) continue;
    for (const d of [-1, 1, -2, 2]) moves.push((p) => ({ ...p, lv: p.lv.map((v, i) => (i === k ? clampLevel(v + d) : v)) }));
    for (const dl of [-1, 1]) for (const dr of [-1, 1]) moves.push((p) => ({ ...p, lv: p.lv.map((v, i) => (i === k ? clampLevel(v + dl) : v)), rt: p.rt.map((v, i) => (i === k ? clampRate(v + dr) : v)) }));
  }
  for (let k = 0; k < 2; k++) {
    if (levelMoves(k + 1)) for (const d of [-1, 1]) moves.push((p) => ({ ...p, lv: p.lv.map((v, i) => (i === k || i === k + 1 ? clampLevel(v + d) : v)) }));
    for (const d of [-1, 1]) moves.push((p) => ({ ...p, rt: p.rt.map((v, i) => (i === k ? clampRate(v + d) : i === k + 1 ? clampRate(v - d) : v)) }));
  }
  for (const d of [-1, 1, -3, 3, -8, 8]) moves.push((p) => ({ ...p, hold: Math.max(0, Math.min(99, p.hold + d)) }));
  moves.push((p) => (p.hold ? { ...p, hold: 0 } : null));
  if (gainFree) {
    for (const d of [-0.375, 0.375, -1.5, 1.5, -0.09, 0.09, -0.02, 0.02]) moves.push((p) => ({ ...p, gain: p.gain + d }));
    for (const d of [-1, 1]) moves.push((p) => (p.lv.slice(0, 3).some((v) => v + d < 0) ? null : { ...p, lv: p.lv.map((v) => (v >= SILENT ? v : clampLevel(v + d))), gain: p.gain + 1.5 * d }));
  }

  const answers: { x: Params; error: number }[] = [];
  const seen = new Set<string>();
  const descended = new Map<number, number>();
  for (const start of starts) {
    if ((descended.get(start.lift) ?? 0) >= 3) continue;
    const key = JSON.stringify([start.s.lv, start.s.hold, start.lift]);
    if (seen.has(key)) continue;
    seen.add(key);
    descended.set(start.lift, (descended.get(start.lift) ?? 0) + 1);
    // The two descents in turn until neither gains: the registers' steps free what the shape's rounding held.
    let shape = start.s;
    let found = { x: paramsOf(shape), error: start.error };
    for (let round = 0; round < 4; round++) {
      const shaped = descend(shape, errorOf(paramsOf(shape)), shapeMoves, (s) => errorOf(paramsOf(s)));
      const from = shaped.error < found.error ? { x: paramsOf(shaped.x), error: shaped.error } : found;
      const next = descend(from.x, from.error, moves, errorOf);
      const gained = found.error - next.error;
      found = next;
      if (gained < 1e-6) break;
      shape = shapeOf(found.x);
    }
    answers.push(found);
  }
  if (!answers.length) throw new Error('fitEg: no start');
  // Loudness belongs to the operator's level: of the answers within 0.02 dB of the best, the one whose loudest
  // level is nearest full scale.
  const least = Math.min(...answers.map((a) => a.error));
  const top = (p: Params) => Math.min(p.lv[0]!, p.lv[1]!, p.lv[2]!);
  let best = answers.filter((a) => a.error <= least + 0.02).sort((a, b) => top(a.x) - top(b.x) || a.error - b.error)[0]!;
  // And where it is still under full and the fit is as good a step up, the envelope goes up and the gain down.
  if (gainFree) {
    for (;;) {
      if (best.x.lv.slice(0, 3).some((v) => v === 0)) break;
      const next: Params = { ...best.x, lv: best.x.lv.map((v) => (v >= SILENT ? v : Math.max(0, v - 1))), gain: best.x.gain - 1.5 };
      const e = errorOf(next);
      if (e > best.error + 0.02) break;
      // A step that moves no level and no error would be taken for ever: an envelope silent wherever it is fitted
      // (a track that sounds for a frame or two) with the gain gone under the floor.
      if (e === best.error && next.lv.every((v, i) => v === best.x.lv[i])) break;
      best = { x: next, error: e };
    }
  }

  // ---- every frame ----
  // The chosen frames are few where the track is long, and a steep edge a few milliseconds off costs little on
  // them. A last pass on the registers takes every frame beside them.
  const every = new Reader(Array.from({ length: n }, (_, i) => tickOf(i)), windowTicks, frameStepTicks);
  const rmsOf = (p: Params): number => {
    evaluations++;
    const model = every.read(registersOf(p), keyOffTick, othersEndTick);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.max(input.db[i]!, floorAbs) - Math.max(p.gain + model[i]!, floorAbs);
      sum += (weights?.[i] ?? 1) * d * d;
    }
    return Math.sqrt(sum / everyWeight);
  };
  const everyMeasured = new Map<string, number>();
  const both = (p: Params) => {
    const key = paramsKey(p);
    let e = everyMeasured.get(key);
    if (e === undefined) {
      e = Math.hypot(errorOf(p), rmsOf(p)) / Math.SQRT2;
      everyMeasured.set(key, e);
    }
    return e;
  };
  const polished = descend(best.x, both(best.x), moves, both);

  // ---- the answer ----
  const levels = polished.x.lv.map((i) => EG_LEVEL_REGISTERS[i]!) as unknown as [number, number, number, number];
  const registers: EgRegisters = { levels, rates: polished.x.rt.map((q) => q - rs) as unknown as [number, number, number, number], hold: polished.x.hold, rateScale: rs };
  return { registers, bytes: egBytesOf(registers), gainDb: polished.x.gain, rmsDb: rmsOf(polished.x), errorDb: errorOf(polished.x), releaseSeen, evaluations };
}
