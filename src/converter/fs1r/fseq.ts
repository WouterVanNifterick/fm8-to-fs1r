// FM8 to FS1R, by Wouter van Nifterick
/**
 * Decode an FS1R FSEQ bulk payload into the play-layer `FseqData`.
 *
 * Header is 32 bytes, then 50-byte frames: 2 fundamental + 8 voiced freq
 * (high bytes then low) + 8 voiced level + 8 unvoiced freq + 8 unvoiced level.
 * 14-bit fields are split Yamaha-style `(high << 7) | low`.
 */

import { emptyFseqData, FSEQ_FRAME_BYTES, FSEQ_HEADER_BYTES, FSEQ_TRACKS, frameCountFromFormat, type FseqData, type FseqHeader } from "../play/fseq/fseqData";

import { makeAddress } from "./fs1v/address";
import { buildBulk, parseBulk, splitFrames } from "./fs1v/frame";
import { readFseqName } from "./fs1v/names";

/** Edit-buffer FSEQ bulk. Parameter-change addresses use 0x70; the dump does not. */
const FSEQ_BULK_EDIT = 0x60;
/** Internal-slot FSEQ bulk (`61 00 n`). */
const FSEQ_BULK_SLOT = 0x61;
/** FSEQ parameter-change / Data List region. */
const FSEQ_PARAM_REGION = 0x70;

export function isFseqBulkAddress(address: number): boolean {
  const high = (address >> 16) & 0x7f;
  return high === FSEQ_PARAM_REGION || high === FSEQ_BULK_EDIT || high === FSEQ_BULK_SLOT;
}

/** True when `data` is a raw 32 + n*50 payload for n in {128,256,384,512}. */
export function looksLikeFseqPayload(data: Uint8Array): boolean {
  const n = data.length - FSEQ_HEADER_BYTES;
  if (n <= 0 || n % FSEQ_FRAME_BYTES !== 0) return false;
  const frames = n / FSEQ_FRAME_BYTES;
  return frames === 128 || frames === 256 || frames === 384 || frames === 512;
}

/**
 * A bulk frame that is an FSEQ dump rather than a voice at 0x60.
 *
 * fs1r-edit and Yamaha librarian files address the edit buffer as `60 00 00`
 * and memory slots as `61 00 n`. `regionOf` maps 0x60 to VoiceOperator, so
 * routing has to use size (FSEQ is never 608 bytes).
 */
export function isFseqBulkChunk(address: number, payload: Uint8Array): boolean {
  if (!isFseqBulkAddress(address)) return false;
  if (looksLikeFseqPayload(payload)) return true;
  const high = (address >> 16) & 0x7f;
  return high === FSEQ_PARAM_REGION || payload.length > 608;
}

function read14(data: Uint8Array, at: number): number {
  return ((data[at]! & 0x7f) << 7) | (data[at + 1]! & 0x7f);
}

export function readFseqHeader(payload: Uint8Array): FseqHeader {
  if (payload.length < FSEQ_HEADER_BYTES) {
    throw new Error(`FSEQ header is ${payload.length} bytes, expected ${FSEQ_HEADER_BYTES}`);
  }
  const format = payload[0x1b]! & 0x7f;
  if (format > 3) throw new Error(`Invalid FSEQ frame data format ${format}`);
  const frameCount = frameCountFromFormat(format);
  return {
    name: readFseqName(payload).padEnd(8).slice(0, 8),
    loopStart: read14(payload, 0x10),
    loopEnd: read14(payload, 0x12),
    loopMode: payload[0x14]! & 1 ? 1 : 0,
    speedAdjust: payload[0x15]! & 0x7f,
    velTempo: payload[0x16]! & 0x7f,
    pitchMode: payload[0x17]! & 1 ? 1 : 0,
    noteAssign: payload[0x18]! & 0x7f,
    pitchTuning: payload[0x19]! & 0x7f,
    startDelay: payload[0x1a]! & 0x7f,
    frameDataFormat: format,
    endStep: Math.min(read14(payload, 0x1e), frameCount - 1),
  };
}

export function readFseqBulk(payload: Uint8Array): FseqData {
  const header = readFseqHeader(payload);
  const frameCount = frameCountFromFormat(header.frameDataFormat);
  const need = FSEQ_HEADER_BYTES + frameCount * FSEQ_FRAME_BYTES;
  if (payload.length < need) {
    throw new Error(`FSEQ payload is ${payload.length} bytes, expected at least ${need}`);
  }
  const data = emptyFseqData(frameCount);
  data.header = header;
  data.frameCount = frameCount;

  const frames = payload.subarray(FSEQ_HEADER_BYTES);
  for (let i = 0; i < frameCount; i++) {
    const off = i * FSEQ_FRAME_BYTES;
    data.fundamental[i] = read14(frames, off);
    for (let t = 0; t < FSEQ_TRACKS; t++) {
      data.voicedFreq[t]![i] = ((frames[off + 2 + t]! & 0x7f) << 7) | (frames[off + 10 + t]! & 0x7f);
      data.voicedLevel[t]![i] = frames[off + 18 + t]! & 0x7f;
      data.unvoicedFreq[t]![i] =
        ((frames[off + 26 + t]! & 0x7f) << 7) | (frames[off + 34 + t]! & 0x7f);
      data.unvoicedLevel[t]![i] = frames[off + 42 + t]! & 0x7f;
    }
  }
  return data;
}

