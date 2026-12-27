// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (spec/src/packing.ts), copied in and owned here since 2026-11-02: edit it in place.

// Sub-byte field packing: which bits of a shared byte belong to which parameter.
//
// The generated spec (from RawParameterData.tsx) knows roughly how wide each
// field is but not where inside its byte it sits, and its `startBit` column is
// demonstrably unreliable - two different parameters at `60 00 1f` both claim
// `startBit: 0`. Its `bitSize` is unreliable too, in a specific way: for the
// LEADING field of a packed byte it sometimes absorbs the byte's unused high
// bits and sometimes does not. So the layout is written out here instead,
// sourced from Yamaha's Data List.
//
// The rule the Data List follows, confirmed below by an independent
// transcription: fields pack MSB-first in the order the description names them,
// right-aligned so the last field ends at bit 0, with any unused bits left at
// the top of the byte. The Data List prints this as a letter run per byte -
// `[-llllfff]` means one unused bit, then a 4-bit field, then a 3-bit field.
//
// Only twelve bytes in the whole 345-parameter spec need this. Everything else
// is one field occupying a whole byte. `scripts/survey-packing.mts` regenerates
// that finding.
//
// TWO INDEPENDENT SOURCES, and they agree exactly:
//
//   1. FS1RE2.txt (the Data List), the letter-run patterns quoted per entry
//      below. Its letter counts also agree with its own documented value
//      ranges everywhere - a 4-bit run always carries a -7~+7 parameter, a
//      3-bit run a 0~7 one.
//   2. ROMParser/FS1R.Params.pas lines 1203-1210, which extract four of these
//      fields with explicit bit offsets and widths:
//        GetValue(BWBiasSense,      3, 4)   -> 60 00 04 bits 6..3
//        GetValue(BWBiasSense,      0, 3)   -> 60 00 04 bits 2..0
//        GetValue(frModeSkirtTrack, 6, 1)   -> 60 00 05 bit  6
//        GetValue(frModeSkirtTrack, 3, 3)   -> 60 00 05 bits 5..3
//        GetValue(frModeSkirtTrack, 0, 3)   -> 60 00 05 bits 2..0
//      `packing.test.ts` asserts those five placements against this table, so
//      a typo here fails against evidence rather than against itself.

import { Region, addressLow, makeAddress, regionOf, type Address } from "./address";

/** One field's position inside its byte. Offsets count from the LSB, as a mask does. */
export interface FieldPlacement {
  /** Matches `ParamSpec.id`. */
  id: string;
  /** Bit offset from the LSB: 0 is the low bit. */
  lsbOffset: number;
  /** True width in bits, from the Data List's letter run. */
  bits: number;
}

interface PackingSource {
  /**
   * The template address: operator region entries are written for operator 0
   * and part 0, and apply to every operator and part.
   */
  address: Address;
  /** MSB-first, in the order the Data List names them. */
  fields: readonly (readonly [id: string, bits: number])[];
  /** The Data List's own pattern, where it prints one. */
  pattern: string;
  /** What the Data List calls this byte, verbatim, so the order is auditable. */
  datalist: string;
  note?: string;
}

