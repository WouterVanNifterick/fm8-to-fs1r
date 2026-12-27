// FM8 to FS1R, by Wouter van Nifterick
/** An FS1R performance on its own: 400 bytes and four voices, as the `.fs1` file and as an instrument takes it. */

import { BULK_SIZE, PART_COUNT } from "./fs1v/address";
import { writeFs1 } from "./fs1v/fs1";
import { writePerformanceName } from "./fs1v/names";
import { PERFORMANCE_FIELDS, performanceField, writePerformanceField } from "./fs1v/performance";
import { ACTIVE_PART_DEFAULTS, SAFE_PERFORMANCE_DEFAULTS } from "./neutrals";

/** Bank Number: 0 off, 1 internal, 2 to 12 the preset banks. */
const [BANK, OFF, FIRST_PRESET] = ["GLOBAL_BankNumber", 0, 2];
/** The parameter list has the Program Number under this name. */
const PROGRAM = "GLOBAL_RecvChanMax";

/** A performance with everything neutral that plays one voice, on part 1. */
export function romVoicePerformance(name: string): Uint8Array {
  const bulk = new Uint8Array(BULK_SIZE.performance);
  for (const field of PERFORMANCE_FIELDS) writePerformanceField(bulk, field, field.defaultValue);
  for (const { id, value } of SAFE_PERFORMANCE_DEFAULTS) writePerformanceField(bulk, performanceField(id), value);
  for (const { id, value } of ACTIVE_PART_DEFAULTS) writePerformanceField(bulk, performanceField(id, 0), value);
  for (let part = 0; part < PART_COUNT; part++) writePerformanceField(bulk, performanceField(BANK, part), part === 0 ? FIRST_PRESET : OFF);
  writePerformanceField(bulk, performanceField(PROGRAM, 0), 0);
  writePerformanceName(bulk, name);
  return bulk;
}

/** The performance, its voices and the formant sequence one of its parts plays as a `.fs1` file. A part with no voice gets an empty one, which is silent. */
export function assembleRomPerformance({ performance, voices, fseq }: { performance: Uint8Array; voices: readonly (Uint8Array | null)[]; fseq?: Uint8Array }): Uint8Array {
  if (performance.length !== BULK_SIZE.performance) throw new Error(`performance is ${performance.length} bytes, expected ${BULK_SIZE.performance}`);
  const filled = Array.from({ length: PART_COUNT }, (_, part) => voices[part] ?? new Uint8Array(BULK_SIZE.voice));
  for (const voice of filled) if (voice.length !== BULK_SIZE.voice) throw new Error(`a voice is ${voice.length} bytes, expected ${BULK_SIZE.voice}`);
  return writeFs1({ performance, voices: filled, ...(fseq ? { fseq } : {}) });
}
