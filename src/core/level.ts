// FM8 to FS1R, by Wouter van Nifterick
/**
 * A converted preset at one loudness with the others: FM8's presets lie tens of dB apart, and one FS1R part is quiet.
 * It is played with its effects, and its Volume and EQ go up or down until it is there. A short sound stops where its
 * peak comes to 0.6 of full scale.
 */

import { FAMOUS_LUFS, fs1rLouder, loudestLufs } from "../converter/fm8/loudness";
import { RATE, type Fs1r } from "../engine/fs1r";

const PEAK_MOST = 0.6;
const NEAR_DB = 0.5;
const ROUNDS = 2;
const STARTS = 512;
const HELD = Math.round(2.4 * RATE);
const TAIL = Math.round(0.5 * RATE);

export interface Levelled {
  fs1: Uint8Array;
  before: number;
  after: number;
}

export function level(engine: Fs1r, fs1: Uint8Array, options: { bass: boolean; drives: boolean }): Levelled {
  const keys = options.bass ? [36, 48, 60] : [48, 60, 72];
  const heard = (bytes: Uint8Array): { lufs: number; peak: number } => {
    let [power, peak] = [0, 0];
    for (const key of keys) {
      const { left, right } = engine.play({ fs1: bytes, events: [{ at: STARTS, bytes: [0x90, key, 100] }, { at: STARTS + HELD, bytes: [0x80, key, 0] }], samples: STARTS + HELD + TAIL, effects: true });
      power += 10 ** (loudestLufs(left, right, RATE) / 10) / keys.length;
      for (const side of [left, right]) for (const x of side) peak = Math.max(peak, Math.abs(x));
    }
    return { lufs: 10 * Math.log10(power), peak };
  };
  const first = heard(fs1);
  let [now, bytes] = [first, fs1];
  for (let round = 0; round < ROUNDS; round++) {
    const wants = Math.min(FAMOUS_LUFS - now.lufs, 20 * Math.log10(PEAK_MOST / Math.max(1e-6, now.peak)));
    if (Math.abs(wants) <= NEAR_DB) break;
    const louder = fs1rLouder(bytes, wants, options.drives);
    if (Math.abs(louder.byDb) < 0.2) break;
    bytes = new Uint8Array(louder.fs1);
    now = heard(bytes);
  }
  return { fs1: bytes, before: first.lufs, after: now.lufs };
}
