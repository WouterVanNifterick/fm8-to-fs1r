// FM8 to FS1R, by Wouter van Nifterick
/**
 * What an FM8 preset's matrix routes: which operators are heard, the links among the six FM operators, and whether
 * an algorithm of a fixed-algorithm instrument holds those links as they are.
 *
 * FM8 has no algorithms. Every operator may feed every other, itself and the output, each link at its own amount,
 * and X (noise and saturator) and Z (the two filters) sit in the same matrix. An instrument with algorithms has a
 * fixed set of link patterns, one level for all that an operator sends, and operators that either sound or
 * modulate. The tests here are about the pattern only; `fm8ModulatorsSendOneAmount` adds the amounts.
 */

import { FM8_OPERATORS, type Fm8Preset } from "./model";

/** Matrix indices of the nodes that are not FM operators. */
const X = 6;
const Z = 7;
const OUT = 8;
const IN = 10;
const FM_OPERATORS = 6;

/** What a preset routes in the corners taken together. */
export interface Fm8Routing {
  /**
   * `link[source][destination]`: the entry is not 0 in one of the corners, and in that corner both ends are on.
   * Sources A to F, X, Z by 0 to 7 and In by 10; destinations A to F, X, Z and Out by 0 to 8.
   */
  link: boolean[][];
  /** A to F, X and Z by 0 to 7: on, making or passing sound, and reaching Out. X makes sound by its noise. */
  heard: boolean[];
  /** The audio input is on and reaches Out. */
  inputHeard: boolean;
}

/**
 * The routing of a preset in some of its morph corners, taken together: a link counts when one of the corners has
 * it.
 * @param corners indices into the preset's corners; all four when left out
 */
export function fm8Routing(preset: Fm8Preset, corners: readonly number[] = [0, 1, 2, 3]): Fm8Routing {
  const link = Array.from({ length: 11 }, () => new Array<boolean>(9).fill(false));
  let noise = false;
  for (const c of corners) {
    const corner = preset.corners[c]!;
    const on = (node: number): boolean =>
      node === OUT ? true : node === IN ? corner.globals.inputOn !== 0 : corner.operators[FM8_OPERATORS[node]!].on !== 0;
    for (const source of [0, 1, 2, 3, 4, 5, X, Z, IN]) {
      for (let destination = 0; destination <= OUT; destination++) {
        if (corner.matrix[source]![destination] !== 0 && on(source) && on(destination)) link[source]![destination] = true;
      }
    }
    if (on(X) && corner.globals.noiseAmplitude !== 0) noise = true;
  }

  const on = new Array<boolean>(11).fill(false);
  for (const c of corners) {
    const corner = preset.corners[c]!;
    for (let op = 0; op < FM_OPERATORS; op++) if (corner.operators[FM8_OPERATORS[op]!].on !== 0) on[op] = true;
    if (corner.globals.inputOn !== 0) on[IN] = true;
  }
  return fm8RoutingOfLinks(link, on, noise);
}

/**
 * The routing that a table of links makes.
 * @param link `link[source][destination]` as in `Fm8Routing`
 * @param on A to F by 0 to 5 and In by 10: the node is on
 * @param noise X makes noise
 */
export function fm8RoutingOfLinks(link: boolean[][], on: readonly boolean[], noise: boolean): Fm8Routing {
  // What makes or passes sound: the FM operators that are on, the input, X with noise, and X or Z fed by one of them.
  const sounding = new Array<boolean>(11).fill(false);
  for (let op = 0; op < FM_OPERATORS; op++) sounding[op] = on[op] === true;
  sounding[IN] = on[IN] === true;
  sounding[X] = noise;
  for (let changed = true; changed; ) {
    changed = false;
    for (const node of [X, Z]) {
      if (sounding[node]) continue;
      if ([0, 1, 2, 3, 4, 5, X, Z, IN].some((source) => source !== node && sounding[source] && link[source]![node])) {
        sounding[node] = true;
        changed = true;
      }
    }
  }

  const reaches = new Array<boolean>(11).fill(false);
  for (let changed = true; changed; ) {
    changed = false;
    for (const node of [0, 1, 2, 3, 4, 5, X, Z, IN]) {
      if (reaches[node] || !sounding[node]) continue;
      const through = [0, 1, 2, 3, 4, 5, X, Z].some((next) => next !== node && link[node]![next] && reaches[next]);
      if (link[node]![OUT] || through) {
        reaches[node] = true;
        changed = true;
      }
    }
  }
  return { link, heard: reaches.slice(0, 8), inputHeard: reaches[IN]! };
}