const SOURCES: readonly PackingSource[] = [
  {
    address: makeAddress(0x40, 0x00, 0x6e),
    fields: [
      ['VOICE_COMMON_Filter_EGAtakTVelSns', 3],
      ['VOICE_COMMON_Filter_EGTimeScaling', 3],
    ],
    // The text extraction of the Data List drops this byte's letter run, but
    // FS1R.Params.pas:617 transcribes its range column as `00-07 /00-07`,
    // which fixes both widths at 3 and leaves the top two bits unused.
    pattern: '[--aaattt]',
    datalist: 'COMMON Filter EG - attack time vel/time scale',
  },
  {
    address: makeAddress(0x60, 0x00, 0x00),
    fields: [
      ['Voice_Operator_OSC_KeySync', 1],
      ['Voice_Operator_OSC_Transpose', 6],
    ],
    pattern: '[-stttttt]',
    datalist: 'VOICED oscillator key sync/transpose',
  },
  {
    address: makeAddress(0x60, 0x00, 0x04),
    fields: [
      ['Voice_Operator_Sns_WidthBias', 4],
      ['Voice_Operator_OSC_Form', 3],
    ],
    pattern: '[-llllfff]',
    datalist: 'VOICED oscillator bw bias sense (-7~7) /spectral form',
  },
  {
    address: makeAddress(0x60, 0x00, 0x05),
    fields: [
      ['Voice_Operator_OSC_FreqMode', 1],
      ['Voice_Operator_OSC_Skirt', 3],
      ['Voice_Operator_OSC_FseqTrack', 3],
    ],
    pattern: '[-msssnnn]',
    datalist: 'VOICED oscillator mode/spectral skirt/Operator fseq track number',
  },
  {
    address: makeAddress(0x60, 0x00, 0x1f),
    fields: [
      ['Voice_Operator_Sns_FreqBias', 4],
      ['Voice_Operator_Sns_PitchMod', 3],
    ],
    pattern: '[-bbbbmmm]',
    datalist: 'VOICED - freq bias sense/pitch mod sense',
  },
  {
    address: makeAddress(0x60, 0x00, 0x20),
    fields: [
      ['Voice_Operator_Sns_FreqMod', 3],
      ['Voice_Operator_Sns_FreqVelocity', 4],
    ],
    pattern: '[-fffvvvv]',
    datalist: 'VOICED - freq mod sense/freq velocity sense',
  },
  {
    address: makeAddress(0x60, 0x00, 0x21),
    fields: [
      ['Voice_Operator_Sns_AmpMod', 3],
      ['Voice_Operator_Sns_AmpVelocity', 4],
    ],
    pattern: '[-aaavvvv]',
    datalist: 'VOICED - amp mod sense/amp velocity sense',
  },
  {
    // Alone in its byte, but only four bits wide, so the top nibble must be
    // masked off rather than read. Same for its unvoiced twin at 3a.
    address: makeAddress(0x60, 0x00, 0x22),
    fields: [['Voice_Operator_Sns_AmpEGBias', 4]],
    pattern: '[----bbbb]',
    datalist: 'VOICED - EG bias sense (-7~7)',
  },
  {
    address: makeAddress(0x60, 0x00, 0x24),
    fields: [
      ['VOICE_Operator_Osc_FreqMode', 2],
      ['VOICE_Operator_Osc_F.Coarse', 5],
    ],
    pattern: '[-mmccccc]',
    datalist: 'UNVOICED formant pitch - mode /coarse',
  },
  {
    address: makeAddress(0x60, 0x00, 0x29),
    fields: [
      ['VOICE_Operator_Osc_Resonance', 3],
      ['VOICE_Operator_Osc_Skirt', 3],
    ],
    pattern: '[--rrrsss]',
    datalist: 'UNVOICED formant resonance / formant skirt /nskt',
  },
  {
    address: makeAddress(0x60, 0x00, 0x3a),
    fields: [['VOICE_Operator_Sns_FreqBias', 4]],
    pattern: '[----bbbb]',
    datalist: 'UNVOICED - freq bias sense nfbs : (-7~7)',
  },
  {
    address: makeAddress(0x60, 0x00, 0x3b),
    fields: [
      ['VOICE_Operator_Sns_FreqMod', 3],
      ['VOICE_Operator_Sns_FreqVelocity', 4],
    ],
    pattern: '[-fffvvvv]',
    datalist: 'UNVOICED - freq mod sense/freq velocity sense',
  },
  {
    address: makeAddress(0x60, 0x00, 0x3c),
    fields: [
      ['VOICE_Operator_Sns_AmpMod', 3],
      ['VOICE_Operator_Sns_AmpVelocity', 4],
    ],
    pattern: '[-aaavvvv]',
    datalist: 'UNVOICED - amp mod sense/amp velocity sense',
  },
  {
    address: makeAddress(0x60, 0x00, 0x3d),
    fields: [['VOICE_Operator_Sns_AmpEGBias', 4]],
    pattern: '[----bbbb]',
    datalist: 'UNVOICED - EG bias sense (-7~7)',
    note:
      'RawParameterData gives this a max of 7, but its default is also 7 - a ' +
      'default at the maximum makes no sense for a bipolar bias sense, and both ' +
      'the Data List and FS1R.Params.pas:885 say -7~+7 (raw 0..14). Corrected in ' +
      'overrides.ts.',
  },
];

