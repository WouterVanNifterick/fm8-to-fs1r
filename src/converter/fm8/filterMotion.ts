// FM8 to FS1R, by Wouter van Nifterick
/**
 * The FS1R filter's envelope, and its depth by velocity, nearest how Z's envelope and velocity move the corner.
 *
 * FM8 multiplies Z's corner: by `1 + level * (2^(amount / 12) - 1)` for Z's envelope, and by the gain an
 * operator's velocity sensitivity gives. The FS1R adds to its cutoff word: the envelope's level over 50 times
 * the depth, where the depth is a straight line of the velocity (`egDepth` of the engine's filter host). So on
 * the FS1R a velocity scales how far the corner is from the Cutoff byte, and never shifts it. A corner that the
 * velocity is to shift stands off the Cutoff by an envelope whose levels are all on one side of 50, which is
 * what the fit looks for: the Cutoff is where the corner goes to as the depth goes to none.
 *
 * The fit is on where the cutoff is. For Z's corner at an instant and a velocity there is a cutoff at which the
 * FS1R's response, with the fit's type, Resonance and level, is nearest Z's; the measure is how many Cutoff steps,
 * each about a semitone, the envelope has the cutoff off it, rms over instants and velocities. Cutoffs whose
 * responses are as near count alike, so a filter that is open, or shut, is not held to a place. The distance
 * between the responses themselves, which `fitFilter` goes by, is no good for this search: a resonant peak a few
 * semitones off costs as much in dB as a filter that does not move at all.
 *
 * The cutoff is read off the responses and not off the corners in Hz, because the two do not keep step: over
 * 3 kHz the FS1R's response is nearest Z's up to five steps over where its own corner, taken as where its low
 * pass is 3 dB down, would have it.
 */

import { EG_SEMITONES, cutoffPlace, filterEgAt, filterResponse, filterTimeFor } from "../spectrum/envelope/filter";

import type { Fm8FilterFit } from "./filterFit";
import { fm8FilterResponse, type Fm8FilterSetting } from "./fm8Filter";

/** How Z's corner moves over a note and by its velocity, in semitones over where the fit was made. */
export interface Fm8CornerCourse {
  /** The instants the corner is looked at, in seconds from the key on, what each counts, and when the key goes up. */
  seconds: readonly number[];
  weights: readonly number[];
  /** What each instant counts at each of the velocities beside that, by what is heard there: all of it left out. */
  heard?: readonly (readonly number[])[];
  keyOffSeconds: number;
  /** What Z's envelope adds to the corner at each instant. */
  semitones: readonly number[];
  /** The same at each of the velocities, where Z's Velocity Scaling has its envelope take another time at each. */
  semitonesBy?: readonly (readonly number[])[];
  /**
   * What the place a held key stays at counts: the corner at the last instant before the key off, against where
   * the FS1R's envelope ends up however long the key is held, its L3.
   */
  staysWeight: number;
  /** The velocities, the first the one the fit was made at, what each counts, and what Z's velocity sensitivity adds at each. */
  velocities: readonly number[];
  velocityWeights: readonly number[];
  velocitySemitones: readonly number[];
  /**
   * What Z's envelope adds after other key offs, while it is still on its way: `seconds` from the key on. T4 is chosen
   * over all of them, since an envelope that has come to its end by `keyOffSeconds` says nothing of its release.
   */
  releases?: readonly { keyOffSeconds: number; seconds: readonly number[]; semitones: readonly number[] }[];
  /**
   * What goes into Z at the instants and the velocities, in dB of power at each of `FILTER_COURSE_HERTZ`, and how long
   * each instant stands for. With it what is heard behind the two filters is
   * measured, and with `searched` the last of the search goes by it.
   */
  before?: { sound: readonly (readonly Float64Array[])[]; lasting: readonly number[]; searched?: boolean };
}

