// FM8 to FS1R, by Wouter van Nifterick
/**
 * The container of a Native Instruments sound file, as far as an FM8 preset needs it: a tree of items, each with a
 * stack of frames and a list of child items. Read off the 1,155 installed `.nfm8` files and the states FM8 1.4.6
 * writes for a host; `test/installed.test.ts` holds this walk to the last byte of every installed file. All numbers
 * are little-endian.
 *
 *   item    u64 size of the whole item, u32 1, "hsin", u64 1, 16 bytes of id, a frame, u32 1, u32 child count,
 *           then per child: u32, "DSIN", u32 kind, the child item
 *   frame   u64 size of the whole frame, "DSIN", u32 kind, u32 1, then (unless the kind is 1) an inner frame,
 *           then the frame's own data up to its size
 *
 * So an item's frames nest, the outermost first, down to a closing frame of kind 1. The kinds met in FM8's files:
 * 118 the file's root, 101 the preset, 108 the sound's name and tags, 121 controller assignments, 116 over 115 the
 * packed inner tree, 109 the application's own chunk, 106 an authorisation record. The kind numbers and their
 * names are the ones the public project monomadic/ni-file uses for this container; it gave the lead, the layout
 * here is what the files show.
 */

import { FastLzError, unpackFastLz1 } from "./fastlz";

/** Frame kinds this reader looks for. */
export const NI_FRAME = {
  end: 1,
  preset: 101,
  soundInfo: 108,
  presetChunk: 109,
  subtree: 115,
  encryption: 116,
  root: 118,
} as const;

export interface NiFrame {
  kind: number;
  /** The frame's own bytes, after its inner frame. */
  data: Uint8Array;
}

export interface NiItem {
  /** Outermost first; the last is the closing frame of kind 1. */
  frames: NiFrame[];
  children: NiItem[];
}

/** The bytes are not this container, or it is cut short: what was expected where. */
export class NiContainerError extends Error {}

const HSIN = 0x6e697368; // "hsin" as a little-endian u32
const DSIN = 0x4e495344; // "DSIN"

/** Deepest nesting read. FM8's files nest three items and three frames deep. */
const MAX_DEPTH = 16;

class Reader {
  readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  need(at: number, count: number, what: string): void {
    if (at < 0 || at + count > this.bytes.length) {
      throw new NiContainerError(`${what} at byte ${at} runs past the ${this.bytes.length} bytes there are`);
    }
  }
  u32(at: number, what: string): number {
    this.need(at, 4, what);
    return this.view.getUint32(at, true);
  }
  /** A u64 that must fit the file, so its high word is zero. */
  size(at: number, what: string): number {
    this.need(at, 8, what);
    if (this.view.getUint32(at + 4, true) !== 0) throw new NiContainerError(`${what} at byte ${at} is not a size`);
    return this.view.getUint32(at, true);
  }
}

function readFrames(r: Reader, at: number, limit: number, depth: number, into: NiFrame[]): number {
  if (depth > MAX_DEPTH) throw new NiContainerError(`frames nest deeper than ${MAX_DEPTH} at byte ${at}`);
  const size = r.size(at, "a frame's size");
  const end = at + size;
  if (size < 20 || end > limit) throw new NiContainerError(`a frame at byte ${at} of ${size} bytes does not fit its item`);
  if (r.u32(at + 8, "a frame's mark") !== DSIN) throw new NiContainerError(`no frame mark at byte ${at + 8}`);
  const kind = r.u32(at + 12, "a frame's kind");
  const frame: NiFrame = { kind, data: r.bytes.subarray(0, 0) };
  into.push(frame);
  let data = at + 20;
  if (kind !== NI_FRAME.end) data = readFrames(r, data, end, depth + 1, into);
  frame.data = r.bytes.subarray(data, end);
  return end;
}

function readItem(r: Reader, at: number, limit: number, depth: number): { item: NiItem; end: number } {
  if (depth > MAX_DEPTH) throw new NiContainerError(`items nest deeper than ${MAX_DEPTH} at byte ${at}`);
  const size = r.size(at, "an item's size");
  const end = at + size;
  if (size < 40 || end > limit) throw new NiContainerError(`an item at byte ${at} of ${size} bytes does not fit`);
  if (r.u32(at + 12, "an item's mark") !== HSIN) throw new NiContainerError(`no item mark at byte ${at + 12}`);
  const item: NiItem = { frames: [], children: [] };
  let p = readFrames(r, at + 40, end, 0, item.frames);
  const count = r.u32(p + 4, "an item's child count");
  p += 8;
  for (let n = 0; n < count; n++) {
    if (r.u32(p + 4, "a child's mark") !== DSIN) throw new NiContainerError(`no child mark at byte ${p + 4}`);
    const child = readItem(r, p + 12, end, depth + 1);
    item.children.push(child.item);
    p = child.end;
  }
  if (p !== end) throw new NiContainerError(`an item at byte ${at} ends at ${p}, where its size says ${end}`);
  return { item, end };
}

