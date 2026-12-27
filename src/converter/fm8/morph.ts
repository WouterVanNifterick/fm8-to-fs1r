// FM8 to FS1R, by Wouter van Nifterick
/**
 * The morph square: which of a preset's four corners its saved morph position draws on, and what the preset holds
 * between them. Measured on FM8 by `scripts/morph.ts` (
 * the notes-*.md).
 */

import { FM8_CORNER_GLOBALS, FM8_OPERATORS, type Fm8CornerGlobalKey, type Fm8Preset } from "./model";

/**
 * The morph corners a preset's saved morph position draws on, as indices into its corners (BL, BR, TR, TL). Morph
 * X 0 is the left side and 1 the right, Morph Y 0 the bottom and 1 the top: at each of the four ends FM8 was
 * measured to take the input's switch and its amount to Out from that corner alone
 * ("One voice for the input"). That a position on an edge draws on the edge's two
 * corners only is assumed from it.
 */
export function fm8CornersDrawnOn(preset: Fm8Preset): number[] {
  const { morphX, morphY } = preset.globals;
  const left = morphX < 1;
  const right = morphX > 0;
  const bottom = morphY < 1;
  const top = morphY > 0;
  return [left && bottom, right && bottom, right && top, left && top].flatMap((drawn, corner) => (drawn ? [corner] : []));
}

/** What the morph square blends, by the place of its random draw. */
const DRAWS = 135;
const MATRIX_ROW = 11;
const RATIO_DRAW = 99;
const OFFSET_DRAW = 105;
const WAVEFORM_DRAW = 111;
const GLOBAL_DRAWS: Readonly<Partial<Record<Fm8CornerGlobalKey, number>>> = {
  saturatorGain: 117,
  saturatorLevel: 118,
  saturatorAsymmetry: 119,
  noiseCutoff: 120,
  noiseResonance: 121,
  noiseAmplitude: 122,
  filterRoutingSerialParallel: 123,
  filter1Mode: 124,
  filter2Mode: 125,
  filterCutoff: 126,
  filterCutoffSpread: 127,
  filterEnvelopeAmount: 128,
  filter1Resonance: 129,
  filter2Resonance: 130,
  filterRoutingMix: 131,
  analogQuality: 132,
  digitalQuality: 133,
  effectsAmount: 134,
};

/**
 * Whose random row a seed draws from. FM8 asks the C library (tag 136), so a preset with Morph Random
 * sounds one way on Windows and another on a Mac. NI's own clips are a Mac's, and so is what its presets are taken for
 * here.
 */
export type Fm8RandomRow = "mac" | "windows";

/** The draws of a Morph Random Seed, -1 to 1 on X and Y, X before Y. */
function drawsOf(seed: number, row: Fm8RandomRow): { x: number; y: number }[] {
  let state = Math.trunc(seed) || (row === "mac" ? 123459876 : 0);
  const draw = (): number => {
    if (row === "mac") {
      state = (state * 16807) % 0x7fffffff;
      return (2 * state) / 0x7fffffff - 1;
    }
    state = (Math.imul(state, 214013) + 2531011) >>> 0;
    return (2 * ((state >>> 16) & 0x7fff)) / 0x7fff - 1;
  };
  return Array.from({ length: DRAWS }, () => ({ x: draw(), y: draw() }));
}
const drawn = new Map<string, { x: number; y: number }[]>();

/**
 * Where on the square one value is read. Morph Random spreads the values about the saved position, each to a place of
 * its own that the seed gives: up to half the amount away, and no further than the nearest edge.
 */
function placeOf(preset: Fm8Preset, item: number, row: Fm8RandomRow = "mac"): { x: number; y: number } {
  const { morphX: x, morphY: y, morphRandomX, morphRandomY, morphRandomSeed } = preset.globals;
  const across = Math.min(morphRandomX / 2, x, 1 - x);
  const up = Math.min(morphRandomY / 2, y, 1 - y);
  if (!(across > 0) && !(up > 0)) return { x, y };
  const key = `${row} ${morphRandomSeed}`;
  if (!drawn.has(key)) drawn.set(key, drawsOf(morphRandomSeed, row));
  const one = drawn.get(key)![item]!;
  return { x: x + Math.max(0, across) * one.x, y: y + Math.max(0, up) * one.y };
}

