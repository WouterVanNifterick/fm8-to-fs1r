// FM8 to FS1R, by Wouter van Nifterick
/**
 * An operator's Detune: what its byte moves the operator's frequency by, and the byte for a movement.
 *
 * The firmware adds a word to the operator's own (1024 words an octave) from a table by how far the byte is from 15, its
 * middle, and by the band the note's word is in (`detuneWord`,
): at middle C up to 22 words, 26 cents, either way, at the lowest notes 38,
 * at the highest none. Detune 15 is none. It is the whole operator's, so a stack whose operators share a Detune has every
 * line it makes moved in proportion, and two such stacks apart beat: the line at `k` times the note at `k` times the rate of
 * the first.
 */

import { FS1R_FRMDET, FS1R_NOTETAB } from "../../fs1r/data/egTables.generated";

/** A pitch word in cents: 1024 words an octave. */
export const PITCH_WORD_CENTS = 1200 / 1024;
/** The Detune byte that moves nothing, and the furthest either way. */
export const DETUNE_NONE = 15;
const DETUNE_MOST = 30;

/** The band of the detune table a note's word is in. */
function detuneBand(pitchWord: number): number {
  const band = (pitchWord >> 8) + 10;
  return band < 0x50 ? 0 : band < 0x70 ? (band ^ 0x10) & 0x1f : 0x1f;
}

/** The words a Detune byte adds to an operator's frequency on a note whose word is `pitchWord`. */
export function detuneWords(detune: number, pitchWord: number): number {
  const byte = Math.max(0, Math.min(DETUNE_MOST, Math.round(detune)));
  const steps = byte < DETUNE_NONE ? DETUNE_NONE - byte : byte - DETUNE_NONE;
  const words = FS1R_FRMDET[steps * 32 + detuneBand(pitchWord)]!;
  return byte < DETUNE_NONE ? -words : words;
}

/** The words a Detune byte adds on a key, its note shifts in it. */
export const detuneWordsOnKey = (detune: number, key: number): number => detuneWords(detune, FS1R_NOTETAB[Math.max(0, Math.min(127, Math.round(key)))]!);

/** The cents a Detune byte moves an operator on a key. */
export const detuneCents = (detune: number, key: number): number => detuneWordsOnKey(detune, key) * PITCH_WORD_CENTS;

/** The Detune byte that moves an operator nearest `cents` on a key, the one nearest 15 where several do. */
export function detuneFor(cents: number, key: number): number {
  let best = DETUNE_NONE;
  for (let byte = 0; byte <= DETUNE_MOST; byte++) {
    const closer = Math.abs(detuneCents(byte, key) - cents) - Math.abs(detuneCents(best, key) - cents);
    if (closer < -1e-9 || (closer < 1e-9 && Math.abs(byte - DETUNE_NONE) < Math.abs(best - DETUNE_NONE))) best = byte;
  }
  return best;
}
