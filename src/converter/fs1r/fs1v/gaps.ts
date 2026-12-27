// FM8 to FS1R, by Wouter van Nifterick
// Voice-common bytes the vendored spec table never named.
//
// RawParameterData (and therefore `params.ts`) has a hole between algorithm
// (`40 00 2C`) and Pitch EG range (`40 00 3B`), and another between Pitch EG
// level 3 (`40 00 3E`) and filter type (`40 00 54`). The Data List Table 2
// and ROMParser/FS1R.Params.pas fill both:
//
//   28..2A  the Fseq switch words: 28 voiced operator 8, 29 voiced operators 1 to 7, 2A unvoiced
//           operator 8. 2B, unvoiced operators 1 to 7, is the vendored VOICE_Operator_OSC_FseqSwitch.
//   2D..34  VcdOpCarC[8]   voiced carrier level correction, 0..15 per op
//   40..44  FCDest[5]      formant control destination combo
//   45..49  FCDepth[5]     formant control depth, centre 64
//   4A..4E  FmDest[5]      FM control destination combo
//   4F..53  FmDepth[5]     FM control depth, centre 64
//
// The vendored table has one OP Att byte at 0x34 (operator 8 only) and one
// unnamed stub at 0x53 (FM depth 5). Those two are dropped; the rows below
// replace them. Do not hand-edit `params.ts` for this.

import { makeAddress, type Address } from "./address";
import type { ParamSpec } from "./params";

const byte = (
  id: string,
  low: number,
  max: number,
  defaultValue: number,
): ParamSpec => ({
  id,
  address: makeAddress(0x40, 0x00, low) as Address,
  bitSize: 8,
  min: 0,
  max,
  defaultValue,
});

/** Spec ids whose address or meaning the rows below supersede. */
export const GAP_SKIP: ReadonlySet<string> = new Set([
  "VOICE_Operator_OSC_OPAtt",
  "VOICE_COMMON_",
]);

export const GAP_PARAMS: readonly ParamSpec[] = [
  byte("VOICE_COMMON_FseqVoicedOp8", 0x28, 1, 0),
  byte("VOICE_COMMON_FseqVoicedOps", 0x29, 127, 0),
  byte("VOICE_COMMON_FseqUnvoicedOp8", 0x2a, 1, 0),
  ...Array.from({ length: 8 }, (_, i) => byte(`VOICE_COMMON_OpAtt${i + 1}`, 0x2d + i, 15, 0)),
  ...Array.from({ length: 5 }, (_, i) => byte(`VOICE_COMMON_FormantDest${i + 1}`, 0x40 + i, 127, 0)),
  ...Array.from({ length: 5 }, (_, i) => byte(`VOICE_COMMON_FormantDepth${i + 1}`, 0x45 + i, 127, 64)),
  ...Array.from({ length: 5 }, (_, i) => byte(`VOICE_COMMON_FmDest${i + 1}`, 0x4a + i, 127, 0)),
  ...Array.from({ length: 5 }, (_, i) => byte(`VOICE_COMMON_FmDepth${i + 1}`, 0x4f + i, 127, 64)),
];
