// FM8 to FS1R, by Wouter van Nifterick
/**
 * What FM8's controllers do on the parts as the FS1R performance's eight control sets, and the part's Detune.
 *
 * A set sends the sum of its sources to one destination on the parts its switch names. On most destinations the
 * highest set is the one that counts where several name a part (`Machine::ctrlOffset`,
), so two controllers that FM8 adds up on one thing are one set with two
 * sources and one Depth. On the pitch the sets add, and there each controller has its own.
 */

import { PITCH_WORD_CENTS } from "../spectrum/envelope/detune";

import { CONTROL_SOURCES, CONTROL_TO, type Fm8ControlSource, type Fm8ControlWish, type Fm8MotionNote } from "./partMotion";

/** The control sets of a performance. */
const SETS = 8;

export interface Fs1rControlSet {
  /** The sources' switches, 14 bits. */
  sources: number;
  /** The parts' switches, bit 0 part 1. */
  parts: number;
  to: number;
  /** -64 to 63. */
  depth: number;
}

const CONTROL_NAMES: Readonly<Record<Fm8ControlSource, string>> = { aftertouch: "aftertouch", modwheel: "the wheel", breath: "breath", controller1: "controller 1", controller2: "controller 2", pitchbend: "the pitch bend" };
const DESTINATION_NAMES: Readonly<Record<number, string>> = {
  [CONTROL_TO.cutoff]: "the filter's corner",
  [CONTROL_TO.pitch]: "the pitch",
  [CONTROL_TO.egBias]: "the levels",
  [CONTROL_TO.vibrato]: "the vibrato",
  [CONTROL_TO.tremolo]: "the tremolo",
  [CONTROL_TO.lfo2Filter]: "the LFO on the filter",
};

/** The part of the weightiest controller's Depth from which the wheel's is the one they share. */
const WHEEL_LEADS_FROM = 0.25;

/** The sets that do what the parts' controllers are to do, the weightiest eight, and what is said of the rest. */
export function controlSetsFor(wishes: readonly (readonly Fm8ControlWish[])[]): { sets: Fs1rControlSet[]; notes: Fm8MotionNote[] } {
  const notes: Fm8MotionNote[] = [];
  const say = (text: string): void => {
    if (!notes.some((note) => note.text === text)) notes.push({ item: "controllers", outcome: "approximated", weight: "minor", text });
  };
  const merged = new Map<string, Fs1rControlSet & { counts: number; from: string }>();
  wishes.forEach((wished, part) => {
    const groups: Fm8ControlWish[][] = [];
    for (const to of new Set(wished.map((wish) => wish.to))) {
      const there = wished.filter((wish) => wish.to === to);
      if (to === CONTROL_TO.pitch) {
        for (const depth of new Set(there.map((wish) => wish.depth))) groups.push(there.filter((wish) => wish.depth === depth));
        continue;
      }
      // One set for all that go the way of the weightiest: of two sets on one destination the engine plays the later
      // alone (`Machine::ctrlOffset`). At the wheel's Depth, which every
      // keyboard has, unless that is next to nothing beside the weightiest's; otherwise at the weightiest's.
      const weightiest = [...there].sort((a, b) => b.counts - a.counts)[0]!;
      const first = there.find((wish) => wish.from === "modwheel" && wish.depth / weightiest.depth >= WHEEL_LEADS_FROM) ?? weightiest;
      const goes = (wish: Fm8ControlWish): boolean =>
        Math.sign(wish.depth) === Math.sign(first.depth) &&
        // A bend is played for what it is, and another controller's way with it would be another thing.
        ((wish.from === "pitchbend") === (first.from === "pitchbend") || Math.abs(Math.log2(wish.depth / first.depth)) <= 1);
      const along = there.filter(goes);
      const against = there.filter((wish) => !along.includes(wish));
      if (against.length > 0) say(`${against.map((wish) => CONTROL_NAMES[wish.from]).join(" and ")} moves ${DESTINATION_NAMES[to]} another way than ${CONTROL_NAMES[first.from]} and is left out of it`);
      if (along.some((wish) => Math.abs(wish.depth - first.depth) > Math.max(1, 0.3 * Math.abs(first.depth)))) {
        say(`${along.map((wish) => CONTROL_NAMES[wish.from]).join(" and ")} move ${DESTINATION_NAMES[to]} by as much as ${CONTROL_NAMES[first.from]} does`);
      }
      groups.push(along.map((wish) => ({ ...wish, depth: first.depth })));
    }
    for (const group of groups) {
      const sources = group.reduce((bits, wish) => bits | CONTROL_SOURCES[wish.from], 0);
      const { to, depth } = group[0]!;
      const key = `${sources} ${to} ${depth}`;
      const there = merged.get(key) ?? { sources, parts: 0, to, depth, counts: 0, from: group.map((wish) => CONTROL_NAMES[wish.from]).join(" and ") };
      there.parts |= 1 << part;
      there.counts += Math.max(...group.map((wish) => wish.counts));
      merged.set(key, there);
    }
  });
  const all = [...merged.values()].sort((a, b) => b.counts - a.counts);
  for (const left of all.slice(SETS)) say(`what ${left.from} does to ${DESTINATION_NAMES[left.to]} is left out: the performance has eight control sets`);
  return { sets: all.slice(0, SETS).map(({ sources, parts, to, depth }) => ({ sources, parts, to, depth })), notes };
}

/** The cents a part's Detune byte, 64 none, moves its notes on a key (`Machine::computePitch`). */
export function partDetuneCents(byte: number, key = 60): number {
  const by = byte - 64;
  if (by === 0) return 0;
  const words = Math.trunc(Math.max(1, Math.abs(by) * (15 - ((key >> 3) & 15))) / 15);
  return Math.sign(by) * words * PITCH_WORD_CENTS;
}

/** The part's Detune byte that moves middle C nearest a number of cents, and of those that do the one nearest it two octaves up, where a cent beats fastest. */
export function partDetuneFor(cents: number): number {
  let best = 64;
  for (let byte = 1; byte <= 127; byte++) {
    const closer = (key: number): number => Math.abs(partDetuneCents(byte, key) - cents) - Math.abs(partDetuneCents(best, key) - cents);
    const at = [closer(60), closer(84), Math.abs(byte - 64) - Math.abs(best - 64)].find((difference) => Math.abs(difference) > 1e-9) ?? 0;
    if (at < 0) best = byte;
  }
  return best;
}
