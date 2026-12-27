// FM8 to FS1R, by Wouter van Nifterick
/**
 * The two LFOs on a voice's filter: how far they move the cutoff, in Cutoff bytes, which are a semitone each to the
 * ear of the filter (169 words of the cutoff for both), and LFO2's rate and phase.
 *
 * The laws are the code's. LFO1 moves the Cutoff byte (`cutoffByte`,
), with its delay and fade. LFO2 is the filter chip's
 * own, one a voice (`lfoDepth`, `lfoSpeed` and `lfoPhase`, the same file; `Modulators::lfo` and `step`,
; the sum in
): no delay, its phase put back by the key only with
 * LFO2 Key Sync on, and every wave from -1 to 1 about the cutoff.
 */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Cutoff bytes LFO1 moves the filter by, for its value -128 to 127 and the voice's LFO1 depth on the filter, 0 to 99. */
export const lfo1CutoffBytes = (value: number, depth: number, fade = 255): number => Math.trunc((clamp(Math.round(depth), 0, 99) * ((value * fade) >> 8) * 12288) / 2127609);

/** Cutoff bytes LFO2 moves the filter either way for the voice's LFO2 depth on the filter, 0 to 99. */
export const lfo2CutoffBytes = (depth: number): number => (2 * 256 * ((124 * clamp(Math.round(depth), 0, 99)) / 32768) * 128 * (Math.trunc((64 * 32768) / 127) / 32768)) / 169;

/** LFO2's speed word for its byte 0 to 127 (`LFO2_SPEED`). */
export function lfo2SpeedWord(speed: number): number {
  const at = clamp(Math.round(speed), 0, 127);
  let word = 0;
  // A step of 1 up to 64, then 2, 4, 8 and 16, with four of their own.
  for (let i = 1; i <= at; i++) word += i <= 64 ? 1 : i <= 76 ? 2 : i <= 88 ? 4 : i === 102 ? 16 : i <= 113 ? 8 : i <= 123 ? 16 : i === 124 ? 12 : i === 125 ? 8 : 16;
  return word;
}

/** LFO2's rate in hertz: the word's turns a sample at the chip's 48 kHz, times two to the twentieth. */
export const lfo2Hz = (speed: number): number => (lfo2SpeedWord(speed) * 48000) / 2 ** 20;

/** The speed byte, 0 to 127, whose rate is nearest `hz`. */
export function lfo2SpeedFor(hz: number): number {
  let best = 0;
  for (let speed = 0; speed <= 127; speed++) if (Math.abs(lfo2Hz(speed) - hz) < Math.abs(lfo2Hz(best) - hz)) best = speed;
  return best;
}

/** LFO2's value, -1 to 1, at a phase of 0 to 1: triangle from its middle up, saw down, saw up, square from its top, sine. Sample and hold, 5, is not modelled. */
export function lfo2Value(wave: number, phase: number): number {
  const x = phase - Math.floor(phase);
  switch (wave) {
    case 1:
      return 1 - 2 * x;
    case 2:
      return 2 * x - 1;
    case 3:
      return x < 0.5 ? 1 : -1;
    case 4:
      return Math.sin(2 * Math.PI * x);
    default:
      return x < 0.25 ? 4 * x : x < 0.75 ? 2 - 4 * x : 4 * x - 4;
  }
}

/** Where in its turn the key puts LFO2 for a Phase of 0 to 3, with LFO2 Key Sync on: quarter turns. */
export const lfo2StartPhase = (phase: number): number => (clamp(Math.round(phase), 0, 3) * 8) / 32;
