// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (spec/src/overrides.ts), copied in and owned here since 2026-11-02: edit it in place.

// Corrections to the generated spec, each with a source and a reason.
//
// `scripts/build-spec.mts` parses RawParameterData.tsx mechanically and does not
// second-guess it. Where that data disagrees with a higher authority - live
// hardware, then the Data List, then the ROM - the disagreement is resolved
// here rather than by editing generated output, so a re-parse cannot silently
// undo it and every deviation stays on the record.
//
// See.

import { makeAddress, type Address } from "./address";
import type { ParamSpec } from "./params";

export type OverrideSource =
  /** Read off the connected FS1R. */
  | 'hardware'
  /** FS1RE2.txt, Yamaha's Data List. */
  | 'datalist'
  /** The v1.20 EPROM. */
  | 'rom'
  /** ROMParser/FS1R.Params.pas, an independent hand transcription. */
  | 'pascal'
  /** Reasoned from surrounding evidence rather than read anywhere. The list to shrink. */
  | 'inferred';

export interface SpecOverride {
  /** Parameter id as the generated spec names it. */
  id: string;
  /** Template address, for locating the entry. */
  address: Address;
  /** Fields to replace. Anything omitted keeps the generated value. */
  patch: { min?: number; max?: number; bitSize?: number; defaultValue?: number };
  /**
   * What the address really is, when the generated `id` names it wrongly or
   * misleadingly. Documentation, not data. While this spec was vendored from FS1V
   * the id was the join key back to RawParameterData and could not change; since
   * FS1V's retirement (2026-11-02) a wrong id is renamed in `params.ts` instead, as
   * the filter EG levels were.
   */
  meaning?: string;
  source: OverrideSource;
  reason: string;
}

export const OVERRIDES: readonly SpecOverride[] = [
  {
    id: 'VOICE_Operator_Sns_AmpEGBias',
    address: makeAddress(0x60, 0x00, 0x3d),
    patch: { max: 14 },
    source: 'datalist',
    reason:
      'RawParameterData gives max 7 but default 7. A default sitting at the ' +
      'maximum makes no sense for a bipolar bias sense, and 7 is exactly the ' +
      'centre of 0..14. The Data List calls this byte "UNVOICED - EG bias ' +
      'sense (-7~7)" (15 values), FS1R.Params.pas:885 declares it $00..$0E, ' +
      'and the voiced twin at 60 00 22 is already 0..14 in the generated spec ' +
      'with the same default. So the max is a transcription slip, not a real ' +
      'difference between the voiced and unvoiced halves.',
  },

  // --- performance part 0x02-0x04: three ids shifted by one byte ------------
  //
  // The generated spec puts `GLOBAL_RecvChanMax` at 0x02, `GLOBAL_RecvChan` at
  // 0x03 and `GLOBAL_RcvCh` at 0x04. The Data List (FS1RE2.txt:15620ff) reads
  // 0x02 PROGRAM NUMBER, 0x03 Rcv CHANNEL MAX, 0x04 Rcv CHANNEL - so the names
  // are one byte late, and the part region has no program-number entry at all.
  //
  // The factory data settles it rather than the reading being a judgement call:
  // across 764 parts, 0x02 takes 30 distinct values up to 118 (a program
  // number), while 0x03 takes only {0, 5, 127} and 0x04 only {0, 16, 127} -
  // exactly the Data List's disjoint `00-0F, 7F` and `00-0F, 10, 7F`.
  {
    id: 'GLOBAL_RecvChanMax',
    address: makeAddress(0x30, 0x00, 0x02),
    patch: {},
    meaning: 'PROGRAM NUMBER 0~127 — the part’s voice slot, not a channel maximum.',
    source: 'datalist',
    reason:
      'The id is one byte late. 0x02 holds 30 distinct values up to 118 across ' +
      'the 764 factory parts, which no A1~A16/off field can produce; the real ' +
      'Rcv CHANNEL MAX is at 0x03.',
  },
  {
    id: 'GLOBAL_RecvChan',
    address: makeAddress(0x30, 0x00, 0x03),
    patch: {},
    meaning:
      'Rcv CHANNEL MAX: 0..15 = A1..A16, 0x7F = off. Disjoint, so the generated ' +
      '0..127 range is an envelope rather than the real domain.',
    source: 'datalist',
    reason:
      'Only {0, 5, 127} appear across the 764 factory parts, matching the Data ' +
      "List's `00-0F, 7F`. Values 16..126 are not reachable.",
  },
  {
    id: 'GLOBAL_RcvCh',
    address: makeAddress(0x30, 0x00, 0x04),
    patch: {},
    meaning:
      'Rcv CHANNEL: 0..15 = A1..A16, 0x10 = pfm (follow the performance channel), ' +
      '0x7F = off. The three-valued encoding is why this cannot be read as a ' +
      'plain 0..127 channel number.',
    source: 'datalist',
    reason:
      'Only {0, 16, 127} appear across the 764 factory parts - 479 on pfm, 201 ' +
      "off, 84 on A1 - matching the Data List's `00-0F, 10, 7F`. Reading 127 as " +
      'a channel number would route those 201 parts to a channel that does not exist.',
  },
  {
    id: 'PERFORM_PART_Others_Pan',
    address: makeAddress(0x30, 0x00, 0x0e),
    patch: { min: 0 },
    meaning:
      'PAN: 0 = RANDOM, 1..127 = L63..C(64)..R63. Value 0 is a mode, not a ' +
      'position, so a linear position law would put it hard left.',
    source: 'datalist',
    reason:
      'The Data List prints "Rnd, L63...C...R63 (0: random, 1~64 -127)". One ' +
      'factory part uses 0, so the special case is reachable and not theoretical.',
  },
];

/** Overrides that are still reasoned rather than read - the list to shrink. */
export const INFERRED_OVERRIDES = OVERRIDES.filter((o) => o.source === 'inferred');

/** Apply any matching override patch to a generated parameter row. */
export function applyOverride(p: ParamSpec): ParamSpec {
  const o = OVERRIDES.find((x) => x.id === p.id && x.address === p.address);
  return o ? { ...p, ...o.patch } : p;
}
