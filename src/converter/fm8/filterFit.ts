// FM8 to FS1R, by Wouter van Nifterick
/**
 * The FS1R voice filter nearest what FM8's Z does.
 *
 * FM8's side is `fm8FilterResponse`, measured on FM8. The FS1R's side is the bench's reading of the filter
 * chip's program as a response (`filterResponse` of `spectrum`): a resonant two-pole section and two
 * one-poles after it, six types. The fit is over the frequencies a sound at middle C has its partials at, on
 * the level both responses have in dB, with one shift of the level: FM8 scales what goes into Z by the root of
 * the damping, and the FS1R's types pass their band at their own levels, so a filter fitted by shape alone would
 * leave the part too loud or too soft. The shift goes to the levels of the operators that pass the filter.
 */

import { cutoffPlace, filterResponse } from "../spectrum/envelope/filter";

import type { PairedFilter } from "./filterPairFit";
import { fm8FilterResponse, type Fm8FilterSetting } from "./fm8Filter";

/** The FS1R's filter types, by their byte. */
export const FS1R_FILTER_TYPES = ["LPF24", "LPF18", "LPF12", "HPF", "BPF", "BEF"] as const;

export interface Fm8FilterFit {
  /** The FS1R's bytes: Type 0 to 5, Cutoff 0 to 127 at the key the fit is for, Resonance 0 to 116 as stored. */
  type: number;
  cutoff: number;
  resonance: number;
  /** What a partial has through Z over the same partial through this FS1R filter, in dB, over the band FM8 passes. */
  gainDb: number;
  /** rms dB between the two responses over the grid, both floored 48 dB under FM8's highest. */
  rmsDb: number;
  /** One of two that stand for Z together: where its cutoff has to be is known, and is not read off Z's response alone. */
  paired?: PairedFilter;
}

/** The fit's frequencies: six an octave from 55 Hz to 14 kHz. */
const GRID = Float64Array.from({ length: 49 }, (_, i) => 55 * 2 ** (i / 6));
/**
 * Where a filter's peak is looked for: 96 an octave over the same span. At high Resonance the FS1R's peak is about
 * a hundred hertz wide and can lie between the grid's frequencies: Cutoff 118 at Resonance 116 stands 37.5 dB high
 * at 10.5 kHz, 129 Hz wide, and 18.9 dB on the grid, and rang through Snappy 5th.
 */
const PEAK_GRID = Float64Array.from({ length: 48 * 16 + 1 }, (_, i) => 55 * 2 ** (i / 96));
/** Resonance from which the peak is looked for between the grid's frequencies: under it the grid sees it. */
const PEAK_FROM_RESONANCE = 24;
/** Both responses count down to this far under FM8's highest level on the grid. */
const FLOOR_DB = 48;
/** The level's shift is taken over what FM8 passes within this of its highest level. */
const BAND_DB = 30;
const RESONANCE_MOST = 116;
/** What is far under the highest level still counts this much of what it does. */
const LEAST_WEIGHT = 0.05;
const CUTOFF_MOST = 127;

/** What a cutoff a byte off its place is counted as, in dB rms. */
const PAIRED_STEP_DB = 0.3;

const toDb = (ratio: number): number => (ratio > 1e-12 ? 20 * Math.log10(ratio) : -240);

interface Candidate {
  type: number;
  cutoff: number;
  resonance: number;
  gainDb: number;
  rmsDb: number;
}

const fits = new Map<string, Fm8FilterFit>();
const FITS_KEPT = 4000;

/**
 * The FS1R filter nearest Z at a setting.
 * @param semitones what Z's key scaling, envelope and velocity add to FM8's corner where the fit is made
 */
