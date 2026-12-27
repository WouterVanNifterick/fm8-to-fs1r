// FM8 to FS1R, by Wouter van Nifterick
/**
 * A FastLZ level 1 packer for the tests, so a synthetic preset is packed as a real one is. Greedy: at each byte it
 * looks up the last place the next three bytes were seen and copies from there when that is near enough, else the
 * byte joins a literal run. Not in the product: the bridge only unpacks.
 */

/** The farthest a copy can reach back: thirteen bits of distance, plus one. */
const MAX_DISTANCE = 8192;
/** The longest copy: nine, plus what one more byte adds. */
const MAX_COPY = 264;

export function packFastLz1(raw: Uint8Array): Uint8Array {
  const out: number[] = [];
  const seen = new Map<number, number>();
  let literalStart = 0;

  const flushLiterals = (end: number): void => {
    for (let at = literalStart; at < end; at += 32) {
      const count = Math.min(32, end - at);
      out.push(count - 1);
      for (let n = 0; n < count; n++) out.push(raw[at + n]);
    }
  };

  let at = 0;
  while (at < raw.length) {
    let copied = 0;
    if (at + 3 <= raw.length) {
      const key = raw[at] | (raw[at + 1] << 8) | (raw[at + 2] << 16);
      const before = seen.get(key);
      seen.set(key, at);
      // The stream must open with a literal run, so nothing is copied at byte 0.
      if (before !== undefined && at > 0 && at - before <= MAX_DISTANCE) {
        let length = 3;
        while (length < MAX_COPY && at + length < raw.length && raw[before + length] === raw[at + length]) length++;
        flushLiterals(at);
        const distance = at - before - 1;
        if (length < 9) out.push(((length - 2) << 5) | (distance >> 8));
        else out.push((7 << 5) | (distance >> 8), length - 9);
        out.push(distance & 255);
        copied = length;
      }
    }
    if (copied > 0) {
      at += copied;
      literalStart = at;
    } else {
      at++;
    }
  }
  flushLiterals(raw.length);
  return Uint8Array.from(out);
}
