// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's effects as laws, each measured on FM8 through the host (`scripts/effects.ts`) and, where
 * the code gave one first, the code's unit law with what the measurement changed (local notes).
 *
 * Every time here is in seconds, every gain a linear factor on the sound. Settings are as a preset stores them:
 * Chorus/Delay's on 0..100, PsycheDelay's and the Reverb's on 0..1.
 */

const RATE = 44100;
/** The note C-1 in hertz, FM8's base for a law written in semitones. */
const C_MINUS_1 = 8.1758;

/** The Effects Amount (0..100): the dry sound and the chain's output mixed in a straight line. */
export function fm8EffectsMix(amount: number): { dry: number; wet: number } {
  const wet = Math.min(1, Math.max(0, amount / 100));
  return { dry: 1 - wet, wet };
}

/** A Dry/Wet as Chorus/Delay and PsycheDelay take it, 0..1: an equal-power crossfade. */
export function fm8EqualPowerMix(wet: number): { dry: number; wet: number } {
  const w = Math.min(1, Math.max(0, wet));
  return { dry: Math.cos((Math.PI / 2) * w), wet: Math.sin((Math.PI / 2) * w) };
}

/** The Reverb's Dry/Wet, 0..1: the dry sound at 1 - w^2 and the reverb at w^2. */
export function fm8ReverbMix(wet: number): { dry: number; wet: number } {
  const w = Math.min(1, Math.max(0, wet));
  return { dry: 1 - w * w, wet: w * w };
}

// -------------------------------------------------------------------------------------------- Chorus/Delay

/** Chorus/Delay's Delay Time free of the tempo, 0..100: 5 ms at 0 to 1.61 s at 100, 0.5 dB a step. */
export function fm8DelaySeconds(time: number): number {
  return 10 ** ((0.5017 * time - 46.02) / 20);
}

/**
 * The note values a synced time steps through, in quarter notes: three steps an octave, a note, then the triplet of the
 * note above it, then its dotted value.
 */
function noteInThirds(third: number): number {
  const octave = Math.floor(third / 3);
  const step = third - 3 * octave;
  return 2 ** octave * [1, 4 / 3, 3 / 2][step]!;
}

/**
 * Chorus/Delay's Delay Time synced to the tempo, 0..100, in quarter notes: the code's 0.08344 v - 6.644 octaves of a
 * quarter note, taken to the nearest third of an octave and that third to its note value. From a 1/128 triplet at 0
 * to a dotted half at 100.
 */
export function fm8DelaySyncedQuarters(time: number): number {
  return noteInThirds(Math.round(3 * (0.08344 * time - 6.644)));
}

/** Chorus/Delay's Delay Time in seconds, free or at `bpm`. */
export function fm8DelayTime(time: number, synced: boolean, bpm: number): number {
  return synced ? (fm8DelaySyncedQuarters(time) * 60) / bpm : fm8DelaySeconds(time);
}

/** Chorus/Delay's Feedback, 0..100: the gain of each pass, 1 at 100. With Invert on each pass turns the sign. */
export function fm8DelayFeedback(feedback: number, invert: boolean): number {
  return ((invert ? -1 : 1) * Math.min(100, Math.max(0, feedback))) / 100;
}

/** A one-pole step's coefficient as FM8 takes it: 2 pi f over the rate, and no more than 1 (the filter then passes all). */
const onePole = (hz: number): number => Math.min(1, (2 * Math.PI * hz) / RATE);

/** Chorus/Delay's High Cut, 0..100: a one-pole low pass on the echoes, 82 Hz at 0, passing all from about 94 on. */
export function fm8DelayHighCut(cut: number): { hz: number; coefficient: number } {
  const hz = C_MINUS_1 * 2 ** ((0.8 * cut + 40) / 12);
  return { hz, coefficient: onePole(hz) };
}

/** Chorus/Delay's Low Cut, 0..100: a one-pole high pass on the echoes, 8 Hz at 0, 262 Hz at 50, 8.4 kHz at 100. */
export function fm8DelayLowCutHz(cut: number): number {
  return C_MINUS_1 * 2 ** ((1.2 * cut) / 12);
}