export function fitFilter(setting: Fm8FilterSetting, semitones = 0): Fm8FilterFit {
  const key = JSON.stringify([setting.cutoff, setting.spread, setting.resonance1, setting.resonance2, setting.mode1, setting.mode2, setting.routing, setting.mix, semitones]);
  const known = fits.get(key);
  if (known) return known;

  const fm8 = Array.from(fm8FilterResponse(setting, GRID, semitones), toDb);
  const top = Math.max(...fm8);
  const floor = top - FLOOR_DB;
  const wanted = fm8.map((value) => Math.max(value, floor));
  const band = fm8.flatMap((value, i) => (value > top - BAND_DB ? [i] : []));
  const loud = fm8.map((value) => 10 ** ((value - top) / 20));
  const buffer = new Float64Array(GRID.length);
  const fm8Peak = Array.from(fm8FilterResponse(setting, PEAK_GRID, semitones), toDb);
  const peakBuffer = new Float64Array(PEAK_GRID.length);

  const score = (type: number, cutoff: number, resonance: number): Candidate => {
    filterResponse(cutoffPlace(cutoff), resonance, type, GRID, buffer);
    let shift = 0;
    for (const i of band) shift += fm8[i]! - toDb(buffer[i]!);
    shift /= band.length;
    // By how loud it is on the louder side: a skirt that falls twice as fast as any of the FS1R's would else be made up
    // for by a Resonance that has the peak a third as wide.
    const gain = 10 ** ((shift - top) / 20);
    let sum = 0;
    let weights = 0;
    for (let i = 0; i < GRID.length; i++) {
      const weight = Math.max(LEAST_WEIGHT, loud[i]!, buffer[i]! * gain);
      sum += weight * (wanted[i]! - Math.max(toDb(buffer[i]!) + shift, floor)) ** 2;
      weights += weight;
    }
    sum *= GRID.length / weights;
    // The peak counts as one frequency more, where it rises over FM8's there.
    if (resonance >= PEAK_FROM_RESONANCE) {
      filterResponse(cutoffPlace(cutoff), resonance, type, PEAK_GRID, peakBuffer);
      let k = 0;
      for (let i = 1; i < PEAK_GRID.length; i++) if (peakBuffer[i]! > peakBuffer[k]!) k = i;
      sum += Math.max(0, toDb(peakBuffer[k]!) + shift - Math.max(fm8Peak[k]!, floor)) ** 2;
    }
    return { type, cutoff, resonance, gainDb: shift, rmsDb: Math.sqrt(sum / GRID.length) };
  };

  // Every type on a coarse grid, then the best of each type closer.
  let best: Candidate | null = null;
  for (let type = 0; type < FS1R_FILTER_TYPES.length; type++) {
    let coarse: Candidate | null = null;
    for (let resonance = 0; resonance <= RESONANCE_MOST; resonance += 8) {
      for (let cutoff = 0; cutoff <= CUTOFF_MOST; cutoff += 2) {
        const candidate = score(type, cutoff, resonance);
        if (coarse === null || candidate.rmsDb < coarse.rmsDb) coarse = candidate;
      }
    }
    let fine = coarse!;
    for (let resonance = Math.max(0, coarse!.resonance - 7); resonance <= Math.min(RESONANCE_MOST, coarse!.resonance + 7); resonance++) {
      for (let cutoff = Math.max(0, coarse!.cutoff - 2); cutoff <= Math.min(CUTOFF_MOST, coarse!.cutoff + 2); cutoff++) {
        const candidate = score(type, cutoff, resonance);
        if (candidate.rmsDb < fine.rmsDb) fine = candidate;
      }
    }
    if (best === null || fine.rmsDb < best.rmsDb - 1e-9) best = fine;
  }

  const fit: Fm8FilterFit = best!;
  if (fits.size >= FITS_KEPT) fits.clear();
  fits.set(key, fit);
  return fit;
}

/** The cutoff at which a type and Resonance, at a level, are nearest Z at a setting, by what is heard of a sound that falls with the frequency: `fitFilter`'s fit with the rest given. */
export function fitFilterCutoff(setting: Fm8FilterSetting, semitones: number, given: Pick<Fm8FilterFit, "type" | "resonance" | "gainDb">): Fm8FilterFit {
  const falls = Float64Array.from(GRID, (hz) => -FALLS_DB * Math.log2(hz / GRID[0]!));
  const fm8 = Array.from(fm8FilterResponse(setting, GRID, semitones), toDb);
  const top = Math.max(...fm8);
  const floor = top - FLOOR_DB;
  const buffer = new Float64Array(GRID.length);
  let best: Fm8FilterFit = { ...given, cutoff: 0, rmsDb: Infinity };
  for (let cutoff = 0; cutoff <= CUTOFF_MOST; cutoff++) {
    filterResponse(cutoffPlace(cutoff), given.resonance, given.type, GRID, buffer);
    let [sum, weights] = [0, 0];
    for (let i = 0; i < GRID.length; i++) {
      const [a, b] = [Math.max(fm8[i]!, floor), Math.max(toDb(buffer[i]!) + given.gainDb, floor)];
      const count = 10 ** ((Math.max(a, b) + falls[i]! - top) / 40);
      sum += count * (b - a) ** 2;
      weights += count;
    }
    const rmsDb = Math.sqrt(sum / weights);
    if (rmsDb < best.rmsDb - 1e-9) best = { ...given, cutoff, rmsDb };
  }
  return best;
}
/** What a sound a filter is looked at with falls by from one octave to the next, a sawtooth's power by the band, in dB. */
const FALLS_DB = 3;

