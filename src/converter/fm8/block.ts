// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's parameter block read into the preset model. The order is the one FM8's own reader and writer follow
 * ("The preset"): header, corner names, globals, morphed
 * globals, operator bytes, morphed operator values, envelopes, key scaling, matrix, microtuning, envelope link
 * groups, arpeggiator, Easy page. All numbers are little-endian. A block that does not read to its last byte is
 * refused: nothing here guesses.
 */

import { FM8_ARPEGGIATOR, FM8_CORNER_GLOBALS, FM8_CORNER_OPERATOR_PARAMETERS, FM8_CORNERS, FM8_EASY, FM8_GLOBALS, FM8_MATRIX_NODES, FM8_OPERATOR_PARAMETERS, FM8_OPERATORS, FM8_VERSION_MAX, FM8_VERSION_MIN, type Fm8Arpeggiator, type Fm8ArpeggiatorKey, type Fm8Corner, type Fm8CornerGlobalKey, type Fm8CornerOperatorKey, type Fm8EasyKey, type Fm8GlobalKey, type Fm8Operator, type Fm8OperatorName, type Fm8OperatorParameterKey, type Fm8Preset } from "./model";

/** "E8MF" as a little-endian u32: the block's first four bytes. */
export const FM8_BLOCK_MARK = 0x464d3845;

/** Steps in the arpeggiator's pattern. */
const ARPEGGIATOR_STEPS = 32;
/** Bytes of the envelope link groups. */
const LINK_GROUP_BYTES = 33;
/** The longest corner name taken. FM8's own are a few words. */
const MAX_NAME_BYTES = 4096;

export type Fm8BlockResult = { ok: true; preset: Fm8Preset } | { ok: false; reason: string };

/** The block ended before a field did. */
class BlockEnd extends Error {}

class Cursor {
  at = 0;
  private readonly view: DataView;
  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get left(): number {
    return this.bytes.length - this.at;
  }
  private take(count: number, what: string): number {
    if (count > this.left) {
      throw new BlockEnd(`the block ends at byte ${this.bytes.length}, inside ${what} at byte ${this.at}`);
    }
    const at = this.at;
    this.at += count;
    return at;
  }
  u32(what: string): number {
    return this.view.getUint32(this.take(4, what), true);
  }
  f32(what: string): number {
    return this.view.getFloat32(this.take(4, what), true);
  }
  i8(what: string): number {
    return this.view.getInt8(this.take(1, what));
  }
  u8(what: string): number {
    return this.view.getUint8(this.take(1, what));
  }
  /** A u32 count and that many bytes, one character each. */
  text(what: string): string {
    const count = this.u32(what);
    if (count > MAX_NAME_BYTES) throw new BlockEnd(`${what} at byte ${this.at - 4} claims ${count} bytes`);
    const at = this.take(count, what);
    let out = "";
    for (let n = 0; n < count; n++) out += String.fromCharCode(this.bytes[at + n]);
    return out;
  }
  f32s(count: number, what: string): number[] {
    const out: number[] = [];
    for (let n = 0; n < count; n++) out.push(this.f32(what));
    return out;
  }
  i8s(count: number, what: string): number[] {
    const out: number[] = [];
    for (let n = 0; n < count; n++) out.push(this.i8(what));
    return out;
  }
}

const record = <K extends string>(keys: readonly { key: K }[]): Record<K, number> => {
  const out = {} as Record<K, number>;
  for (const { key } of keys) out[key] = 0;
  return out;
};

const perOperator = <T>(make: (operator: Fm8OperatorName) => T): Record<Fm8OperatorName, T> => {
  const out = {} as Record<Fm8OperatorName, T>;
  for (const operator of FM8_OPERATORS) out[operator] = make(operator);
  return out;
};

/**
 * Reads a parameter block that starts at the first byte of `block` and ends at its last.
 * @returns the preset, or why the bytes are not a block this reader takes.
 */