/** The gain of `fm8DelayHighCut` at `hz`: the one-pole step y += a (x - y). */
export function fm8DelayHighCutGain(cut: number, hz: number): number {
  const a = fm8DelayHighCut(cut).coefficient;
  const w = (2 * Math.PI * hz) / RATE;
  return a / Math.hypot(1 - (1 - a) * Math.cos(w), (1 - a) * Math.sin(w));
}

/**
 * The gain of `fm8DelayLowCutHz` at `hz`: what is left when a one-pole low pass of the sample before is taken off,
 * y = x - l', then l += a (x - l). That late sample lifts the top a little, 2.7 dB at 10.56 kHz for a cut of 100. Both
 * cuts are in the loop, so every pass is cut again.
 */
export function fm8DelayLowCutGain(cut: number, hz: number): number {
  const a = onePole(fm8DelayLowCutHz(cut));
  const w = (2 * Math.PI * hz) / RATE;
  return Math.hypot(1 - Math.cos(w), Math.sin(w)) / Math.hypot(1 - (1 - a) * Math.cos(w), (1 - a) * Math.sin(w));
}

/** One tap of a delay: a time as a factor on the Delay Time, and a gain. */
export interface Fm8Tap {
  at: number;
  gain: number;
}

const DIFFUSIONS = [0, 0.25, 0.5, 1];
/**
 * The right side's two taps against the Delay Time at the measured Diffusions, Sync Delays off: the same factors at
 * 16 ms, 50 ms, 160 ms and 508 ms.
 */
const RIGHT_FIRST = [1, 0.924, 0.856, 0.705];
const RIGHT_SECOND = [1, 1.151, 1.298, 1.595];

export const between = (xs: readonly number[], ys: readonly number[], x: number): number => {
  if (x <= xs[0]!) return ys[0]!;
  for (let k = 1; k < xs.length; k++) {
    if (x <= xs[k]!) {
      const t = (x - xs[k - 1]!) / (xs[k]! - xs[k - 1]!);
      return ys[k - 1]! + t * (ys[k]! - ys[k - 1]!);
    }
  }
  return ys.at(-1)!;
};

/**
 * Chorus/Delay's taps on each side at a Diffusion of 0..100, the feedback off: one tap at the Delay Time with no
 * Diffusion, two at half the gain with it. The left side's taps are at 1 and 1 + d times the Delay Time. The right
 * side's are at 1 - d / 2 and 1 + d / 2 with Sync Delays on, and move in and out by the measured factors with it off.
 * With feedback the taps of each side feed the other's.
 */
export function fm8DelayTaps(diffusion: number, syncDelays = false): { left: Fm8Tap[]; right: Fm8Tap[] } {
  const d = Math.min(1, Math.max(0, diffusion / 100));
  if (d === 0) return { left: [{ at: 1, gain: 1 }], right: [{ at: 1, gain: 1 }] };
  return {
    left: [
      { at: 1, gain: 0.5 },
      { at: 1 + d, gain: 0.5 },
    ],
    right: syncDelays
      ? [
          { at: 1 - d / 2, gain: 0.5 },
          { at: 1 + d / 2, gain: 0.5 },
        ]
      : [
          { at: between(DIFFUSIONS, RIGHT_FIRST, d), gain: 0.5 },
          { at: between(DIFFUSIONS, RIGHT_SECOND, d), gain: 0.5 },
        ],
  };
}

/**
 * How much of FM8's feedback a plain loop of the Delay Time needs for its tail to fall as fast as FM8's with
 * Diffusion on. FM8 sends each pass through two taps and across to the other side, so the copies of a pass add up only
 * in part, and a swing moves them between passes and leaves less to add up. The share is fitted on FM8's loop as read
 * from its taps, over feedbacks from 0.4 to 0.97, for swings up to 2.8 ms.
 * @param swing half the swing's span, in seconds
 */