/** Where Z's corner is at an instant, in semitones over the setting's, and what the instant counts. */
export interface Fm8FilterInstant {
  semitones: number;
  weight: number;
}
/** The cutoffs tried, some under 0 for a corner the envelope takes there. */
const OVER_LOW = -24;
const OVER_CUTOFFS = 153;
const OVER_RESONANCES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112];
/** Places in a semitone the corner is looked at. */
const OVER_PLACES = 4;
/** Turns that settle the one gain between the two filters. */
const OVER_TURNS = 5;
/** What a band that moves over the note as it does not in FM8 counts, beside one that is off. */
const MOVES_COUNT = 2;
/** What a level counts, by its dB: a tenth of a power's share for each 40 dB. */
const counted = (level: number): number => 10 ** (level / 40);
/** A type and Resonance at every cutoff tried: dB, and what each counts. */
interface OverTable {
  levels: Float64Array;
  counts: Float64Array;
}
const overTables = new Map<number, OverTable>();
function overTable(type: number, resonance: number): OverTable {
  const key = type * 1000 + resonance;
  let table = overTables.get(key);
  if (!table) {
    const levels = new Float64Array(OVER_CUTOFFS * GRID.length);
    const buffer = new Float64Array(GRID.length);
    for (let n = 0; n < OVER_CUTOFFS; n++) {
      filterResponse(cutoffPlace(0, OVER_LOW + n), resonance, type, GRID, buffer);
      for (let i = 0; i < GRID.length; i++) levels[n * GRID.length + i] = toDb(buffer[i]!);
    }
    table = { levels, counts: levels.map(counted) };
    overTables.set(key, table);
  }
  return table;
}

/**
 * The FS1R filter nearest Z over the whole way its corner goes, by what is heard of a sound that falls with the
 * frequency, and how near one `than` it is. A filter fitted at one instant is right there alone: where the corner ends
 * at the top of the hearing its peak looks like the end of a high pass, which lets everything over the peak through on
 * the way there.
 */
export function fitFilterOver(setting: Fm8FilterSetting, instants: readonly Fm8FilterInstant[], than: Pick<Fm8FilterFit, "type" | "resonance">): { fit: Pick<Fm8FilterFit, "type" | "resonance" | "gainDb">; rmsDb: number; thanDb: number } {
  const falls = Float64Array.from(GRID, (hz) => -FALLS_DB * Math.log2(hz / GRID[0]!));
  // Instants with the corner at one place are one.
  const places = new Map<number, number>();
  for (const { semitones, weight } of instants) {
    const at = Math.round(semitones * OVER_PLACES);
    places.set(at, (places.get(at) ?? 0) + weight);
  }
  const weights = [...places.values()];
  const wanted = [...places.keys()].map((at) => Float64Array.from(fm8FilterResponse(setting, GRID, at / OVER_PLACES), (gain, i) => toDb(gain) + falls[i]!));
  const top = Math.max(...wanted.map((levels) => Math.max(...levels)));
  const floor = top - FLOOR_DB;
  const size = GRID.length;
  const floored = wanted.map((levels) => levels.map((level) => Math.max(level, floor)));
  const wantedCounts = floored.map((levels) => levels.map((level) => counted(level - top)));
  const fallsCount = falls.map((level) => counted(level - top));
  const score = (type: number, resonance: number): { rms: number; gainDb: number } => {
    const table = overTable(type, resonance);
    const cutoffs = weights.map(() => 0);
    let gain = 0;
    let best = { rms: Infinity, gainDb: 0 };
    for (let turn = 0; turn < OVER_TURNS; turn++) {
      const gainCount = counted(gain);
      floored.forEach((levels, j) => {
        const theirs = wantedCounts[j]!;
        let [least, nearest] = [Infinity, 0];
        for (let n = 0; n < OVER_CUTOFFS; n++) {
          let [off, counts] = [0, 0];
          for (let i = 0; i < size; i++) {
            const level = table.levels[n * size + i]! + falls[i]! + gain;
            const by = (level > floor ? level : floor) - levels[i]!;
            const ours = table.counts[n * size + i]! * fallsCount[i]! * gainCount;
            const count = by > 0 ? ours : theirs[i]!;
            off += count * by * by;
            counts += count;
          }
          if (off / counts < least) [least, nearest] = [off / counts, n];
        }
        cutoffs[j] = nearest;
      });
      let [sum, total, lean] = [0, 0, 0];
      for (let i = 0; i < size; i++) {
        const row = weights.map((weight, j) => {
          const by = Math.max(table.levels[cutoffs[j]! * size + i]! + falls[i]! + gain, floor) - floored[j]![i]!;
          return { by, count: weight * (by > 0 ? table.counts[cutoffs[j]! * size + i]! * fallsCount[i]! * gainCount : wantedCounts[j]![i]!) };
        });
        const all = row.reduce((so, { count }) => so + count, 0);
        const mean = row.reduce((so, { by, count }) => so + by * count, 0) / all;
        for (const { by, count } of row) sum += count * (by * by + MOVES_COUNT * (by - mean) ** 2);
        lean += all * mean;
        total += all;
      }
      const rms = Math.sqrt(sum / total);
      if (rms < best.rms) best = { rms, gainDb: gain };
      gain -= lean / total;
    }
    return best;
  };
  let best = { type: than.type, resonance: than.resonance, ...score(than.type, than.resonance) };
  const thanDb = best.rms;
  const consider = (type: number, resonance: number): void => {
    if (resonance < 0 || resonance > RESONANCE_MOST) return;
    const one = score(type, resonance);
    if (one.rms < best.rms - 1e-9) best = { type, resonance, ...one };
  };
  for (let type = 0; type < FS1R_FILTER_TYPES.length; type++) for (const resonance of OVER_RESONANCES) consider(type, resonance);
  const { type, resonance } = best;
  for (const by of [-4, 4]) consider(type, resonance + by);
  return { fit: { type: best.type, resonance: best.resonance, gainDb: best.gainDb }, rmsDb: best.rms, thanDb };
}

