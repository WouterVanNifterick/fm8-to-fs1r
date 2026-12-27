// FM8 to FS1R, by Wouter van Nifterick
/**
 * What FM8's controllers do to the operators' levels on the FS1R's EG Bias: an operator that the wheel opens is down at
 * rest and comes up with it, and one that it closes goes the other way, so a wheel that fades from some operators to
 * others in FM8 does so on the FS1R.
 *
 * A performance has one control set's Depth for it and each operator a sensitivity of its own (`egBiasDb`), so one
 * Depth is looked for that suits all the operators the controllers move, with the sensitivity and the level of each.
 * A shallow Depth has the better curve for an operator that is closed, but holds it down at rest, which its level has
 * to make up: where the level has no room for that the Depth is one that holds nothing at rest.
 * Two controllers that move different operators are more than one set holds: the parts take one set on EG Bias, and the
 * one that does the most is on it, with any other that moves the same operators the same way.
 */

import { egBiasAt, egBiasDb } from "../spectrum/envelope/egBias";

import { FM8_CONTROLLER_NAMES } from "./controllers";
import { fm8ControllerGain, type Fm8Controllers } from "./fm8Lfo";
import { FM8_OPERATORS, type Fm8Preset } from "./model";
import { CONTROL_TO, FM8_CONTROL_SOURCES, type Fm8ControlSource, type Fm8ControlWish, type Fm8MotionNote } from "./partMotion";
import type { Fm8LevelLift } from "./velocity";

/** An operator A to F, or X for its noise, by its row of the matrix. */
export interface Fm8ControlledOperator {
  operator: number;
  carrier: boolean;
  /** Behind X's saturator: what it does to a level. */
  lift: Fm8LevelLift | null;
  /** dB more that what it sends on into other operators has with the controllers somewhere, for what lies between them. */
  onwardDb?: ((at: Fm8Controllers) => number) | undefined;
  /** How many dB its level can be set over where it is with the controllers at rest. */
  roomDb: number;
}

export interface Fm8LevelControl {
  /**
   * By the operator's row: EG Bias Sens, -7 to 7, dB its level is set over where it is with the controllers at rest, and
   * dB that EG Bias holds it down there.
   */
  operators: ReadonlyMap<number, { sens: number; levelDb: number; restDb: number }>;
  /** The control sets that go on every part with one of them. */
  wishes: readonly Fm8ControlWish[];
  notes: readonly Fm8MotionNote[];
}

const NONE: Fm8LevelControl = { operators: new Map(), wishes: [], notes: [] };

/** Where a controller is looked at, the rest first, and what each place counts. */
const PLACES = [0, 0.25, 0.5, 0.75, 1];
const PLACE_WEIGHTS = [3, 1, 1.5, 1, 2.5];
/** A level this far under the operator's highest is as good as none, in dB. */
const FLOOR_DB = -42;
/** A controller that moves an operator by less than this, in dB, is not heard. */
const UNHEARD_DB = 1;
/** A modulator's level counts for this much of a carrier's. */
const MODULATOR_COUNTS = 0.4;
/** Two controllers whose movements of the operators are this much alike, as the cosine between them, are one. */
const ALIKE = 0.8;
/** How far off in dB rms gets a word, and from where it is a major matter. */
const NEAR_DB = 2;
const FAR_DB = 6;
/** A set on EG Bias cannot be left out: without it an operator with a sensitivity is open, or shut. */
const KEEP = 1e6;

const db = (gain: number): number => 20 * Math.log10(Math.max(1e-3, gain));

/**
 * EG Bias for an FM8 preset.
 * @param base where the controllers stand; those at 0 are the ones that move
 */