/** The links among the FM operators that are heard, as an instrument with algorithms would have to hold them. */
export interface Fm8FmShape {
  /** The operators, as indices into A to F. After `fm8SplitSoundingModulators` one index can stand twice. */
  operators: number[];
  /** `links[i][j]`: `operators[i]` modulates `operators[j]`; `links[i][i]` is an operator on itself. */
  links: boolean[][];
  /** `operators[i]` goes to Out, straight or through X or Z. */
  carrier: boolean[];
}

/** The FM operators a routing has heard, their links and which of them sound. */
export function fm8FmShape(routing: Fm8Routing): Fm8FmShape {
  const operators = [0, 1, 2, 3, 4, 5].filter((op) => routing.heard[op]);
  return {
    operators,
    links: operators.map((from) => operators.map((to) => routing.link[from]![to]!)),
    carrier: operators.map(
      (op) =>
        routing.link[op]![OUT]! || (routing.link[op]![X]! && routing.heard[X]!) || (routing.link[op]![Z]! && routing.heard[Z]!),
    ),
  };
}

function permutations(n: number): number[][] {
  if (n === 0) return [[]];
  const out: number[][] = [];
  const walk = (taken: number[], left: number[]): void => {
    if (left.length === 0) out.push(taken);
    for (let i = 0; i < left.length; i++) walk([...taken, left[i]!], [...left.slice(0, i), ...left.slice(i + 1)]);
  };
  walk([], Array.from({ length: n }, (_, i) => i));
  return out;
}
const PERMUTATIONS = [0, 1, 2, 3, 4, 5, 6].map(permutations);

function shapeText(shape: Fm8FmShape, order: readonly number[]): string {
  const n = shape.operators.length;
  const place = new Array<number>(n);
  order.forEach((op, i) => (place[op] = i + 1));
  const carriers: number[] = [];
  const links: string[] = [];
  const loops: string[] = [];
  for (let i = 0; i < n; i++) {
    if (shape.carrier[i]) carriers.push(place[i]!);
    for (let j = 0; j < n; j++) {
      if (!shape.links[i]![j]) continue;
      if (i === j) loops.push(`${place[i]}`);
      else links.push(`${place[i]}>${place[j]}`);
    }
  }
  return `${n} operators, sounding ${carriers.sort().join(" ") || "none"}, links ${links.sort().join(" ") || "none"}, on itself ${loops.sort().join(" ") || "none"}`;
}

/**
 * A shape in words that do not depend on which letters the operators have: of all ways to number the operators,
 * the one whose text sorts first. Two presets have the same text exactly when their links are the same pattern.
 */
export function fm8ShapeKey(shape: Fm8FmShape): string {
  const n = shape.operators.length;
  if (n > 6) throw new Error("a shape key is for the six FM operators as they are");
  let best: string | null = null;
  for (const order of PERMUTATIONS[n]!) {
    const text = shapeText(shape, order);
    if (best === null || text < best) best = text;
  }
  return best!;
}

/** The same in FM8's letters, such as "E>F F>Out F>F". */
export function fm8ShapeLetters(shape: Fm8FmShape): string {
  const out: string[] = [];
  shape.operators.forEach((from, i) => {
    shape.operators.forEach((to, j) => {
      if (shape.links[i]![j]) out.push(`${FM8_OPERATORS[from]}>${FM8_OPERATORS[to]}`);
    });
    if (shape.carrier[i]) out.push(`${FM8_OPERATORS[from]}>Out`);
  });
  return out.join(" ");
}

/** One algorithm of an instrument that has them, operators counted from 0. */
export interface Fm8Algorithm {
  operators: number;
  /** `[from, to]`: `from` modulates `to`. */
  links: readonly (readonly [number, number])[];
  /** The operators that sound. They modulate nothing. */
  carriers: readonly number[];
  /** The one feedback loop, from an operator's output to an operator's input, or none. */
  loop: readonly [number, number] | null;
}

/** An algorithm that holds a shape: its number counted from 1, and for each of the shape's operators the algorithm's. */
export interface Fm8Holder {
  algorithm: number;
  map: number[];
}

/**
 * The first algorithm that holds a shape as it is: each of the shape's operators on one of the algorithm's, so
 * that between them the algorithm has the shape's links and no others, an operator sounds exactly when the
 * algorithm's does, and a link of an operator back to itself or to an operator before it lies on the algorithm's
 * feedback loop. The algorithm's loop may stay unused (feedback 0), and its other operators are left silent.
 * @returns null when no algorithm holds the shape
 */
