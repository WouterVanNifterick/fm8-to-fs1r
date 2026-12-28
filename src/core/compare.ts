// FM8 to FS1R, by Wouter van Nifterick
/** The note that is drawn, on both, to hear one after the other: at one level and without effects, as the drawings have it. */

import { readNfm8 } from "../converter/fm8/readNfm8";
import { playFm8 } from "../converter/judge/fm8Player";
import { RATE, type Fs1r } from "../engine/fs1r";

import { HELD, NOTE, SECONDS } from "./view";

export interface Stereo {
  left: Float32Array;
  right: Float32Array;
}
export interface Compared {
  fm8: Stereo;
  fs1r: Stereo;
}

const PEAK = 0.5;
const STARTS = 512;

export function compareOf(engine: Fs1r, preset: Uint8Array, fs1: Uint8Array): Compared {
  const read = readNfm8(preset);
  if (!read.ok) throw new Error(read.reason);
  const samples = Math.round(SECONDS * RATE);
  const { left, right } = playFm8(read.preset, { ...NOTE, seconds: SECONDS, keyOffSeconds: HELD, seed: 1 });
  const is = engine.play({ fs1, events: [{ at: STARTS, bytes: [0x90, NOTE.pitch, NOTE.velocity] }, { at: STARTS + Math.round(HELD * RATE), bytes: [0x80, NOTE.pitch, 0] }], samples: STARTS + samples, effects: false });
  const fm8 = { left: Float32Array.from(left), right: Float32Array.from(right) };
  const fs1r = { left: is.left.slice(STARTS), right: is.right.slice(STARTS) };
  const power = (sound: Stereo): number => [sound.left, sound.right].reduce((all, side) => side.reduce((sum, x) => sum + x * x, all), 0);
  const peak = (sound: Stereo): number => [sound.left, sound.right].reduce((all, side) => side.reduce((most, x) => Math.max(most, Math.abs(x)), all), 1e-9);
  const by = Math.sqrt(power(fm8) / Math.max(1e-12, power(fs1r)));
  const loud = PEAK / Math.max(peak(fm8), by * peak(fs1r));
  finish(fm8, loud);
  finish(fs1r, loud * by);
  return { fm8, fs1r };
}

/** To its level, and out at the end, where it may still ring. */
function finish({ left, right }: Stereo, gain: number): void {
  const fade = 0.05 * RATE;
  for (const side of [left, right]) for (let i = 0; i < side.length; i++) side[i]! *= gain * Math.min(1, (side.length - i) / fade);
}
