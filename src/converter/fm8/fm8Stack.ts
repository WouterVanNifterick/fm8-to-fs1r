// FM8 to FS1R, by Wouter van Nifterick
/**
 * Where FM8 puts a sound between left and right, what Unison makes of a note, and the glide from one to the next: an
 * operator's pan, the voices a note is played by with the pitch and the side of each, and Portamento's one pole.
 *
 * Read in FM8's code. The pan and the glide are held to FM8's own sound by
 * `scripts/motion.ts`; a host cannot set the number of Unison voices, so nothing has played that against this.
 */

export interface Fm8Sides {
  left: number;
  right: number;
}

/** What a pan of -99 to 100 leaves of an operator on each side: half and half in the middle, the sum always one. */
export function fm8PanGains(pan: number): Fm8Sides {
  const right = pan > 0 ? 0.5 + 0.005 * pan : 0.5 + pan / 198;
  return { left: 1 - right, right };
}

export interface Fm8UnisonVoice extends Fm8Sides {
  /** Semitones off the note. */
  semitones: number;
}

/** Semitones from one of a note's voices to the next for a Unison Detune of 0 to 100. */
export const fm8UnisonStep = (detune: number): number => detune ** 4 * 1e-8;

/**
 * The voices a note has with Unison: a step of detune apart about the note, and with a Unison Pan spread from one
 * side to the other, each side's gain 1 without it.
 */
export function fm8UnisonVoices(voices: number, detune: number, pan: number): Fm8UnisonVoice[] {
  const count = Math.max(1, Math.round(voices));
  return Array.from({ length: count }, (_, k) => {
    const left = count > 1 ? 1 + ((2 * k) / (count - 1) - 1) * 0.01 * pan : 1;
    return { semitones: (k - (count - 1) / 2) * fm8UnisonStep(detune), left, right: 2 - left };
  });
}

/** The time constant, in seconds, of the one pole the pitch glides through at a Portamento Time of 0 to 100. */
export const fm8GlideSeconds = (time: number): number => 1 / (2 * Math.PI * 8.1758 * 2 ** ((25 - 1.25 * time) / 12));