/** Whether the bytes start as a Native Instruments sound file does. */
export function looksLikeNiContainer(bytes: Uint8Array): boolean {
  return bytes.length >= 40 && bytes[12] === 0x68 && bytes[13] === 0x73 && bytes[14] === 0x69 && bytes[15] === 0x6e;
}

/**
 * The item tree of a sound file.
 * @throws NiContainerError when the bytes are not one item read to its last byte.
 */
export function readNiContainer(bytes: Uint8Array): NiItem {
  const r = new Reader(bytes);
  const { item, end } = readItem(r, 0, bytes.length, 0);
  if (end !== bytes.length) throw new NiContainerError(`${bytes.length - end} bytes follow the file's item`);
  return item;
}

/** The first frame of a kind in the tree, depth first, or null. */
export function findFrame(item: NiItem, kind: number): NiFrame | null {
  for (const frame of item.frames) if (frame.kind === kind) return frame;
  for (const child of item.children) {
    const found = findFrame(child, kind);
    if (found) return found;
  }
  return null;
}

/**
 * The inner tree a file keeps packed: the frame of kind 115 holds u32 1, a byte that says whether it is packed,
 * the unpacked size, the packed size and the bytes (FastLZ level 1 when packed).
 * @returns null when the tree has no such frame.
 * @throws NiContainerError when the frame or the tree inside it does not read.
 */
export function readSubtree(item: NiItem): NiItem | null {
  const frame = findFrame(item, NI_FRAME.subtree);
  if (!frame) return null;
  const r = new Reader(frame.data);
  r.need(0, 13, "the packed tree's header");
  const packed = frame.data[4] !== 0;
  const rawSize = r.u32(5, "the packed tree's size");
  const packedSize = r.u32(9, "the packed tree's packed size");
  const stored = packed ? packedSize : rawSize;
  r.need(13, stored, "the packed tree");
  const body = frame.data.subarray(13, 13 + stored);
  if (!packed) return readNiContainer(body);
  try {
    return readNiContainer(unpackFastLz1(body, rawSize));
  } catch (error) {
    if (error instanceof FastLzError) throw new NiContainerError(`the packed tree does not unpack: ${error.message}`);
    throw error;
  }
}

/**
 * The application's own chunk of a preset: the frame of kind 109 holds three words (1, 1, 1 in every file read),
 * the chunk's size as a u64 and the chunk.
 * @returns null when the tree has no such frame.
 */
export function readPresetChunk(item: NiItem): Uint8Array | null {
  const frame = findFrame(item, NI_FRAME.presetChunk);
  if (!frame) return null;
  const r = new Reader(frame.data);
  const size = r.size(12, "the chunk's size");
  r.need(20, size, "the chunk");
  return frame.data.subarray(20, 20 + size);
}

/** What a sound file says about its sound, beside the parameters. */
export interface NiSoundInfo {
  name: string;
  author: string;
  vendor: string;
  comment: string;
  /** 1 an instrument, 2 an effect, in FM8's files. */
  deviceType: number;
  /** The product and the bank, such as "FM8", "FM8 Factory". */
  bank: string[];
  /** The browser's tags, such as "Piano/Keys", "Synthetic". */
  tags: string[];
  /** The file's own properties by key, such as "\\@soundtype". */
  properties: Record<string, string>;
}

/**
 * The frame of kind 108: four words, then name, author, vendor and comment as texts (a u32 count of UTF-16 units
 * and the units), nine words of which the eighth is the device type, then three counted lists: the bank's path,
 * the tags and, after one more word, the properties as pairs.
 * @returns null when the tree has no such frame or it does not read to its last byte; the parameters do not
 *   depend on it.
 */
export function readSoundInfo(item: NiItem): NiSoundInfo | null {
  const frame = findFrame(item, NI_FRAME.soundInfo);
  if (!frame) return null;
  const r = new Reader(frame.data);
  let p = 16;
  const text = (): string => {
    const units = r.u32(p, "a text's length");
    r.need(p + 4, units * 2, "a text");
    let out = "";
    for (let n = 0; n < units; n++) out += String.fromCharCode(r.view.getUint16(p + 4 + n * 2, true));
    p += 4 + units * 2;
    return out;
  };
  const list = (): string[] => {
    const count = r.u32(p, "a list's count");
    p += 4;
    if (count > frame.data.length) throw new NiContainerError("a list longer than its frame");
    const out: string[] = [];
    for (let n = 0; n < count; n++) out.push(text());
    return out;
  };
  try {
    const name = text();
    const author = text();
    const vendor = text();
    const comment = text();
    const deviceType = r.u32(p + 28, "the device type");
    p += 36;
    const bank = list();
    const tags = list();
    p += 4;
    const pairs = r.u32(p, "the property count");
    p += 4;
    if (pairs > frame.data.length) throw new NiContainerError("more properties than the frame holds");
    const properties: Record<string, string> = {};
    for (let n = 0; n < pairs; n++) {
      const key = text();
      properties[key] = text();
    }
    if (p !== frame.data.length) return null;
    return { name, author, vendor, comment, deviceType, bank, tags, properties };
  } catch (error) {
    if (error instanceof NiContainerError) return null;
    throw error;
  }
}
