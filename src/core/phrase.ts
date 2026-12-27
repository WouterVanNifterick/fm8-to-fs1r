// FM8 to FS1R, by Wouter van Nifterick
/** A few notes to hear a sound by, by the kind of sound it is. */

import { RATE, type PlayedEvent } from "../engine/fs1r";

type Note = readonly [key: number, from: number, to: number, velocity: number];

const LOW: readonly Note[] = [[36, 0, 0.35, 100], [36, 0.5, 0.65, 80], [43, 0.75, 1.1, 100], [46, 1.25, 1.4, 90], [48, 1.5, 2.4, 110]];
const SLOW: readonly Note[] = [[48, 0, 3.2, 80], [60, 0, 3.2, 80], [64, 0.3, 3.2, 80], [67, 0.6, 3.2, 85], [71, 0.9, 3.2, 85]];
const SHORT: readonly Note[] = [[60, 0, 0.3, 110], [60, 0.5, 0.8, 70], [48, 1, 1.3, 110], [72, 1.5, 1.8, 100]];
const KEYS: readonly Note[] = [[48, 0, 1.4, 90], [60, 0, 0.45, 90], [64, 0.25, 0.7, 80], [67, 0.5, 0.95, 85], [72, 0.75, 1.4, 100], [53, 1.5, 3, 90], [65, 1.5, 3, 80], [69, 1.5, 3, 80], [72, 1.5, 3, 95]];
const LINE: readonly Note[] = [[60, 0, 0.4, 100], [63, 0.4, 0.8, 90], [67, 0.8, 1.2, 100], [70, 1.2, 1.5, 90], [72, 1.5, 2.7, 110]];

const BY_CATEGORY: Readonly<Record<string, readonly Note[]>> = { Ba: LOW, Pd: SLOW, St: SLOW, En: SLOW, Vo: SLOW, Fx: SLOW, Se: SHORT, Dr: SHORT, Pc: SHORT, Ld: LINE, Pi: LINE, Rd: LINE, Br: LINE };

export function phraseOf(category: string | null): { events: PlayedEvent[]; seconds: number } {
  const notes = (category && BY_CATEGORY[category]) || KEYS;
  const starts = 0.02;
  const at = (seconds: number): number => Math.round((starts + seconds) * RATE);
  const events = notes.flatMap(([key, from, to, velocity]) => [{ at: at(from), bytes: [0x90, key, velocity] }, { at: at(to), bytes: [0x80, key, 0] }]);
  return { events, seconds: starts + Math.max(...notes.map(([, , to]) => to)) + 1.5 };
}