export function fm8DiffusionLoopShare(diffusion: number, swing: number, syncDelays: boolean): number {
  const d = Math.min(1, Math.max(0, diffusion / 100));
  if (d === 0) return 1;
  return (syncDelays ? 0.98 : 0.93) - 0.2 * Math.sqrt(d) * (1 - Math.exp(-Math.max(0, swing) / 0.0005));
}

/**
 * The same for a loop of two delays, at the Delay Time and at the right side's second tap, each at half the feedback, as
 * the FS1R's Delay L,R has it: that is FM8's own loop but for which side a copy lands on, so it needs all of the
 * feedback, and less only for the swing. Fitted on the same loop, with the copies of a pass adding up by amplitude and by
 * power.
 */
export function fm8DiffusionPairShare(diffusion: number, swing: number): number {
  const d = Math.min(1, Math.max(0, diffusion / 100));
  return 1 - 0.2 * Math.sqrt(d) * (1 - Math.exp(-Math.max(0, swing) / 0.0005));
}

/** Chorus/Delay's swing, from the code: its depth in seconds, e^(0.05 v) * 0.185 ms, and its rate in hertz. */
export function fm8DelaySwing(depth: number, rate: number): { seconds: number; hz: number } {
  return { seconds: depth <= 0 ? 0 : Math.exp(0.05 * depth) * 0.000185, hz: C_MINUS_1 * 2 ** ((0.8 * rate - 60) / 12) };
}

const SWING_RATES = [0.258, 0.74, 1.549, 2.575, 8.178];
/**
 * The swing's peak against `fm8DelaySwing`'s depth, by rate: read as a triangle's half span at the four slower rates
 * and as a sine's at 8.2 Hz, where FM8 has rounded the triangle off (with Sync Delays on).
 */
const SWING_PEAK = [0.99, 0.979, 0.926, 0.832, 0.356];

/** One side's swing as `fm8ChorusSwing` gives it. */
export interface Fm8Swing {
  /** Half the delay's span, in seconds. */
  seconds: number;
  hz: number;
}

/**
 * Chorus/Delay's swing with its modulation on. The delay moves about the Delay Time as a
 * triangle at the code's rate, 8.1758 * 2^((0.8 r - 60) / 12) Hz, half its span the code's depth e^(0.05 v) * 0.185 ms
 * at a slow rate. As the rate rises FM8 rounds the triangle off: its peak is a share of the depth, read between the
 * measured rates on a log scale and falling as the square of the rate past them.
 *
 * With Sync Delays on both sides move as one, one tap each. With it off the left side runs half a semitone over the
 * rate and the right half a semitone under it, and each side holds more than the one moving tap: the two that
 * `fm8ChorusSwing` gives are the sides' rates, and what else they hold is not in the law.
 */
export function fm8ChorusSwing(depth: number, rate: number, synced: boolean): { left: Fm8Swing; right: Fm8Swing } {
  const { seconds, hz } = fm8DelaySwing(depth, rate);
  const share = (at: number): number =>
    at > SWING_RATES.at(-1)! ? SWING_PEAK.at(-1)! * (SWING_RATES.at(-1)! / at) ** 2 : between(SWING_RATES.map(Math.log), SWING_PEAK, Math.log(at));
  const side = (at: number): Fm8Swing => ({ seconds: seconds * share(at), hz: at });
  if (synced) return { left: side(hz), right: side(hz) };
  return { left: side(hz * 2 ** (0.5 / 12)), right: side(hz * 2 ** (-0.5 / 12)) };
}

/**
 * What a pass of the echoes keeps of its level where the two sides swing apart, with Sync Delays off and no Diffusion:
 * each side has a share of both taps, and the further these are from each other the less they add up, down to half
 * the power. With Sync Delays on nothing is lost.
 */
export const fm8SwingLoopShare = (seconds: number): number => Math.sqrt(1 - 0.5 * (1 - Math.exp(-((seconds / SWING_APART_SECONDS) ** 2))));
const SWING_APART_SECONDS = 0.00082;

/**
 * Seconds one side stands behind the other where the two swing by `seconds` each and drift apart: what is left minus
 * right is then as loud as FM8's on the mean.
 */
