// FM8 to FS1R, by Wouter van Nifterick
/**
 * Two of the FS1R's filters side by side nearest Z's whole response, and where each has to stand as Z's corner moves.
 *
 * Z is two filters between low pass, band pass and high pass, so its response has two peaks and stands level to
 * either side of them. A low pass with some Resonance on the one peak and a high pass on the other have that shape
 * together, where the FS1R filter nearest each of the two by itself is a band pass that falls away. So both are
 * fitted at once: the types, the Resonances and the levels over all the places the envelope and the velocities take
 * the corner to, and then the two cutoffs at each place by themselves, which is what `fitFilterMotion` follows.
 */

import { cutoffPlace, filterResponse } from "../spectrum/envelope/filter";

import { fm8FilterResponse, type Fm8FilterSetting } from "./fm8Filter";

/** A cutoff in the FS1R's bytes, and the stretch of cutoffs that are as near. */
export interface FilterPlace {
  at: number;
  low: number;
  high: number;
}

/** One of the two, with the level it has over what Z passes at 0 dB. */
export interface PairedFilter {
  type: number;
  resonance: number;
  gainDb: number;
  /** What tells it from others where fits are kept. */
  id: string;
  /** Where its cutoff has to be with Z's corner some semitones off the setting's. */
  placeAt: (semitones: number) => FilterPlace;
}

export interface FilterPairFit {
  filters: [PairedFilter, PairedFilter];
  rmsDb: number;
}

/** Eight an octave from 55 Hz to 14 kHz. */
const GRID = Float64Array.from({ length: 65 }, (_, i) => 55 * 2 ** (i / 8));
/** What a sound falls by from one of those to the next, in dB: `filterCurvesOff` has the same by the octave. */
const FALLS_DB = 3 / 8;
const FLOOR_DB = 48;
/** LPF24, LPF12, HPF and BPF. */
const TYPES = [0, 2, 3, 4];
/** Past this the FS1R's peak is narrower than the grid sees. */
const RESONANCE_MOST = 88;
const [CUTOFF_LOW, CUTOFF_HIGH] = [-40, 130];
/** Searches at one place, the draws and tries of each, and those that are looked at over all places. */
const [STARTS, DRAWS, TRIES, STARTS_KEPT] = [3, 40, 250, 2];
/** Turns of the two cutoffs at one place, and how far they are looked for about where they started, in bytes. */
const TURNS = 3;
const ABOUT = 8;
/** Cutoffs within this of the nearest, in dB, are as near. */
const AS_NEAR_DB = 0.1;
const KEPT = 200;

const kept = new Map<string, FilterPairFit>();
const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const half = (value: number): number => Math.round(2 * clamp(value, CUTOFF_LOW, CUTOFF_HIGH)) / 2;

interface Try {
  resonances: [number, number];
  /** At each place of Z's corner. */
  cutoffs: [number, number][];
  gains: [number, number];
  off: number;
}

/**
 * The two filters nearest Z's.
 * @param corners the semitones over the setting's that Z's corner goes to, and what each counts
 */