function write14(out: Uint8Array, at: number, value: number): void {
  const v = Math.max(0, Math.min(0x3fff, value | 0));
  out[at] = (v >> 7) & 0x7f;
  out[at + 1] = v & 0x7f;
}

/**
 * Read a file that may be a raw payload or one or more FSEQ SysEx frames.
 *
 * Concatenates FSEQ chunks in address order so a split dump still decodes.
 */
export function readFseqFile(data: Uint8Array): FseqData {
  if (looksLikeFseqPayload(data)) return readFseqBulk(data);

  const chunks: { address: number; payload: Uint8Array }[] = [];
  for (const frame of splitFrames(data)) {
    const parsed = parseBulk(frame, false);
    if (!parsed.ok) continue;
    const { address, payload } = parsed.frame;
    if (isFseqBulkChunk(address, payload)) chunks.push({ address, payload });
  }
  if (chunks.length === 0) {
    throw new Error(
      'no FSEQ bulk in this file (need a .syx dump or a raw 128/256/384/512-frame payload)',
    );
  }
  chunks.sort((a, b) => a.address - b.address);
  if (chunks.length === 1) return readFseqBulk(chunks[0]!.payload);

  const total = chunks.reduce((n, c) => n + c.payload.length, 0);
  const payload = new Uint8Array(total);
  let off = 0;
  for (const chunk of chunks) {
    payload.set(chunk.payload, off);
    off += chunk.payload.length;
  }
  return readFseqBulk(payload);
}

/** Encode `FseqData` back to a bulk payload (header + frames, no SysEx envelope). */
export function writeFseqBulk(data: FseqData): Uint8Array {
  const n = data.frameCount;
  const out = new Uint8Array(FSEQ_HEADER_BYTES + n * FSEQ_FRAME_BYTES);
  const name = data.header.name.padEnd(8, ' ').slice(0, 8);
  for (let i = 0; i < 8; i++) out[i] = name.charCodeAt(i) || 0x20;
  write14(out, 0x10, data.header.loopStart);
  write14(out, 0x12, data.header.loopEnd);
  out[0x14] = data.header.loopMode & 1;
  out[0x15] = data.header.speedAdjust & 0x7f;
  out[0x16] = data.header.velTempo & 0x7f;
  out[0x17] = data.header.pitchMode & 1;
  out[0x18] = data.header.noteAssign & 0x7f;
  out[0x19] = data.header.pitchTuning & 0x7f;
  out[0x1a] = data.header.startDelay & 0x7f;
  out[0x1b] = data.header.frameDataFormat & 3;
  write14(out, 0x1e, data.header.endStep);
  for (let i = 0; i < n; i++) {
    const off = FSEQ_HEADER_BYTES + i * FSEQ_FRAME_BYTES;
    write14(out, off, data.fundamental[i]!);
    for (let t = 0; t < FSEQ_TRACKS; t++) {
      const vf = data.voicedFreq[t]![i]!;
      const uf = data.unvoicedFreq[t]![i]!;
      out[off + 2 + t] = (vf >> 7) & 0x7f;
      out[off + 10 + t] = vf & 0x7f;
      out[off + 18 + t] = data.voicedLevel[t]![i]! & 0x7f;
      out[off + 26 + t] = (uf >> 7) & 0x7f;
      out[off + 34 + t] = uf & 0x7f;
      out[off + 42 + t] = data.unvoicedLevel[t]![i]! & 0x7f;
    }
  }
  return out;
}

/**
 * A sequence as a file: one bulk dump at the edit buffer (`60 00 00`), the shape the FS1R's own
 * FSEQ dumps and the user sequences in the library have, and what `readFseqFile` reads back.
 *
 * The byte count is the payload's length in fourteen bits, which a 512-frame sequence overflows;
 * the Data List says FSEQ bulk does not interpret it (`fs1v/route.ts`), and no reader here does.
 */
export function writeFseqFile(data: FseqData, device = 0): Uint8Array {
  return buildBulk(makeAddress(FSEQ_BULK_EDIT, 0x00, 0x00), writeFseqBulk(data), device);
}