const weightsAt = ({ x, y }: { x: number; y: number }): number[] => [(1 - x) * (1 - y), x * (1 - y), x * y, (1 - x) * y];

/** The corners' weights for an amount of the matrix, by its source's and destination's row; destination 9 is the pan. */
export const fm8LinkWeights = (preset: Fm8Preset, source: number, destination: number): number[] => weightsAt(placeOf(preset, (source === 10 ? 8 : source) * MATRIX_ROW + destination));

/** The waveform of an operator, A to F: that of the corner nearest its place. */
export function fm8WaveformAt(preset: Fm8Preset, operator: number): number {
  const { x, y } = placeOf(preset, WAVEFORM_DRAW + operator);
  return preset.corners[x > 0.5 ? (y > 0.5 ? 2 : 1) : y > 0.5 ? 3 : 0]!.operators[FM8_OPERATORS[operator]!].waveform;
}

/**
 * How much of each corner (BL, BR, TR, TL) the saved morph position takes, the four adding up to 1: the square is
 * bilinear. A corner has a weight above 0 exactly when `fm8CornersDrawnOn` names it.
 */
export function fm8MorphWeights(preset: Fm8Preset): number[] {
  const { morphX: x, morphY: y } = preset.globals;
  return weightsAt({ x, y });
}

const blend = (weights: readonly number[], values: readonly number[]): number => weights.reduce((sum, weight, corner) => sum + weight * values[corner]!, 0);

/** What a corner counts its ratios in: a half, 1, 2 or 4, by the lowest of its operators' ratios from a quarter up. */
export const fm8RatioUnit = (ratios: readonly number[]): number =>
  Math.min(4, ...ratios.filter((ratio) => ratio >= 0.25).map((ratio) => (ratio < 0.707107 ? 0.5 : ratio < 1.41421 ? 1 : ratio < 2.828427 ? 2 : 4)));

/**
 * A ratio between the corners. FM8 takes each corner's as a step, the nearest whole number of the corner's unit, and a
 * remainder. The remainders blend, and the blended step is rounded to the smallest
 * unit of the four, so that a morph from 1 to 3 goes over 2 and stays in tune.
 * @param units the corners' units by `fm8RatioUnit`; left out, those beside operators that all have the ratio 1
 */
export function fm8MorphedRatio(weights: readonly number[], ratios: readonly number[], units: readonly number[] = ratios.map((ratio) => fm8RatioUnit([ratio, 1]))): number {
  const steps = ratios.map((ratio, corner) => units[corner]! * Math.floor(ratio / units[corner]! + 0.5));
  const unit = Math.min(...units);
  return unit * Math.floor(blend(weights, steps) / unit + 0.5) + blend(weights, ratios.map((ratio, corner) => ratio - steps[corner]!));
}

/** The units of a preset's corners. An operator, A to F, counts whether it is on or off, and a corner whether it counts for anything at the position or not. */
const ratioUnits = (preset: Fm8Preset): number[] => preset.corners.map((corner) => fm8RatioUnit(FM8_OPERATORS.slice(0, 6).map((name) => corner.operators[name].ratio)));

/**
 * The ratio and the offset in hertz of an operator, A to F, at the saved morph position. A corner in which the operator
 * is off has no say in the ratio; it has in the offset.
 */
export function fm8OperatorAt(preset: Fm8Preset, operator: number, row: Fm8RandomRow = "mac"): { ratio: number; offset: number } {
  const held = preset.corners.map((corner) => corner.operators[FM8_OPERATORS[operator]!]);
  const weights = weightsAt(placeOf(preset, RATIO_DRAW + operator, row));
  const sounding = weights.map((weight, corner) => (held[corner]!.on !== 0 ? weight : 0));
  const sum = sounding.reduce((total, weight) => total + weight, 0);
  return {
    ratio: fm8MorphedRatio(sum > 0 ? sounding.map((weight) => weight / sum) : weights, held.map((one) => one.ratio), ratioUnits(preset)),
    offset: blend(weightsAt(placeOf(preset, OFFSET_DRAW + operator, row)), held.map((one) => one.offset)),
  };
}

