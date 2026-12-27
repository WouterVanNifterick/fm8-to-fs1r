// FM8 to FS1R, by Wouter van Nifterick
// The parameter table a `.fs1` is read and written against.
//
// `params.ts` is the vendored snapshot. `gaps.ts` adds the voice-common bytes
// that snapshot never named. Everything that walks "the spec" should import
// `ALL_PARAMS` from here, not `PARAMS` from `params.ts`, or a re-vendor will
// silently drop the gap rows again.

import { GAP_PARAMS, GAP_SKIP } from "./gaps";
import { PARAMS } from "./params";

export const ALL_PARAMS = [
  ...PARAMS.filter((p) => !GAP_SKIP.has(p.id)),
  ...GAP_PARAMS,
];
