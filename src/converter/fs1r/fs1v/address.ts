// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (spec/src/address.ts), copied in and owned here since 2026-11-02: edit it in place.

// The FS1R parameter address space, and the map from an address to a byte
// offset inside a bulk dump payload.
//
// An address is three 7-bit bytes `aH aM aL` as they appear on the wire in a
// parameter change (`F0 43 1n 5E aH aM aL ... F7`) or a bulk dump header. The
// high byte selects a region and often encodes the part; the mid byte encodes
// the operator, or a sub-region; the low byte is the parameter within it.
//
//   00 00 ll     System                      76 bytes
//   10 mm ll     Performance common+effects  192 bytes, mm = 0..1
//   3p 00 ll     Performance part p          52 bytes each, p = 0..3
//   4p 00 ll     Voice common for part p     112 bytes
//   6p mm ll     Voice operator, mm = op     62 bytes each, op = 0..7
//   70 mm ll     FSEQ
//
// EVERY bulk offset here is derived from the address. Do not use the
// `syxBulkOffsetBits` column that ships with the inherited parameter tables:
// for the voice operator region it encodes an all-voiced-then-all-unvoiced
// *block* layout (voiced 112..391, unvoiced 392..607) which is not what the
// hardware uses. The two agree only for operator 1, which is why the bug
// survived for years - operators 2..8 silently decode as zeros.
// See.

/** An FS1R parameter address packed as `(aH << 16) | (aM << 8) | aL`. */
export type Address = number;

export const Region = {
  System: 0x00,
  Performance: 0x10,
  /** `3p`: performance part p. Add the part index to get the high byte. */
  PerformancePart: 0x30,
  /** `4p`: voice common for part p. */
  VoiceCommon: 0x40,
  /** `6p`: voice operators for part p. */
  VoiceOperator: 0x60,
  Fseq: 0x70,
} as const;
export type Region = (typeof Region)[keyof typeof Region];

/** Bulk payload sizes, from the Data List tables 1-4. */
export const BULK_SIZE = {
  system: 76,
  /** 80 common + 112 effect + 4 x 52 part. */
  performance: 400,
  /** 112 common + 8 x 62 operator. */
  voice: 608,
} as const;

export const PART_COUNT = 4;
export const OPERATOR_COUNT = 8;

/** Voice: common block size, and where the operator blocks start. */
export const VOICE_COMMON_BYTES = 112;
/** Voice: one operator block, 35 voiced bytes then 27 unvoiced bytes. */
export const VOICE_OPERATOR_STRIDE = 62;
export const VOICE_OPERATOR_VOICED_BYTES = 35;
export const VOICE_OPERATOR_UNVOICED_BYTES = 27;

/** Performance: the address mid byte advances the payload by this much. */
export const PERFORMANCE_MID_STRIDE = 128;
/** Performance: where the four part blocks start, and how long each one is. */
export const PERFORMANCE_PART_BASE = 192;
export const PERFORMANCE_PART_STRIDE = 52;

export const makeAddress = (high: number, mid: number, low: number): Address =>
  ((high & 0x7f) << 16) | ((mid & 0x7f) << 8) | (low & 0x7f);

export const addressHigh = (a: Address): number => (a >> 16) & 0x7f;
export const addressMid = (a: Address): number => (a >> 8) & 0x7f;
export const addressLow = (a: Address): number => a & 0x7f;

export const formatAddress = (a: Address): string =>
  `${addressHigh(a).toString(16).padStart(2, '0')} ` +
  `${addressMid(a).toString(16).padStart(2, '0')} ` +
  `${addressLow(a).toString(16).padStart(2, '0')}`;

/** Which region an address belongs to, or `undefined` if it is not a known one. */
export const regionOf = (a: Address): Region | undefined => {
  const high = addressHigh(a);
  if (high === 0x00) return Region.System;
  if (high === 0x10) return Region.Performance;
  if (high >= 0x30 && high <= 0x33) return Region.PerformancePart;
  if (high >= 0x40 && high <= 0x43) return Region.VoiceCommon;
  if (high >= 0x60 && high <= 0x63) return Region.VoiceOperator;
  if (high === 0x70) return Region.Fseq;
  return undefined;
};

/**
 * The part an address targets, or -1 for regions that are not per-part.
 * Encoded in the low nibble of the high byte for `3p`, `4p` and `6p`.
 */
export const partOf = (a: Address): number => {
  const region = regionOf(a);
  if (
    region === Region.PerformancePart ||
    region === Region.VoiceCommon ||
    region === Region.VoiceOperator
  ) {
    return addressHigh(a) & 0x0f;
  }
  return -1;
};

/** The operator an address targets (0..7), or -1 outside the operator region. */
export const operatorOf = (a: Address): number =>
  regionOf(a) === Region.VoiceOperator ? addressMid(a) : -1;

/** True when a voice-operator address falls in the 27-byte unvoiced half. */
export const isUnvoiced = (a: Address): boolean =>
  regionOf(a) === Region.VoiceOperator && addressLow(a) >= VOICE_OPERATOR_VOICED_BYTES;

/**
 * Byte offset of an address inside the 400-byte performance bulk payload,
 * or -1 if the address is not part of a performance dump.
 *
 * Common and effects are addressed as `10 mm ll` with mm 0..1, and lay out as
 * `mm * 128 + ll` - so the logical 80-byte common and 112-byte effect blocks
 * straddle the mid-byte boundary rather than sitting one after the other.
 * The four parts follow contiguously at 192.
 */
export const performanceBulkOffset = (a: Address): number => {
  switch (regionOf(a)) {
    case Region.Performance: {
      const mid = addressMid(a);
      if (mid > 1) return -1;
      return mid * PERFORMANCE_MID_STRIDE + addressLow(a);
    }
    case Region.PerformancePart:
      return PERFORMANCE_PART_BASE + partOf(a) * PERFORMANCE_PART_STRIDE + addressLow(a);
    default:
      return -1;
  }
};

/**
 * Byte offset of an address inside the 608-byte voice bulk payload, or -1 if
 * the address is not part of a voice dump.
 *
 * Operator blocks are INTERLEAVED: each is 62 bytes, 35 voiced then 27
 * unvoiced, so operator `op`'s parameter `ll` sits at `112 + op * 62 + ll`.
 * Confirmed by the Data List table 2, by an independent transcription in
 * ROMParser/FS1R.Params.pas, and by 554 real hardware dumps.
 */
export const voiceBulkOffset = (a: Address): number => {
  switch (regionOf(a)) {
    case Region.VoiceCommon:
      return addressLow(a);
    case Region.VoiceOperator:
      return VOICE_COMMON_BYTES + operatorOf(a) * VOICE_OPERATOR_STRIDE + addressLow(a);
    default:
      return -1;
  }
};

/** Byte offset inside the 76-byte system bulk payload, or -1. */
export const systemBulkOffset = (a: Address): number =>
  regionOf(a) === Region.System ? addressLow(a) : -1;

/**
 * The same address with its part index replaced. Regions that are not
 * per-part are returned unchanged, so this is safe to apply blindly when
 * walking a templated parameter across all four parts.
 */
export const withPart = (a: Address, part: number): Address => {
  if (partOf(a) < 0) return a;
  return makeAddress((addressHigh(a) & 0xf0) | (part & 0x0f), addressMid(a), addressLow(a));
};

/** The same address with its operator index replaced. */
export const withOperator = (a: Address, op: number): Address =>
  regionOf(a) === Region.VoiceOperator ? makeAddress(addressHigh(a), op & 0x07, addressLow(a)) : a;
