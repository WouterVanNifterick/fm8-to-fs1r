// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (sysex/src/names.ts), copied in and owned here since 2026-11-02: edit it in place.

// The ASCII name fields at the head of a voice, a performance and an FSEQ header.
//
// The three widths are all different, which is the whole reason this file has a
// per-block API rather than one `readName(block)`: a voice name is 10 bytes, a
// performance name 12, an FSEQ header name 8. All three agree across the Data
// List's own byte tables (`FS1RE2.txt`: voice `NAME 0`-`NAME 9` at ll 00-09 with
// 0A-0D reserved, performance `NAME 0`-`NAME 11` at 00-0B, FSEQ header 00-07),
// `FS1R.Params.pas` (`TVoiceName = array[1..10]`, `TName = array[0..11]`), and the
// factory data itself - reading a voice at 8 bytes truncates "Solid Bass" to
// "Solid Ba" and "Init Voice" to "Init Voi" in 764 of 764 voices.
//
// So the width is a required argument, and callers are expected to use the three
// named wrappers rather than pass it. Both bugs this replaced came from a single
// shared width: every name in the app was cut to 8 characters, and
// `voices.map(readName)` in the web app read parts 2-4 starting at byte offsets
// 1, 2 and 3, because `Array.map` passes the index into `readName`'s second
// parameter. The wrappers take one argument each, so that misuse is no longer
// expressible.
//
// Padding is inconsistent in the wild: the factory data is space-padded, but
// hand-edited patches and some third-party editors NUL-terminate, and a few
// leave whatever was in the buffer after the terminator. Reading stops at the
// first NUL for that reason, and anything outside printable ASCII becomes a
// space rather than a replacement glyph.

export const NAME_BYTES = {
  voice: 10,
  performance: 12,
  fseq: 8,
} as const;

export const readName = (block: Uint8Array, bytes: number, at = 0): string => {
  let out = '';
  for (let i = 0; i < bytes; i++) {
    const b = block[at + i];
    if (b === undefined || b === 0) break;
    out += b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ' ';
  }
  return out.trimEnd();
};

/** Writes in place, space-padded to the field's full width, as the hardware does. */
export const writeName = (block: Uint8Array, name: string, bytes: number, at = 0): void => {
  for (let i = 0; i < bytes; i++) {
    const c = name.charCodeAt(i);
    block[at + i] = Number.isNaN(c) || c < 0x20 || c >= 0x7f ? 0x20 : c;
  }
};

/** Each takes exactly one argument, so `array.map(readVoiceName)` is safe. */
export const readVoiceName = (bulk: Uint8Array): string => readName(bulk, NAME_BYTES.voice);
export const readPerformanceName = (bulk: Uint8Array): string =>
  readName(bulk, NAME_BYTES.performance);
export const readFseqName = (header: Uint8Array): string => readName(header, NAME_BYTES.fseq);

export const writeVoiceName = (bulk: Uint8Array, name: string): void =>
  writeName(bulk, name, NAME_BYTES.voice);
export const writePerformanceName = (bulk: Uint8Array, name: string): void =>
  writeName(bulk, name, NAME_BYTES.performance);
export const writeFseqName = (header: Uint8Array, name: string): void =>
  writeName(header, name, NAME_BYTES.fseq);
