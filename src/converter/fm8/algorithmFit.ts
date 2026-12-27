// FM8 to FS1R, by Wouter van Nifterick
/**
 * Fitting the FM operators of an FM8 preset onto an algorithm by rewiring: which algorithm plays the same sound,
 * and which of its operators plays which of FM8's.
 *
 * An algorithm does not have to have FM8's links as they are drawn. What it has to do is make every operator
 * that sounds receive what it receives in FM8. Three things widen what fits, and none of them changes the sound:
 *
 * - **Copies.** An operator whose output goes to two places can stand on two of the algorithm's operators, each
 *   copy fed by its own copies of whatever feeds the original. Two operators with the same settings and the same
 *   modulators put out the same signal, so the copy is the original. That is how an operator that both sounds and
 *   modulates fits (one copy sounds, one modulates), and one that sends two amounts (a copy for each amount). An
 *   instrument with eight operators has two more than FM8 to spend on it.
 * - **Silent operators.** An algorithm's operator at level 0 sends nothing, so the algorithm's own links from it
 *   are not there.
 * - **Parts.** Operators that sound and share no modulator can go to separate voices that play together.
 *
 * Two more change the sound, and a caller turns them on knowingly: an operator's feedback on itself can go to
 * the operator's waveform where the algorithm's one loop is taken or elsewhere (`feedbackOnWaveform`), and links
 * can be left out, the weakest first, until the rest fits (`fm8FitByDropping`). A loop through more than one
 * operator fits only that way, but for the two algorithms whose own loop runs over more than one.
 */

import { FM8_INDEX_AT_100, fm8EnvelopeLevels, fm8EnvelopeShape, fm8NoteHz, FM8_SELF_INDEX_AT_100 } from "./fm8Laws";
import { fm8WaveAt } from "./fm8Waves";
import { FM8_OPERATORS, type Fm8Preset } from "./model";
import { fm8LinkWeights, fm8MorphWeights, fm8OperatorHz, fm8StartPhase, fm8WaveformAt } from "./morph";
import { fm8FmShape, fm8RoutingOfLinks, type Fm8Algorithm, type Fm8FmShape } from "./routing";

const X = 6;
const Z = 7;
const OUT = 8;
const IN = 10;

/** The FM operators heard at a preset's saved morph position, their links, and the amounts on them. */
export interface Fm8FmGraph extends Fm8FmShape {
  /** `amounts[i][j]`: what `operators[i]` sends to `operators[j]`, 0 to 100, 0 where there is no link. */
  amounts: number[][];
  /**
   * What `operators[i]` sends to Out, straight and through X and Z together, as the amount that gives the same
   * gain: 0 to 100, and past it where the ways add up.
   */
  out: number[];
  /** The share of `out`'s gain that passed Z on its way, 0 to 1. */
  outThroughZ: number[];
  /** What `operators[i]` sends into X and into Z, 0 to 100: already counted in `out` and `amounts`. */
  toX: number[];
  toZ: number[];
  /** The frequency `operators[i]` turns at on note 60, in hertz: 0 for one that stands still, as FM8 has every one whose offset takes it under zero. */
  hertz: number[];
  /** What `operators[i]` has of its level where its envelope has the most: the rms over half a second, 1 for one that stays up. */
  lasting: number[];
}

/** The matrix at a preset's saved morph position. */
export interface Fm8SavedMatrix {
  /** By `FM8_MATRIX_NODES`: whether the node is on in a corner that counts. X stands for its noise alone. */
  on: boolean[];
  /** X is on with a noise amplitude in a corner that counts. */
  noise: boolean;
  /** `amounts[source][destination]`, 0 to 100, destinations up to Out. */
  amounts: number[][];
}

/**
 * Every amount of the matrix at the saved morph position: the gains blend, which go by an amount's square, and a corner
 * counts for a link where the link's sender is on in it (-*.md). A link into an operator that is
 * off in every corner that counts is none.
 */
export function fm8SavedMatrix(preset: Fm8Preset): Fm8SavedMatrix {
  const weights = fm8MorphWeights(preset);
  const linkWeights = Array.from({ length: 11 }, (_, source) => Array.from({ length: 9 }, (_, destination) => fm8LinkWeights(preset, source, destination)));
  const on = new Array<boolean>(11).fill(false);
  const amounts = Array.from({ length: 11 }, () => new Array<number>(9).fill(0));
  const arrives = new Array<boolean>(9).fill(false);
  let noise = false;
  preset.corners.forEach((corner, c) => {
    if (weights[c] === 0) return;
    const onHere = (node: number): boolean =>
      node === OUT ? true : node === IN ? corner.globals.inputOn !== 0 : corner.operators[FM8_OPERATORS[node]!].on !== 0;
    for (const node of [0, 1, 2, 3, 4, 5, IN]) if (onHere(node)) on[node] = true;
    if (onHere(X) && corner.globals.noiseAmplitude !== 0) noise = true;
    for (let destination = 0; destination <= OUT; destination++) if (onHere(destination)) arrives[destination] = true;
    for (const source of [0, 1, 2, 3, 4, 5, X, Z, IN]) {
      if (!onHere(source)) continue;
      for (let destination = 0; destination <= OUT; destination++) amounts[source]![destination]! += linkWeights[source]![destination]![c]! * corner.matrix[source]![destination]! ** 2;
    }
  });
  const saved = { on, noise, amounts: amounts.map((row) => row.map((squared, destination) => (arrives[destination] ? Math.sqrt(squared) : 0))) };
  silenceTheStanding(preset, saved);
  return saved;
}

