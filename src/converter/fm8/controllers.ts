// FM8 to FS1R, by Wouter van Nifterick
/**
 * A preset with the controllers somewhere: FM8 multiplies an operator's level by what each controller's amount
 * leaves of it (`fm8ControllerGain`, measured), so a positive amount holds an operator down until the controller
 * opens it. At rest is how a preset sounds when a key is pressed and nothing else touched.
 */

import { fm8SavedMatrix, fm8WiredGains } from "./algorithmFit";
import { fm8ControllerGain, FM8_CONTROLLERS_AT_REST, type Fm8Controllers } from "./fm8Lfo";
import { FM8_OPERATORS, type Fm8Preset } from "./model";

/** The rows of the matrix a controller's gain is on: A to F, and X, whose output it scales. */
const ROWS = [0, 1, 2, 3, 4, 5, 6] as const;
const PAN = 9;
const TO_OUT = 6;
/** With what reaches Out this far under what it is with the controllers open, in dB, a preset counts as closed. */
const CLOSED_DB = -30;

const OPEN: Fm8Controllers = { ...FM8_CONTROLLERS_AT_REST, aftertouch: 1, modwheel: 1, breath: 1, controller1: 1, controller2: 1 };

/** The controllers' names, for a report to say. */
export const FM8_CONTROLLER_NAMES: Readonly<Record<keyof Fm8Controllers, string>> = {
  pitchbend: "the pitch bend",
  aftertouch: "the aftertouch",
  modwheel: "the mod wheel",
  breath: "the breath controller",
  controller1: "controller 1",
  controller2: "controller 2",
};

/** The gain the controllers leave each of A to F and X. */
export const fm8ControllerGains = (preset: Fm8Preset, at: Fm8Controllers): number[] => ROWS.map((row) => fm8ControllerGain(preset.operators[FM8_OPERATORS[row]!].parameters, at));

/** A copy of a preset with what the controllers leave of each operator in its amounts, which count by their square. */
export function fm8WithControllers(preset: Fm8Preset, at: Fm8Controllers): Fm8Preset {
  return fm8WithGains(preset, fm8ControllerGains(preset, at));
}

/** A copy of a preset with everything A to F and X send times a gain each. */
export function fm8WithGains(preset: Fm8Preset, gains: readonly number[]): Fm8Preset {
  if (gains.every((gain) => gain === 1)) return preset;
  return {
    ...preset,
    corners: preset.corners.map((corner) => ({
      ...corner,
      matrix: corner.matrix.map((amounts, row) => (row < gains.length ? amounts.map((amount, to) => (to === PAN ? amount : amount * Math.sqrt(gains[row]!))) : [...amounts])),
    })) as Fm8Preset["corners"],
  };
}

/** The loudest an operator, or X's noise, reaches Out at, as a gain. */
function loudest(preset: Fm8Preset): number {
  const saved = fm8SavedMatrix(preset);
  const noise = saved.noise ? (saved.amounts[6]![8]! / 100) ** 2 + ((saved.amounts[6]![7]! / 100) * (saved.amounts[7]![8]! / 100)) ** 2 : 0;
  return Math.max(noise, ...fm8WiredGains(saved, preset.globals.filterBypass !== 0).map((to, source) => (saved.on[source] ? to[TO_OUT]! : 0)));
}

/**
 * Where the controllers stand for a preset to be heard: at rest, but for a preset that they keep closed. There the
 * first one stands at its top that opens it, or all of them.
 */
export function fm8ControllersToHear(preset: Fm8Preset): { at: Fm8Controllers; opened: (keyof Fm8Controllers)[] } {
  const gainAt = (at: Fm8Controllers): number => loudest(fm8WithControllers(preset, at));
  const open = gainAt(OPEN) * 10 ** (CLOSED_DB / 20);
  if (gainAt(FM8_CONTROLLERS_AT_REST) >= open) return { at: FM8_CONTROLLERS_AT_REST, opened: [] };
  const names = ["modwheel", "breath", "aftertouch", "controller1", "controller2"] as const;
  for (const name of names) {
    const at = { ...FM8_CONTROLLERS_AT_REST, [name]: 1 };
    if (gainAt(at) >= open) return { at, opened: [name] };
  }
  return { at: OPEN, opened: names.filter((name) => ROWS.some((row) => fm8ControllerGain(preset.operators[FM8_OPERATORS[row]!].parameters, { ...OPEN, [name]: 0 }) < 1)) };
}