/**
 * Where in its turn an operator starts, 0 to 1: at 0, but for one without a ratio whose offset is under zero. That one
 * stands still, a hundredth of a turn on for each hertz.
 */
export function fm8StartPhase(preset: Fm8Preset, operator: number): number {
  const { ratio, offset } = fm8OperatorAt(preset, operator);
  return ratio === 0 && offset < 0 ? Math.min(1, -offset / 100) : 0;
}

/** The frequency an operator turns at, in hertz: 0 for one whose offset takes it under zero, which FM8 leaves standing. */
export function fm8OperatorHz(preset: Fm8Preset, operator: number, noteHz: number): number {
  const { ratio, offset } = fm8OperatorAt(preset, operator);
  return Math.max(0, ratio * noteHz + offset);
}

/** An amount between the corners: the gains blend, which go by its square. */
const amountOf = (weights: readonly number[], amounts: readonly number[]): number => Math.sqrt(blend(weights, amounts.map((amount) => amount ** 2)));
const RESONANCES: readonly Fm8CornerGlobalKey[] = ["filter1Resonance", "filter2Resonance", "noiseResonance"];

/**
 * The values every corner holds once, at the saved morph position. They blend as they stand but for the noise's
 * amplitude, which blends as a gain and is 0 in a corner with X off, and the resonances, which blend as (100 - r)^2,
 * the damping they stand for.
 */
export function fm8GlobalsAt(preset: Fm8Preset): Record<Fm8CornerGlobalKey, number> {
  const at = (key: Fm8CornerGlobalKey): number => {
    const weights = key in GLOBAL_DRAWS ? weightsAt(placeOf(preset, GLOBAL_DRAWS[key]!)) : fm8MorphWeights(preset);
    const values = preset.corners.map((corner) => corner.globals[key]);
    if (key === "noiseAmplitude") return amountOf(weights, values.map((value, corner) => (preset.corners[corner]!.operators.X.on !== 0 ? value : 0)));
    if (RESONANCES.includes(key)) return 100 - amountOf(weights, values.map((value) => 100 - value));
    return blend(weights, values);
  };
  return Object.fromEntries(FM8_CORNER_GLOBALS.map(({ key }) => [key, at(key)])) as Record<Fm8CornerGlobalKey, number>;
}

/** A preset with Morph Random as one that sounds the same without it: all four corners have what each value comes to. */
export function fm8WithoutMorphRandom(preset: Fm8Preset): Fm8Preset {
  const { morphRandomX, morphRandomY } = preset.globals;
  if (morphRandomX === 0 && morphRandomY === 0) return preset;
  const settled = structuredClone(preset);
  const globals = fm8GlobalsAt(preset);
  const weights = fm8MorphWeights(preset);
  const sounds = (corner: number, source: number): boolean =>
    source === 10 ? preset.corners[corner]!.globals.inputOn !== 0 : preset.corners[corner]!.operators[FM8_OPERATORS[source]!].on !== 0;
  for (const corner of settled.corners) {
    // Some corner that counts has it on. The switches do not blend, and an amount of a corner that has it off is none.
    for (const [i, name] of FM8_OPERATORS.slice(0, 8).entries()) {
      const operator = corner.operators[name];
      operator.on = weights.some((weight, c) => weight > 0 && sounds(c, i)) ? 1 : 0;
      if (i < 6) Object.assign(operator, fm8OperatorAt(preset, i), { waveform: fm8WaveformAt(preset, i) });
    }
    for (const source of [0, 1, 2, 3, 4, 5, 6, 7, 10]) {
      for (let destination = 0; destination <= 9; destination++) {
        const amounts = preset.corners.map((one, c) => (destination === 9 || sounds(c, source) ? one.matrix[source]![destination]! : 0));
        const at = fm8LinkWeights(preset, source, destination);
        corner.matrix[source]![destination] = destination === 9 ? blend(at, amounts) : amountOf(at, amounts);
      }
    }
    Object.assign(corner.globals, globals, { inputOn: weights.some((weight, c) => weight > 0 && sounds(c, 10)) ? 1 : 0 });
  }
  Object.assign(settled.globals, { morphRandomX: 0, morphRandomY: 0 });
  return settled;
}
