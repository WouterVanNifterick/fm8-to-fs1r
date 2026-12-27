// FM8 to FS1R, by Wouter van Nifterick
/**
 * What FM8 does with a note beside its operators, on the FS1R's parts: the voices of Unison, where the operators stand
 * between left and right, and the glide from note to note.
 *
 * An FS1R note has neither Unison nor a pan an operator. A part has a pan and a Detune, and what one part plays another
 * can play as well. So the parts the structure leaves free are first copies of the others, each a voice of the Unison
 * with its detune and its side, and then parts of a part, each with the carriers that stand together
 * (decision 17).
 */

import { panSideDb, partVolumeDb } from "../spectrum/envelope/pan";
import { FS1R_PEGTIME } from "../fs1r/data/egTables.generated";
import { TICK_HZ } from "../spectrum/envelope/lfo";

import { fm8SavedMatrix } from "./algorithmFit";
import { fm8GlideSeconds, fm8PanGains, fm8UnisonStep } from "./fm8Stack";
import type { Fm8Preset } from "./model";
import { fm8LinkWeights } from "./morph";
import type { Fm8MotionNote } from "./partMotion";

/** A carrier of a part: its operator in the voice, its power beside the others, where it stands, -1 left to 1 right, and whether anything else is modulated by it. */
export interface StackCarrier {
  at: number;
  power: number;
  place: number;
  modulates: boolean;
  /** It is an overtone put beside the part's own operators: a part is no more in want of a copy for it. */
  added?: boolean;
}

export interface StackPart {
  carriers: readonly StackCarrier[];
  /** X's noise on the part, with its power and its place. */
  noise: { power: number; place: number } | null;
}

export interface PlacedPart {
  /** The part it is made from. */
  from: number;
  /** The carriers that are silent on it, by their place in the voice, and whether the noise is. */
  silent: readonly number[];
  noiseSilent: boolean;
  /** Cents the copy is off the note. */
  cents: number;
  /** The FS1R's pan byte, 64 the middle. */
  pan: number;
  /** dB the part stands lower than the others, where it has more copies than they. */
  downDb: number;
}

export interface Fm8Unison {
  voices: number;
  detune: number;
  pan: number;
  /** Analog, 0 to 100. */
  analog?: number;
}

const X = 6;
const Z = 7;
const OUT = 8;
const PAN = 9;

/** A spread of voices under this many cents from the lowest to the highest is the note louder and nothing else. */
const SPAN_HEARD_CENTS = 0.7;
/** The most voices one part is taken to stand for without a word. */
const PARTS = 4;
/** Carriers whose places, -1 to 1, lie within this of their group's middle, rms by power, stand together. */
const PAN_NEAR = 0.08;
/** The rms by power from which a pan that is not kept is a major matter. */
const PAN_FAR = 0.45;

/** The FS1R's pan byte whose sides are nearest a left and a right gain. */
export function panFor(left: number, right: number): number {
  const wanted = Math.max(-40, Math.min(40, 20 * Math.log10(Math.max(right, 1e-3) / Math.max(left, 1e-3))));
  let best = 64;
  const off = (byte: number): number => {
    const { left: l, right: r } = panSideDb(byte);
    return Math.abs(Math.max(-40, Math.min(40, r - l)) - wanted);
  };
  for (let byte = 1; byte <= 127; byte++) if (off(byte) < off(best) - 1e-9 || (Math.abs(off(byte) - off(best)) < 1e-9 && Math.abs(byte - 64) < Math.abs(best - 64))) best = byte;
  return best;
}

/** How a carrier's amplitude stands over the middle's at a place: FM8 keeps the sum of the two sides' gains, and the FS1R of their powers. */
export const panLift = (place: number): number => Math.sqrt(1 + place * place);

/**
 * Where FM8's operators stand, -1 left to 1 right, as they are heard: an operator at its own pan, and at X's or Z's
 * where it goes through them.
 * @param share the share of an operator's gain to Out that passes Z
 * @returns the place of an operator with everything it sends, with what passes Z or with what does not
 */