const HIGHEST_NOTE_HZ = fm8NoteHz(127);
/**
 * Leaves out what an operator sends that stands still with nothing to move it. It stays where it starts:
 * a sine at its own start is nothing at all, whatever it feeds itself, and another waveform is a level that is not heard and turns
 * what it modulates by a part of a turn. The FS1R's slowest operator creeps on, and feedback makes a noise of it
 *.
 */
function silenceTheStanding(preset: Fm8Preset, { on, noise, amounts }: Fm8SavedMatrix): void {
  const standing = [0, 1, 2, 3, 4, 5].filter((operator) => on[operator] && fm8OperatorHz(preset, operator, HIGHEST_NOTE_HZ) === 0);
  for (let again = true; again; ) {
    again = false;
    for (const operator of standing) {
      const row = amounts[operator]!;
      if (row.every((amount) => amount === 0)) continue;
      if (amounts.some((from, source) => source !== operator && (source === X ? noise || amounts.some((into) => into[X]! > 0) : true) && from[operator]! > 0)) continue;
      const starts = fm8WaveAt(fm8WaveformAt(preset, operator), fm8StartPhase(preset, operator));
      if (Math.abs(starts) > 1e-3 && (row[operator]! > 0 || row[X]! > 0)) continue;
      row.fill(0);
      again = true;
    }
  }
}

/** What passes Z comes out this much under the same amounts sent straight to Out, at Resonance 50. */
const THROUGH_Z = 10 ** (-2.9 / 20);

/**
 * What a pass through Z keeps, as gains. On the way to Out, from Z straight or on through X, it is one gain: the
 * level the filter that stands for Z is set against. On the way into an operator it is what Z leaves of the
 * sending operator's own partial, by operator A to F, since nothing filters a modulator on the FS1R: FM8
 * modulates with exactly that much of a sine that passes Z.
 */
export interface Fm8ThroughZ {
  toOut: number;
  into: readonly number[];
}

const flatThroughZ = (gain: number): Fm8ThroughZ => ({ toOut: gain, into: [gain, gain, gain, gain, gain, gain] });

/**
 * What X's saturator leaves of what passes it, by operator A to F: the amplitude an operator's own partial
 * leaves X with over the amplitude it went in with (`fm8SaturatorPass`). All ones is a wire, which is what X is
 * with the Saturator Bypass on.
 */
export type Fm8ThroughX = readonly number[];

const WIRE: Fm8ThroughX = [1, 1, 1, 1, 1, 1];

/**
 * What each operator A to F brings to X's input, as an amplitude with 1 an operator at an amount of 100: what
 * it sends there itself and what comes on from Z, the way round through X and Z again left out.
 */
export function fm8IntoX(saved: Fm8SavedMatrix, through: Fm8ThroughZ | boolean = false): number[] {
  const g = (source: number, destination: number): number => (saved.amounts[source]![destination]! / 100) ** 2;
  const kept = typeof through === "boolean" ? (through ? 1 : THROUGH_Z) : through.toOut;
  return [0, 1, 2, 3, 4, 5].map((source) => (saved.on[source] ? g(source, X) + kept * g(source, Z) * g(Z, X) : 0));
}

/**
 * What the FM operators send each other and to Out once X and Z are taken as wires: `gain[source][destination]`,
 * sources A to F, destinations A to F and Out (index 6), as linear gains (an amount of 100 is 1). Index 7 is the
 * part of the gain to Out that passed Z.
 *
 * FM8's X and Z are places in the matrix like any operator: what goes into them comes out to Out, to each other
 * and into operators, where it modulates as an operator's output does. Taken as wires, an operator that sends
 * into Z and Z into another operator is a link between the two, and one that sends into Z and Z to Out is on its
 * way to Out. Of X's saturator only the gains of `saturated` are in here, and of Z's filters only the gains of
 * `through`.
 * @param through the gains of a pass through Z; `true` for a bypassed filter, which keeps everything, and `false`
 *   for the 2.9 dB FM8 loses there at its default Resonance
 * @param saturated the gains of a pass through X; left out, X is a wire
 */
export function fm8WiredGains(saved: Fm8SavedMatrix, through: Fm8ThroughZ | boolean = false, saturated: Fm8ThroughX = WIRE): number[][] {
  const g = (source: number, destination: number): number => (saved.amounts[source]![destination]! / 100) ** 2;
  const kept = typeof through === "boolean" ? flatThroughZ(through ? 1 : THROUGH_Z) : through;
  return [0, 1, 2, 3, 4, 5].map((source) => {
    // What the saturator leaves of the source, whichever way it came into X.
    const sat = saturated[source]!;
    // What a unit of the source brings to Z's input, fed by the source and by X, where a pass through Z keeps `k`.
    const arriving = (k: number): number => (g(source, Z) + g(X, Z) * sat * g(source, X)) / (1 - Math.min(0.99, k * g(X, Z) * sat * g(Z, X)));
    // On the way into an operator: what the source leaves at Z's and at X's outputs.
    const z = kept.into[source]! * arriving(kept.into[source]!);
    const x = sat * (g(source, X) + g(Z, X) * z);
    // On the way to Out: from Z straight, or from Z on through X.
    const throughZ = kept.toOut * arriving(kept.toOut) * (g(Z, OUT) + g(Z, X) * sat * g(X, OUT));
    return [
      ...[0, 1, 2, 3, 4, 5].map((destination) => g(source, destination) + x * g(X, destination) + z * g(Z, destination)),
      g(source, OUT) + sat * g(source, X) * g(X, OUT) + throughZ,
      throughZ,
    ];
  });
}

