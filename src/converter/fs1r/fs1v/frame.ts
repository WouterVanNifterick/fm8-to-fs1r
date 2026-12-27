// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (sysex/src/frame.ts), copied in and owned here since 2026-11-02: edit it in place.

// SysEx framing for the FS1R: splitting a byte stream into frames, reading and
// writing the bulk-dump envelope, and the checksum.
//
// Message families, from the Data List "MIDI Data Format":
//
//   F0 43 0n 5E ...   bulk dump          n = device number
//   F0 43 1n 5E ...   parameter change
//   F0 43 2n 5E ...   bulk dump request
//   F0 43 3n 5E ...   parameter request
//
// The panel's device "1" is n = 0. The FS1R does not answer a Universal
// Identity Request, so probe the device number with a bulk request instead and
// read the `0n` nibble off the reply.

export const SYSEX_START = 0xf0;
export const SYSEX_END = 0xf7;
export const YAMAHA_ID = 0x43;
export const FS1R_MODEL_ID = 0x5e;

export const MessageKind = {
  BulkDump: 0x00,
  ParameterChange: 0x10,
  DumpRequest: 0x20,
  ParameterRequest: 0x30,
} as const;
export type MessageKind = (typeof MessageKind)[keyof typeof MessageKind];

/** `F0 43 0n 5E bcH bcL aH aM aL` — nine bytes before the payload. */
export const BULK_HEADER_BYTES = 9;
/** checksum + `F7`. */
export const BULK_TRAILER_BYTES = 2;

/**
 * Yamaha's checksum: the value that makes the low seven bits of
 * `byteCount + address + payload + checksum` come to zero.
 */
export const checksum = (bytes: ArrayLike<number>): number => {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) sum = (sum + bytes[i]!) & 0x7f;
  return (0x80 - sum) & 0x7f;
};

/**
 * Split a byte stream into individual `F0 ... F7` frames. Bytes outside a
 * frame are skipped, so this copes with running-status noise, concatenated
 * files, and a `.fs1` container alike.
 *
 * Web MIDI wants one frame per `send`, and so does the hardware, so this is
 * also the last step before transmitting.
 */
export const splitFrames = (data: Uint8Array): Uint8Array[] => {
  const frames: Uint8Array[] = [];
  let start = -1;
  for (let i = 0; i < data.length; i++) {
    const b = data[i]!;
    if (b === SYSEX_START) {
      start = i;
    } else if (b === SYSEX_END && start >= 0) {
      frames.push(data.subarray(start, i + 1));
      start = -1;
    }
  }
  return frames;
};

export interface BulkFrame {
  /** Device number, the `n` in `0n`. */
  device: number;
  /** Address high, mid, low, packed as `(h << 16) | (m << 8) | l`. */
  address: number;
  /** The payload, with no framing, byte count or checksum. */
  payload: Uint8Array;
}

export type BulkParseError =
  | 'too-short'
  | 'not-sysex'
  | 'not-yamaha'
  | 'not-fs1r'
  | 'not-bulk'
  | 'byte-count-mismatch'
  | 'bad-checksum';

export type BulkParseResult =
  { ok: true; frame: BulkFrame } | { ok: false; error: BulkParseError; detail: string };

/**
 * Read one `F0 43 0n 5E bcH bcL aH aM aL <payload> chk F7` frame.
 *
 * `trustByteCount: false` accepts a frame whose declared byte count disagrees
 * with the payload length, and believes the payload. FSEQ bulks need it: the
 * Data List states outright that "FSeq Bulk does not interpret Byte Count".
 */
export const parseBulk = (frame: Uint8Array, trustByteCount = true): BulkParseResult => {
  if (frame.length < BULK_HEADER_BYTES + BULK_TRAILER_BYTES) {
    return { ok: false, error: 'too-short', detail: `${frame.length} bytes` };
  }
  if (frame[0] !== SYSEX_START || frame[frame.length - 1] !== SYSEX_END) {
    return { ok: false, error: 'not-sysex', detail: 'missing F0/F7' };
  }
  if (frame[1] !== YAMAHA_ID) {
    return { ok: false, error: 'not-yamaha', detail: `id ${frame[1]!.toString(16)}` };
  }
  if (frame[3] !== FS1R_MODEL_ID) {
    return { ok: false, error: 'not-fs1r', detail: `model ${frame[3]!.toString(16)}` };
  }
  const status = frame[2]!;
  if ((status & 0xf0) !== MessageKind.BulkDump) {
    return { ok: false, error: 'not-bulk', detail: `status ${status.toString(16)}` };
  }

  const declared = (frame[4]! << 7) | frame[5]!;
  const address = (frame[6]! << 16) | (frame[7]! << 8) | frame[8]!;
  const actual = frame.length - BULK_HEADER_BYTES - BULK_TRAILER_BYTES;
  if (trustByteCount && declared !== actual) {
    return {
      ok: false,
      error: 'byte-count-mismatch',
      detail: `declared ${declared}, got ${actual}`,
    };
  }

  // The checksum covers the byte count, the address, and the payload - that
  // is, everything from index 4 up to but not including the checksum itself.
  const covered = frame.subarray(4, frame.length - 2);
  const expected = checksum(covered);
  const got = frame[frame.length - 2]!;
  if (expected !== got) {
    return {
      ok: false,
      error: 'bad-checksum',
      detail: `expected ${expected}, got ${got}`,
    };
  }

  return {
    ok: true,
    frame: {
      device: status & 0x0f,
      address,
      payload: frame.subarray(BULK_HEADER_BYTES, frame.length - BULK_TRAILER_BYTES),
    },
  };
};

