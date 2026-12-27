// FM8 to FS1R, by Wouter van Nifterick
/** Presets for tests, built from FM8's default sound. */

import { FM8_MATRIX_NODES, FM8_OPERATORS, type Fm8MatrixNode, type Fm8OperatorName, type Fm8Preset } from "../../src/converter/fm8/model";
import { defaultFm8Preset } from "./writeNfm8";

const node = (name: Fm8MatrixNode): number => FM8_MATRIX_NODES.indexOf(name);

/**
 * FM8's default sound with every operator off and nothing routed, in all four corners, and without the vibrato that
 * sound has on the mod wheel.
 */
export function silent(): Fm8Preset {
  const preset = defaultFm8Preset();
  for (const corner of preset.corners) {
    for (const row of corner.matrix) row.fill(0);
    for (const name of FM8_OPERATORS) corner.operators[name].on = 0;
  }
  preset.operators.Pitch.parameters.modulationLfo1Modwheel = 0;
  return preset;
}

/** Sets links in some corners, turning both ends on there: "E>F 50". */
export function route(preset: Fm8Preset, corners: readonly number[], ...links: string[]): Fm8Preset {
  for (const link of links) {
    const [ends, amount] = link.split(" ");
    const [from, to] = ends!.split(">") as [Fm8MatrixNode, Fm8MatrixNode];
    for (const c of corners) {
      const corner = preset.corners[c]!;
      corner.matrix[node(from)]![node(to)] = Number(amount ?? 100);
      for (const end of [from, to]) if ((FM8_OPERATORS as readonly string[]).includes(end)) corner.operators[end as Fm8OperatorName].on = 1;
    }
  }
  return preset;
}
