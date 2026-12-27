// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (sysex/src/performance.ts), copied in and owned here since 2026-11-02: edit it in place.

// Reading and writing named parameters inside a 400-byte FS1R performance bulk.
//
// The same spec-driven construction as `voice.ts`, and for the same reason: the
// field list is built from `./params.ts`, offsets come
// from `address.ts`, sub-byte masks from `packing.ts`. No second copy of the
// layout exists to drift.
//
// The 400 bytes are an 80-byte common block, a 112-byte effect block, then four
// 52-byte part blocks - but note that the first two are addressed as ONE region
// (`10 mm ll`, mid byte 0 for common and 1 for effect, 128 bytes of address space
// each) while the parts are a separate region (`3p 00 ll`). `performanceBulkOffset`
// handles both; see `address.ts`.
//
// Part parameters are templated in the spec - one row per logical parameter,
// addressed at part 0 - so `PERFORMANCE_FIELDS` expands each one across all four
// parts, exactly as `VOICE_FIELDS` does across eight operators.
//
// Why this matters more than it looks: the part block sits between a voice and
// the output with its own pitch, portamento, EG and level offsets, and it cost
// this project a day of unexplained octave-high captures (CLAUDE.md, "A
// calibration patch must flatten the performance PART block"). Anything reading
// a patch's real pitch has to come through here.

import { PARAMS } from "./params";
import { applyOverride } from "./overrides";
import { BULK_SIZE, PART_COUNT, Region, formatAddress, makeAddress, performanceBulkOffset, regionOf, withPart } from "./address";
import { packingFor, readByte, writeByte, type FieldPlacement } from "./packing";

/** One parameter instance inside a concrete 400-byte performance payload. */
export interface PerformanceField {
  id: string;
  /** Byte offset into the 400-byte payload. */
  offset: number;
  /** 0..3 for part parameters, -1 for performance-common and effect ones. */
  part: number;
  /** Set only when the field shares its byte, or occupies part of one. */
  placement?: FieldPlacement;
  min: number;
  max: number;
  defaultValue: number;
  /** The wire address this came from, for diagnostics. */
  address: number;
}

const buildFields = (): PerformanceField[] => {
  const out: PerformanceField[] = [];

  for (const raw of PARAMS) {
    const p = applyOverride(raw);
    const region = regionOf(p.address);
    if (region !== Region.Performance && region !== Region.PerformancePart) continue;

    // The name field is 80 bits of ASCII across ten bytes; `names.ts` handles it.
    if (p.bitSize > 8) continue;

    const packing = packingFor(p.address);
    const placement = packing?.fields.find((f) => f.id === p.id);

    const parts = region === Region.PerformancePart ? PART_COUNT : 1;
    for (let part = 0; part < parts; part++) {
      const address = region === Region.PerformancePart ? withPart(p.address, part) : p.address;
      const offset = performanceBulkOffset(address);
      // Mid bytes above 1 are not in the 400-byte bulk (the performance region's
      // address space is wider than its bulk frame); `performanceBulkOffset`
      // reports those as -1 rather than guessing.
      if (offset < 0) continue;
      out.push({
        id: p.id,
        offset,
        part: region === Region.PerformancePart ? part : -1,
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

/** Every numeric parameter instance in a 400-byte performance, all four parts expanded. */
export const PERFORMANCE_FIELDS: readonly PerformanceField[] = buildFields();

const byKey = new Map<string, PerformanceField>();
for (const f of PERFORMANCE_FIELDS) byKey.set(`${f.id}@${f.part}`, f);

/**
 * Look a field up by id, and part index for part parameters. Throws rather than
 * returning undefined, same as `voiceField`: every caller passes a literal id, so
 * a miss is a typo at author time rather than a runtime condition.
 */
export const performanceField = (id: string, part = -1): PerformanceField => {
  const f = byKey.get(`${id}@${part}`);
  if (!f) throw new Error(`no performance field ${id} for part ${part}`);
  return f;
};

export const readPerformanceField = (bulk: Uint8Array, field: PerformanceField): number =>
  readByte(bulk[field.offset]!, field.placement);

export const writePerformanceField = (
  bulk: Uint8Array,
  field: PerformanceField,
  value: number,
): void => {
  bulk[field.offset] = writeByte(bulk[field.offset]!, field.placement, value);
};

export interface PerformanceProblem {
  field: PerformanceField;
  value: number;
  message: string;
}

/**
 * Check every field of a performance against its documented range - the same
 * empirical check on the bit packing that `validateVoice` runs, against the same
 * corpus of factory files written by the hardware itself.
 */
export const validatePerformance = (bulk: Uint8Array): PerformanceProblem[] => {
  const problems: PerformanceProblem[] = [];
  if (bulk.length !== BULK_SIZE.performance) {
    return [
      {
        field: PERFORMANCE_FIELDS[0]!,
        value: bulk.length,
        message: `performance is ${bulk.length} bytes, expected ${BULK_SIZE.performance}`,
      },
    ];
  }

  for (const field of PERFORMANCE_FIELDS) {
    const value = readPerformanceField(bulk, field);
    if (value < field.min || value > field.max) {
      problems.push({
        field,
        value,
        message:
          `${field.id}${field.part >= 0 ? ` part${field.part + 1}` : ''} ` +
          `at ${formatAddress(field.address)} (byte ${field.offset}) = ${value}, ` +
          `outside [${field.min}..${field.max}]`,
      });
    }
  }
  return problems;
};

/** Which bytes of a performance payload no spec entry claims — reserved, or not yet mapped. */
export const unclaimedPerformanceBytes = (): number[] => {
  const claimed = new Uint8Array(BULK_SIZE.performance);
  for (const f of PERFORMANCE_FIELDS) claimed[f.offset] = 1;
  // The ten-byte name field is handled by names.ts, not as numeric fields.
  for (let i = 0; i < 10; i++) claimed[i] = 1;
  return [...claimed].flatMap((v, i) => (v === 0 ? [i] : []));
};

/** Offset of the performance-common name, for `names.ts`. */
export const PERFORMANCE_NAME_OFFSET = performanceBulkOffset(makeAddress(0x10, 0x00, 0x00));