export function readFm8Block(block: Uint8Array): Fm8BlockResult {
  const c = new Cursor(block);
  try {
    if (block.length < 12 || c.u32("the mark") !== FM8_BLOCK_MARK) {
      return { ok: false, reason: "no FM8 parameter block: the bytes do not start with E8MF" };
    }
    const version = c.u32("the version");
    if (version > FM8_VERSION_MAX) {
      return {
        ok: false,
        reason: `the preset's version 0x${version.toString(16).toUpperCase()} is above 0xCF, the highest FM8 1.4.6 writes and this reader takes`,
      };
    }
    if (version < FM8_VERSION_MIN) {
      return {
        ok: false,
        reason: `the preset's version 0x${version.toString(16).toUpperCase()} is below 0xCD, the oldest this reader takes`,
      };
    }
    const constant = c.u32("the header");

    const names = FM8_CORNERS.map((corner) => c.text(`the name of corner ${corner}`));

    const globals = record<Fm8GlobalKey>(FM8_GLOBALS);
    for (const { key } of FM8_GLOBALS) globals[key] = c.f32(`the global ${key}`);

    const corners: Fm8Corner[] = FM8_CORNERS.map((_, n) => ({
      name: names[n],
      globals: record<Fm8CornerGlobalKey>(FM8_CORNER_GLOBALS),
      operators: perOperator(() => record<Fm8CornerOperatorKey>(FM8_CORNER_OPERATOR_PARAMETERS)),
      matrix: FM8_MATRIX_NODES.map(() => FM8_MATRIX_NODES.map(() => 0)),
    }));
    for (const corner of corners) {
      for (const { key } of FM8_CORNER_GLOBALS) corner.globals[key] = c.f32(`the morphed global ${key}`);
    }

    const operators = perOperator<Fm8Operator>(() => ({
      parameters: record<Fm8OperatorParameterKey>(FM8_OPERATOR_PARAMETERS),
      envelope: { time: [], level: [], slope: [] },
      keyScaling: { pitch: [], level: [], slope: [] },
    }));
    operators.Pitch.keyScaling = null;
    for (const { key } of FM8_OPERATOR_PARAMETERS) {
      for (const operator of FM8_OPERATORS) operators[operator].parameters[key] = c.i8(`the operator parameter ${key}`);
    }

    // On/off and waveform are bytes, ratio and offset floats.
    for (const corner of corners) {
      for (const { key } of FM8_CORNER_OPERATOR_PARAMETERS) {
        const float = key === "ratio" || key === "offset";
        for (const operator of FM8_OPERATORS) {
          corner.operators[operator][key] = float ? c.f32(`an operator's ${key}`) : c.i8(`an operator's ${key}`);
        }
      }
    }

    // A list is stored as the index of its last value, one byte, then the values.
    for (const field of ["time", "level", "slope"] as const) {
      for (const operator of FM8_OPERATORS) {
        const count = c.u8(`the envelope ${field} count of ${operator}`) + 1;
        operators[operator].envelope[field] = c.f32s(count, `the envelope ${field}s of ${operator}`);
      }
    }
    for (const field of ["pitch", "level", "slope"] as const) {
      for (const operator of FM8_OPERATORS) {
        const keyScaling = operators[operator].keyScaling;
        if (!keyScaling) continue;
        const count = c.u8(`the key scaling ${field} count of ${operator}`) + 1;
        keyScaling[field] = c.f32s(count, `the key scaling ${field}s of ${operator}`);
      }
    }

    for (let source = 0; source < FM8_MATRIX_NODES.length; source++) {
      for (let destination = 0; destination < FM8_MATRIX_NODES.length; destination++) {
        for (const corner of corners) corner.matrix[source][destination] = c.i8("the matrix");
      }
    }

    const microtuning = c.i8s(12, "the microtuning");
    const envelopeLinkGroups = version > 0xcd ? c.i8s(LINK_GROUP_BYTES, "the envelope link groups") : null;

    const arpeggiator: Fm8Arpeggiator = {
      version: c.u32("the arpeggiator"),
      parameters: record<Fm8ArpeggiatorKey>(FM8_ARPEGGIATOR),
      steps: [],
    };
    for (const { key } of FM8_ARPEGGIATOR) {
      arpeggiator.parameters[key] = key === "bpm" ? c.f32("the arpeggiator's tempo") : c.i8(`the arpeggiator's ${key}`);
    }
    for (let step = 0; step < ARPEGGIATOR_STEPS; step++) {
      arpeggiator.steps.push({ version: c.u32("an arpeggiator step"), values: c.i8s(6, "an arpeggiator step") });
    }

    let easy: Record<Fm8EasyKey, number> | null = null;
    if (version > 0xce) {
      easy = record<Fm8EasyKey>(FM8_EASY);
      for (const { key } of FM8_EASY) easy[key] = c.f32(`the Easy page's ${key}`);
    }

    if (c.left !== 0) {
      return { ok: false, reason: `the block reads to byte ${c.at} and has ${c.left} more: not the layout this reader knows` };
    }
    return {
      ok: true,
      preset: { version, constant, globals, operators, corners, microtuning, envelopeLinkGroups, arpeggiator, easy },
    };
  } catch (error) {
    if (error instanceof BlockEnd) return { ok: false, reason: error.message };
    throw error;
  }
}
