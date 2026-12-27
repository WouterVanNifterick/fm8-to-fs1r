// FM8 to FS1R, by Wouter van Nifterick
/**
 * FastLZ level 1, the packing of the inner item of a Native Instruments sound file ("The preset").
 * Written from the format: FastLZ is Ariya Hidayat's (MIT), and none of its code is here.
 *
 * The stream is a run of instructions. Each starts with a control byte:
 *   - below 32: a literal run of `control + 1` bytes that follow.
 *   - 32 and up: a copy from what is already unpacked. The top three bits are the length minus 2 (the value 7 means
 *     one more byte follows, added to the length), the low five bits are the high part of the distance, and one more
 *     byte is its low part. The copy starts `distance + 1` bytes back and may run into the bytes it writes.
 * The first control byte carries the level in its top three bits and is always a literal run.
 */

/** The stream cannot be unpacked: where and why. */
export class FastLzError extends Error {}

/**
 * Unpacks a FastLZ level 1 stream to exactly `rawSize` bytes.
 * @throws FastLzError when the stream ends inside an instruction, copies from before the start, or does not give
 *   `rawSize` bytes.
 */
export function unpackFastLz1(packed: Uint8Array, rawSize: number): Uint8Array {
  const out = new Uint8Array(rawSize);
  const end = packed.length;
  if (end === 0) {
    if (rawSize === 0) return out;
    throw new FastLzError("the packed stream is empty");
  }
  const level = packed[0] >> 5;
  if (level !== 0) throw new FastLzError(`FastLZ level ${level + 1}, where level 1 is read`);

  let ip = 1;
  let op = 0;
  let control = packed[0] & 31;
  for (;;) {
    if (control >= 32) {
      let length = (control >> 5) + 2;
      if (length === 9) {
        if (ip >= end) throw new FastLzError(`the stream ends inside a copy at byte ${ip}`);
        length += packed[ip++];
      }
      if (ip >= end) throw new FastLzError(`the stream ends inside a copy at byte ${ip}`);
      const distance = ((control & 31) << 8) + packed[ip++] + 1;
      let from = op - distance;
      if (from < 0) throw new FastLzError(`a copy at byte ${ip} starts ${-from} bytes before the output`);
      if (op + length > rawSize) throw new FastLzError(`the stream unpacks to more than ${rawSize} bytes`);
      // Byte by byte: a copy may overlap what it writes, which is how a run is packed.
      for (let n = 0; n < length; n++) out[op++] = out[from++];
    } else {
      const length = control + 1;
      if (ip + length > end) throw new FastLzError(`the stream ends inside a literal run at byte ${ip}`);
      if (op + length > rawSize) throw new FastLzError(`the stream unpacks to more than ${rawSize} bytes`);
      out.set(packed.subarray(ip, ip + length), op);
      ip += length;
      op += length;
    }
    if (ip >= end) break;
    control = packed[ip++];
  }
  if (op !== rawSize) throw new FastLzError(`the stream unpacks to ${op} bytes, where ${rawSize} are expected`);
  return out;
}