/**
 * The graph of a preset at its saved morph position (`fm8SavedMatrix`), with X and Z taken as wires
 * (`fm8WiredGains`): an amount is the one that gives the gain the link has straight and through X and Z together.
 * An operator's way back to itself through X or Z counts into its feedback, at the index a link between two
 * operators has.
 *
 * With `dropBelowDb` a link is left out when what it adds lies more than that many dB down:
 * - a link into an operator, when the first pair of sidebands it makes lies that far below the operator's own
 *   partial with the sender at full level (half the index in radians, as a ratio);
 * - a link to Out, when the operator's amplitude lies that far below the loudest link to Out.
 * It is a stand-in for hearing: no envelope, level or masking is looked at.
 * @param dropBelowDb left out: every link that is not 0 counts
 */
export function fm8FmGraph(preset: Fm8Preset, dropBelowDb?: number, through?: Fm8ThroughZ, saturated?: Fm8ThroughX): Fm8FmGraph {
  const saved = fm8SavedMatrix(preset);
  const gains = fm8WiredGains(saved, through ?? preset.globals.filterBypass !== 0, saturated);
  const TO_OUT = 6;

  /** The amount, 0 to 100 and past it, that alone gives what the link has straight and through X and Z. */
  const amount = (source: number, destination: number): number => {
    if (destination === OUT) return 100 * Math.sqrt(gains[source]![TO_OUT]!);
    if (source !== destination) return 100 * Math.sqrt(gains[source]![destination]!);
    const straight = (saved.amounts[source]![source]! / 100) ** 2;
    return 100 * Math.sqrt(straight + ((gains[source]![source]! - straight) * FM8_INDEX_AT_100) / FM8_SELF_INDEX_AT_100);
  };
  const below = (ratio: number): boolean => ratio === 0 || (dropBelowDb !== undefined && 20 * Math.log10(ratio) < -dropBelowDb);
  let loudest = 0;
  for (let source = 0; source < 6; source++) if (saved.on[source]) loudest = Math.max(loudest, gains[source]![TO_OUT]!);

  const kept = (source: number, destination: number): boolean => {
    if (destination === OUT) return !below(loudest === 0 ? 0 : gains[source]![TO_OUT]! / loudest);
    const index = (source === destination ? FM8_SELF_INDEX_AT_100 : FM8_INDEX_AT_100) * (amount(source, destination) / 100) ** 2;
    return !below(index / 2);
  };
  const link = Array.from({ length: 11 }, () => new Array<boolean>(9).fill(false));
  for (let source = 0; source < 6; source++) {
    for (const destination of [0, 1, 2, 3, 4, 5, OUT]) link[source]![destination] = kept(source, destination);
  }

  const shape = fm8FmShape(fm8RoutingOfLinks(link, saved.on, false));
  const sent = (to: number): number[] => shape.operators.map((op) => saved.amounts[op]![to]!);
  return {
    ...shape,
    amounts: shape.operators.map((from) => shape.operators.map((to) => (link[from]![to] ? amount(from, to) : 0))),
    out: shape.operators.map((op) => (link[op]![OUT] ? amount(op, OUT) : 0)),
    outThroughZ: shape.operators.map((op) => (link[op]![OUT] && gains[op]![TO_OUT]! > 0 ? gains[op]![TO_OUT + 1]! / gains[op]![TO_OUT]! : 0)),
    toX: sent(X),
    toZ: sent(Z),
    hertz: shape.operators.map((op) => fm8OperatorHz(preset, op, fm8NoteHz(60 + Math.round(preset.globals.pitchTranspose)))),
    lasting: shape.operators.map((op) => lastingOf(preset, op)),
  };
}

/** An operator's envelope over a key held for as long as this, in steps of a hundredth of a second, and the stretch its level is taken over. */
const HELD_STEPS = 2000;
const STRETCH_STEPS = 50;

function lastingOf(preset: Fm8Preset, operator: number): number {
  const { envelope, parameters } = preset.operators[FM8_OPERATORS[operator]!];
  const levels = fm8EnvelopeLevels(fm8EnvelopeShape(envelope, parameters), { stepSeconds: 0.01, steps: HELD_STEPS });
  let power = 0;
  let most = 0;
  for (let i = 0; i < HELD_STEPS; i++) {
    power += levels[i]! ** 2 - (i >= STRETCH_STEPS ? levels[i - STRETCH_STEPS]! ** 2 : 0);
    if (i >= STRETCH_STEPS - 1) most = Math.max(most, power);
  }
  return Math.max(1e-4, Math.sqrt(most / STRETCH_STEPS));
}

