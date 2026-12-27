// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (sysex/src/fs1.ts), copied in and owned here since 2026-11-02: edit it in place.

// The `.fs1` patch container: one performance and its four voices.
//
// It is not a bespoke format. A `.fs1` file is five concatenated SysEx bulk
// frames, in this order:
//
//   10 00 00   performance   400 bytes    +11 framing =  411
//   40 00 00   part 1 voice  608 bytes    +11 framing =  619
//   41 00 00   part 2 voice  608 bytes                    619
//   42 00 00   part 3 voice  608 bytes                    619
//   43 00 00   part 4 voice  608 bytes                    619
//                                                        ----
//                                                        2887
//
// Two departures from that shape are read and written here. A part the performance
// switches off (Bank Off, or receive channel off) needs no voice, so a lean write
// leaves its frame out. And a
// performance whose formant sequence plays on one of its parts can carry that
// sequence as a sixth frame, the FSEQ edit buffer bulk at `60 00 00`, after the
// voices; without it the file names a sequence it does not hold.
//
// So reading one is `splitFrames` then `parseBulk` then route by address, and
// that is the same path a hardware dump and a live SysEx stream take. Verified
// by decoding the 191 `.fs1` files shipped with the fs1r-edit editor.

import { BULK_SIZE, PART_COUNT, makeAddress } from "./address";
import { buildBulk, splitFrames } from "./frame";
import { performanceField, readPerformanceField } from "./performance";
import { routeBulkFrames } from "./route";

export const FS1_BYTES = 2887;

export interface Fs1Patch {
  /** 400-byte performance bulk body. */
  performance: Uint8Array;
  /** Four 608-byte voice bulk bodies, indexed by part. */
  voices: Uint8Array[];
  /** The formant sequence's bulk body (header and frames), when the file carries one. */
  fseq?: Uint8Array;
}

/** Bank Number with no voice assigned. */
const BANK_OFF = 0;
/** Receive channel off, how the FS1R silences a slot. */
const RCV_OFF = 0x7f;
/** The FSEQ edit buffer, where the editor and the unit take a sequence's bulk. */
const FSEQ_EDIT_BUFFER = makeAddress(0x60, 0x00, 0x00);

/**
 * True when the performance switches part `part` off: Bank Off, or receive channel off. Such a
 * part plays nothing whatever its voice holds, so a lean `.fs1` leaves its voice out.
 */
export const partIsOff = (performance: Uint8Array, part: number): boolean =>
  readPerformanceField(performance, performanceField('GLOBAL_BankNumber', part)) === BANK_OFF ||
  readPerformanceField(performance, performanceField('GLOBAL_RcvCh', part)) === RCV_OFF;

export interface Fs1ReadResult {
  patch: Fs1Patch | null;
  /** One line per problem found. Empty when the file was fully understood. */
  problems: string[];
}

/**
 * Read a `.fs1` file.
 *
 * Tolerant on purpose: a file missing some voices still yields a patch, with
 * the gaps reported. Users have hand-edited these for twenty-five years, and
 * refusing to open one because part 4 is absent helps nobody. A missing
 * performance is fatal, because nothing downstream can proceed without it.
 */
export const readFs1 = (data: Uint8Array): Fs1ReadResult => {
  const problems: string[] = [];
  let performance: Uint8Array | null = null;
  let fseq: Uint8Array | null = null;
  const voices: (Uint8Array | null)[] = Array.from({ length: PART_COUNT }, () => null);

  const rawFrames = splitFrames(data);
  if (rawFrames.length === 0) {
    return { patch: null, problems: ['no SysEx frames found'] };
  }

  // Which block each frame is for, and its size check, are shared with the live
  // SysEx path - see `route.ts`. What is left here is the `.fs1` container's own
  // rules, which a MIDI stream does not have: exactly one performance, at most
  // one voice per part, and nothing else in the file.
  const routed = routeBulkFrames(rawFrames);
  problems.push(...routed.problems);

  routed.frames.forEach((frame, i) => {
    if (frame.kind === 'performance') {
      if (performance) problems.push(`frame ${i}: second performance, keeping the first`);
      else performance = frame.payload;
      return;
    }
    if (frame.kind === 'voice') {
      const part = frame.part;
      if (voices[part])
        problems.push(`frame ${i}: second voice for part ${part + 1}, keeping the first`);
      else voices[part] = frame.payload;
      return;
    }
    if (frame.kind === 'fseq') {
      if (fseq) problems.push(`frame ${i}: second FSEQ, keeping the first`);
      else fseq = frame.payload;
      return;
    }
    problems.push(`frame ${i}: unexpected ${frame.kind} block in a .fs1`);
  });

  if (!performance) {
    problems.push('no performance frame; cannot build a patch');
    return { patch: null, problems };
  }

  voices.forEach((v, part) => {
    if (!v) problems.push(`part ${part + 1} has no voice; substituting silence`);
  });

  return {
    patch: {
      performance,
      voices: voices.map((v) => v ?? new Uint8Array(BULK_SIZE.voice)),
      ...(fseq ? { fseq } : {}),
    },
    problems,
  };
};

export interface Fs1WriteOptions {
  /** Leave out the voice of every part the performance switches off (`partIsOff`). */
  lean?: boolean;
}

/**
 * Serialize a patch back to `.fs1` bytes. Round-trips byte-for-byte: a file read
 * with all five frames writes all five, and its FSEQ frame when it had one.
 */
export const writeFs1 = (patch: Fs1Patch, device = 0, options: Fs1WriteOptions = {}): Uint8Array => {
  const frames: Uint8Array[] = [
    buildBulk(makeAddress(0x10, 0x00, 0x00), patch.performance, device),
    ...patch.voices.flatMap((voice, part) =>
      options.lean && partIsOff(patch.performance, part)
        ? []
        : [buildBulk(makeAddress(0x40 + part, 0x00, 0x00), voice, device)],
    ),
    ...(patch.fseq ? [buildBulk(FSEQ_EDIT_BUFFER, patch.fseq, device)] : []),
  ];

  const total = frames.reduce((n, f) => n + f.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const f of frames) {
    out.set(f, at);
    at += f.length;
  }
  return out;
};
