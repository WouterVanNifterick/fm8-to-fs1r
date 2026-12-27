// FM8 to FS1R, by Wouter van Nifterick
/**
 * The FS1R's 88 algorithms in the form the shape tests take (`fm8ShapeHolder`): operators counted from 0, the
 * links, the operators that sound, and the one feedback loop. From the FS1R bridge's table, which its own tests
 * hold to the engine's.
 */

import { algorithms } from "../fs1r/fs1v/fs1r-algorithms";

import type { Fm8Algorithm } from "./routing";

export function fs1rAlgorithms(): Fm8Algorithm[] {
  return algorithms.map((algorithm) => ({
    operators: algorithm.outputs.length,
    links: algorithm.outputs.flatMap((targets, from) => targets.map((to) => [from, to] as const)),
    carriers: algorithm.carriers,
    loop: algorithm.feedback ? ([algorithm.feedback.src, algorithm.feedback.dst] as const) : null,
  }));
}
