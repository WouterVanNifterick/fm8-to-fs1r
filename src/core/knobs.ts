// FM8 to FS1R, by Wouter van Nifterick
/**
 * Gives the FS1R's Formant and FM knobs something to do on a converted patch: they move only what a voice names for
 * them. In the middle, where a patch starts, they change nothing.
 */

import { algorithms } from "../converter/fs1r/fs1v/fs1r-algorithms";
import { partIsOff, readFs1, writeFs1 } from "../converter/fs1r/fs1v/fs1";
import { commonOf, FORM, unvoicedOf, voicedOf } from "../converter/spectrum/patch/voice";

/** Where a voice has five operators for each knob, and how far it moves each. */
const SLOTS = { formant: { to: 0x40, depth: 0x45 }, fm: { to: 0x4a, depth: 0x4f } } as const;
const MOST = 5;
const [LEVEL, FREQUENCY, UNVOICED] = [0x10, 0x20, 0x08];
const DEPTH = 64 + 16;

export function withKnobs(fs1: Uint8Array): Uint8Array {
  const { patch } = readFs1(fs1.slice()); // the voices are views of it
  if (!patch) return fs1;
  patch.voices.forEach((voice, part) => {
    if (partIsOff(patch.performance, part)) return;
    const { outputs } = algorithms[commonOf(voice).algorithm]!;
    const operators = outputs.map((to, o) => ({ o, to, voiced: voicedOf(voice, o), noise: unvoicedOf(voice, o).level }));
    const loudest = (some: { level: number; to: number }[]): number[] => some.filter(({ level }) => level > 0).sort((a, b) => b.level - a.level).slice(0, MOST).map(({ to }) => to);
    const set = ({ to, depth }: { to: number; depth: number }, wanted: number[]): void => wanted.forEach((one, i) => {
      voice[to + i] = one;
      voice[depth + i] = DEPTH;
    });
    set(SLOTS.fm, loudest(operators.filter(({ to }) => to.length > 0).map(({ o, voiced }) => ({ level: voiced.level, to: LEVEL | o }))));
    set(SLOTS.formant, loudest(operators.flatMap(({ o, voiced, noise }) => [
      { level: voiced.form === FORM.formant ? voiced.level : 0, to: FREQUENCY | o },
      { level: noise, to: FREQUENCY | UNVOICED | o },
    ])));
  });
  return writeFs1(patch);
}