export interface Fm8FilterMotion {
  /** The FS1R's bytes: Cutoff 0 to 127, EG Depth -64 to 63 (0 is none), EG Depth Velocity Sens -7 to 7, the levels L1 to L4 0 to 100 and the times T1 to T4 0 to 99. */
  cutoff: number;
  egDepth: number;
  egDepthVelSens: number;
  egLevels: [number, number, number, number];
  egTimes: [number, number, number, number];
  /** Cutoff steps rms between where the cutoff is and where its response is nearest Z's, over the instants and the velocities, and the same for a filter that stands where the fit has it. */
  rms: number;
  stillRms: number;
  /** The same over the instants alone, at the fit's velocity. */
  courseRms: number;
  stillCourseRms: number;
  /** The same over the velocities alone, at the last instant before the key goes up. */
  velocityRms: number;
  stillVelocityRms: number;
  /** What is heard behind the filter against behind Z, in dB rms over the frequencies, the instants and the velocities, where `before` was given. */
  heardDb?: number;
  /** It is the one found by what is heard. */
  byEar?: boolean;
}

/** The EG depth the engine plays at a velocity, of a depth -64 to 63 and a sensitivity -7 to 7 (`egDepth` of its filter host). */
export const fs1rFilterEgDepth = (depth: number, sens: number, velocity: number): number =>
  Math.max(-64, Math.min(64, depth + Math.trunc((sens * depth * (sens > 0 ? velocity - 127 : velocity)) / 889)));