export const fm8SidesApart = (seconds: number): number => 0.52 * seconds;

// ------------------------------------------------------------------------------------------------ PsycheDelay

/** PsycheDelay's Delay Time free of the tempo, 0..1: 10 ms to 2 s in a straight line. */
export function fm8PsycheSeconds(time: number): number {
  return 0.01 + 1.99 * Math.min(1, Math.max(0, time));
}

/**
 * PsycheDelay's Delay Time synced, 0..1, as the notes it steps through and where each starts (read
 * at every 0.025): the same three steps an octave as Chorus/Delay, from a 1/32 to a whole note. At 120 BPM a quarter
 * note came out 512 ms, not 500: the step's length in milliseconds is kept as measured.
 */
const PSYCHE_SYNCED: readonly (readonly [number, number])[] = [
  [0, 64], [0.0375, 128], [0.0625, 170.67], [0.0875, 192], [0.1125, 256], [0.1625, 341.33], [0.1875, 384],
  [0.2125, 512], [0.3125, 682.67], [0.35, 768], [0.45, 1024], [0.6125, 1365.33], [0.7125, 1536], [0.85, 2048],
];

/** PsycheDelay's synced Delay Time in seconds at 120 BPM, scaled to `bpm`. Its value at 0 is the free 10 ms. */
export function fm8PsycheSyncedSeconds(time: number, bpm: number): number {
  if (time <= 0.0125) return 0.01;
  let ms = PSYCHE_SYNCED[0]![1];
  for (const [from, at] of PSYCHE_SYNCED) if (time >= from) ms = at;
  return (ms / 1000) * (120 / bpm);
}

/** PsycheDelay's Delay Time in seconds, free or at `bpm`. */
export function fm8PsycheTime(time: number, synced: boolean, bpm: number): number {
  return synced ? fm8PsycheSyncedSeconds(time, bpm) : fm8PsycheSeconds(time);
}

/** PsycheDelay's Stereo, 0..1: the right side's delay as a factor on the left's, 1 - v / 2. */
export function fm8PsycheRightFactor(stereo: number): number {
  return 1 - 0.5 * Math.min(1, Math.max(0, stereo));
}

/**
 * What Delay Pitch Shift, in semitones, and Delay Detune, in cents, take off PsycheDelay's echoes at every pass beside
 * its Feedback, as a gain: 0.5 dB at 2 cents and 1.3 dB from 12 cents on, whatever the shift, and
 * for a shift down what sinks out of hearing, about 8 dB an octave with the ear's weighting (A).
 */
export function fm8PsycheShiftGain(semitones: number, cents: number): number {
  const off = Math.abs(100 * semitones + cents);
  return 10 ** (-(1.3 * Math.min(1, Math.sqrt(off / 12)) + (8 * Math.max(0, -semitones)) / 12) / 20);
}

// ------------------------------------------------------------------------------------------------------ Reverb

const ROOMS = [0, 0.1, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
/**
 * Seconds to fall 60 dB in the octave at 1 kHz, by Roomsize. Up to 0.25 the fall is not one
 * line; there the early decay (six times the first 10 dB) is taken.
 */
const ROOM_SECONDS = [0.35, 0.4, 0.8, 1.42, 2.13, 3.25, 5.23, 8.3, 10.1];

/** The Reverb's decay at 1 kHz in seconds, by Roomsize 0..1, between the measured values on a log scale. */
export function fm8ReverbSeconds(room: number): number {
  return Math.exp(between(ROOMS, ROOM_SECONDS.map(Math.log), Math.min(1, Math.max(0, room))));
}

/**
 * The corner of the Reverb's Treble in hertz, 0..1: a two-pole low pass (Q 0.71) on what the Reverb puts out, seven
 * octaves from 162 Hz up (eight settings within 1.4 dB from 125 Hz to 8 kHz).
 */
export function fm8ReverbTrebleHz(treble: number): number {
  return 162 * 2 ** (7.08 * Math.min(1, Math.max(0, treble)));
}