export function fm8Places(preset: Fm8Preset, share: (operator: number) => number): (operator: number, way: "all" | "through Z" | "beside Z") => number {
  const { amounts } = fm8SavedMatrix(preset);
  const g = (source: number, destination: number): number => (amounts[source]![destination]! / 100) ** 2;
  const own = (node: number): number => {
    const { left, right } = fm8PanGains(preset.corners.reduce((sum, corner, c) => sum + fm8LinkWeights(preset, node, PAN)[c]! * corner.matrix[node]![PAN]!, 0));
    return right - left;
  };
  const mean = (ways: readonly (readonly [number, number])[]): number => {
    const gain = ways.reduce((sum, [of]) => sum + of, 0);
    return gain > 0 ? ways.reduce((sum, [of, place]) => sum + of * place, 0) / gain : 0;
  };
  const behindZ = mean([[g(Z, OUT), own(Z)], [g(Z, X) * g(X, OUT), own(X)]]);
  return (operator, way) => {
    if (operator === X) return way === "through Z" ? behindZ : own(X);
    const besides: [number, number][] = [[g(operator, OUT), own(operator)], [g(operator, X) * g(X, OUT), own(X)]];
    const gain = besides[0]![0] + besides[1]![0];
    if (way === "through Z" || gain === 0) return behindZ;
    const through = share(operator);
    return way === "beside Z" ? mean(besides) : mean([...besides, [through < 1 ? (gain * through) / (1 - through) : 1e9, behindZ]]);
  };
}

interface Group {
  carriers: StackCarrier[];
  noise: boolean;
  /** The middle of the group, -1 to 1, and the power times the squares about it. */
  pan: number;
  power: number;
  off: number;
}

/** The carriers of a part in some groups along the pan, with the least power far from the middle of its group. */
function groupsOf(part: StackPart, count: number): Group[] {
  const all = [
    ...part.carriers.map((carrier) => ({ carrier: carrier as StackCarrier | null, power: carrier.power, place: carrier.place })),
    ...(part.noise ? [{ carrier: null, power: part.noise.power, place: part.noise.place }] : []),
  ].sort((a, b) => a.place - b.place);
  const groupOf = (from: number, to: number): Group => {
    const own = all.slice(from, to);
    const power = own.reduce((sum, one) => sum + one.power, 0);
    const pan = power > 0 ? own.reduce((sum, one) => sum + one.power * one.place, 0) / power : 0;
    return { carriers: own.flatMap((one) => (one.carrier ? [one.carrier] : [])), noise: own.some((one) => !one.carrier), pan, power, off: own.reduce((sum, one) => sum + one.power * (one.place - pan) ** 2, 0) };
  };
  const split = (from: number, left: number): Group[] => {
    if (left === 1 || from === all.length - 1) return [groupOf(from, all.length)];
    let best: Group[] | null = null;
    for (let to = from + 1; to < all.length; to++) {
      const tried = [groupOf(from, to), ...split(to, left - 1)];
      const cost = (groups: Group[]): number => groups.reduce((sum, group) => sum + group.off, 0);
      if (!best || cost(tried) < cost(best) - 1e-12) best = tried;
    }
    return best ?? [groupOf(from, all.length)];
  };
  return all.length === 0 ? [{ carriers: [], noise: false, pan: 0, power: 0, off: 0 }] : split(0, Math.max(1, count));
}

/** What Analog at the top moves the voices' notes by, in semitones, the first not at all: spread by the golden ratio, as wide as FM8's are. */
const ANALOG_SEMITONES = Array.from({ length: 8 }, (_, i) => (i === 0 ? 0 : 0.95 * (2 * ((i * 0.6180339887) % 1) - 1)));

/** The cents Unison's voices stand off the note, from the lowest up: Unison's own step, and Analog's fourth power on its row. */
export function fm8UnisonCents(voices: number, step: number, analog: number): number[] {
  const moved = (analog / 100) ** 4 * 100;
  return Array.from({ length: voices }, (_, i) => {
    const rank = (i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2);
    const place = voices % 2 === 1 ? rank : (i % 2 === 0 ? 1 : -1) * (Math.floor(i / 2) + 0.5);
    return place * step + moved * (ANALOG_SEMITONES[i % ANALOG_SEMITONES.length] ?? 0);
  }).sort((a, b) => a - b);
}