export function fitLevelControl(preset: Fm8Preset, operators: readonly Fm8ControlledOperator[], base: Fm8Controllers): Fm8LevelControl {
  const parametersOf = (operator: number) => preset.operators[FM8_OPERATORS[operator]!].parameters;
  const x = FM8_OPERATORS.indexOf("X");
  /** dB an operator is heard over where it is at rest, with the controllers somewhere. */
  const heard = ({ operator, lift, onwardDb }: Fm8ControlledOperator, at: Fm8Controllers): number => {
    const own = db(fm8ControllerGain(parametersOf(operator), at)) - db(fm8ControllerGain(parametersOf(operator), base)) + (onwardDb?.(at) ?? 0);
    if (!lift) return own;
    const behind = db(fm8ControllerGain(parametersOf(x), at)) - db(fm8ControllerGain(parametersOf(x), base));
    return own + lift.db(own, behind) - lift.db(0, 0);
  };
  const weights = operators.map((one) => (one.carrier ? 1 : MODULATOR_COUNTS));
  const free = FM8_CONTROL_SOURCES.filter((source) => base[source] === 0);
  const moved = free
    .map((source) => {
      const by = operators.map((one) => heard(one, { ...base, [source]: 1 }));
      return { source, by, size: Math.sqrt(by.reduce((sum, value, i) => sum + weights[i]! * Math.min(20, Math.abs(value)) ** 2, 0)), most: Math.max(0, ...by.map(Math.abs)) };
    })
    .filter(({ most }) => most >= UNHEARD_DB)
    .sort((a, b) => b.size - a.size);
  const first = moved[0];
  if (!first) return NONE;

  const alike = (other: (typeof moved)[number]): number => {
    const dot = other.by.reduce((sum, value, i) => sum + weights[i]! * value * first.by[i]!, 0);
    const size = (by: readonly number[]): number => Math.sqrt(by.reduce((sum, value, i) => sum + weights[i]! * value * value, 0));
    return dot / (size(other.by) * size(first.by));
  };
  const taken = moved.filter((other) => other === first || alike(other) > ALIKE);
  const left = moved.filter((other) => !taken.includes(other));

  const movers = operators.flatMap((one, i) => {
    const course = PLACES.map((place) => heard(one, { ...base, [first.source]: place }));
    if (Math.max(...course) - Math.min(...course) < UNHEARD_DB) return [];
    const top = Math.max(...course);
    return [{ operator: one.operator, weight: weights[i]!, course, floor: top + FLOOR_DB, roomDb: one.roomDb }];
  });

  interface Fit {
    sens: number;
    levelDb: number;
    error: number;
  }
  const total = PLACE_WEIGHTS.reduce((sum, weight) => sum + weight, 0);
  const fitOne = (mover: (typeof movers)[number], biases: readonly number[]): Fit => {
    let best: Fit = { sens: 0, levelDb: 0, error: Infinity };
    for (let sens = -7; sens <= 7; sens++) {
      const down = biases.map((bias) => egBiasDb(sens, bias));
      // The level that has the places nearest, those as good as silent on both sides left out.
      let levelDb = mover.course.reduce((sum, wanted, i) => sum + PLACE_WEIGHTS[i]! * (wanted + down[i]!), 0) / total;
      for (let round = 0; round < 8; round++) {
        let [sum, weight] = [0, 0];
        mover.course.forEach((wanted, i) => {
          if (wanted <= mover.floor && levelDb - down[i]! <= mover.floor) return;
          const off = Math.max(wanted, mover.floor) + down[i]!;
          sum += PLACE_WEIGHTS[i]! * off;
          weight += PLACE_WEIGHTS[i]!;
        });
        if (weight === 0) break;
        levelDb = sum / weight;
      }
      levelDb = Math.min(levelDb, mover.roomDb);
      const error = mover.course.reduce((sum, wanted, i) => sum + PLACE_WEIGHTS[i]! * (Math.max(mover.floor, levelDb - down[i]!) - Math.max(mover.floor, wanted)) ** 2, 0) / total;
      if (error < best.error - 1e-9) best = { sens, levelDb, error };
    }
    return best;
  };
  let best: { depth: number; fits: Fit[]; error: number } | null = null;
  for (let depth = 1; depth <= 63; depth++) {
    const biases = PLACES.map((place) => egBiasAt(depth, Math.round(127 * place)));
    const fits = movers.map((mover) => fitOne(mover, biases));
    const error = fits.reduce((sum, fit, i) => sum + movers[i]!.weight * fit.error, 0);
    if (!best || error < best.error - 1e-9) best = { depth, fits, error };
  }
  if (!best || best.fits.every((fit) => fit.sens === 0)) return NONE;

  const { fits, depth } = best;
  const atRest = egBiasAt(depth, Math.round(127 * PLACES[0]!));
  const name = (source: Fm8ControlSource): string => FM8_CONTROLLER_NAMES[source];
  const letters = (which: readonly number[]): string => which.map((operator) => FM8_OPERATORS[operator]!).join(", ");
  const notes: Fm8MotionNote[] = [];
  const worst = Math.sqrt(Math.max(...fits.map((fit, i) => movers[i]!.weight * fit.error)));
  if (worst > NEAR_DB) {
    notes.push({
      item: "controllers",
      outcome: "approximated",
      weight: worst > FAR_DB ? "major" : "minor",
      text: `${taken.map(({ source }) => name(source)).join(" and ")} on the level of ${letters(movers.map((mover) => mover.operator))} is on EG Bias, up to ${worst.toFixed(1)} dB rms off over its way`,
    });
  }
  if (left.length > 0) {
    notes.push({ item: "controllers", outcome: "dropped", weight: "minor", text: `${left.map(({ source }) => name(source)).join(" and ")} on the levels beside ${name(first.source)}: the levels have one control set` });
  }
  return {
    operators: new Map(movers.map((mover, i) => [mover.operator, { sens: fits[i]!.sens, levelDb: fits[i]!.levelDb, restDb: egBiasDb(fits[i]!.sens, atRest) }])),
    wishes: taken.map(({ source }) => ({ from: source, to: CONTROL_TO.egBias, depth, counts: KEEP })),
    notes,
  };
}

/** The gain each of A to F and X has over where it rests with every controller that opens it at its top, and those that close it at rest. */
export function fm8OpenGains(preset: Fm8Preset, base: Fm8Controllers): number[] {
  return [0, 1, 2, 3, 4, 5, 6].map((operator) => {
    const parameters = preset.operators[FM8_OPERATORS[operator]!].parameters;
    const gain = (at: Fm8Controllers): number => fm8ControllerGain(parameters, at);
    const at = FM8_CONTROL_SOURCES.reduce((there, source) => (base[source] === 0 && gain({ ...there, [source]: 1 }) > gain(there) ? { ...there, [source]: 1 } : there), base);
    return gain(at) / Math.max(1e-6, gain(base));
  });
}