/** The fit's frequencies and floor, as `fitFilter` has them. */
const GRID = Float64Array.from({ length: 49 }, (_, i) => 55 * 2 ** (i / 6));
const FLOOR_DB = 48;
export const FILTER_COURSE_HERTZ: Float64Array = GRID;
/** Tries by what is heard, from each of the starts, and how far one instant may count as off. */
const HEARD_TRIES = 900;
/** What a filter found by ear has to gain, in dB: under it nobody hears which of the two it is. */
const HEARD_GAIN_DB = 0.5;
const HEARD_MOST_DB = 30;
/** The FS1R's cutoff in half bytes, from under where its envelope can take it to over it. */
const U_LOW = -70;
const U_HIGH = 130;
const U_STEPS = 2;
const U_COUNT = (U_HIGH - U_LOW) * U_STEPS + 1;
/** Cutoffs whose response is within this of the nearest, in dB rms, are as near: where the filter is open, or shut, a step more changes nothing. */
const AS_NEAR_DB = 0.1;
/** A stretch of cutoffs as near that is wider than this is a filter open or shut, and the place in it is the one nearest the fit's. */
const WIDE_STEPS = 2;
/** The FS1R's responses kept, by type and Resonance. */
const TABLES_KEPT = 32;
/** With a velocity sensitivity the depth is this at the least: the engine counts the depth at a velocity in whole steps. */
const VELOCITY_DEPTH_LEAST = 24;
/** A course that stays within this of one place, in semitones or Cutoff steps, does not move. */
const STILL_SEMITONES = 0.5;
/** Tries from each start of the search, and the starts it goes on from. */
const TRIES = 1200;
const STARTS_KEPT = 3;
const POLISH_PASSES = 6;
const BLANK_TIMES: [number, number, number, number] = [0, 0, 0, 0];

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/** A repeatable source of numbers from 0 to 1 (mulberry32). */
function uniform(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const toDb = (ratio: number): number => (ratio > 1e-12 ? 20 * Math.log10(ratio) : -240);

const tables = new Map<number, Float64Array>();
/** The FS1R's response in dB over the grid at every cutoff from `U_LOW` to `U_HIGH`, for a type and a Resonance byte. */
function responsesOf(type: number, resonance: number): Float64Array {
  const key = type * 1000 + resonance;
  let table = tables.get(key);
  if (!table) {
    table = new Float64Array(U_COUNT * GRID.length);
    const buffer = new Float64Array(GRID.length);
    for (let n = 0; n < U_COUNT; n++) {
      // The envelope adds to the cutoff word past its range, so a cutoff under 0 counts.
      filterResponse(cutoffPlace(0, U_LOW + n / U_STEPS), resonance, type, GRID, buffer);
      for (let i = 0; i < GRID.length; i++) table[n * GRID.length + i] = toDb(buffer[i]!);
    }
    if (tables.size >= TABLES_KEPT) tables.clear();
    tables.set(key, table);
  }
  return table;
}

/** Where the FS1R's response is nearest Z's: the cutoff, and the stretch of cutoffs that are as near. */
interface Place {
  at: number;
  low: number;
  high: number;
}

/** How many Cutoff steps a cutoff is off a place. */
const stepsOff = (cutoff: number, place: Place): number => {
  const u = clamp(cutoff, U_LOW, U_HIGH);
  return u < place.low ? place.low - u : u > place.high ? u - place.high : 0;
};

interface Bytes {
  cutoff: number;
  egDepth: number;
  egDepthVelSens: number;
  egLevels: [number, number, number, number];
  egTimes: [number, number, number, number];
}

/** A whole filter: with the type and the Resonance byte. */
export interface Fm8FilterBytes extends Bytes {
  type: number;
  resonance: number;
}

/** A shape of the search: the Cutoff, the sensitivity, the corner's places as cutoff bytes at the fit's velocity (where it starts and ends, the two it turns at, the one it stays at) and the times. */
interface Shape {
  anchor: number;
  sens: number;
  s: [number, number, number, number];
  t: [number, number, number, number];
}

/** How far bytes are off Z by what is heard behind the filter: dB rms over the frequencies, an instant counting by its loudness and how long it lasts. */
export function filterHeardOff(setting: Fm8FilterSetting, semitones: number, course: Fm8CornerCourse, gainDb: number): ((filter: Fm8FilterBytes) => number) | null {
  const { before } = course;
  if (!before) return null;
  const bands = GRID.length;
  const seconds = Float64Array.from(course.seconds);
  const views = course.velocities.flatMap((velocity, k) => {
    const wanted = before.sound.map((row, j) => {
      const z = fm8FilterResponse(setting, GRID, semitones + (course.semitonesBy?.[j]![k] ?? course.semitones[j]!) + course.velocitySemitones[k]!);
      return Float64Array.from(row[k]!, (power, i) => power + toDb(z[i]!));
    });
    const loud = wanted.map((row) => row.reduce((sum, level) => sum + 10 ** (level / 10), 0));
    const top = Math.max(...loud);
    if (!(top > 1e-12)) return [];
    const floor = 10 * Math.log10(top) - FLOOR_DB;
    const counts = loud.map((power, j) => Math.sqrt(power / top) * before.lasting[j]!);
    const all = counts.reduce((sum, one) => sum + one, 0);
    return [{ velocity, floor, wanted, into: before.sound.map((row) => row[k]!), counts: counts.map((one) => (one * course.velocityWeights[k]!) / all) }];
  });
  if (views.length === 0) return null;
  const ours = views.map(({ wanted }) => wanted.map(() => new Float64Array(bands)));
  return (bytes) => {
    const table = responsesOf(bytes.type, bytes.resonance);
    const eg = bytes.egDepth === 0 ? null : filterEgAt(bytes, seconds, course.keyOffSeconds);
    views.forEach(({ velocity, into }, v) => {
      const depth = eg ? EG_SEMITONES * fs1rFilterEgDepth(bytes.egDepth, bytes.egDepthVelSens, velocity) : 0;
      into.forEach((power, j) => {
        const n = (clamp(bytes.cutoff + (eg ? depth * eg[j]! : 0), U_LOW, U_HIGH) - U_LOW) * U_STEPS;
        const row = Math.min(U_COUNT - 2, Math.floor(n));
        const share = n - row;
        const out = ours[v]![j]!;
        for (let i = 0; i < bands; i++) out[i] = power[i]! + table[row * bands + i]! * (1 - share) + table[(row + 1) * bands + i]! * share;
      });
    });
    let gain = gainDb;
    let off = 0;
    // The gain between the two is free: the levels of the operators make it up.
    for (let turn = 0; turn < 2; turn++) {
      let [sum, lean, all] = [0, 0, 0];
      views.forEach(({ floor, wanted, counts }, v) => {
        wanted.forEach((row, j) => {
          if (counts[j]! < 1e-4) return;
          const mine = ours[v]![j]!;
          let [square, by, weight] = [0, 0, 0];
          for (let i = 0; i < bands; i++) {
            const a = Math.max(row[i]!, floor);
            const b = Math.max(mine[i]! + gain, floor);
            if (a === floor && b === floor) continue;
            const w = Math.exp((Math.LN10 / 40) * (Math.max(a, b) - floor));
            const d = clamp(b - a, -HEARD_MOST_DB, HEARD_MOST_DB);
            square += w * d * d;
            by += w * d;
            weight += w;
          }
          if (weight === 0) return;
          sum += (counts[j]! * square) / weight;
          lean += (counts[j]! * by) / weight;
          all += counts[j]!;
        });
      });
      if (!(all > 0)) return Infinity;
      off = Math.sqrt(sum / all);
      gain -= lean / all;
    }
    return off;
  };
}

/** The bytes from some starts on, changed a few at a time for as long as that is nearer by `cost`. The envelope stays on one level where nothing `moves`. */
function nearerByEar(given: Bytes, others: readonly Bytes[], cost: (bytes: Bytes) => number, [low, high]: readonly [number, number], byVelocity: boolean, moves: boolean): Bytes {
  const random = uniform(1);
  const vary = (value: number, by: number, least: number, most: number): number => clamp(Math.round(value + (random() - 0.5) * 2 * by), least, most);
  let best = given;
  let least = cost(given);
  for (const start of [given, ...others.filter((one) => one.egDepth !== 0)]) {
    let own = start;
    let off = cost(start);
    for (let n = 0; n < HEARD_TRIES; n++) {
      const cool = (1 - n / HEARD_TRIES) ** 2;
      const next: Bytes = { ...own, egLevels: [...own.egLevels], egTimes: [...own.egTimes] };
      for (let i = 0; moves && i < 4; i++) {
        if (random() < 0.3) next.egLevels[i] = vary(next.egLevels[i]!, 1 + 25 * cool, 0, 100);
        if (random() < 0.3) next.egTimes[i] = vary(next.egTimes[i]!, 1 + 20 * cool, 0, 99);
      }
      if (!moves && random() < 0.3) next.egLevels.fill(vary(next.egLevels[0]!, 1 + 25 * cool, 0, 100));
      if (random() < 0.3) next.cutoff = vary(next.cutoff, 1 + 25 * cool, low, high);
      if (next.egDepth !== 0 && random() < 0.3) next.egDepth = vary(next.egDepth, 1 + 15 * cool, 1, 63);
      if (byVelocity && random() < 0.2) next.egDepthVelSens = vary(next.egDepthVelSens, 1 + 2 * cool, -7, 7);
      const now = cost(next);
      if (now < off) [own, off] = [next, now];
    }
    if (off < least) [best, least] = [own, off];
  }
  // A filter that stands still is the plainer one.
  const still = others.find((one) => one.egDepth === 0);
  return still && cost(still) <= least + 0.02 ? still : best;
}

const motions = new Map<string, Fm8FilterMotion>();
const MOTIONS_KEPT = 4000;

/**
 * The FS1R filter's Cutoff, envelope and velocity depth nearest a course of Z's corner.
 * @param semitones what Z's key scaling and envelope add to FM8's corner where the fit was made
 * @param cutoffRange the Cutoff bytes that leave the key follow its room
 */
export function fitFilterMotion(setting: Fm8FilterSetting, fit: Fm8FilterFit, semitones: number, course: Fm8CornerCourse, cutoffRange: readonly [number, number] = [0, 127]): Fm8FilterMotion {
  const key = JSON.stringify([setting, fit.type, fit.cutoff, fit.resonance, fit.gainDb, fit.paired?.id, semitones, course, cutoffRange]);
  const known = motions.get(key);
  if (known) return known;

  // Where the FS1R's response is nearest Z's with Z's corner some semitones off the fit's: the type, the Resonance and
  // the level's shift are the fit's, the measure the fit's own.
  const table = responsesOf(fit.type, fit.resonance);
  const fm8 = new Float64Array(GRID.length);
  const wanted = new Float64Array(GRID.length);
  const costs = new Float64Array(U_COUNT);
  const found = new Map<number, Place>();
  const placeOf = (added: number): Place => {
    const id = Math.round(added * 64);
    const earlier = found.get(id);
    if (earlier) return earlier;
    if (fit.paired) {
      const { at, low, high } = fit.paired.placeAt(semitones + id / 64);
      const place: Place = { at: high - low > WIDE_STEPS ? clamp(fit.cutoff, low, high) : at, low, high };
      found.set(id, place);
      return place;
    }
    fm8FilterResponse(setting, GRID, semitones + id / 64, undefined, fm8);
    let top = -Infinity;
    for (let i = 0; i < GRID.length; i++) {
      wanted[i] = toDb(fm8[i]!);
      if (wanted[i]! > top) top = wanted[i]!;
    }
    const floor = top - FLOOR_DB;
    for (let i = 0; i < GRID.length; i++) wanted[i] = Math.max(wanted[i]!, floor);
    let least = Infinity;
    let nearest = 0;
    for (let n = 0; n < U_COUNT; n++) {
      let sum = 0;
      for (let i = 0; i < GRID.length; i++) sum += (wanted[i]! - Math.max(table[n * GRID.length + i]! + fit.gainDb, floor)) ** 2;
      costs[n] = Math.sqrt(sum / GRID.length);
      // Among equals the one nearest the fit's.
      if (costs[n]! < least - 1e-9 || (costs[n]! < least + 1e-9 && Math.abs(U_LOW + n / U_STEPS - fit.cutoff) < Math.abs(U_LOW + nearest / U_STEPS - fit.cutoff))) {
        least = Math.min(least, costs[n]!);
        nearest = n;
      }
    }
    let first = nearest;
    let last = nearest;
    while (first > 0 && costs[first - 1]! <= least + AS_NEAR_DB) first--;
    while (last < U_COUNT - 1 && costs[last + 1]! <= least + AS_NEAR_DB) last++;
    const at = U_LOW + nearest / U_STEPS;
    // The half step each way is the table's own; past it the stretch is the filter's.
    const low = Math.min(at, U_LOW + (first + 1) / U_STEPS);
    const high = Math.max(at, U_LOW + (last - 1) / U_STEPS);
    const place: Place = { at: high - low > WIDE_STEPS ? clamp(fit.cutoff, low, high) : at, low, high };
    found.set(id, place);
    return place;
  };
  const instants = course.seconds.length;
  const velocities = course.velocities.length;
  const low = Math.min(cutoffRange[0], fit.cutoff);
  const high = Math.max(cutoffRange[1], fit.cutoff);
  const seconds = Float64Array.from(course.seconds);
  const targets = Array.from({ length: instants * velocities }, (_, i) => placeOf((course.semitonesBy?.[Math.floor(i / velocities)]![i % velocities] ?? course.semitones[Math.floor(i / velocities)]!) + course.velocitySemitones[i % velocities]!));
  // The instant the velocities are looked at alone: the last while the key is down.
  let stays = 0;
  for (let j = 0; j < instants; j++) if (course.seconds[j]! < course.keyOffSeconds) stays = j;

  /** Mean square Cutoff steps over some of the instants and velocities. */
  const meanSquare = (bytes: Bytes, onlyInstant = -1, onlyVelocity = -1): number => {
    const eg = bytes.egDepth === 0 ? null : filterEgAt(bytes, seconds, course.keyOffSeconds);
    let sum = 0;
    let weight = 0;
    for (let k = 0; k < velocities; k++) {
      if (onlyVelocity >= 0 && k !== onlyVelocity) continue;
      const depth = eg ? EG_SEMITONES * fs1rFilterEgDepth(bytes.egDepth, bytes.egDepthVelSens, course.velocities[k]!) : 0;
      for (let j = 0; j < instants; j++) {
        if (onlyInstant >= 0 && j !== onlyInstant) continue;
        const w = course.weights[j]! * course.velocityWeights[k]! * (course.heard?.[j]![k]! ?? 1);
        sum += w * stepsOff(bytes.cutoff + (eg ? depth * eg[j]! : 0), targets[j * velocities + k]!) ** 2;
        weight += w;
      }
      if (onlyInstant < 0 || onlyInstant === stays) {
        const w = course.staysWeight * course.velocityWeights[k]! * (course.heard?.[stays]![k]! ?? 1);
        sum += w * stepsOff(bytes.cutoff + (eg ? depth * (bytes.egLevels[2] - 50) : 0), targets[stays * velocities + k]!) ** 2;
        weight += w;
      }
    }
    return sum / (weight || 1);
  };
  const still: Bytes = { cutoff: fit.cutoff, egDepth: 0, egDepthVelSens: 0, egLevels: [50, 50, 50, 50], egTimes: BLANK_TIMES };
  const byVelocity = velocities > 1 && Math.max(...course.velocitySemitones) - Math.min(...course.velocitySemitones) > STILL_SEMITONES;
  const heard = fit.paired ? null : filterHeardOff(setting, semitones, course, fit.gainDb);
  const heardCost = heard && ((bytes: Bytes): number => heard({ ...bytes, type: fit.type, resonance: fit.resonance }));
  const moves = Math.max(...course.semitones) - Math.min(...course.semitones) > STILL_SEMITONES || (course.semitonesBy ?? []).some((row, j) => row.some((one, k) => Math.abs(one - course.semitonesBy![0]![k]!) > STILL_SEMITONES && j > 0));
  const done = (given: Bytes, others: readonly Bytes[] = []): Fm8FilterMotion => {
    const found = heardCost && course.before!.searched ? nearerByEar(given, [...others, still], heardCost, [low, high], byVelocity, moves) : given;
    const byEar = heardCost !== null && found !== given && heardCost(found) <= heardCost(given) - HEARD_GAIN_DB;
    const bytes = byEar ? found : given;
    const motion: Fm8FilterMotion = {
      ...bytes,
      ...(heardCost ? { heardDb: heardCost(bytes), byEar } : {}),
      rms: Math.sqrt(meanSquare(bytes)),
      stillRms: Math.sqrt(meanSquare(still)),
      courseRms: Math.sqrt(meanSquare(bytes, -1, 0)),
      stillCourseRms: Math.sqrt(meanSquare(still, -1, 0)),
      velocityRms: Math.sqrt(meanSquare(bytes, stays)),
      stillVelocityRms: Math.sqrt(meanSquare(still, stays)),
    };
    if (motions.size >= MOTIONS_KEPT) motions.clear();
    motions.set(key, motion);
    return motion;
  };

  if (!moves && !byVelocity) return done(still);

  /** The cutoff whose response is nearest Z's at an instant and the fit's velocity. */
  const placeAt = (instant: number): number => targets[instant * velocities]!.at;

  /**
   * A corner that stands at one place and goes by the velocity: an envelope with every level the same, off 50, and
   * the depth by velocity. Every sensitivity, depth and level in steps of five, the Cutoff where the fit's velocity
   * then has the corner at its place.
   */
  const standing = (instant: number): Bytes => {
    const place = placeAt(instant);
    let best = { ...still, cutoff: clamp(Math.round(place), low, high) };
    let least = meanSquare(best, instant);
    for (let magnitude = 1; magnitude <= 7; magnitude++) {
      for (const sens of [magnitude, -magnitude]) {
        for (let depth = 1; depth <= 63; depth++) {
          const atFit = EG_SEMITONES * fs1rFilterEgDepth(depth, sens, course.velocities[0]!);
          for (let level = 0; level <= 100; level += 5) {
            if (level === 50) continue;
            const cutoff = Math.round(place - atFit * (level - 50));
            if (cutoff < low || cutoff > high) continue;
            const bytes: Bytes = { cutoff, egDepth: depth, egDepthVelSens: sens, egLevels: [level, level, level, level], egTimes: BLANK_TIMES };
            const cost = meanSquare(bytes, instant);
            if (cost < least - 1e-9) {
              least = cost;
              best = bytes;
            }
          }
        }
      }
    }
    return best;
  };
  if (!moves) return done(standing(stays));

  // The course as cutoff bytes at the fit's velocity.
  const places = Array.from({ length: instants }, (_, j) => placeAt(j));
  const down = Array.from({ length: instants }, (_, j) => j).filter((j) => course.seconds[j]! < course.keyOffSeconds);
  const up = Array.from({ length: instants }, (_, j) => j).filter((j) => course.seconds[j]! >= course.keyOffSeconds);
  const last = Math.max(0.05, ...down.map((j) => course.seconds[j]!));
  const about = (sec: number): number => {
    let sum = 0;
    let w = 0;
    for (const j of down) {
      const k = course.weights[j]! * (course.heard?.[j]![0]! ?? 1) * Math.exp(-(((course.seconds[j]! - sec) / (0.04 * last + 0.01)) ** 2));
      sum += k * places[j]!;
      w += k;
    }
    return w > 1e-12 ? sum / w : places[stays]!;
  };
  const spread = Math.max(2, Math.max(...places) - Math.min(...places));
  const middle = clamp((Math.max(...places) + Math.min(...places)) / 2, low, high);
  // The release: the time the corner takes over two thirds of its way from where it stays to where it ends.
  let release = 40;
  if (up.length > 0) {
    const end = places[up[up.length - 1]!]!;
    const from = places[stays]!;
    if (Math.abs(end - from) > STILL_SEMITONES) {
      const arrived = up.find((j) => Math.abs(places[j]! - from) >= (2 / 3) * Math.abs(end - from)) ?? up[up.length - 1]!;
      release = filterTimeFor(Math.max(1e-3, course.seconds[arrived]! - course.keyOffSeconds));
    }
  }

  const bytesOf = (shape: Shape): Bytes => {
    const cutoff = clamp(Math.round(shape.anchor), low, high);
    const reach = Math.max(...shape.s.map((place) => Math.abs(place - cutoff)));
    if (reach < 0.25) return { ...still, cutoff };
    const fitVelocity = course.velocities[0]!;
    const share = shape.sens > 0 ? 1 + (shape.sens * (fitVelocity - 127)) / 889 : 1 + (shape.sens * fitVelocity) / 889;
    const depth = clamp(Math.ceil(reach / (50 * EG_SEMITONES * Math.max(0.05, share))), shape.sens === 0 ? 1 : VELOCITY_DEPTH_LEAST, 63);
    const atFit = EG_SEMITONES * Math.max(1, fs1rFilterEgDepth(depth, shape.sens, fitVelocity));
    const level = (place: number): number => clamp(Math.round(50 + (place - cutoff) / atFit), 0, 100);
    return { cutoff, egDepth: depth, egDepthVelSens: shape.sens, egLevels: [level(shape.s[1]), level(shape.s[2]), level(shape.s[3]), level(shape.s[0])], egTimes: [...shape.t] };
  };

  // Starts: the course read at its beginning, somewhere and at its end, the turn at several instants; each with the Cutoff in
  // the middle and no sensitivity, and with the Cutoff and sensitivity a standing corner would have for the velocities.
  const stand = byVelocity ? standing(stays) : null;
  const anchors: [number, number][] = [[middle, 0]];
  if (stand && stand.egDepth !== 0) anchors.push([stand.cutoff, stand.egDepthVelSens]);
  const starts: { shape: Shape; cost: number }[] = [];
  const consider = (shape: Shape): void => {
    starts.push({ shape, cost: meanSquare(bytesOf(shape)) });
  };
  const ends = up.length > 0 ? places[up[up.length - 1]!]! : about(0);
  for (const [anchor, sens] of anchors) {
    for (const turn of [0.02, 0.06, 0.15, 0.35, 0.6, 1]) {
      for (const second of [0.1, 0.3, 0.7, 1.5]) {
        const t1 = turn * last;
        const t2 = second * last;
        const s: Shape["s"] = [about(0), about(t1), about(Math.min(last, t1 + t2)), about(last)];
        consider({ anchor, sens, s, t: [filterTimeFor(t1), filterTimeFor(t2), filterTimeFor(0.4 * last), release] });
        consider({ anchor, sens, s: [ends, s[1], s[2], s[3]], t: [0, filterTimeFor(t2), filterTimeFor(0.4 * last), release] });
        consider({ anchor, sens, s: [s[0], s[3], s[3] + 0.01, s[3]], t: [filterTimeFor(last), 50, 50, release] });
      }
    }
  }

  // From the best few, a few values at a time by less and less.
  const random = uniform(1);
  let best = starts.reduce((a, b) => (b.cost < a.cost ? b : a));
  const kept: typeof starts = [];
  for (const start of [...starts].sort((a, b) => a.cost - b.cost)) {
    if (kept.length >= STARTS_KEPT) break;
    if (kept.some((other) => Math.abs(other.cost - start.cost) < 1e-9)) continue;
    kept.push(start);
  }
  for (const start of kept) {
    let own = start;
    for (let n = 0; n < TRIES; n++) {
      const cool = (1 - n / TRIES) ** 2 + 0.004;
      const s = [...own.shape.s] as Shape["s"];
      const t = [...own.shape.t] as Shape["t"];
      let { anchor, sens } = own.shape;
      for (let j = 0; j < 4; j++) if (random() < 0.45) s[j] = s[j]! + (random() - 0.5) * 2 * spread * cool;
      for (let j = 0; j < 4; j++) if (random() < 0.45) t[j] = clamp(Math.round(t[j]! + (random() - 0.5) * (2 + 50 * cool)), 0, 99);
      if (byVelocity) {
        if (random() < 0.25) anchor = clamp(anchor + (random() - 0.5) * 2 * (40 * cool + 1), low, high);
        if (random() < 0.15) sens = clamp(sens + (random() < 0.5 ? -1 : 1), -7, 7);
      }
      const shape: Shape = { anchor, sens, s, t };
      const cost = meanSquare(bytesOf(shape));
      if (cost < own.cost) own = { shape, cost };
    }
    if (own.cost < best.cost) best = own;
  }

  // Then the bytes themselves, one at a time, while one of them is better a step or two away.
  let bytes = bytesOf(best.shape);
  let least = meanSquare(bytes);
  const stillCost = meanSquare(still);
  type Step = [(b: Bytes) => number, (b: Bytes, value: number) => Bytes, number, number];
  const steps: Step[] = [
    [(b) => b.cutoff, (b, value) => ({ ...b, cutoff: value }), low, high],
    [(b) => b.egDepth, (b, value) => ({ ...b, egDepth: value }), 1, 63],
    ...[0, 1, 2, 3].map((i): Step => [(b) => b.egLevels[i]!, (b, value) => ({ ...b, egLevels: b.egLevels.map((level, j) => (j === i ? value : level)) as Bytes["egLevels"] }), 0, 100]),
    ...[0, 1, 2, 3].map((i): Step => [(b) => b.egTimes[i]!, (b, value) => ({ ...b, egTimes: b.egTimes.map((time, j) => (j === i ? value : time)) as Bytes["egTimes"] }), 0, 99]),
  ];
  if (byVelocity) steps.push([(b) => b.egDepthVelSens, (b, value) => ({ ...b, egDepthVelSens: value }), -7, 7]);
  for (let pass = 0; pass < POLISH_PASSES && bytes.egDepth !== 0; pass++) {
    let better = false;
    for (const [read, write, lowest, highest] of steps) {
      for (const by of [-2, -1, 1, 2]) {
        const value = read(bytes) + by;
        if (value < lowest || value > highest) continue;
        const candidate = write(bytes, value);
        const cost = meanSquare(candidate);
        if (cost < least - 1e-9) {
          least = cost;
          bytes = candidate;
          better = true;
        }
      }
    }
    if (!better) break;
  }
  // A corner that only stands by the velocity, or one that stands still, where the envelope is no better.
  if (stand) {
    const cost = meanSquare(stand);
    if (cost <= least) {
      least = cost;
      bytes = stand;
    }
  }
  if (stillCost <= least) return done(still, [bytes]);

  // The release again, over every key off.
  const releases = (course.releases ?? []).map(({ keyOffSeconds, seconds: at, semitones: added }) => ({
    keyOffSeconds,
    seconds: Float64Array.from(at),
    places: added.map((one) => placeOf(one + course.velocitySemitones[0]!)),
  }));
  if (releases.length > 0 && bytes.egDepth !== 0) {
    const [t1, t2, t3] = bytes.egTimes;
    const depth = EG_SEMITONES * fs1rFilterEgDepth(bytes.egDepth, bytes.egDepthVelSens, course.velocities[0]!);
    const costOf = (time: number): number =>
      releases.reduce((sum, one) => {
        const eg = filterEgAt({ ...bytes, egTimes: [t1, t2, t3, time] }, one.seconds, one.keyOffSeconds);
        return sum + one.places.reduce((off, place, j) => off + stepsOff(bytes.cutoff + depth * eg[j]!, place) ** 2, 0);
      }, 0);
    let time = bytes.egTimes[3];
    let nearest = costOf(time);
    for (let other = 0; other <= 99; other++) {
      const cost = costOf(other);
      if (cost < nearest - 1e-9) (nearest = cost), (time = other);
    }
    bytes = { ...bytes, egTimes: [t1, t2, t3, time] };
  }
  return done(bytes, stand ? [stand] : []);
}