/** The graph without the operators that neither sound nor reach one that does. */
function pruned(graph: Fm8FmGraph): Fm8FmGraph {
  const n = graph.operators.length;
  const heard = [...graph.carrier];
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < n; i++) {
      if (heard[i]) continue;
      if (graph.links[i]!.some((to, j) => to && j !== i && heard[j])) {
        heard[i] = true;
        changed = true;
      }
    }
  }
  const keep = heard.flatMap((is, i) => (is ? [i] : []));
  const pick = <T>(row: readonly T[]): T[] => keep.map((i) => row[i]!);
  return {
    operators: pick(graph.operators),
    links: keep.map((i) => pick(graph.links[i]!)),
    carrier: pick(graph.carrier),
    amounts: keep.map((i) => pick(graph.amounts[i]!)),
    out: pick(graph.out),
    outThroughZ: pick(graph.outThroughZ),
    toX: pick(graph.toX),
    toZ: pick(graph.toZ),
    hertz: pick(graph.hertz),
    lasting: pick(graph.lasting),
  };
}

/**
 * The part of a graph that some of its sounding operators need: those operators and everything that reaches
 * them. The others no longer sound here; one of them stays only where it modulates.
 * @param sounding indices into the graph's operators
 */
export function fm8GraphOf(graph: Fm8FmGraph, sounding: readonly number[]): Fm8FmGraph {
  const carrier = graph.carrier.map((is, i) => is && sounding.includes(i));
  return pruned({ ...graph, carrier, out: graph.out.map((amount, i) => (carrier[i] ? amount : 0)) });
}

/**
 * A graph in which operators feed each other in a ring, with the ring gone round once: an operator of it stands twice,
 * the second time with only what comes from outside the ring, and that one feeds the ring. No algorithm of the FS1R but
 * two has a ring over more than one operator, and what the first turn adds is most of what is heard of a weak one.
 * One graph for each operator that can be the one that stands twice, the loudest to Out first; none without a ring.
 */
export function fm8Unrolled(graph: Fm8FmGraph): Fm8FmGraph[] {
  const n = graph.operators.length;
  if (n >= UNROLLED_MOST) return [];
  const reaches = graph.links.map((row) => row.map((is) => is));
  for (let via = 0; via < n; via++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) reaches[i]![j] ||= reaches[i]![via]! && reaches[via]![j]!;
  const inRing = (i: number, j: number): boolean => i !== j && reaches[i]![j]! && reaches[j]![i]!;
  const all = graph.operators.map((_, i) => i);
  const anchors = all.filter((i) => all.some((j) => inRing(i, j))).sort((a, b) => graph.out[b]! - graph.out[a]! || a - b);
  return anchors.flatMap((anchor) => {
    const more = <T>(row: readonly T[], one: T): T[] => [...row, one];
    // What the ring's operators get from the anchor comes from its second standing.
    const row = <T>(rows: readonly (readonly T[])[], none: T): T[][] => [
      ...rows.map((from, i) => more(from.map((value, j) => (i === anchor && inRing(anchor, j) ? none : value)), inRing(anchor, i) || i === anchor ? none : from[anchor]!)),
      [...rows[anchor]!.map((value, j) => (inRing(anchor, j) ? value : none)), rows[anchor]![anchor]!],
    ];
    const once: Fm8FmGraph = {
      operators: more(graph.operators, graph.operators[anchor]!),
      links: row(graph.links, false),
      carrier: more(graph.carrier, false),
      amounts: row(graph.amounts, 0),
      out: more(graph.out, 0),
      outThroughZ: more(graph.outThroughZ, 0),
      toX: more(graph.toX, 0),
      toZ: more(graph.toZ, 0),
      hertz: more(graph.hertz, graph.hertz[anchor]!),
      lasting: more(graph.lasting, graph.lasting[anchor]!),
    };
    const further = fm8Unrolled(once);
    return further.length > 0 ? further.slice(0, 1) : [once];
  });
}
/** The most operators of a graph that is still unrolled: a voice has eight. */
const UNROLLED_MOST = 8;

export interface Fm8FitOptions {
  /** One of FM8's operators may stand on more than one of the algorithm's. */
  copies: boolean;
  /**
   * An operator's feedback on itself needs no place in the algorithm: where the algorithm's loop does not hold
   * it, the operator's waveform is to take it. Off, the loop must hold it, so a graph fits with one such operator
   * at most.
   */
  feedbackOnWaveform: boolean;
  /**
   * An algorithm's operator has one level for all it sends. Two amounts count as one level when their indices
   * are within this many dB. Left out, amounts are not looked at.
   */
  sameLevelDb?: number;
}

/** An algorithm that plays a graph. */
export interface Fm8Fit {
  /** Counted from 1. */
  algorithm: number;
  /** For each of the algorithm's operators the graph's operator it plays, as an index into `graph.operators`, or -1 when it is silent. */
  plays: number[];
  /** The algorithm's operator whose feedback the algorithm's loop holds (for a loop over two operators, the one it starts from), or -1 when the loop is not used. */
  loopHolds: number;
  /** The algorithm's operators that play an operator with feedback the loop does not hold. */
  feedbackOnWaveform: number[];
}

/** Fits found before an algorithm is left: enough to find the one whose loop holds the strongest feedback. */
const FITS_PER_ALGORITHM = 2000;

/** What a fit needs of an algorithm, worked out once. */
interface Prepared {
  targets: number[][];
  modulators: number[][];
  sounds: boolean[];
  /** Every operator after all that it modulates, so an operator is placed knowing what it has to feed. */
  order: number[];
  /** By step of `order`: the operators whose every feeder is placed by then, so what they receive can be checked. */
  settledAt: number[][];
  lastCarrierStep: number;
  /** The most operators that feed one operator, the loop over two counted. */
  mostFeeders: number;
}
const PREPARED = new WeakMap<Fm8Algorithm, Prepared>();

