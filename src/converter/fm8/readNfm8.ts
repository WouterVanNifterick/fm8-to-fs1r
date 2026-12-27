// FM8 to FS1R, by Wouter van Nifterick
/**
 * The reader: the bytes of a Native Instruments FM8 preset (`.nfm8`) in, the preset model or the reason it is not
 * one out. It also takes the state FM8 writes for a host, which is the same container with the preset as the
 * first of five sub-chunks, and a bare parameter block.
 *
 * Where the block sits (the container is in `container.ts`): the file's tree holds a packed inner tree, FastLZ
 * level 1, whose one child carries the application's chunk. In a preset file the chunk is the block. In a state
 * it is a u32 count and that many sub-chunks, each a u64 size, four characters and the bytes; the one marked
 * "tsrp" is the block.
 *
 * The public project hansfbaier/nfm8-format (MIT) gave the first lead on the format. Nothing of it is here: the
 * layout is the one FM8's own reader and writer follow.
 */

import { FM8_BLOCK_MARK, readFm8Block } from "./block";
import { looksLikeNiContainer, NiContainerError, readNiContainer, readPresetChunk, readSoundInfo, readSubtree, type NiSoundInfo } from "./container";
import type { Fm8Preset } from "./model";

export type Fm8ReadResult =
  | {
      ok: true;
      preset: Fm8Preset;
      /** Name, author, bank and tags as the file's own header has them; null for a bare block. */
      info: NiSoundInfo | null;
      /** What the bytes were: a preset file, a state FM8 wrote for a host, or a bare parameter block. */
      source: "preset" | "state" | "block";
    }
  | { ok: false; reason: string };

/** "tsrp" as a little-endian u32: the sub-chunk of a state that holds the preset. */
const STATE_PRESET_MARK = 0x70727374;

const u32 = (bytes: Uint8Array, at: number): number =>
  (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

/** The preset's block out of a state's chunk, or null when the chunk is not a list of sub-chunks with one. */
function blockOfState(chunk: Uint8Array): Uint8Array | null {
  if (chunk.length < 4) return null;
  const count = u32(chunk, 0);
  let at = 4;
  for (let n = 0; n < count; n++) {
    if (at + 12 > chunk.length || u32(chunk, at + 4) !== 0) return null;
    const size = u32(chunk, at);
    const data = at + 12;
    if (data + size > chunk.length) return null;
    if (u32(chunk, at + 8) === STATE_PRESET_MARK) return chunk.subarray(data, data + size);
    at = data + size;
  }
  return null;
}

/**
 * Reads an FM8 preset.
 * @param bytes a `.nfm8` file, a state FM8 wrote for a host, or a bare parameter block
 * @returns every parameter by name, or the reason the bytes are not a preset this reader takes
 */
export function readNfm8(bytes: Uint8Array): Fm8ReadResult {
  if (bytes.length >= 4 && u32(bytes, 0) === FM8_BLOCK_MARK) {
    const read = readFm8Block(bytes);
    return read.ok ? { ok: true, preset: read.preset, info: null, source: "block" } : read;
  }
  if (!looksLikeNiContainer(bytes)) {
    return { ok: false, reason: "not a Native Instruments sound file: no item mark at byte 12" };
  }
  try {
    const root = readNiContainer(bytes);
    const inner = readSubtree(root);
    if (!inner) return { ok: false, reason: "a Native Instruments sound file with no packed preset in it" };
    const chunk = readPresetChunk(inner);
    if (!chunk) return { ok: false, reason: "a Native Instruments sound file whose preset has no application chunk" };

    const isBlock = chunk.length >= 4 && u32(chunk, 0) === FM8_BLOCK_MARK;
    const block = isBlock ? chunk : blockOfState(chunk);
    if (!block) return { ok: false, reason: "a Native Instruments sound file, not FM8's: its chunk holds no E8MF block" };
    const read = readFm8Block(block);
    if (!read.ok) return read;
    return { ok: true, preset: read.preset, info: readSoundInfo(root), source: isBlock ? "preset" : "state" };
  } catch (error) {
    if (error instanceof NiContainerError) return { ok: false, reason: `the file is cut short or damaged: ${error.message}` };
    throw error;
  }
}