/** Where a part's copies stand for voices at some pitches: along them, as wide by the rms as all of them are. */
function copyCents(pitches: readonly number[], count: number): number[] {
  if (count === 1) return [0];
  const mean = (of: readonly number[]): number => of.reduce((sum, value) => sum + value, 0) / of.length;
  const rms = (of: readonly number[]): number => Math.sqrt(mean(of.map((value) => (value - mean(of)) ** 2)));
  const along = Array.from({ length: count }, (_, k) => {
    const place = (k * (pitches.length - 1)) / (count - 1);
    const low = Math.min(pitches.length - 2, Math.floor(place));
    return pitches[low]! + (place - low) * (pitches[low + 1]! - pitches[low]!);
  });
  const wide = rms(along) > 0 ? rms(pitches) / rms(along) : 1;
  return along.map((value) => mean(pitches) + wide * (value - mean(along)));
}

/** A part with this share of the loudest's power is heard to stand still beside others that beat: it has its second copy before any has a third. */
const SINGLE_HEARD = 0.1;

/**
 * The parts of the performance: every part of the structure, the copies Unison has of it and the groups its carriers
 * stand in.
 */
export function stackParts(parts: readonly StackPart[], unison: Fm8Unison, most = PARTS): { placed: PlacedPart[]; notes: Fm8MotionNote[] } {
  const notes: Fm8MotionNote[] = [];
  const powerOf = (part: StackPart): number => part.carriers.reduce((sum, carrier) => sum + carrier.power, 0) + (part.noise?.power ?? 0);
  const ownPower = (part: StackPart): number => powerOf({ ...part, carriers: part.carriers.filter((carrier) => !carrier.added) });
  const voices = Math.max(1, Math.round(unison.voices));
  const step = 100 * fm8UnisonStep(unison.detune);
  const pitches = fm8UnisonCents(voices, step, unison.analog ?? 0);
  const width = pitches[voices - 1]! - pitches[0]!;
  const heard = voices > 1 && (width >= SPAN_HEARD_CENTS || unison.pan !== 0);

  // Unison first: a copy at a time to the part that has the most power a copy.
  const copies = parts.map(() => 1);
  let free = most - parts.length;
  const loudest = Math.max(...parts.map(ownPower));
  while (heard && free > 0) {
    const next = parts.map((part, i) => ({ i, power: copies[i]! < voices ? (ownPower(part) / copies[i]!) * (copies[i] === 1 && ownPower(part) > SINGLE_HEARD * loudest ? 1 / SINGLE_HEARD : 1) : -1 })).sort((a, b) => b.power - a.power)[0]!;
    if (next.power < 0) break;
    copies[next.i]!++;
    free--;
  }
  if (heard) {
    const single = copies.filter((count) => count === 1).length;
    const span = `${width.toFixed(1)} cents from the lowest to the highest`;
    if (single === parts.length) {
      notes.push({ item: "unison", outcome: "dropped", weight: width > 3 || unison.pan > 20 ? "major" : "minor", text: `${voices} voices, ${span}, and no part is left for a copy` });
    } else if (copies.some((count) => count < voices)) {
      notes.push({
        item: "unison",
        outcome: "approximated",
        weight: single > 0 ? "major" : "minor",
        text: `${voices} voices, ${span}, are ${copies.join(" and ")} cop${copies.length === 1 && copies[0] === 1 ? "y" : "ies"} of the part${parts.length > 1 ? "s" : ""}${single === 0 ? " with the same spread" : ""}`,
      });
    }
  }

  // Then the pans: the part whose carriers are furthest from where its one pan has them, a group at a time.
  const groups = parts.map(() => 1);
  const total = parts.reduce((sum, part) => sum + powerOf(part), 0) || 1;
  const off = (i: number, count: number): number => groupsOf(parts[i]!, count).reduce((sum, group) => sum + group.off, 0) / total;
  const splits = (part: StackPart): boolean => part.carriers.every((carrier) => !carrier.modulates);
  for (;;) {
    const next = parts
      .map((part, i) => ({ i, cost: copies[i]!, gain: splits(part) ? off(i, groups[i]!) - off(i, groups[i]! + 1) : 0 }))
      .filter(({ cost, gain }) => cost <= free && gain > PAN_NEAR ** 2)
      .sort((a, b) => b.gain / b.cost - a.gain / a.cost)[0];
    if (!next) break;
    groups[next.i]!++;
    free -= next.cost;
  }
  const left = Math.sqrt(parts.reduce((sum, _, i) => sum + off(i, groups[i]!), 0));
  if (left > PAN_NEAR) {
    notes.push({ item: "pan", outcome: "approximated", weight: left > PAN_FAR ? "major" : "minor", text: `operators that stand apart share a part, and a part has one pan: they are off by ${(100 * left).toFixed(0)}% of the way from the middle to a side, rms` });
  }

  const least = Math.min(...copies);
  const placed: PlacedPart[] = [];
  parts.forEach((part, from) => {
    const count = copies[from]!;
    // As wide as FM8's voices are, by the rms of where they stand, where there are fewer of them.
    const cents = copyCents(pitches, count);
    const spread = count > 1 ? Math.sqrt(((voices + 1) * (count - 1)) / ((voices - 1) * (count + 1))) : 0;
    for (const group of groupsOf(part, groups[from]!)) {
      const silent = part.carriers.filter((carrier) => !group.carriers.includes(carrier)).map((carrier) => carrier.at);
      for (let k = 0; k < count; k++) {
        const place = count > 1 ? ((2 * k) / (count - 1) - 1) * spread : 0;
        const side = Math.max(-1, Math.min(1, place * 0.01 * unison.pan));
        placed.push({
          from,
          silent,
          noiseSilent: part.noise !== null && !group.noise,
          cents: cents[k]!,
          pan: panFor((1 - group.pan) * (1 + side), (1 + group.pan) * (1 - side)),
          downDb: 10 * Math.log10(count / least),
        });
      }
    }
  });
  return { placed, notes };
}