function prepare(algorithm: Fm8Algorithm): Prepared {
  const known = PREPARED.get(algorithm);
  if (known) return known;
  const size = algorithm.operators;
  const targets: number[][] = Array.from({ length: size }, () => []);
  const modulators: number[][] = Array.from({ length: size }, () => []);
  for (const [from, to] of algorithm.links) {
    targets[from]!.push(to);
    modulators[to]!.push(from);
  }
  const sounds = new Array<boolean>(size).fill(false);
  for (const op of algorithm.carriers) sounds[op] = true;
  const loop = algorithm.loop;
  const order: number[] = [];
  const position = new Array<number>(size).fill(-1);
  while (order.length < size) {
    const before = order.length;
    for (let t = 0; t < size; t++) {
      if (position[t]! >= 0 || !targets[t]!.every((target) => position[target]! >= 0)) continue;
      position[t] = order.length;
      order.push(t);
    }
    if (order.length === before) throw new Error("the links of an algorithm run in a circle");
  }
  const settledAt: number[][] = Array.from({ length: size }, () => []);
  let mostFeeders = 0;
  for (let t = 0; t < size; t++) {
    let last = position[t]!;
    for (const from of modulators[t]!) last = Math.max(last, position[from]!);
    const overTwo = loop !== null && loop[1] === t && loop[0] !== t;
    if (overTwo) last = Math.max(last, position[loop[0]]!);
    settledAt[last]!.push(t);
    mostFeeders = Math.max(mostFeeders, modulators[t]!.length + (overTwo ? 1 : 0));
  }
  const prepared = { targets, modulators, sounds, order, settledAt, lastCarrierStep: Math.max(...algorithm.carriers.map((op) => position[op]!)), mostFeeders };
  PREPARED.set(algorithm, prepared);
  return prepared;
}