/** Build a bulk-dump frame around a payload. */
export const buildBulk = (address: number, payload: Uint8Array, device = 0): Uint8Array => {
  const out = new Uint8Array(BULK_HEADER_BYTES + payload.length + BULK_TRAILER_BYTES);
  out[0] = SYSEX_START;
  out[1] = YAMAHA_ID;
  out[2] = MessageKind.BulkDump | (device & 0x0f);
  out[3] = FS1R_MODEL_ID;
  out[4] = (payload.length >> 7) & 0x7f;
  out[5] = payload.length & 0x7f;
  out[6] = (address >> 16) & 0x7f;
  out[7] = (address >> 8) & 0x7f;
  out[8] = address & 0x7f;
  // Force seven bits: the wire cannot carry more, and a caller that hands us a
  // high bit has a bug we would otherwise turn into a checksum mystery.
  for (let i = 0; i < payload.length; i++) out[BULK_HEADER_BYTES + i] = payload[i]! & 0x7f;
  out[out.length - 2] = checksum(out.subarray(4, out.length - 2));
  out[out.length - 1] = SYSEX_END;
  return out;
};

export interface ParameterChangeFrame {
  /** Device number, the `n` in `1n`. */
  device: number;
  /** Address high, mid, low, packed as `(h << 16) | (m << 8) | l`. */
  address: number;
  /** The value, reassembled from however many seven-bit bytes carried it. */
  value: number;
  /** How many data bytes it arrived in: 1 for most, 2 for the 14-bit parameters. */
  byteSize: number;
}

export type ParameterChangeParseError =
  | 'too-short'
  | 'not-sysex'
  | 'not-yamaha'
  | 'not-fs1r'
  | 'not-parameter-change';

export type ParameterChangeParseResult =
  | { ok: true; frame: ParameterChangeFrame }
  | { ok: false; error: ParameterChangeParseError; detail: string };

/**
 * Read one `F0 43 1n 5E aH aM aL <value bytes> F7` frame - the inverse of
 * `buildParameterChange`, and what the FS1R transmits when a front-panel knob
 * moves. There is no checksum on a parameter change.
 *
 * `byteSize` is inferred from the frame length rather than passed in, because a
 * receiver does not know in advance which parameter is coming: the Data List says
 * the unit "receives a parameter constructed of 2 bytes (i.e. Fseq Speed Ratio)
 * via an Address High", so the width is a property of the address and the sender
 * has already committed to it. Reading it off the length means a 14-bit parameter
 * decodes without consulting the address table at all.
 */
export const parseParameterChange = (frame: Uint8Array): ParameterChangeParseResult => {
  // `F0 43 1n 5E aH aM aL v F7` is the shortest legal one: eight bytes of
  // framing plus at least one value byte.
  if (frame.length < 9) {
    return { ok: false, error: 'too-short', detail: `${frame.length} bytes` };
  }
  if (frame[0] !== SYSEX_START || frame[frame.length - 1] !== SYSEX_END) {
    return { ok: false, error: 'not-sysex', detail: 'missing F0/F7' };
  }
  if (frame[1] !== YAMAHA_ID) {
    return { ok: false, error: 'not-yamaha', detail: `id ${frame[1]!.toString(16)}` };
  }
  if (frame[3] !== FS1R_MODEL_ID) {
    return { ok: false, error: 'not-fs1r', detail: `model ${frame[3]!.toString(16)}` };
  }
  const status = frame[2]!;
  if ((status & 0xf0) !== MessageKind.ParameterChange) {
    return { ok: false, error: 'not-parameter-change', detail: `status ${status.toString(16)}` };
  }

  const byteSize = frame.length - 8;
  let value = 0;
  for (let i = 0; i < byteSize; i++) value = (value << 7) | (frame[7 + i]! & 0x7f);

  return {
    ok: true,
    frame: {
      device: status & 0x0f,
      address: (frame[4]! << 16) | (frame[5]! << 8) | frame[6]!,
      value,
      byteSize,
    },
  };
};

/** Build a bulk dump request: `F0 43 2n 5E aH aM aL F7`. */
export const buildDumpRequest = (address: number, device = 0): Uint8Array =>
  Uint8Array.of(
    SYSEX_START,
    YAMAHA_ID,
    MessageKind.DumpRequest | (device & 0x0f),
    FS1R_MODEL_ID,
    (address >> 16) & 0x7f,
    (address >> 8) & 0x7f,
    address & 0x7f,
    SYSEX_END,
  );

/**
 * Build a parameter change: `F0 43 1n 5E aH aM aL <value bytes> F7`.
 *
 * `byteSize` is how many data bytes the parameter occupies on the wire - one
 * for most, two for the 14-bit parameters (effect `par1..par8`, the FSEQ
 * speed and offsets, the controller-source switches). Multi-byte values go
 * MSB-first, seven bits at a time.
 */
export const buildParameterChange = (
  address: number,
  value: number,
  byteSize = 1,
  device = 0,
): Uint8Array => {
  const out = new Uint8Array(7 + byteSize + 1);
  out[0] = SYSEX_START;
  out[1] = YAMAHA_ID;
  out[2] = MessageKind.ParameterChange | (device & 0x0f);
  out[3] = FS1R_MODEL_ID;
  out[4] = (address >> 16) & 0x7f;
  out[5] = (address >> 8) & 0x7f;
  out[6] = address & 0x7f;
  for (let i = 0; i < byteSize; i++) {
    out[7 + i] = (value >> (7 * (byteSize - 1 - i))) & 0x7f;
  }
  out[out.length - 1] = SYSEX_END;
  return out;
};