/** The part's Volume byte that is nearest some dB under where it stands. */
export function volumeUnder(volume: number, downDb: number): number {
  const wanted = partVolumeDb(volume) - downDb;
  let best = volume;
  for (let byte = volume - 1; byte >= 1; byte--) if (Math.abs(partVolumeDb(byte) - wanted) < Math.abs(partVolumeDb(best) - wanted) - 1e-9) best = byte;
  return best;
}

/** The intervals a glide is compared over, in semitones. */
const GLIDES = [2, 4, 5, 7, 12];

/** The share of an interval the FS1R has gone at some times, for a Portamento Time (`Machine::portaTick`): an octave more to go is a step more a tick. */
export function fs1rGlide(byte: number, semitones: number, seconds: readonly number[]): number[] {
  const rate = FS1R_PEGTIME[Math.max(0, Math.min(99, (byte * 100) >> 7))]!;
  const words = Math.round((semitones * 1024) / 12);
  const gone: number[] = [];
  let [left, tick] = [words, 0];
  for (const at of seconds) {
    for (; tick < at * TICK_HZ && left > 0; tick++) left = Math.max(0, left - ((left >> 10) + 1) * rate);
    gone.push(1 - left / words);
  }
  return gone;
}

/**
 * The part's Portamento Time, 1 to 127, whose glide is nearest FM8's, and the share of an interval it is off by, rms
 * over two of FM8's time constants.
 */
export function fitGlide(time: number): { time: number; off: number } {
  const constant = fm8GlideSeconds(time);
  const seconds = Array.from({ length: 24 }, (_, i) => ((i + 0.5) / 12) * constant);
  const offOf = (byte: number): number => {
    let sum = 0;
    for (const semitones of GLIDES) fs1rGlide(byte, semitones, seconds).forEach((gone, i) => (sum += (1 - Math.exp(-seconds[i]! / constant) - gone) ** 2));
    return Math.sqrt(sum / (seconds.length * GLIDES.length));
  };
  let best = { time: 1, off: offOf(1) };
  for (let byte = 2; byte <= 127; byte++) {
    const off = offOf(byte);
    if (off < best.off - 1e-9) best = { time: byte, off };
  }
  return best;
}