function fitOne(graph: Fm8FmGraph, algorithm: Fm8Algorithm, number: number, options: Fm8FitOptions): { fit: Fm8Fit; score: number } | null {
  const n = graph.operators.length;
  const size = algorithm.operators;
  const { targets, modulators, sounds, order, settledAt, lastCarrierStep, mostFeeders } = prepare(algorithm);
  const loop = algorithm.loop;

  const needs: number[][] = graph.operators.map((_, i) => graph.operators.flatMap((__, s) => (s !== i && graph.links[s]![i] ? [s] : [])));
  const feedsItself = graph.operators.map((_, i) => graph.links[i]![i]!);
  // Every link of the graph takes a link of the algorithm at least once, and an operator's feeders as many places.
  const linkCount = needs.reduce((sum, need) => sum + need.length, 0);
  if (linkCount > algorithm.links.length + (loop && loop[0] !== loop[1] ? 1 : 0)) return null;
  if (Math.max(...needs.map((need) => need.length)) > mostFeeders) return null;
  const sameLevel = (a: number, b: number): boolean =>
    options.sameLevelDb === undefined || Math.abs(40 * Math.log10(a / b)) <= options.sameLevelDb;

  // Whether the algorithm's operator t could play the graph's operator i at all: the operators that feed t are
  // enough, one each, for everything that feeds i, and so on up. It leaves out what the search itself holds
  // (levels, an operator standing once, the loop), so it only ever rules out. On a loop of the graph it gives
  // no verdict.
  const could = new Int8Array(n * size).fill(-1);
  const feedersOf = (t: number): number[] => (loop && loop[1] === t && loop[0] !== t ? [...modulators[t]!, loop[0]] : modulators[t]!);
  const couldPlay = (i: number, t: number): boolean => {
    const key = i * size + t;
    if (could[key] === 2) return true;
    if (could[key]! >= 0) return could[key] === 1;
    could[key] = 2;
    const need = needs[i]!;
    const feeders = feedersOf(t);
    const taken = new Array<boolean>(feeders.length).fill(false);
    const match = (k: number): boolean => {
      if (k === need.length) return true;
      for (let f = 0; f < feeders.length; f++) {
        if (taken[f] || !couldPlay(need[k]!, feeders[f]!)) continue;
        taken[f] = true;
        if (match(k + 1)) return true;
        taken[f] = false;
      }
      return false;
    };
    const ok = need.length <= feeders.length && match(0);
    could[key] = ok ? 1 : 0;
    return ok;
  };
  for (let i = 0; i < n; i++) {
    if (graph.carrier[i] && !algorithm.carriers.some((t) => couldPlay(i, t))) return null;
  }

  const plays = new Array<number>(size).fill(-1);
  const uses = new Array<number>(n).fill(0);
  const carrierFor = new Array<number>(n).fill(-1);

  /** Whether what the algorithm's operator `t` receives is what its graph operator needs. */
  const receivesItsOwn = (t: number): boolean => {
    const i = plays[t]!;
    if (i < 0) return true;
    const need = needs[i]!;
    let have = 0;
    for (const from of modulators[t]!) if (plays[from]! >= 0) have++;
    if (loop && loop[1] === t && loop[0] !== t) {
      const s = plays[loop[0]]!;
      if (s >= 0 && s !== i && graph.links[s]![i] && !modulators[t]!.some((from) => plays[from] === s)) have++;
    }
    // Every modulator placed plays an operator the graph links to i, each a different one, so the count decides.
    return have === need.length;
  };

  let best: { fit: Fm8Fit; score: number } | null = null;
  let found = 0;
  const strongest = Math.max(0, ...graph.operators.map((_, i) => (feedsItself[i] ? graph.amounts[i]![i]! : 0)));

  const walk = (step: number): void => {
    if (found >= FITS_PER_ALGORITHM) return;
    if (step === size) {
      found++;
      const loopOnItself = loop !== null && loop[0] === loop[1] && plays[loop[0]]! >= 0 && feedsItself[plays[loop[0]]!]!;
      const loopOverTwo =
        loop !== null && loop[0] !== loop[1] && plays[loop[0]]! >= 0 && plays[loop[1]]! >= 0 && graph.links[plays[loop[0]]!]![plays[loop[1]]!]! &&
        !modulators[loop[1]]!.some((from) => plays[from] === plays[loop[0]]);
      const held = loopOnItself ? graph.amounts[plays[loop![0]]!]![plays[loop![0]]!]! : 0;
      const active = plays.filter((i) => i >= 0).length;
      const score = held * 100 - active;
      if (best === null || score > best.score) {
        best = {
          score,
          fit: {
            algorithm: number,
            plays: [...plays],
            loopHolds: loopOnItself || loopOverTwo ? loop![0] : -1,
            feedbackOnWaveform: plays.flatMap((i, t) => (i >= 0 && feedsItself[i] && !(loopOnItself && loop![0] === t) ? [t] : [])),
          },
        };
      }
      if (held === strongest && active === n) found = FITS_PER_ALGORITHM;
      return;
    }
    const t = order[step]!;
    const after = (): void => {
      if (step === lastCarrierStep && graph.carrier.some((is, i) => is && carrierFor[i]! < 0)) return;
      for (const settled of settledAt[step]!) if (!receivesItsOwn(settled)) return;
      walk(step + 1);
    };

    const fed = targets[t]!.filter((target) => plays[target]! >= 0);
    if (sounds[t] || fed.length > 0) {
      for (let i = 0; i < n; i++) {
        if (!options.copies && uses[i]! > 0) continue;
        if (!couldPlay(i, t)) continue;
        if (feedsItself[i] && !options.feedbackOnWaveform && !(loop && loop[0] === t && loop[1] === t)) continue;
        if (sounds[t]) {
          if (!graph.carrier[i] || carrierFor[i]! >= 0) continue;
        } else {
          let ok = true;
          for (const target of fed) {
            const to = plays[target]!;
            if (to === i || !graph.links[i]![to] || modulators[target]!.some((from) => from !== t && plays[from] === i)) ok = false;
            else if (!sameLevel(graph.amounts[i]![to]!, graph.amounts[i]![plays[fed[0]!]!]!)) ok = false;
            if (!ok) break;
          }
          if (!ok) continue;
        }
        plays[t] = i;
        uses[i]!++;
        if (sounds[t]) carrierFor[i] = t;
        after();
        if (sounds[t]) carrierFor[i] = -1;
        uses[i]!--;
        plays[t] = -1;
        if (found >= FITS_PER_ALGORITHM) return;
      }
    }
    after();
  };
  walk(0);
  return best;
}

/**
 * The algorithm that plays a graph: every operator of the graph that sounds stands on one of the algorithm's that
 * sound, and each of the algorithm's operators in use receives, from the operators the algorithm links to it,
 * exactly what its operator receives in the graph. The algorithm's other operators are silent.
 *
 * Of the algorithms that fit, the one whose own loop holds the strongest feedback wins, then the one with the
 * fewest operators in use, then the lowest number.
 * @returns null when none fits, or the graph has no operator
 */
export function fm8FitAlgorithm(graph: Fm8FmGraph, algorithms: readonly Fm8Algorithm[], options: Fm8FitOptions): Fm8Fit | null {
  const n = graph.operators.length;
  if (n === 0) return null;
  const sounding = graph.carrier.filter(Boolean).length;
  let best: { fit: Fm8Fit; score: number } | null = null;
  algorithms.forEach((algorithm, a) => {
    if (algorithm.carriers.length < sounding || algorithm.operators < n) return;
    const one = fitOne(graph, algorithm, a + 1, options);
    if (one && (best === null || one.score > best.score)) best = one;
  });
  return (best as { fit: Fm8Fit; score: number } | null)?.fit ?? null;
}

/** One voice of a graph spread over parts: the graph operators that sound in it, its graph and its fit. */
export interface Fm8PartFit {
  /** Indices into the whole graph's operators. */
  sounding: number[];
  graph: Fm8FmGraph;
  fit: Fm8Fit;
}

/**
 * A graph over as few voices as it takes: its sounding operators in groups, each group with all that feeds it on
 * an algorithm of its own. An operator that feeds two groups is in both.
 * @returns null when no split into `maxParts` or fewer fits
 */
export function fm8FitParts(graph: Fm8FmGraph, algorithms: readonly Fm8Algorithm[], options: Fm8FitOptions, maxParts: number): Fm8PartFit[] | null {
  return fitParts(graph, algorithms, options, maxParts, new Map());
}