export function fm8ShapeHolder(shape: Fm8FmShape, algorithms: readonly Fm8Algorithm[]): Fm8Holder | null {
  const n = shape.operators.length;
  for (let a = 0; a < algorithms.length; a++) {
    const algorithm = algorithms[a]!;
    if (n > algorithm.operators) continue;
    const link = Array.from({ length: algorithm.operators }, () => new Array<boolean>(algorithm.operators).fill(false));
    for (const [from, to] of algorithm.links) link[from]![to] = true;
    const sounds = new Array<boolean>(algorithm.operators).fill(false);
    for (const op of algorithm.carriers) sounds[op] = true;
    const loop = algorithm.loop;
    const fits = (i: number, j: number, mi: number, mj: number): boolean => {
      if (link[mi]![mj]) return shape.links[i]![j]!;
      if (loop && loop[0] === mi && loop[1] === mj) return true;
      return !shape.links[i]![j];
    };
    const map = new Array<number>(n).fill(-1);
    const used = new Array<boolean>(algorithm.operators).fill(false);
    const place = (i: number): boolean => {
      if (i === n) return true;
      for (let t = 0; t < algorithm.operators; t++) {
        if (used[t] || sounds[t] !== shape.carrier[i]) continue;
        if (!fits(i, i, t, t)) continue;
        let ok = true;
        for (let j = 0; j < i && ok; j++) ok = fits(i, j, t, map[j]!) && fits(j, i, map[j]!, t);
        if (!ok) continue;
        map[i] = t;
        used[t] = true;
        if (place(i + 1)) return true;
        used[t] = false;
      }
      map[i] = -1;
      return false;
    };
    if (place(0)) return { algorithm: a + 1, map };
  }
  return null;
}

/**
 * A shape in which every operator that both sounds and modulates is two: one that sounds and one that modulates,
 * both fed as the one was. That is what an instrument whose operators do one or the other needs.
 * @returns null when such an operator also feeds itself, since its feedback would be needed twice
 */
export function fm8SplitSoundingModulators(shape: Fm8FmShape): Fm8FmShape | null {
  const n = shape.operators.length;
  const both = shape.operators.map((_, i) => shape.carrier[i]! && shape.links[i]!.some((to, j) => to && j !== i));
  if (both.some((is, i) => is && shape.links[i]![i])) return null;
  const operators = [...shape.operators];
  const carrier = shape.carrier.map((sounds, i) => sounds && !both[i]);
  const copyOf: number[] = [];
  both.forEach((is, i) => {
    if (!is) return;
    copyOf.push(i);
    operators.push(shape.operators[i]!);
    carrier.push(true);
  });
  const total = operators.length;
  const links = Array.from({ length: total }, () => new Array<boolean>(total).fill(false));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) links[i]![j] = shape.links[i]![j]!;
  copyOf.forEach((original, k) => {
    for (let from = 0; from < n; from++) if (from !== original && shape.links[from]![original]) links[from]![n + k] = true;
  });
  return { operators, links, carrier };
}

/** What a routing's loops are. */
export interface Fm8Loops {
  /** FM operators heard that feed themselves. */
  onItself: number;
  /** A loop runs through more than one FM operator, over FM operators only. */
  throughOperators: boolean;
  /** A loop runs through X or Z. */
  throughXOrZ: boolean;
}

/** The loops among the nodes a routing has heard. */
export function fm8Loops(routing: Fm8Routing): Fm8Loops {
  const nodes = [0, 1, 2, 3, 4, 5, X, Z].filter((node) => routing.heard[node]);
  const closure = (members: readonly number[]): boolean[][] => {
    const reach = Array.from({ length: 8 }, () => new Array<boolean>(8).fill(false));
    for (const a of members) for (const b of members) if (a !== b && routing.link[a]![b]) reach[a]![b] = true;
    for (const k of members) for (const a of members) for (const b of members) if (reach[a]![k] && reach[k]![b]) reach[a]![b] = true;
    return reach;
  };
  const fm = nodes.filter((node) => node < FM_OPERATORS);
  const amongFm = closure(fm);
  const amongAll = closure(nodes);
  return {
    onItself: fm.filter((op) => routing.link[op]![op]).length,
    throughOperators: fm.some((op) => amongFm[op]![op]),
    throughXOrZ: [X, Z].some((node) => routing.heard[node] && (amongAll[node]![node] || routing.link[node]![node])),
  };
}

/**
 * Whether every operator of a shape sends one amount to all the operators it modulates, in each of the corners
 * taken. An instrument with algorithms has one level for all an operator sends.
 */
export function fm8ModulatorsSendOneAmount(preset: Fm8Preset, shape: Fm8FmShape, corners: readonly number[] = [0, 1, 2, 3]): boolean {
  for (const c of corners) {
    const corner = preset.corners[c]!;
    for (let i = 0; i < shape.operators.length; i++) {
      const amounts = new Set<number>();
      for (let j = 0; j < shape.operators.length; j++) {
        if (i === j || !shape.links[i]![j]) continue;
        const amount = corner.matrix[shape.operators[i]!]![shape.operators[j]!]!;
        if (amount !== 0) amounts.add(amount);
      }
      if (amounts.size > 1) return false;
    }
  }
  return true;
}
