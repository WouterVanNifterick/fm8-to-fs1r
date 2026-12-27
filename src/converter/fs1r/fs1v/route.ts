// FM8 to FS1R, by Wouter van Nifterick
// From the retired FS1V project (sysex/src/route.ts), copied in and owned here since 2026-11-02: edit it in place.

// Routing bulk frames by address: which block of the machine a frame is for.
//
// This is the step architecture.md describes as shared by "a file drop, a
// hardware dump, and a live SysEx stream" - the same bytes arriving three ways.
// `readFs1` layers the `.fs1` container's own rules on top of it (exactly one
// performance, missing voices substituted); a MIDI stream has no such rules, so
// it uses this directly.
//
// Byte counts are deliberately not trusted here, and the payload length is
// checked against the size the Data List documents for the block instead. Two
// reasons: the Data List states outright that "FSeq Bulk does not interpret Byte
// Count", so a byte-count check cannot be applied uniformly; and for the three
// fixed-size blocks, checking the actual length is the stronger test anyway - it
// catches a truncated frame whose header happens to agree with itself. Integrity
// is still covered, because `parseBulk` verifies the checksum either way.

import { BULK_SIZE, Region, partOf, regionOf } from "./address";
import { isFseqBulkChunk } from "../fseq";
import { parseBulk } from "./frame";

export type RoutedFrame =
  | { kind: 'system'; address: number; payload: Uint8Array }
  | { kind: 'performance'; address: number; payload: Uint8Array }
  | { kind: 'voice'; address: number; part: number; payload: Uint8Array }
  | { kind: 'fseq'; address: number; payload: Uint8Array };

export interface RouteResult {
  /** The frames that were understood, in arrival order. */
  frames: RoutedFrame[];
  /** One line per frame that was not. Empty when everything was understood. */
  problems: string[];
}

/** The documented payload size for a fixed-size block, or null for FSEQ. */
const expectedSize = (kind: RoutedFrame['kind']): number | null => {
  switch (kind) {
    case 'system':
      return BULK_SIZE.system;
    case 'performance':
      return BULK_SIZE.performance;
    case 'voice':
      return BULK_SIZE.voice;
    case 'fseq':
      return null;
  }
};

/**
 * Split a byte stream into frames and say what each one is for.
 *
 * Tolerant per frame: one bad frame is reported and the rest are still routed,
 * because a hardware dump arrives as a series and losing the whole series to one
 * checksum error would be worse than losing one block.
 */
export function routeBulkFrames(frames: readonly Uint8Array[]): RouteResult {
  const out: RoutedFrame[] = [];
  const problems: string[] = [];

  frames.forEach((frame, i) => {
    const result = parseBulk(frame, false);
    if (!result.ok) {
      problems.push(`frame ${i}: ${result.error} (${result.detail})`);
      return;
    }
    const { address, payload } = result.frame;
    const region = regionOf(address);

    // The FSEQ dump at the edit buffer (`60 00 00`) and the slots (`61 00 n`) sit in the voice
    // operator region by address; only its size tells it apart (`isFseqBulkChunk`).
    let routed: RoutedFrame | undefined = isFseqBulkChunk(address, payload)
      ? { kind: 'fseq', address, payload }
      : undefined;
    if (!routed) switch (region) {
      case Region.System:
        routed = { kind: 'system', address, payload };
        break;
      case Region.Performance:
        routed = { kind: 'performance', address, payload };
        break;
      case Region.VoiceCommon:
        routed = { kind: 'voice', address, part: partOf(address), payload };
        break;
      case Region.Fseq:
        routed = { kind: 'fseq', address, payload };
        break;
    }

    if (!routed) {
      problems.push(`frame ${i}: no block at address ${address.toString(16)}`);
      return;
    }

    const expected = expectedSize(routed.kind);
    if (expected !== null && payload.length !== expected) {
      problems.push(
        `frame ${i}: ${routed.kind} is ${payload.length} bytes, expected ${expected}`,
      );
      return;
    }

    out.push(routed);
  });

  return { frames: out, problems };
}