/** `fm8FitParts` with a memory of fits by graph, which a caller that tries many graphs keeps between them. */
function fitParts(
  graph: Fm8FmGraph,
  algorithms: readonly Fm8Algorithm[],
  options: Fm8FitOptions,
  maxParts: number,
  memory: Map<string, Fm8Fit | null>,
): Fm8PartFit[] | null {
  const carriers = graph.carrier.flatMap((is, i) => (is ? [i] : []));
  if (carriers.length === 0) return null;
  const fits = new Map<number, Fm8PartFit | null>();
  const fitOf = (group: readonly number[]): Fm8PartFit | null => {
    const key = group.reduce((bits, i) => bits | (1 << i), 0);
    if (!fits.has(key)) {
      const part = fm8GraphOf(graph, group);
      const text = JSON.stringify([part.operators, part.carrier, part.amounts]);
      if (!memory.has(text)) memory.set(text, fm8FitAlgorithm(part, algorithms, options));
      const fit = memory.get(text)!;
      fits.set(key, fit ? { sounding: [...group], graph: part, fit } : null);
    }
    return fits.get(key)!;
  };
  for (let parts = 1; parts <= Math.min(maxParts, carriers.length); parts++) {
    const groups: number[][] = [];
    const place = (at: number): Fm8PartFit[] | null => {
      if (at === carriers.length) {
        if (groups.length !== parts) return null;
        const out = groups.map(fitOf);
        return out.every((fit) => fit !== null) ? (out as Fm8PartFit[]) : null;
      }
      for (const group of groups) {
        group.push(carriers[at]!);
        const out = place(at + 1);
        group.pop();
        if (out) return out;
      }
      if (groups.length < parts) {
        groups.push([carriers[at]!]);
        const out = place(at + 1);
        groups.pop();
        if (out) return out;
      }
      return null;
    };
    const out = place(0);
    if (out) return out;
  }
  return null;
}

/** An operator that turns slower than the first of these, in hertz, stands as far as its sound goes; a modulator is heard in one from the second on. */
const TURNS_FROM_HZ = 3;
const HEARD_FROM_HZ = 20;
/** A slow operator that sways another's pitch this many cents either way counts as a side band as loud as the other. */
const SWAY_FULL_CENTS = 50;
/** A sway of 5 cents either way, under which a slow operator moves nothing that is heard over a note. */
const SWAY_HEARD_DB = 20 * Math.log10(5 / SWAY_FULL_CENTS);
/** What moves nothing makes room only where a link this loud or louder would be left out for it. */
const ROOM_HEARD_DB = -20;

/** A link left out of a graph so that it fits: FM8's operators as indices into A to F, `to` 8 for Out. */
export interface Fm8DroppedLink {
  from: number;
  to: number;
  amount: number;
  /** What the link adds, in dB, as `fm8FmGraph` counts it. */
  db: number;
}

/** A graph that fits once some of its links are left out. */
export interface Fm8DroppingFit {
  parts: Fm8PartFit[];
  /** The graph that was fitted. */
  graph: Fm8FmGraph;
  /** The links left out, the strongest first; none when the graph fits as it is. */
  dropped: Fm8DroppedLink[];
}

/**
 * The fit of a graph over `maxParts` voices or fewer that leaves out as little as it can: links are taken out
 * from the weakest up until the rest fits, and then each one taken out is put back, the strongest first, where
 * the graph still fits with it. What a link adds is counted as in `fm8FmGraph`: the first sidebands of a link into
 * an operator, the amplitude of a link to Out against the loudest. An operator that stands still has no partial of its
 * own for sidebands to lie beside: it sounds as its modulators push it about, so the strongest of those that are heard
 * counts as a sound of its own, and the others by how far they lie under it. All of it is counted at the level the
 * sender has over the half second its envelope is at its highest: a modulator that is gone in a few milliseconds adds
 * less than one that stays. An operator's feedback on itself is a
 * candidate only when `feedbackOnWaveform` is off. This changes the sound whenever a link is dropped.
 * @returns null when not even one sounding operator alone fits
 */
export function fm8FitByDropping(graph: Fm8FmGraph, algorithms: readonly Fm8Algorithm[], options: Fm8FitOptions, maxParts: number): Fm8DroppingFit | null {
  const counted = fitByDropping(graph, algorithms, options, maxParts, false);
  if (!counted || !counted.dropped.some((link) => link.db > ROOM_HEARD_DB)) return counted;
  const quiet = fitByDropping(graph, algorithms, options, maxParts, true);
  const loudest = (fit: Fm8DroppingFit): number => Math.max(-Infinity, ...fit.dropped.map((link) => link.db));
  return quiet && loudest(quiet) < loudest(counted) ? quiet : counted;
}

/**
 * `fm8FitByDropping` with every link counted by its index, or with what is not heard counted as such (`quiet`): a
 * link from an operator at 0 Hz that nothing turning bends, which puts out one value for the whole note, and one
 * from an operator too slow to be heard into one that turns, whose side bands lie within a few hertz of it: that
 * sways its pitch, and counts by how far.
 */
