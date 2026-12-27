// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (sysex/src/voice.ts), copied in and owned here since 2026-11-02: edit it in place.

// Reading and writing named parameters inside a 608-byte FS1R voice bulk.
//
// Spec-driven rather than hand-transcribed: the field list is built from
// `./params.ts`, its bulk offsets come from
// `address.ts`, and its sub-byte masks from `packing.ts`. So there is no second
// copy of the layout to drift from the first, and correcting the spec corrects
// this automatically.
//
// The 608 bytes are a 112-byte common block then eight interleaved 62-byte
// operator blocks (35 voiced bytes then 27 unvoiced). Operator parameters are
// templated in the spec - one row per logical parameter, addressed at operator 0
// - so `VOICE_FIELDS` expands each one across all eight operators.

import { ALL_PARAMS } from "./spec";
import { applyOverride } from "./overrides";
import { BULK_SIZE, OPERATOR_COUNT, Region, addressLow, formatAddress, makeAddress, regionOf, voiceBulkOffset, withOperator } from "./address";
import { packingFor, readByte, writeByte, type FieldPlacement } from "./packing";

/** One parameter instance inside a concrete 608-byte voice payload. */
export interface VoiceField {
  id: string;
  /** Byte offset into the 608-byte payload. */
  offset: number;
  /** 0..7 for operator parameters, -1 for voice-common ones. */
  operator: number;
  /** Set only when the field shares its byte, or occupies part of one. */
  placement?: FieldPlacement;
  min: number;
  max: number;
  defaultValue: number;
  /** The wire address this came from, for diagnostics. */
  address: number;
}

const buildFields = (): VoiceField[] => {
  const out: VoiceField[] = [];

  for (const raw of ALL_PARAMS) {
    const p = applyOverride(raw);
    const region = regionOf(p.address);
    if (region !== Region.VoiceCommon && region !== Region.VoiceOperator) continue;

    // The name field is 80 bits of ASCII across ten bytes; it is not a numeric
    // parameter and `names.ts` handles it.
    if (p.bitSize > 8) continue;

    const packing = packingFor(p.address);
    const placement = packing?.fields.find((f) => f.id === p.id);

    const operators = region === Region.VoiceOperator ? OPERATOR_COUNT : 1;
    for (let op = 0; op < operators; op++) {
      const address = region === Region.VoiceOperator ? withOperator(p.address, op) : p.address;
      out.push({
        id: p.id,
        offset: voiceBulkOffset(address),
        operator: region === Region.VoiceOperator ? op : -1,
        placement,
        min: p.min,
        max: p.max,
        defaultValue: p.defaultValue,
        address,
      });
    }
  }

  return out;
};

/** Every numeric parameter instance in a 608-byte voice, all eight operators expanded. */
export const VOICE_FIELDS: readonly VoiceField[] = buildFields();

const byKey = new Map<string, VoiceField>();
for (const f of VOICE_FIELDS) byKey.set(`${f.id}@${f.operator}`, f);

/**
 * Look a field up by id, and operator index for operator parameters.
 * Throws rather than returning undefined: every caller passes a literal id, so
 * a miss is a typo at author time, not a runtime condition to handle.
 */
export const voiceField = (id: string, operator = -1): VoiceField => {
  const f = byKey.get(`${id}@${operator}`);
  if (!f) throw new Error(`no voice field ${id} for operator ${operator}`);
  return f;
};

export const readVoiceField = (bulk: Uint8Array, field: VoiceField): number =>
  readByte(bulk[field.offset]!, field.placement);

export const writeVoiceField = (bulk: Uint8Array, field: VoiceField, value: number): void => {
  bulk[field.offset] = writeByte(bulk[field.offset]!, field.placement, value);
};

export interface VoiceProblem {
  field: VoiceField;
  value: number;
  message: string;
}

/**
 * Check every field of a voice against its documented range.
 *
 * This is how the bit packing gets validated against reality: a wrong mask or
 * offset produces values outside their documented range almost immediately, and
 * the factory voices were written by the hardware itself. Reserved bytes are
 * skipped because the spec has no entry for them, so whatever they hold is not
 * ours to judge.
 */
export const validateVoice = (bulk: Uint8Array): VoiceProblem[] => {
  const problems: VoiceProblem[] = [];
  if (bulk.length !== BULK_SIZE.voice) {
    return [
      {
        field: VOICE_FIELDS[0]!,
        value: bulk.length,
        message: `voice is ${bulk.length} bytes, expected ${BULK_SIZE.voice}`,
      },
    ];
  }

  for (const field of VOICE_FIELDS) {
    const value = readVoiceField(bulk, field);
    if (value < field.min || value > field.max) {
      problems.push({
        field,
        value,
        message:
          `${field.id}${field.operator >= 0 ? ` op${field.operator + 1}` : ''} ` +
          `at ${formatAddress(field.address)} (byte ${field.offset}) = ${value}, ` +
          `outside [${field.min}..${field.max}]`,
      });
    }
  }
  return problems;
};

/** Which bytes of a voice payload no spec entry claims — reserved, or not yet mapped. */
export const unclaimedVoiceBytes = (): number[] => {
  const claimed = new Uint8Array(BULK_SIZE.voice);
  for (const f of VOICE_FIELDS) claimed[f.offset] = 1;
  // The ten-byte name field is handled by names.ts, not as numeric fields.
  for (let i = 0; i < 10; i++) claimed[i] = 1;
  return [...claimed].flatMap((v, i) => (v === 0 ? [i] : []));
};

/** Offset of the voice-common name, for `names.ts`. */
export const VOICE_NAME_OFFSET = voiceBulkOffset(makeAddress(0x40, 0x00, 0x00));

/** True when this voice-region address falls in an operator's unvoiced half. */
export const isUnvoicedField = (field: VoiceField): boolean =>
  field.operator >= 0 && addressLow(field.address) >= 35;