/**
 * Normalise an address to its packing key: packing is a property of a byte
 * within a block, so the part nibble and the operator index are dropped.
 */
export const packingKey = (address: Address): Address => {
  const region = regionOf(address);
  const low = addressLow(address);
  if (region === Region.VoiceOperator) return makeAddress(0x60, 0x00, low);
  if (region === Region.VoiceCommon) return makeAddress(0x40, 0x00, low);
  if (region === Region.PerformancePart) return makeAddress(0x30, 0x00, low);
  return address;
};

/**
 * Turn Data-List order and widths into LSB offsets. Fields are right-aligned:
 * the last one ends at bit 0, each earlier one sits immediately above it, and
 * whatever is left over stays unused at the top of the byte.
 */
const place = (fields: PackingSource['fields']): FieldPlacement[] => {
  const out: FieldPlacement[] = [];
  let lsbOffset = 0;
  // Walk from the last field back, since that is the one anchored at bit 0.
  for (let i = fields.length - 1; i >= 0; i--) {
    const [id, bits] = fields[i]!;
    out.unshift({ id, lsbOffset, bits });
    lsbOffset += bits;
  }
  return out;
};

export interface BytePacking {
  address: Address;
  pattern: string;
  datalist: string;
  note?: string;
  /** MSB-first, matching the Data List's order. */
  fields: readonly FieldPlacement[];
  /** How many high bits of the byte no field claims. */
  unusedBits: number;
}

const build = (): Map<Address, BytePacking> => {
  const map = new Map<Address, BytePacking>();
  for (const source of SOURCES) {
    const fields = place(source.fields);
    const used = source.fields.reduce((n, [, bits]) => n + bits, 0);
    map.set(packingKey(source.address), {
      address: source.address,
      pattern: source.pattern,
      datalist: source.datalist,
      note: source.note,
      fields,
      unusedBits: 8 - used,
    });
  }
  return map;
};

/** Every byte whose contents are not one whole-byte field, keyed by `packingKey`. */
export const PACKING: ReadonlyMap<Address, BytePacking> = build();

/** The packing for an address, or undefined when the byte holds a single full field. */
export const packingFor = (address: Address): BytePacking | undefined =>
  PACKING.get(packingKey(address));

/** Where a given parameter id sits, or undefined when it is not a packed field. */
export const placementOf = (address: Address, id: string): FieldPlacement | undefined =>
  packingFor(address)?.fields.find((f) => f.id === id);

export const readField = (byte: number, field: FieldPlacement): number =>
  (byte >> field.lsbOffset) & ((1 << field.bits) - 1);

export const writeField = (byte: number, field: FieldPlacement, value: number): number => {
  const mask = ((1 << field.bits) - 1) << field.lsbOffset;
  return ((byte & ~mask) | ((value << field.lsbOffset) & mask)) & 0xff;
};

/** Read a whole byte, or one placed field when the byte is shared. */
export function readByte(byte: number, placement?: FieldPlacement): number {
  return placement ? readField(byte, placement) : byte;
}

/** Write a whole byte, or one placed field leaving neighbours alone. */
export function writeByte(byte: number, placement: FieldPlacement | undefined, value: number): number {
  return placement ? writeField(byte, placement, value) : value & 0xff;
}