export function fitTwoFilters(setting: Fm8FilterSetting, corners: readonly { semitones: number; weight: number }[]): FilterPairFit {
  const id = JSON.stringify([setting, corners]);
  const known = kept.get(id);
  if (known) return known;

  const powers = new Map<string, Float64Array>();
  const powerOf = (type: number, resonance: number, cutoff: number): Float64Array => {
    const key = `${type} ${resonance} ${cutoff}`;
    let power = powers.get(key);
    if (!power) powers.set(key, (power = filterResponse(cutoffPlace(0, cutoff), resonance, type, GRID).map((gain) => gain * gain)));
    return power;
  };
  const wantedAt = (semitones: number): Float64Array => Float64Array.from(fm8FilterResponse(setting, GRID, semitones), (gain, i) => 20 * Math.log10(Math.max(gain, 1e-9)) - FALLS_DB * i);
  const sides = corners.map(({ semitones, weight }) => ({ semitones, weight, wanted: wantedAt(semitones) }));
  const top = Math.max(...sides.map(({ wanted }) => Math.max(...wanted)));
  /** Squared dB off one response, each frequency by the more there is of either, and what they count together. */
  const offAt = (wanted: Float64Array, one: Float64Array, other: Float64Array, gains: readonly [number, number]): [number, number] => {
    let [sum, all] = [0, 0];
    for (let i = 0; i < GRID.length; i++) {
      const a = Math.max(wanted[i]! - top, -FLOOR_DB);
      const b = Math.max(10 * Math.log10(gains[0] * one[i]! + gains[1] * other[i]! + 1e-12) - FALLS_DB * i - top, -FLOOR_DB);
      const count = 10 ** (Math.max(a, b) / 40);
      sum += count * (b - a) ** 2;
      all += count;
    }
    return [sum, all];
  };
  const linear = (gains: readonly [number, number]): [number, number] => [10 ** (gains[0] / 10), 10 ** (gains[1] / 10)];
  const resonance = (value: number): number => Math.round(clamp(value, 0, RESONANCE_MOST));

  let state = 1;
  const random = (): number => (state = (state * 48271) % 2147483647) / 2147483647;
  let best: (Try & { types: [number, number] }) | null = null;
  for (const [t, first] of TYPES.entries()) {
    for (const second of TYPES.slice(t)) {
      const tried = (one: Omit<Try, "off">): Try => {
        let [sum, all] = [0, 0];
        const gains = linear(one.gains);
        sides.forEach(({ weight, wanted }, k) => {
          const [off, count] = offAt(wanted, powerOf(first, one.resonances[0], half(one.cutoffs[k]![0])), powerOf(second, one.resonances[1], half(one.cutoffs[k]![1])), gains);
          sum += weight * off;
          all += weight * count;
        });
        return { ...one, off: Math.sqrt(sum / all) };
      };
      // At one place first, the middle one, then with both cutoffs moved along as Z's corner is.
      const middle = sides[sides.length >> 1]!;
      const alone = (one: { resonances: [number, number]; cutoffs: [number, number]; gains: [number, number] }): number => {
        const [sum, all] = offAt(middle.wanted, powerOf(first, one.resonances[0], half(one.cutoffs[0])), powerOf(second, one.resonances[1], half(one.cutoffs[1])), linear(one.gains));
        return Math.sqrt(sum / all);
      };
      const starts: { resonances: [number, number]; cutoffs: [number, number]; gains: [number, number]; off: number }[] = [];
      for (let start = 0; start < STARTS; start++) {
        let own: (typeof starts)[number] | null = null;
        for (let n = 0; n < DRAWS; n++) {
          const one = { resonances: [resonance(RESONANCE_MOST * random()), resonance(RESONANCE_MOST * random())] as [number, number], cutoffs: [CUTOFF_LOW + (CUTOFF_HIGH - CUTOFF_LOW) * random(), CUTOFF_LOW + (CUTOFF_HIGH - CUTOFF_LOW) * random()] as [number, number], gains: [-25 * random(), -25 * random()] as [number, number] };
          const off = alone(one);
          if (!own || off < own.off) own = { ...one, off };
        }
        for (let n = 0; n < TRIES; n++) {
          const by = (1 - n / TRIES) ** 2 + 0.02;
          const about = (value: number, wide: number): number => (random() < 0.4 ? value + (2 * random() - 1) * wide * by : value);
          const { resonances, cutoffs, gains } = own!;
          const one = { resonances: [resonance(about(resonances[0], 40)), resonance(about(resonances[1], 40))] as [number, number], cutoffs: [about(cutoffs[0], 25), about(cutoffs[1], 25)] as [number, number], gains: [about(gains[0], 10), about(gains[1], 10)] as [number, number] };
          const off = alone(one);
          if (off < own!.off) own = { ...one, off };
        }
        starts.push(own!);
      }
      starts.sort((a, b) => a.off - b.off);
      for (const { resonances, cutoffs, gains } of starts.slice(0, STARTS_KEPT)) {
        let own = tried({ resonances, gains, cutoffs: sides.map(({ semitones }) => [cutoffs[0] + semitones - middle.semitones, cutoffs[1] + semitones - middle.semitones] as [number, number]) });
        // Each place has its own two cutoffs, by turns with what all of them have in common.
        for (const step of [4, 4, 2, 2, 1, 1]) {
          const level = linear(own.gains);
          own = tried({
            ...own,
            cutoffs: own.cutoffs.map((pair, k) => {
              const at: [number, number] = [half(pair[0]), half(pair[1])];
              const offOf = (): number => {
                const [sum, all] = offAt(sides[k]!.wanted, powerOf(first, own.resonances[0], at[0]), powerOf(second, own.resonances[1], at[1]), level);
                return sum / all;
              };
              for (const which of [0, 1] as const) {
                const from = at[which];
                let [least, nearest] = [Infinity, from];
                for (let by = -4; by <= 4; by++) {
                  at[which] = half(from + (by * step) / 2);
                  const off = offOf();
                  if (off < least - 1e-9) [least, nearest] = [off, at[which]];
                }
                at[which] = nearest;
              }
              return at;
            }),
          });
          for (const which of [0, 1] as const) {
            for (const by of [4 * step, -4 * step, step, -step]) {
              const other = tried({ ...own, resonances: own.resonances.map((value, k) => (k === which ? resonance(value + by) : value)) as [number, number] });
              if (other.off < own.off) own = other;
            }
            for (const by of [step, -step, step / 4, -step / 4]) {
              const other = tried({ ...own, gains: own.gains.map((value, k) => (k === which ? value + by : value)) as [number, number] });
              if (other.off < own.off) own = other;
            }
          }
        }
        if (!best || own.off < best.off) best = { ...own, types: [first, second] };
      }
    }
  }

  const { types, resonances, cutoffs, gains } = best!;
  const level = linear(gains);
  const places = new Map<number, [FilterPlace, FilterPlace]>();
  /** The cutoffs the fit has at the nearest place it looked at, moved along from there. */
  const near = (semitones: number, which: number): number => {
    const k = sides.reduce((least, side, at) => (Math.abs(side.semitones - semitones) < Math.abs(sides[least]!.semitones - semitones) ? at : least), 0);
    return half(cutoffs[k]![which]! + semitones - sides[k]!.semitones);
  };
  /** The two cutoffs by themselves: over 3 kHz the FS1R's responses and Z's do not keep step. */
  const placesAt = (added: number): [FilterPlace, FilterPlace] => {
    const semitones = Math.round(added * 8) / 8;
    let found = places.get(semitones);
    if (found) return found;
    const wanted = wantedAt(semitones);
    const at: [number, number] = [near(semitones, 0), near(semitones, 1)];
    const offOf = (which: number, cutoff: number): number => {
      const [sum, all] = offAt(wanted, powerOf(types[0], resonances[0], which === 0 ? cutoff : at[0]), powerOf(types[1], resonances[1], which === 1 ? cutoff : at[1]), level);
      return Math.sqrt(sum / all);
    };
    for (let turn = 0; turn < TURNS; turn++) {
      for (const which of [0, 1] as const) {
        const from = near(semitones, which);
        let least = offOf(which, at[which]);
        for (let by = -ABOUT; by <= ABOUT; by += 0.5) {
          const off = offOf(which, half(from + by));
          if (off < least - 1e-6) [least, at[which]] = [off, half(from + by)];
        }
      }
    }
    found = [0, 1].map((which): FilterPlace => {
      const least = offOf(which, at[which]!);
      let [low, high] = [at[which]!, at[which]!];
      while (low > CUTOFF_LOW && offOf(which, low - 0.5) <= least + AS_NEAR_DB) low -= 0.5;
      while (high < CUTOFF_HIGH && offOf(which, high + 0.5) <= least + AS_NEAR_DB) high += 0.5;
      return { at: at[which]!, low, high };
    }) as [FilterPlace, FilterPlace];
    places.set(semitones, found);
    return found;
  };
  const filters = [0, 1].map((which): PairedFilter => ({ type: types[which]!, resonance: resonances[which]!, gainDb: gains[which]!, id: `${which} ${id}`, placeAt: (semitones) => placesAt(semitones)[which]! })) as [PairedFilter, PairedFilter];
  const fit = { filters, rmsDb: best!.off };
  if (kept.size >= KEPT) kept.clear();
  kept.set(id, fit);
  return fit;
}