function fitByDropping(graph: Fm8FmGraph, algorithms: readonly Fm8Algorithm[], options: Fm8FitOptions, maxParts: number, quiet: boolean): Fm8DroppingFit | null {
  const n = graph.operators.length;
  const sounds = graph.out.map((amount, i) => (graph.carrier[i] ? (amount / 100) ** 2 * graph.lasting[i]! : 0));
  const loudest = Math.max(0, ...sounds);
  const candidates: { i: number; j: number; db: number; amount: number }[] = [];
  const indexOf = (i: number, j: number): number => (i === j ? FM8_SELF_INDEX_AT_100 : FM8_INDEX_AT_100) * (graph.amounts[i]![j]! / 100) ** 2;
  // What puts out a frequency that is heard: an operator that turns at one, and one that stands under such a modulator.
  const heard = graph.hertz.map((hz) => hz >= HEARD_FROM_HZ);
  for (let round = 0; round < n; round++) graph.hertz.forEach((_, j) => (heard[j] ||= graph.links.some((row, i) => i !== j && row[j] && heard[i])));
  // An operator at 0 Hz that nothing turning bends puts out one value for the whole note: a link from it moves nothing.
  const moves = graph.hertz.map((hz) => hz > 0);
  for (let round = 0; round < n; round++) graph.hertz.forEach((_, j) => (moves[j] ||= graph.links.some((row, i) => i !== j && row[j] && moves[i])));
  /** By operator that stands: the strongest index of a modulator that is heard, 0 where there is none. */
  const pushed = graph.hertz.map((hz, j) => (hz >= TURNS_FROM_HZ ? 0 : Math.max(0, ...heard.map((is, i) => (is && i !== j ? indexOf(i, j) * graph.lasting[i]! : 0)))));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (!graph.links[i]![j] || (i === j && options.feedbackOnWaveform)) continue;
      const index = indexOf(i, j);
      const pushes = i !== j && heard[i]! && pushed[j]! > 0;
      const db = 20 * Math.log10(graph.lasting[i]! * Math.max(index / 2, pushes ? index / pushed[j]! : 0));
      // One too slow to be heard sways what turns: its side bands lie within a few hertz, and it counts by how far it moves the pitch.
      const sways = i !== j && !heard[i]! && graph.hertz[j]! >= HEARD_FROM_HZ;
      const swayDb = 20 * Math.log10((graph.lasting[i]! * 1200 * Math.log2(1 + (index * graph.hertz[i]!) / graph.hertz[j]!)) / SWAY_FULL_CENTS);
      candidates.push({ i, j, db: !quiet ? db : !moves[i] || (sways && swayDb < SWAY_HEARD_DB) ? -Infinity : sways ? swayDb : db, amount: graph.amounts[i]![j]! });
    }
    if (graph.carrier[i] && graph.out[i]! > 0) candidates.push({ i, j: -1, db: 20 * Math.log10(sounds[i]! / loudest), amount: graph.out[i]! });
  }
  // The loudest operator to Out stays, whatever else goes; of two equally loud, the first.
  const stays = sounds.indexOf(loudest);
  const order = candidates.filter((link) => !(link.j === -1 && link.i === stays)).sort((a, b) => a.db - b.db);

  const without = (dropped: ReadonlySet<number>): Fm8FmGraph => {
    const links = graph.links.map((row) => [...row]);
    const amounts = graph.amounts.map((row) => [...row]);
    const carrier = [...graph.carrier];
    const out = [...graph.out];
    for (const index of dropped) {
      const { i, j } = order[index]!;
      if (j === -1) {
        out[i] = 0;
        carrier[i] = false;
      } else {
        links[i]![j] = false;
        amounts[i]![j] = 0;
      }
    }
    return pruned({ ...graph, links, amounts, carrier, out });
  };
  const memory = new Map<string, Fm8Fit | null>();
  const fitWithout = (dropped: ReadonlySet<number>): { graph: Fm8FmGraph; parts: Fm8PartFit[] } | null => {
    const rest = without(dropped);
    const parts = fitParts(rest, algorithms, options, maxParts, memory);
    return parts ? { graph: rest, parts } : null;
  };

  // The links from what moves nothing go first and stay out, and are no loss.
  const still = order.filter((link) => link.db === -Infinity).length;
  const weakest = (count: number): Set<number> => new Set(Array.from({ length: still + count }, (_, index) => index));
  let dropped = weakest(0);
  let fit = fitWithout(dropped);
  if (fit === null) {
    // The fewest of the weakest links that have to go, found by halving; the links put back below make up for a
    // count that halving overshoots.
    let fits = order.length - still;
    let fitAtAll = fitWithout(weakest(fits));
    if (fitAtAll === null) return null;
    let fails = 0;
    while (fits - fails > 1) {
      const middle = (fits + fails) >> 1;
      const tried = fitWithout(weakest(middle));
      if (tried) {
        fits = middle;
        fitAtAll = tried;
      } else fails = middle;
    }
    dropped = weakest(fits);
    fit = fitAtAll;
  }
  for (const index of [...dropped].filter((index) => index >= still).sort((a, b) => b - a)) {
    const fewer = new Set(dropped);
    fewer.delete(index);
    const withIt = fitWithout(fewer);
    if (withIt) {
      dropped = fewer;
      fit = withIt;
    }
  }
  return {
    ...fit,
    dropped: [...dropped]
      .filter((index) => index >= still)
      .sort((a, b) => b - a)
      .map((index) => {
        const { i, j, db, amount } = order[index]!;
        return { from: graph.operators[i]!, to: j === -1 ? OUT : graph.operators[j]!, amount, db };
      }),
  };
}