/** The FS1R filter's gain at some frequencies in dB with a fit's bytes, the cutoff `semitones` above the fit's as the key scaling moves it. */
export function fs1rFilterDb(fit: Pick<Fm8FilterFit, "type" | "cutoff" | "resonance">, hz: ArrayLike<number>, semitones = 0): number[] {
  return Array.from(filterResponse(cutoffPlace(fit.cutoff + semitones), fit.resonance, fit.type, hz), toDb);
}

/**
 * Cutoff bytes the FS1R's key scaling adds at a Key Scaling Depth, -64 to 63, some keys from its point: whole
 * words a key, 169 of them a byte (`setCutoff` of the engine's filter host).
 */
export const fs1rFilterKeyCutoff = (depth: number, keys: number): number => (keys * Math.trunc((depth * 2048) / 384)) / 169;

export interface Fm8FilterKeyFollow {
  /** The FS1R's Key Scaling Depth, -64 to 63, with the point at the key the fit is for. */
  depth: number;
  /** rms dB between the two responses over the keys, as the fit counts it at its own key. */
  rmsDb: number;
}

/** The keys the key follow is fitted at, beside the fit's own key 60. */
const FOLLOW_KEYS = [36, 48, 72, 84];
const FOLLOW_MOST_HZ = 16000;

/**
 * The Key Scaling Depth that keeps a fit nearest Z over the keys. The chip makes its corner from the cutoff word
 * by squaring three times, which is no straight line in semitones, so the depth is found on the responses at four
 * keys, each over the frequencies a sound at that key has its partials at, and not on the semitones.
 * @param semitonesAt what Z's key scaling, envelope and velocity add to FM8's corner at a note
 * @param keys the keys it is to be near at, other than the fit's own
 * @param among the depths there are to choose from, all of them without it
 */
export function fitFilterKeyFollow(setting: Fm8FilterSetting, fit: Fm8FilterFit, semitonesAt: (note: number) => number, keys: readonly number[] = FOLLOW_KEYS, among?: readonly number[]): Fm8FilterKeyFollow {
  if (fit.paired) {
    const places = keys.map((key) => ({ key, ...fit.paired!.placeAt(semitonesAt(key)) }));
    let near: { depth: number; off: number } | null = null;
    for (const depth of among ?? Array.from({ length: 128 }, (_, i) => i - 64)) {
      const off = places.reduce((sum, { key, low, high }) => {
        const cutoff = fit.cutoff + fs1rFilterKeyCutoff(depth, key - 60);
        return sum + Math.max(0, low - cutoff, cutoff - high) ** 2;
      }, 0);
      if (!near || off < near.off - 1e-9 || (off < near.off + 1e-9 && Math.abs(depth) < Math.abs(near.depth))) near = { depth, off };
    }
    return { depth: near!.depth, rmsDb: fit.rmsDb + PAIRED_STEP_DB * Math.sqrt(near!.off / keys.length) };
  }
  const at = keys.map((key) => {
    const grid = GRID.map((hz) => hz * 2 ** ((key - 60) / 12)).filter((hz) => hz <= FOLLOW_MOST_HZ);
    const fm8 = Array.from(fm8FilterResponse(setting, grid, semitonesAt(key)), toDb);
    const top = Math.max(...fm8);
    const floor = top - FLOOR_DB;
    return { key, grid, top, floor, loud: fm8.map((value) => 10 ** ((value - top) / 20)), wanted: fm8.map((value) => Math.max(value, floor)), buffer: new Float64Array(grid.length) };
  });
  // The depth a straight line through the outer keys asks for first, then the others by how far they are from it: among equals the nearest.
  const first = Math.min(60, ...keys);
  const last = Math.max(60, ...keys);
  const straight = Math.round((((semitonesAt(last) - semitonesAt(first)) / (last - first)) * 169 * 384) / 2048);
  const depths = among ?? Array.from({ length: 128 }, (_, i) => i - 64).sort((a, b) => Math.abs(a - straight) - Math.abs(b - straight));
  let best: Fm8FilterKeyFollow | null = null;
  for (const depth of depths) {
    let sum = 0;
    let count = 0;
    for (const { key, grid, top, floor, loud, wanted, buffer } of at) {
      filterResponse(cutoffPlace(fit.cutoff + fs1rFilterKeyCutoff(depth, key - 60)), fit.resonance, fit.type, grid, buffer);
      // Weighed as `fitFilter` weighs.
      const gain = 10 ** ((fit.gainDb - top) / 20);
      for (let i = 0; i < grid.length; i++) {
        const weight = Math.max(LEAST_WEIGHT, loud[i]!, buffer[i]! * gain);
        sum += weight * (wanted[i]! - Math.max(toDb(buffer[i]!) + fit.gainDb, floor)) ** 2;
        count += weight;
      }
    }
    const rmsDb = Math.sqrt(sum / count);
    if (best === null || rmsDb < best.rmsDb - 1e-9) best = { depth, rmsDb };
  }
  return best!;
}

/** The keys two zones may meet at, and those each is fitted at. */
const ZONES_MEET_AT = [48, 54, 60, 66, 72];
const ZONE_KEYS = [36, 42, 48, 54, 66, 72, 78, 84];

export interface Fm8FilterKeyZones {
  /** The lowest key of the high zone. */
  meetAt: number;
  low: Fm8FilterKeyFollow;
  high: Fm8FilterKeyFollow;
  /** rms dB off over all the keys, and how much nearer the zone that gains the most is than with one follow for all. */
  rmsDb: number;
  nearerDb: number;
}

/**
 * Two key follows, one for the low keys and one for the rest. FM8's corner stops at the top of its range, so that a
 * filter may go with the key up to middle C and stand from there, which no one straight line does: Snappy 5th's peak
 * is at 6 kHz on C2 and stood at 11 kHz on every key here.
 * @param depth the one follow there is otherwise
 */
export function fitFilterKeyZones(setting: Fm8FilterSetting, fit: Fm8FilterFit, semitonesAt: (note: number) => number, depth: number): Fm8FilterKeyZones {
  const zones = ZONES_MEET_AT.map((meetAt): Fm8FilterKeyZones => {
    const [under, over] = [ZONE_KEYS.filter((key) => key < meetAt), ZONE_KEYS.filter((key) => key >= meetAt)];
    const [low, high] = [under, over].map((keys) => fitFilterKeyFollow(setting, fit, semitonesAt, keys)) as [Fm8FilterKeyFollow, Fm8FilterKeyFollow];
    const nearerDb = Math.max(...[under, over].map((keys, zone) => fitFilterKeyFollow(setting, fit, semitonesAt, keys, [depth]).rmsDb - [low, high][zone]!.rmsDb));
    return { meetAt, low, high, nearerDb, rmsDb: Math.sqrt((under.length * low.rmsDb ** 2 + over.length * high.rmsDb ** 2) / ZONE_KEYS.length) };
  });
  return zones.reduce((best, one) => (one.rmsDb < best.rmsDb - 1e-9 ? one : best));
}
