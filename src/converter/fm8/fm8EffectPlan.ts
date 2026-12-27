// FM8 to FS1R, by Wouter van Nifterick
/**
 * Where FM8's effects go on the FS1R's effect section (the notes decision 15), from FM8's laws as
 * measured on FM8 (`./fm8Effects`) and the FS1R's as measured on the engine.
 *
 * The mix is set level for level. On the FS1R a part's Dry Level is its dry sound in a straight line (64 is half), and
 * leaves its sends alone; a send and a block's return are straight lines too, the variation's Delay L,R giving its
 * first echo at the sound's level at send 127 and return 64, and Hall1's level is fitted with its
 * settings to FM8's reverb (`fs1rHall1For`). So FM8's dry sound, its echo and its reverb each get
 * their own level: the dry sound in the Dry Level, the echo and the reverb in the sends and returns. Where FM8's wet is
 * louder than the FS1R's returns can make it, the whole is put down together, which keeps the balance and is said in a
 * note.
 *
 * FM8's chain is in series, the Reverb before the two delays, and all three are linear, so a
 * reverb that is delayed is an echo that is reverberated: the variation's block goes on into the reverb by the
 * variation's own send, which carries the whole at 64.
 *
 * Chorus/Delay used as a chorus goes on the variation's Chorus, which moves one tap a side as a triangle from its Delay
 * Offset up, the two sides against each other: its middle, the swing's peak and its rate are set
 * to FM8's. Where Chorus/Delay and PsycheDelay are both on, PsycheDelay goes on the insertion's Delay L,R, ahead of
 * Chorus/Delay as in FM8's list of effects. A part with its insertion on reaches the outputs and the sends only by the
 * insertion's own Dry Level and sends, which are straight lines as a part's are: those carry the
 * levels then, and the insertion's Dry/Wet sets the echo against the dry sound.
 *
 * Chorus/Delay's Diffusion is two taps a side, and FM8's later passes cross between the sides. Where
 * the Reverb's block is free the taps go on two Delay L,R, each side's first on the variation's and its second on the
 * Reverb's. Delay L,R has one line for both sides with two feedback delays on it, and at the Delay Time and the right
 * side's second time those repeat where FM8's passes land. Where the second is out of its reach, the Reverb's block
 * follows the variation's and holds the gap between the two. Else the variation's Echo holds both taps
 * where the longest is within its 682 ms, each side going round its own first delay, with the feedback put down so that
 * the tail falls as FM8's does; and past that one tap a side is left, at FM8's first. Echo's four
 * taps are each at the sound's level at send 127 and return 64, as Delay L,R's are, once its EQ is flat: the type's own is
 * not. Chorus/Delay's two cuts go on that EQ's shelves, on the Chorus's as well, with what each pass loses to them in the
 * echo's level and the feedback (`./fs1rEchoCuts`).
 *
 * The Shelf EQ, the Peak EQ and the Cabinet only colour the sound (`./fm8Tone`), so where they stand
 * among effects that are linear too does not matter: they are one curve, and it goes on the performance's own EQ, three
 * bands on the whole output (`./fs1rEq`), and where that brings it nearer on the bands of the insertion's block as well,
 * or on its 3-Band EQ where no effect needs it. Their level is not carried: a converted voice is as
 * loud as it goes, whatever FM8's was.
 *
 * The Overdrive and the Tube Amp come first in FM8's chain, and the insertion is the FS1R's one block ahead of the
 * rest: a drive goes there (`./fm8Drive`), and PsycheDelay with it where both delays are on and
 * nothing else is free, on the insertion's types that hold a drive and a delay.
 *
 * The Phaser, the Flanger and the Tremolo go on the insertion too, or the first two on the variation, which gives only
 * their wet part back (`./fm8Moving`). A preset without FM8's Reverb leaves the reverb's block, whose
 * Delay L,R and Echo are the variation's own to the sample: a delay goes there where another effect
 * needs its place, and the variation's block goes on into it, as FM8's chain does. Where effects are still more than
 * the blocks, the one that does the least to the sound is left out and named.
 */

import { FS1R_LFO_HZ, FS1R_DELAY_OFFSET_MS } from "../fs1r/fx/tables";

import { FM8_EFFECTS } from "./census";
import type { Fm8Preset } from "./model";
import { times } from "./complex";
import { fm8Drives, INSERTION_DISTORTION, INSERTION_OVERDRIVE } from "./fm8Drive";
import { between, fm8ChorusSwing, fm8SidesApart, fm8SwingLoopShare, fm8DelayFeedback, fm8DelayHighCut, fm8DelayLowCutHz, fm8DelayTaps, fm8DelayTime, fm8DiffusionLoopShare, fm8DiffusionPairShare, fm8EffectsMix, fm8EqualPowerMix, fm8PsycheRightFactor, fm8PsycheShiftGain, fm8PsycheTime, fm8ReverbMix, fm8ReverbSeconds, fm8ReverbTrebleHz } from "./fm8Effects";
import { fm8Flanger, fm8Phaser, fm8Tremolo, fs1rFlangerChorus, fs1rSwing, fs1rModulationMix, fs1rModulationMixFor, type Fm8MovingPlan } from "./fm8Moving";
import { fm8Tone } from "./fm8Tone";
import { fs1rEchoCuts, type Fs1rEchoCuts } from "./fs1rEchoCuts";
import { fitFs1rEq, fs1rEqHz, LOW_PASS_OPEN, type Fs1rEq, type Fs1rEqBand, type Fs1rInsertionBand } from "./fs1rEq";

/** The tempo a synced time is taken at: the FS1R performance has no tempo of FM8's (decision 19). */
export const FM8_EFFECT_BPM = 120;

/** The FS1R's types used here (`REV`, `VAR` and `INS`). */
const REVERB_HALL1 = 1;
const VARIATION_CHORUS = 1;
const VARIATION_DELAY_LR = 21;
const VARIATION_ECHO = 22;
const INSERTION_DELAY_LR = 34;
const INSERTION_PITCH_CHANGE = 7;
const REVERB_DELAY_LR = 14;
const REVERB_ECHO = 15;
/** Delay L,R's longest time in 0.1 ms counts, where the firmware caps it. */
const DELAY_LR_MAX_COUNT = 13650;
/** Echo's, the same way. */
const ECHO_MAX_COUNT = 6820;
/** A tap this much past it is set there. */
const ECHO_NEARLY = 1.04;
/** Delay L,R's echo at send 127 and return 64, and its feedback's gain a pass at FB Level 127. */
const DELAY_LR_FEEDBACK_AT_127 = 0.977;
/**
 * Hall1 as FM8's Reverb, both read from the sound's start in seven octaves and eight windows of
 * time, fitted over Roomsize, Bright and Treble, and drawn out as these. FM8's early reflections stand still at any
 * setting and its tail goes with Roomsize: that is Hall1's balance of the two, with Rev Time beside it. High Damp
 * follows Bright (the rows, 0, 0.5 and 1) and Treble (the columns), the low pass Treble. The level is in dB over send
 * 127 and return 64. The initial delay is at its shortest, and the high pass open: the type's own is at 315 Hz.
 */
const HALL1_ROOMS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
const HALL1_TIME = [1, 1, 3, 7, 11, 17, 25, 42, 50, 55, 59];
const HALL1_BALANCE = [7, 15, 19, 24, 28, 33, 38, 44, 50, 56, 59];
const HALL1_LEVEL_DB = [4, 4.6, 5.2, 5.6, 6, 6.3, 6.5, 6.7, 6.9, 6.9, 6.9];
const HALL1_TREBLES = [0, 0.25, 0.4, 0.5, 0.6, 0.75, 1];
const HALL1_TREBLE_DB = [-8.9, -3.2, -1.1, 0, -0.2, -0.4, -0.7];
const HALL1_LOW_PASS = [34, 34, 34, 34, 38, 43, 47];
const HALL1_BRIGHTS = [0, 0.5, 1];
const HALL1_DAMP: readonly (readonly number[])[] = [
  [1, 1, 1, 1, 1, 1, 1],
  [1, 1, 1, 3, 3, 3, 3],
  [1, 1, 2, 6, 7, 9, 9],
];
/** Under this Treble the Reverb is darker than Hall1's low pass, 6 dB an octave from 1 kHz, can make it. */
const DARK_TREBLE = 0.4;
/** What Hall1 makes of a sound that lasts, as a gain at send 127 and return 64: -7.6 to -3.2 dB over Roomsize. */
const HALL1_GAIN = 0.5;
/** The most a send and its return make together, against send 127 and return 64. */
const MOST_WET = 127 / 64;
/** The Chorus's tap at send 127 and return 64, the part's dry sound off. */
const CHORUS_TAP = 1.422;
/** The Chorus's swing: half its span a step of LFO Depth, in seconds. */
const CHORUS_DEPTH_STEP = 0.0000839;
/** The Chorus's FB Level: its gain a pass at 127 is this times (127 - 64) / 64. */
const CHORUS_FEEDBACK_AT_127 = 0.7345;
/** The Chorus's Delay Offset, 0..127, in seconds: tenths of a millisecond up to 10, then coarser. */
const CHORUS_OFFSETS: readonly number[] = FS1R_DELAY_OFFSET_MS.map((ms) => ms / 1000);
/** A band of the insertion's: the slots of its frequency, its gain and its Q. */
interface InsertionBand extends Fs1rInsertionBand {
  slots: { freq: number; gain: number; q?: number };
}
const INSERTION_EQ = 21;
const LOW_AND_HIGH: readonly InsertionBand[] = [
  { place: "low", under: 0, slots: { freq: 6, gain: 7 } },
  { place: "high", under: 2, slots: { freq: 8, gain: 9 } },
];
const ALL_THREE: readonly InsertionBand[] = [...LOW_AND_HIGH, { place: "mid", under: 0, slots: { freq: 11, gain: 12, q: 13 } }];
const AFTER_THE_DRIVE: readonly InsertionBand[] = [
  { place: "low", under: 0, slots: { freq: 2, gain: 3 } },
  { place: "mid", under: 0, slots: { freq: 7, gain: 8, q: 9 } },
];
/**
 * The bands that the insertion's types carry, by the performance's own laws, but for shelves whose corner stands two
 * steps under the one set (`scripts/fs1rInsertionEq.ts`). They are on all that goes through, except a
 * drive's, which are on its driven part alone.
 */
const INSERTION_BANDS: Readonly<Record<number, readonly InsertionBand[]>> = {
  [INSERTION_EQ]: [
    { place: "low", under: 2, slots: { freq: 6, gain: 1 } },
    { place: "mid", under: 0, slots: { freq: 2, gain: 3, q: 4 } },
    { place: "high", under: 0, slots: { freq: 7, gain: 5 } },
  ],
  3: ALL_THREE,
  5: LOW_AND_HIGH,
  6: LOW_AND_HIGH,
  11: ALL_THREE,
  [INSERTION_DISTORTION]: AFTER_THE_DRIVE,
  [INSERTION_OVERDRIVE]: AFTER_THE_DRIVE,
  [INSERTION_DELAY_LR]: [
    { place: "low", under: 0, slots: { freq: 13, gain: 14 } },
    { place: "high", under: 2, slots: { freq: 15, gain: 16 } },
  ],
};
/**
 * The Distortion at Drive 0, all wet: linear, a low pass, two bands and a slight fall of its own at the top, its Output
 * Level where it comes out as loud as what goes in.
 */
const STILL_DISTORTION: Record<number, number> = { 1: 0, 3: 64, 4: LOW_PASS_OPEN, 5: 78, 8: 64, 10: 127, 11: 60 };
const stillDistortionDb = (hz: number): number => -10 * Math.log10(1 + (hz / 10600) ** 2);
/** It is taken over the 3-Band EQ where it is this much nearer, in dB rms. */
const WORTH_STILL_DB = 0.3;
/** A curve that stays within this many dB of a straight line is not heard as one. */
const FLAT_DB = 0.25;
/** An echo this far off FM8's colour, in dB rms, is not near it. */
const CUTS_FAR_DB = 3;
/** An EQ this far off the curve, in dB rms, is not near it. */
const EQ_FAR_DB = 2;
/** A Chorus/Delay this short with a swing is a chorus, not an echo. */
const CHORUS_SECONDS = 0.03;

/**
 * Hall1's Rev Time, 0..69, in seconds: the table of the XG reverbs, which the engine plays to within 0.1 s at 10, 17,
 * 30, 45 and 60.
 */
export function fs1rReverbSeconds(step: number): number {
  if (step <= 47) return 0.3 + 0.1 * step;
  if (step <= 57) return 5.5 + 0.5 * (step - 48);
  if (step <= 67) return 11 + (step - 58);
  return step === 68 ? 25 : 30;
}

/** Hall1's settings for FM8's Reverb at a Roomsize, Bright and Treble, 0..1 each, and its level. */
export function fs1rHall1For(room: number, bright: number, treble: number): { time: number; balance: number; damp: number; lowPass: number; db: number } {
  const [r, b, t] = [room, bright, treble].map((x) => Math.min(1, Math.max(0, x))) as [number, number, number];
  const damp = HALL1_TREBLES.map((_, k) => between(HALL1_BRIGHTS, HALL1_DAMP.map((row) => row[k]!), b));
  return {
    time: Math.round(between(HALL1_ROOMS, HALL1_TIME, r)),
    balance: Math.round(between(HALL1_ROOMS, HALL1_BALANCE, r)),
    damp: Math.round(between(HALL1_TREBLES, damp, t)),
    lowPass: Math.round(between(HALL1_TREBLES, HALL1_LOW_PASS, t)),
    db: between(HALL1_ROOMS, HALL1_LEVEL_DB, r) + between(HALL1_TREBLES, HALL1_TREBLE_DB, t),
  };
}

/**
 * The insertion's Dry/Wet, 1..127, as gains on the dry sound and the wet: the wet is ((v - 1) / 63)^2 up to 64 with
 * the dry whole, the dry the same from the other end, both whole at 64 (nine steps within 0.002).
 */
export function fs1rInsertionMix(value: number): { dry: number; wet: number } {
  const v = Math.min(127, Math.max(1, value));
  return { dry: Math.min(1, ((127 - v) / 63) ** 2), wet: Math.min(1, ((v - 1) / 63) ** 2) };
}

/** Pitch Change's Dry/Wet, 1..127, as gains on the dry sound and each hard panned voice: one power throughout, a sine and its cosine. */
export function fs1rPitchMix(value: number): { dry: number; wet: number } {
  const at = ((Math.min(127, Math.max(1, value)) - 1) / 126) * (Math.PI / 2);
  return { dry: Math.cos(at), wet: Math.sin(at) };
}

/** The Dry/Wet of Pitch Change that puts the wet at `ratio` times the dry sound, nearest. */
export const fs1rPitchMixFor = (ratio: number): number => Math.round(1 + (126 * Math.atan(Math.max(0, ratio))) / (Math.PI / 2));

/** Steps of Pitch Change's Fine with Pitch at 0, and the cents they play: the steps between go back, and past the first eight each is under half a cent. */
const FINE_STEPS = [0, 1, 2, 9, 15, 24, 26, 45, 50];
const FINE_CENTS = [0, 1.9, 3, 9.6, 10.1, 13.9, 17.8, 25.9, 27];
/** Its echo comes this much after its Init Delay, whose steps go evenly from 0.1 to 400 ms; past `PITCH_LAST_STEP` it plays none. */
const PITCH_LATE_SECONDS = 0.008;
const PITCH_STEP_SECONDS = 0.3999 / 127;
const PITCH_LAST_STEP = 72;
/** Echoes that are only detuned stay on a delay where their sides are further apart than this: Pitch Change has one time for both, and the width is what is heard. */
const SIDES_APART_SECONDS = 0.02;
const PITCH_MOST_SECONDS = PITCH_LATE_SECONDS + 0.0001 + PITCH_LAST_STEP * PITCH_STEP_SECONDS;

/** Pitch Change for echoes shifted by `cents`: the Pitch and Fine bytes and what they play. With a Pitch, its Fine does next to nothing. */
export function fs1rPitchFor(cents: number): { pitch: number; fine: number; cents: number } {
  const semitones = Math.max(-24, Math.min(24, Math.round(cents / 100)));
  // Between Fine's reach and a semitone the nearer of the two.
  if (semitones !== 0 && Math.abs(cents) > (100 + FINE_CENTS.at(-1)!) / 2) return { pitch: 64 + semitones, fine: 64, cents: 100 * semitones };
  let step = 0;
  const plays = (at: number): number => between(FINE_STEPS, FINE_CENTS, at);
  for (let at = 1; at <= 50; at++) if ((at <= 9 || at >= 15) && Math.abs(plays(at) - Math.abs(cents)) < Math.abs(plays(step) - Math.abs(cents))) step = at;
  return { pitch: 64, fine: 64 + Math.sign(cents) * step, cents: Math.sign(cents) * plays(step) };
}

/** The insertion's Dry/Wet that puts the wet at `ratio` times the dry sound, nearest. */
export function fs1rInsertionMixFor(ratio: number): number {
  if (!(ratio > 0)) return 1;
  return ratio <= 1 ? Math.round(1 + 63 * Math.sqrt(ratio)) : Math.round(127 - 63 * Math.sqrt(1 / ratio));
}

/** The step of the Chorus's LFO Freq nearest `hz`, on a log scale; 0 stands still. */
export function fs1rChorusRateStep(hz: number): number {
  if (!(hz > 0)) return 0;
  let best = 1;
  for (let step = 1; step < FS1R_LFO_HZ.length; step++) {
    if (Math.abs(Math.log(FS1R_LFO_HZ[step]! / hz)) < Math.abs(Math.log(FS1R_LFO_HZ[best]! / hz))) best = step;
  }
  return best;
}

/** One of the FS1R's blocks as the conversion sets it: a type and the slots (1..16) set over the type's own values. */
export interface Fs1rEffectBlock {
  block: "reverb" | "variation" | "insertion";
  type: number;
  slots: Record<number, number>;
}

/** Where one of FM8's effects went. */
export interface Fm8EffectPlace {
  effect: string;
  /** `dropped`: nowhere on the FS1R. */
  place: `reverb: ${string}` | `variation: ${string}` | `insertion: ${string}` | "EQ" | "dropped";
  text: string;
}

export interface Fm8EffectNote {
  item: string;
  outcome: "dropped" | "approximated";
  weight: "major" | "minor";
  text: string;
  db?: number;
}

export interface Fm8EffectSection {
  blocks: Fs1rEffectBlock[];
  /** Every played part's Dry Level, 0..127. */
  dryLevel: number;
  /** Every played part's sends, and the two returns. */
  reverbSend: number;
  variationSend: number;
  reverbReturn: number;
  variationReturn: number;
  /** The variation's send on into the reverb, 64 the whole. */
  variationToReverb: number;
  /**
   * Set where an effect is on the insertion: every played part's insertion switch on, and the insertion's own Dry
   * Level and sends, which then carry what `dryLevel` and the sends say.
   */
  insertion: { dryLevel: number; reverbSend: number; variationSend: number } | null;
  /** The performance's EQ, or null where it stays flat, and how far it has the performance's volume down, in dB. */
  eq: Fs1rEq | null;
  volumeDownDb: number;
  places: Fm8EffectPlace[];
  notes: Fm8EffectNote[];
}

/** A send and a return that make `gain` against send 127 and return 64: the send first, the return over 64 only past it. */
function sendAndReturn(gain: number): { send: number; back: number } {
  if (!(gain > 0)) return { send: 0, back: 64 };
  if (gain <= 1) return { send: Math.max(1, Math.round(127 * gain)), back: 64 };
  return { send: 127, back: Math.min(127, Math.round(64 * gain)) };
}

/** The send that a block needs for `inside`, what goes on from it, and the return that leaves `out` of it. */
function sendUnderReturn(out: number, inside: number): { send: number; back: number } {
  const send = Math.min(127, Math.max(1, Math.round(127 * Math.max(out, inside))));
  return { send, back: Math.min(127, Math.round((64 * out * 127) / send)) };
}

const db = (x: number): number => 20 * Math.log10(x);
/** A level as a report says it: none is where a reverb that is all wet follows. */
const levelText = (x: number): string => (x > 0 ? `at ${db(x).toFixed(1)} dB` : "in the reverb alone");

/** The mean gain, by power, over thirds of an octave from 100 Hz to 4 kHz, where most of a sound's level is. */
function meanGainDb(gain: (hz: number) => number): number {
  let sum = 0;
  for (let k = 0; k < 16; k++) sum += 10 ** (gain(100 * 2 ** (k / 3)) / 10);
  return 10 * Math.log10(sum / 16);
}

interface DelayChoice {
  effect: string;
  /** A chorus: the swing set on the Chorus. */
  chorus?: { left: { seconds: number; hz: number }; right: { seconds: number; hz: number }; synced: boolean };
  wet: number;
  dry: number;
  /** Seconds, left and right. */
  left: number;
  right: number;
  /** FM8's two taps a side where Diffusion spreads them, in seconds and each at `gain`, and the feedback for either loop. */
  spread?: { left: readonly [number, number]; right: readonly [number, number]; gain: number; loop: number; pair: number };
  /** The second tap a side, in seconds, where the block holds two (Echo). */
  second?: { left: number; right: number };
  /** Delay L,R's two feedback delays, in seconds, where they are not the sides' own. */
  loops?: readonly [number, number];
  /** The gain a pass, for a loop of the left time. */
  feedback: number;
  /** FM8's two cuts on the block's shelves; their share of the levels is in `feedback` and `echo`. */
  cuts?: Fs1rEchoCuts;
  /** A second Delay L,R that takes the first one's echoes in, not the part's sound. */
  after?: boolean;
  /** The swing of the echoes in FM8, in seconds either way and in hertz. */
  swing?: { seconds: number; hz: number };
  /** The first echo's own gain, under 1 where FM8's taps are spread. */
  echo: number;
  /** Cents an echo is shifted by at every pass, and whether Pitch Change reaches its time. */
  shift?: { cents: number; reached: boolean };
  notes: Fm8EffectNote[];
}

/** The two shelves behind a block's loop, in the four slots from `first`: flat without cuts, which Echo's own are not. */
const shelfSlots = (cuts: Fs1rEchoCuts | undefined, first: number): Record<number, number> => ({
  ...(cuts?.low ? { [first]: cuts.low.freq } : {}),
  [first + 1]: cuts?.low?.gain ?? 64,
  ...(cuts?.high ? { [first + 2]: cuts.high.freq } : {}),
  [first + 3]: cuts?.high?.gain ?? 64,
});

function chorusDelay(g: Fm8Preset["globals"]): DelayChoice {
  const notes: Fm8EffectNote[] = [];
  const effect = "Chorus/Delay";
  const mix = fm8EqualPowerMix(g.delayDryWet / 100);
  const seconds = fm8DelayTime(g.delayDelayTime, g.delayTempoSync !== 0, FM8_EFFECT_BPM);
  const choice: DelayChoice = { effect, wet: mix.wet, dry: mix.dry, left: seconds, right: seconds, feedback: fm8DelayFeedback(g.delayFeedback, g.delayInvert !== 0), echo: 1, notes };
  const cuts = fs1rEchoCuts(g.delayLowCut, g.delayHighCut, choice.feedback);
  if (cuts) {
    choice.cuts = cuts;
    choice.echo = cuts.echo;
    choice.feedback *= cuts.pass;
  }
  if (g.delayModulationDepth > 0 && seconds < CHORUS_SECONDS) {
    const synced = g.delaySyncDelays !== 0;
    choice.chorus = { ...fm8ChorusSwing(g.delayModulationDepth, g.delayModulationRate, synced), synced };
  }
  if (g.delayDiffusion > 0) {
    // FM8 spreads each side into two taps at half the gain, the right side's at its own times (
    //). One tap a side of the same energy stands for them here, at each side's first, and
    // `placeSpread` puts both where there is a block for them.
    const synced = g.delaySyncDelays !== 0;
    const taps = fm8DelayTaps(g.delayDiffusion, synced);
    choice.echo *= Math.SQRT1_2;
    if (choice.chorus) {
      notes.push({ item: effect, outcome: "approximated", weight: g.delayDiffusion > 25 ? "major" : "minor", text: `Diffusion ${g.delayDiffusion.toFixed(0)} spreads the chorus into two taps a side; here it is one with the same energy` });
    } else {
      const swing = g.delayModulationDepth > 0 ? fm8ChorusSwing(g.delayModulationDepth, g.delayModulationRate, synced).left.seconds : 0;
      choice.spread = {
        left: [seconds * taps.left[0]!.at, seconds * taps.left[1]!.at],
        right: [seconds * taps.right[0]!.at, seconds * taps.right[1]!.at],
        gain: taps.left[0]!.gain * (cuts?.echo ?? 1),
        loop: choice.feedback * fm8DiffusionLoopShare(g.delayDiffusion, swing, synced),
        pair: choice.feedback * fm8DiffusionPairShare(g.delayDiffusion, swing),
      };
      choice.right = choice.spread.right[0];
    }
  }
  if (g.delayModulationDepth > 0 && !choice.chorus) {
    const { left, right } = fm8ChorusSwing(g.delayModulationDepth, g.delayModulationRate, g.delaySyncDelays !== 0);
    choice.swing = { seconds: (left.seconds + right.seconds) / 2, hz: Math.sqrt(left.hz * right.hz) };
    if (g.delaySyncDelays === 0 && !choice.spread) {
      // The sides stand as far apart as FM8's are on the mean: that much of it is wide.
      choice.feedback *= fm8SwingLoopShare(choice.swing.seconds);
      choice.right = seconds + fm8SidesApart(choice.swing.seconds);
    }
  }
  if (cuts) {
    const named = [...(g.delayLowCut > 0 && fm8DelayLowCutHz(g.delayLowCut) > 40 ? [`Low Cut at ${fm8DelayLowCutHz(g.delayLowCut).toFixed(0)} Hz`] : []), ...(fm8DelayHighCut(g.delayHighCut).coefficient < 1 ? [`High Cut at ${fm8DelayHighCut(g.delayHighCut).hz.toFixed(0)} Hz`] : [])];
    const set = [...(cuts.low ? [`EQ Low ${cuts.low.gain - 64} dB at step ${cuts.low.freq}`] : []), ...(cuts.high ? [`EQ High ${cuts.high.gain - 64} dB at step ${cuts.high.freq}`] : [])];
    notes.push({
      item: effect,
      outcome: "approximated",
      weight: cuts.rmsDb > CUTS_FAR_DB ? "major" : "minor",
      text: `the ${named.join(" and the ")} cut${named.length === 1 ? "s" : ""} each pass again in FM8; here ${set.join(" and ") || "only the level"} on every echo alike, ${cuts.rmsDb.toFixed(1)} dB rms off on the first${cuts.pass > 0.99 ? "" : `, and each pass ${(-db(cuts.pass)).toFixed(1)} dB further down`}`,
    });
  }
  return choice;
}

/**
 * Where a diffused echo's taps go, once the blocks are given out: over two Delay L,R where `both` blocks are there for it,
 * on Echo where its times hold them, else one tap a side. Returns the second Delay L,R, if there is one.
 */
function placeSpread(delay: DelayChoice, both: boolean, diffusion: string): DelayChoice | null {
  const { spread, notes } = delay;
  if (!spread) return null;
  const within = (most: number, ...seconds: readonly number[]): boolean => seconds.every((s) => Math.round(s * 10000) <= most);
  const item = delay.effect;
  // The loop's second delay, or the right side's first where the FS1R's does not reach so far.
  delay.loops = [spread.left[0], within(DELAY_LR_MAX_COUNT, spread.right[1]) ? spread.right[1] : spread.right[0]];
  delay.feedback = spread.pair;
  if (both && within(DELAY_LR_MAX_COUNT, ...spread.left, ...spread.right)) {
    delay.echo = spread.gain;
    if (delay.feedback !== 0) notes.push({ item, outcome: "approximated", weight: "minor", text: `${diffusion}: both taps a side are here, on two blocks; FM8's later passes cross between the sides, and here both sides repeat at the same two times` });
    return { ...delay, left: spread.left[1], right: spread.right[1], notes: [] };
  }
  // Out of its reach the second tap is the first again after the gap between them, and the variation's block goes on
  // into the Reverb's.
  const gaps = [spread.left[1] - spread.left[0], spread.right[1] - spread.right[0]] as const;
  if (both && within(DELAY_LR_MAX_COUNT, spread.left[0], spread.right[0], ...gaps)) {
    delay.echo = spread.gain;
    notes.push({ item, outcome: "approximated", weight: "minor", text: `${diffusion}: the second tap a side is past Delay L,R's 1365 ms, so it is the first again from the Reverb's block, which takes the two sides in as one: it comes from the middle` });
    return { ...delay, left: gaps[0], right: gaps[1], feedback: 0, loops: undefined, cuts: undefined, after: true, notes: [] };
  }
  if (within(ECHO_MAX_COUNT * ECHO_NEARLY, ...spread.left, ...spread.right)) {
    delay.echo = spread.gain;
    delay.second = { left: Math.min(ECHO_MAX_COUNT / 10000, spread.left[1]), right: Math.min(ECHO_MAX_COUNT / 10000, spread.right[1]) };
    delay.loops = undefined;
    delay.feedback = spread.loop;
    if (delay.feedback !== 0) notes.push({ item, outcome: "approximated", weight: "minor", text: `${diffusion}: both taps a side are here, but FM8's later passes cross between the sides; here each side repeats on its own, its feedback ${Math.abs(delay.feedback).toFixed(2)} so the tail falls as fast` });
    return null;
  }
  const last = 1000 * Math.max(spread.left[1], spread.right[1]);
  notes.push({ item, outcome: "approximated", weight: "major", text: `${diffusion} spreads each echo into two taps a side, the last at ${last.toFixed(0)} ms, past Echo's 682; here it is one a side at each side's first, with the same energy` });
  return null;
}

function psycheDelay(g: Fm8Preset["globals"]): DelayChoice {
  const notes: Fm8EffectNote[] = [];
  const effect = "PsycheDelay";
  const mix = fm8EqualPowerMix(g.psycheDelayDryWet);
  const seconds = fm8PsycheTime(g.psycheDelayDelayTime, g.psycheDelayTempoSync !== 0, FM8_EFFECT_BPM);
  const choice: DelayChoice = { effect, wet: mix.wet, dry: mix.dry, left: seconds, right: seconds * fm8PsycheRightFactor(g.psycheDelayStereo), feedback: Math.min(1, Math.max(0, g.psycheDelayFeedback)) * fm8PsycheShiftGain(g.psycheDelayDelayPitchShift, g.psycheDelayDelayDetune), echo: 1, notes };
  if (g.psycheDelayReverseDelay !== 0) notes.push({ item: effect, outcome: "dropped", weight: "major", text: "the echoes play backwards in FM8, forwards here" });
  const cents = 100 * g.psycheDelayDelayPitchShift + g.psycheDelayDelayDetune;
  if (cents !== 0) choice.shift = { cents, reached: fs1rPitchFor(cents).cents !== 0 && (choice.left + choice.right) / 2 <= PITCH_MOST_SECONDS && (Math.abs(cents) >= 100 || Math.abs(choice.left - choice.right) <= SIDES_APART_SECONDS) };
  return choice;
}

type BlockName = Fs1rEffectBlock["block"];

/** An effect that needs a block: how much it does to the sound, and what each block it can be on loses against its best. */
interface BlockWish {
  effect: string;
  worth: number;
  at: Partial<Record<BlockName, number>>;
}

/** The drives as one wish: they are always placed, and PsycheDelay can share the insertion with them at a cost. */
const DRIVES = "drives";
const DRIVES_WORTH = 100;
const SHARED_COST = 0.05;
/** What an echo that is shifted in pitch loses on a block that plays it as it came. */
const UNSHIFTED_COST = 0.04;

/** Where each wish goes so that the least is lost; a wish that is not in it has no block. */
export function assignFs1rBlocks(wishes: readonly BlockWish[]): Map<string, BlockName> {
  let best = new Map<string, BlockName>();
  let most = -Infinity;
  const next = (k: number, sum: number, placed: Map<string, BlockName>): void => {
    if (k === wishes.length) {
      if (sum > most + 1e-9) [best, most] = [placed, sum];
      return;
    }
    const wish = wishes[k]!;
    for (const [block, cost] of Object.entries(wish.at) as [BlockName, number][]) {
      const beside = [...placed].filter(([, taken]) => taken === block).map(([effect]) => effect);
      const shares = block === "insertion" && wish.effect === "PsycheDelay" && beside.length === 1 && beside[0] === DRIVES;
      if (beside.length === 0 || shares) next(k + 1, sum + wish.worth - cost - (shares ? SHARED_COST : 0), new Map(placed).set(wish.effect, block));
    }
    next(k + 1, sum, placed);
  };
  next(0, 0, new Map());
  return best;
}

/** From how many cents on the swing of the echoes is worth the two blocks. */
const SWING_HEARD_CENTS = 5;
const SWING_STRONG_CENTS = 12;
/** How far a triangle of `seconds` either way moves the pitch. */
const swingCents = ({ seconds, hz }: { seconds: number; hz: number }): number => 1200 * Math.log2(1 + 4 * seconds * hz);

/** What a delay does to the sound: its first echo against the dry sound. */
const delayWorth = (delay: DelayChoice): number => Math.min(1, (delay.wet * delay.echo) / Math.max(0.001, delay.dry));

/**
 * The FS1R effect section for `preset`.
 * @param amount the Effects Amount, 0..100, at the preset's morph position
 * @param levelDb how far the converted sound is over FM8's on its way into the effects, in dB: a drive needs it
 */
export function fm8EffectSection(preset: Fm8Preset, amount: number, levelDb = 0): Fm8EffectSection {
  const g = preset.globals;
  const places: Fm8EffectPlace[] = [];
  const notes: Fm8EffectNote[] = [];
  const blocks: Fs1rEffectBlock[] = [];
  const total = fm8EffectsMix(amount);
  const section: Fm8EffectSection = { blocks, dryLevel: 127, reverbSend: 0, variationSend: 0, reverbReturn: 64, variationReturn: 64, variationToReverb: 0, insertion: null, eq: null, volumeDownDb: 0, places, notes };

  if (!(total.wet > 0)) {
    for (const effect of FM8_EFFECTS) if (g[effect.on] !== 0) places.push({ effect: effect.name, place: "dropped", text: "the Effects Amount is 0" });
    return section;
  }

  // What needs a block, in FM8's order, and which gets which.
  const own = g.delayOn !== 0 && g.delayDryWet > 0 ? chorusDelay(g) : null;
  const psyche = g.psycheDelayOn !== 0 && g.psycheDelayDryWet > 0 ? psycheDelay(g) : null;
  const phaser = g.phaserOn !== 0 ? fm8Phaser(g, FM8_EFFECT_BPM) : null;
  const flanger = g.flangerOn !== 0 ? fm8Flanger(g, FM8_EFFECT_BPM) : null;
  const tremolo = g.tremoloOn !== 0 ? fm8Tremolo(g, FM8_EFFECT_BPM) : null;
  for (const [effect, on, plan, setting] of [["Phaser", g.phaserOn, phaser, "Dry/Wet"], ["Flanger", g.flangerOn, flanger, "Dry/Wet"], ["Tremolo", g.tremoloOn, tremolo, "Intensity"], ["PsycheDelay", g.psycheDelayOn, psyche, "Dry/Wet"], ["Chorus/Delay", g.delayOn, own, "Dry/Wet"]] as const) {
    if (on === 0 || plan) continue;
    const still = effect === "Flanger" && g.flangerDryWet > 0;
    places.push({ effect, place: "dropped", text: still ? "still and inverted, which the FS1R's Flanger is not" : `its ${setting} is 0` });
    if (still) notes.push({ item: "Flanger", outcome: "dropped", weight: "major", text: "it stands still with Invert on: the FS1R's Flanger only adds its delayed sound, and still that is further from FM8's than no Flanger" });
  }
  const reverbOn = g.reverbOn !== 0;
  const reverb = reverbOn ? fm8ReverbMix(g.reverbDryWet) : null;
  const hall = reverb && reverb.wet > 0 ? fs1rHall1For(g.reverbRoomsize, g.reverbBright, g.reverbTreble) : null;
  const free = (cost: number): Partial<Record<BlockName, number>> => (hall ? {} : { reverb: cost });
  const wishes: BlockWish[] = [
    ...(fm8Drives(g, total, levelDb, false)?.block ? [{ effect: DRIVES, worth: DRIVES_WORTH, at: { insertion: 0 } }] : []),
    ...(phaser ? [{ effect: phaser.effect, worth: phaser.worth, at: { insertion: phaser.sidesTurned ? 0.06 : 0, variation: 0.02 } }] : []),
    ...(flanger ? [{ effect: flanger.effect, worth: flanger.worth, at: { insertion: 0.01, variation: 0.02 } }] : []),
    ...(tremolo ? [{ effect: tremolo.effect, worth: tremolo.worth, at: { insertion: 0 } }] : []),
    ...(psyche ? [{ effect: psyche.effect, worth: delayWorth(psyche), at: psyche.shift?.reached ? { insertion: 0, variation: UNSHIFTED_COST, ...free(UNSHIFTED_COST + 0.01) } : { variation: 0, insertion: 0.01, ...free(0.03) } }] : []),
    ...(own ? [{ effect: own.effect, worth: delayWorth(own), at: { variation: 0, ...(own.chorus ? {} : free(0.03)) } }] : []),
  ];
  const at = assignFs1rBlocks(wishes);
  for (const wish of wishes.filter((one) => !at.has(one.effect))) {
    const instead = [...at].map(([effect]) => (effect === DRIVES ? "the drive" : effect));
    if (hall) instead.push("the Reverb");
    places.push({ effect: wish.effect, place: "dropped", text: "no block is left for it" });
    notes.push({ item: wish.effect, outcome: "dropped", weight: wish.worth > 0.3 ? "major" : "minor", text: `the FS1R's blocks go to ${instead.slice(0, -1).join(", ")}${instead.length > 1 ? " and " : ""}${instead.at(-1) ?? "nothing"}, which do more to the sound` });
  }
  const placedAt = <T extends { effect: string }>(block: BlockName, ...of: readonly (T | null)[]): T | null => of.find((one) => one !== null && at.get(one.effect) === block) ?? null;
  const onInsertion = placedAt("insertion", psyche);
  const onVariation = placedAt("variation", own, psyche);
  const onReverb = placedAt("reverb", own, psyche);
  /** The echoes' swing on the variation's block, ahead of the echoes on the Reverb's, where neither has anything else. */
  // Where Echo does not hold a diffused echo's second taps the swing takes them away: it has to be worth that.
  const keepsTaps = !own?.spread || Math.max(...own.spread.left, ...own.spread.right) * 10000 <= ECHO_MAX_COUNT * ECHO_NEARLY;
  // As far as one pass has it: the first echo is the loud one, and further beside the dry sound is another note.
  const swings = own?.swing ?? null;
  const swung = own && onVariation === own && !hall && !onReverb && swings && (keepsTaps ? swingCents(swings) >= SWING_HEARD_CENTS : swingCents(swings) >= SWING_STRONG_CENTS && delayWorth(own) > 0.3) ? fs1rSwing(swings.seconds, swings.hz) : null;
  if (own?.swing && at.has(own.effect)) {
    const cents = swingCents(own.swing);
    own.notes.push(swung
      ? { item: own.effect, outcome: "approximated", weight: "minor", text: `FM8 swings each pass of its echoes again by up to ${cents.toFixed(0)} cents, its two sides apart; here the sound is swung once on its way into them, both sides as one` }
      : { item: own.effect, outcome: "dropped", weight: cents >= 3 * SWING_HEARD_CENTS && delayWorth(own) > 0.3 ? "major" : "minor", text: `the echoes' swing of up to ${cents.toFixed(0)} cents is not carried${cents < SWING_HEARD_CENTS ? "" : keepsTaps ? ": it takes the Reverb's block beside the variation's" : ": the blocks go to the echoes' second taps"}` });
  }
  const flanged = onVariation?.chorus ? flangedChorus(onVariation) : null;
  /** The second Delay L,R of a diffused echo, on the Reverb's block where nothing else is. */
  const later = own && at.has(own.effect) ? placeSpread(own, onVariation === own && !hall && !onReverb && !swung, `Diffusion ${g.delayDiffusion.toFixed(0)}`) : null;
  const movingInsertion = placedAt("insertion", phaser, flanger);
  const movingVariation = placedAt("variation", phaser, flanger);
  const tremoloInsertion = placedAt("insertion", tremolo);
  const drives = fm8Drives(g, total, levelDb, onInsertion !== null);
  // A drive's block and PsycheDelay share the insertion: its Delay Mix then sets the echo against the whole of the
  // rest, a square law up to one level, and its Dry/Wet is the drive's.
  const shared = onInsertion !== null && drives?.block != null;
  /** Pitch Change for the echoes: the insertion alone has it, and not beside a drive. */
  const shifting = onInsertion?.shift?.reached && !shared ? onInsertion : null;
  if (psyche?.shift && at.has(psyche.effect) && !shifting) {
    const { cents } = psyche.shift;
    const much = Math.abs(cents) >= 100;
    psyche.notes.push({ item: psyche.effect, outcome: "dropped", weight: much ? "major" : "minor", text: `the echoes' ${much ? "pitch shift" : "detune"} of ${cents.toFixed(0)} cents is not carried: ${psyche.shift.reached ? "the insertion, whose Pitch Change does it, goes to another effect" : `Pitch Change does it for echoes up to ${(1000 * PITCH_MOST_SECONDS).toFixed(0)} ms, with one time for both sides`}` });
  }

  const reverbDry = onReverb?.dry ?? reverb?.dry ?? 1;
  const variationDry = onVariation?.dry ?? movingVariation?.dry ?? 1;
  // Levels against the dry sound FM8 starts from, FM8's chain taken as the insertion's effect, then the reverb's, then
  // the variation's: they are linear, so the order does not matter to the levels.
  const past = total.wet * variationDry * reverbDry;

  /**
   * What the insertion's block has to put out, against what goes in: `whole` for the dry sound's way out, with the
   * share the Effects Amount leaves out of the chain, and `chain` for what goes on into the sends.
   */
  const leaving = ((): { whole: number; chain: number; mix: number | null; passing: number } => {
    /** The two parts of the way out and of the chain, and what the block at its Dry/Wet makes of each: the louder one is set. */
    const by = (dry: number, wet: number, mix: number, made: { dry: number; wet: number }): { whole: number; chain: number; mix: number } => {
      const level = (dryPart: number, wetPart: number): number => (wetPart > dryPart ? wetPart / made.wet : dryPart / made.dry);
      // With part of the sound going past the effects the Dry/Wet is the way out's, not the chain's, which then has its
      // level by the two together.
      const chain = total.dry > 0 ? Math.hypot(dry, wet) / Math.hypot(made.dry, made.wet) : level(dry, wet);
      return { whole: level(total.dry + past * dry, past * wet), chain, mix };
    };
    const over = (dry: number, wet: number): number => (total.dry + past * dry > 0 ? (past * wet) / (total.dry + past * dry) : wet / dry);
    if (onInsertion) {
      const echo = onInsertion.wet * onInsertion.echo;
      const ratio = over(onInsertion.dry, echo);
      const mix = shared ? Math.min(127, Math.round(127 * Math.sqrt(ratio))) : shifting ? fs1rPitchMixFor(ratio) : fs1rInsertionMixFor(ratio);
      return { ...by(onInsertion.dry, echo, mix, shared ? { dry: 1, wet: Math.max(1e-6, (mix / 127) ** 2) } : shifting ? fs1rPitchMix(mix) : fs1rInsertionMix(mix)), passing: onInsertion.dry };
    }
    if (movingInsertion) {
      const { dry, wet } = movingInsertion;
      const mix = fs1rModulationMixFor(over(dry, wet));
      return { ...by(dry, wet, mix, fs1rModulationMix(mix)), passing: Math.hypot(dry, wet) };
    }
    if (tremoloInsertion) {
      const { whole, chain } = tremoloInsertion.block(total.dry, past);
      return { whole, chain, mix: null, passing: 1 };
    }
    return { whole: total.dry + past, chain: 1, mix: null, passing: 1 };
  })();
  const { chain } = leaving;

  // What the variation's block makes at send 127 and return 64: an echo at the sound's level, the Chorus's tap over it.
  const variationTap = swung ? swung.wet : movingVariation ? movingVariation.variationWet : onVariation?.chorus ? (flanged?.wet ?? CHORUS_TAP) : 1;
  const variationWet = movingVariation ? movingVariation.wet : onVariation ? onVariation.wet * onVariation.echo : 0;
  const intoVariation = (total.wet * variationWet) / variationTap;
  const wet = swung ? 0 : intoVariation * reverbDry * chain;
  // A diffused echo's second taps are as loud as its first. In the block behind, each is both sides' at half the level.
  const inReverb = hall ? 10 ** (hall.db / 20) * reverb!.wet : onReverb ? onReverb.wet * onReverb.echo : swung ? 1 : later?.after ? Math.SQRT2 : 0;
  const tail = swung ? 0 : later ? (later.after ? 0 : wet) : inReverb * total.wet * variationDry * chain;
  // FM8's delays come after its reverb, so they repeat that too: here the variation's block goes on into the reverb.
  const tailOfWet = inReverb * intoVariation * chain;
  const scale = Math.min(1, wet > 0 ? MOST_WET / wet : 1, Math.hypot(tail, tailOfWet) > 0 ? MOST_WET / Math.hypot(tail, tailOfWet) : 1, leaving.whole > 1 ? 1 / leaving.whole : 1);
  if (scale < 1 && (db(scale) < -1 || !(movingInsertion ?? movingVariation ?? tremoloInsertion))) {
    notes.push({ item: "effects", outcome: "approximated", weight: db(scale) < -3 ? "major" : "minor", text: `the wet part is louder than the FS1R's returns make it: the whole is ${(-db(scale)).toFixed(1)} dB down to keep the balance`, db: -db(scale) });
  }
  section.dryLevel = Math.round(127 * Math.min(1, leaving.whole * scale));

  const count = (seconds: number): number => Math.min(DELAY_LR_MAX_COUNT, Math.max(1, Math.round(seconds * 10000)));
  const feedback = (gain: number): number => Math.min(127, Math.max(1, 64 + Math.round((64 * gain) / DELAY_LR_FEEDBACK_AT_127)));
  const delaySlots = (delay: DelayChoice): Record<number, number> => {
    if (Math.max(delay.left, delay.right) * 10000 > DELAY_LR_MAX_COUNT) {
      delay.notes.push({ item: delay.effect, outcome: "approximated", weight: "major", text: `an echo at ${(1000 * Math.max(delay.left, delay.right)).toFixed(0)} ms is past Delay L,R's 1365 ms, where it is set` });
    }
    const left = count(delay.left);
    const right = count(delay.right);
    const damp = delay.cuts?.damp ?? 10;
    // Both feedback delays are on the one line the two sides are taken from.
    const [loopOne, loopTwo] = delay.loops ? [count(delay.loops[0]), count(delay.loops[1])] : [left, delay.effect === "Chorus/Delay" ? left : right];
    // Slots 13 to 16 are the block's EQ behind its loop.
    const shelves = shelfSlots(delay.cuts, 13);
    if (delay.second) {
      // Each side's loop is its own first tap: the right's gain a pass is what the left's is over the right's time.
      const over = Math.sign(delay.feedback) * Math.abs(delay.feedback) ** (right / left);
      return { 1: left, 2: feedback(delay.feedback), 3: right, 4: feedback(over), 5: damp, 6: count(delay.second.left), 7: count(delay.second.right), 8: 127, ...shelves };
    }
    return { 1: left, 2: right, 3: loopOne, 4: loopTwo, 5: feedback(delay.feedback), 6: damp, ...shelves };
  };
  const delayText = (delay: DelayChoice, level: number): string =>
    `${(count(delay.left) / 10).toFixed(1)} and ${(count(delay.right) / 10).toFixed(1)} ms${delay.second ? `, then ${(count(delay.second.left) / 10).toFixed(1)} and ${(count(delay.second.right) / 10).toFixed(1)}` : ""}, feedback ${delay.feedback.toFixed(2)} a pass, the echo ${levelText(level)}`;

  /** Pitch Change's two voices as the left and the right echo, at one time: the mean of FM8's two. */
  const pitchSlots = (delay: DelayChoice): { slots: Record<number, number>; text: string } => {
    const seconds = (delay.left + delay.right) / 2;
    const step = Math.max(0, Math.min(PITCH_LAST_STEP, Math.round((seconds - PITCH_LATE_SECONDS - 0.0001) / PITCH_STEP_SECONDS)));
    const { pitch, fine, cents } = fs1rPitchFor(delay.shift!.cents);
    const plays = PITCH_LATE_SECONDS + 0.0001 + step * PITCH_STEP_SECONDS;
    if (Math.abs(delay.left - delay.right) > 0.01) {
      delay.notes.push({ item: delay.effect, outcome: "approximated", weight: "minor", text: `its echoes at ${(1000 * delay.left).toFixed(0)} ms on the left and ${(1000 * delay.right).toFixed(0)} on the right are both at ${(1000 * plays).toFixed(0)}: Pitch Change has one time` });
    }
    if (Math.abs(cents - delay.shift!.cents) > 5) delay.notes.push({ item: delay.effect, outcome: "approximated", weight: "minor", text: `its echoes are shifted ${cents.toFixed(0)} cents where FM8's are ${delay.shift!.cents.toFixed(0)}` });
    return {
      slots: { 1: pitch, 2: step, 3: fine, 4: fine, 5: feedback(delay.feedback), 11: 1, 12: 127, 13: 127, 14: 127 },
      text: `${(1000 * plays).toFixed(1)} ms on both sides, shifted ${cents.toFixed(1)} cents, feedback ${delay.feedback.toFixed(2)} a pass, the echo `,
    };
  };

  const delayBlock = (block: "variation" | "reverb", delay: DelayChoice, level: number): void => {
    const echo = delay.second !== undefined;
    blocks.push({ block, type: block === "variation" ? (echo ? VARIATION_ECHO : VARIATION_DELAY_LR) : echo ? REVERB_ECHO : REVERB_DELAY_LR, slots: delaySlots(delay) });
    places.push({ effect: delay.effect, place: `${block}: ${echo ? "Echo" : "Delay L,R"}`, text: delayText(delay, level) });
  };
  const movingBlock = (block: "variation" | "insertion", moving: Fm8MovingPlan, slots: Record<number, number>, level: string): void => {
    const made = moving.block(block);
    blocks.push({ block, type: made.type, slots: { ...made.slots, ...slots } });
    places.push({ effect: moving.effect, place: `${block}: ${made.name}`, text: `${made.text}, ${level}` });
    notes.push(...made.notes);
  };
  if (movingVariation) movingBlock("variation", movingVariation, {}, `its moving part ${levelText(wet * variationTap)}`);
  else if (flanged) {
    blocks.push({ block: "variation", type: flanged.type, slots: { ...flanged.slots, ...shelfSlots(onVariation!.cuts, 6) } });
    places.push({ effect: onVariation!.effect, place: "variation: Flanger", text: `${(1000 * flanged.middle).toFixed(1)} ms swung by ${(1000 * flanged.swing).toFixed(2)} ms at ${flanged.hz.toFixed(2)} Hz, feedback ${onVariation!.feedback.toFixed(2)} a pass, the chorus ${levelText(wet * variationTap)}` });
  } else if (onVariation?.chorus) {
    const { slots, text } = chorusSlots(onVariation);
    blocks.push({ block: "variation", type: VARIATION_CHORUS, slots });
    places.push({ effect: onVariation.effect, place: "variation: Chorus", text: `${text}, the chorus ${levelText(wet * variationTap)}` });
  } else if (onVariation && swung) {
    blocks.push({ block: "variation", type: swung.type, slots: swung.slots });
    // The swing's middle is part of the way to the echoes.
    const sooner = <T extends { left: number; right: number }>(taps: T): T => ({ ...taps, left: Math.max(0.0001, taps.left - swung.middle), right: Math.max(0.0001, taps.right - swung.middle) });
    delayBlock("reverb", { ...sooner(onVariation), ...(onVariation.second ? { second: sooner(onVariation.second) } : {}) }, tailOfWet);
    places.at(-1)!.text += `, swung before it by ${(1000 * swung.swing).toFixed(2)} ms at ${swung.hz.toFixed(2)} Hz on the variation's Flanger`;
  } else if (onVariation) {
    delayBlock("variation", onVariation, wet);
    if (later) places.at(-1)!.text += `, with each side's second tap, ${later.after ? "after another" : "at"} ${(count(later.left) / 10).toFixed(1)} and ${(count(later.right) / 10).toFixed(1)} ms, on the Reverb's block`;
  }
  if (onVariation || movingVariation) {
    // The variation's way into the reverb is after its send: where the reverb needs more of it than the outputs do,
    // the send goes up for that and the return comes down.
    const needed = tailOfWet * scale;
    const { send, back } = needed > MOST_WET * wet * scale ? sendUnderReturn(wet * scale, needed) : sendAndReturn(wet * scale);
    section.variationSend = send;
    section.variationReturn = back;
    notes.push(...(onVariation?.notes ?? []));
  }
  if (onInsertion && leaving.mix !== null) {
    const moved = shifting ? pitchSlots(shifting) : null;
    const slots = moved?.slots ?? delaySlots(onInsertion);
    if (moved) blocks.push({ block: "insertion", type: INSERTION_PITCH_CHANGE, slots: { ...slots, 10: leaving.mix } });
    else if (!shared) blocks.push({ block: "insertion", type: INSERTION_DELAY_LR, slots: { ...slots, 10: leaving.mix } });
    // Overdrive+Delay and Distortion+Delay: the two times, one feedback delay, its level and the echo's.
    else blocks.push({ block: "insertion", type: drives!.block!.type, slots: { 1: slots[1]!, 2: slots[2]!, 3: slots[3]!, 4: slots[5]!, 5: leaving.mix, ...drives!.block!.slots } });
    const echo = onInsertion.wet * onInsertion.echo;
    const after = onVariation?.effect ?? movingVariation?.effect;
    places.push({ effect: onInsertion.effect, place: `insertion: ${shared ? drives!.block!.name : moved ? "Pitch Change" : "Delay L,R"}`, text: `${moved ? moved.text + levelText(past * echo) : delayText(onInsertion, past * echo)}${after ? `, ahead of ${after}` : ""}` });
    notes.push(...onInsertion.notes);
    const dry = total.dry + past * onInsertion.dry;
    const echoOverDry = dry > 0 ? (past * echo) / dry : echo / onInsertion.dry;
    if (shared && echoOverDry > 1.1) {
      notes.push({ item: onInsertion.effect, outcome: "approximated", weight: echoOverDry > 2 ? "major" : "minor", text: `its echo is ${db(echoOverDry).toFixed(1)} dB over the dry sound in FM8, and at the dry sound's level at most beside a drive on the FS1R's insertion`, db: db(echoOverDry) });
    }
  }
  if (movingInsertion && leaving.mix !== null) movingBlock("insertion", movingInsertion, { 10: leaving.mix }, `Dry/Wet ${leaving.mix}`);
  if (tremoloInsertion) {
    const made = tremoloInsertion.block(total.dry, past);
    blocks.push({ block: "insertion", type: made.type, slots: made.slots });
    places.push({ effect: tremoloInsertion.effect, place: `insertion: ${made.name}`, text: made.text });
    notes.push(...made.notes);
  }
  if (drives) {
    if (drives.block && !shared) blocks.push({ block: "insertion", type: drives.block.type, slots: drives.block.slots });
    for (const effect of drives.effects) places.push({ effect, place: drives.block ? `insertion: ${drives.block.name}` : "EQ", text: drives.text });
    if (drives.off) notes.push({ item: drives.effects.join(" and "), outcome: "approximated", weight: drives.off.much ? "major" : "minor", text: drives.off.text });
  }

  if (tail > 0 || tailOfWet > 0) {
    // Two ways in, the part's send and the variation's, and one return behind both.
    const fromPart = tail * scale;
    const fromVariation = section.variationSend > 0 ? (tailOfWet * scale) / (section.variationSend / 127) : 0;
    const back = Math.min(MOST_WET, Math.max(1, fromPart, fromVariation / MOST_WET));
    section.reverbReturn = Math.round(64 * back);
    section.reverbSend = Math.min(127, Math.round((127 * fromPart) / back));
    section.variationToReverb = Math.min(127, Math.round((64 * fromVariation) / back));
  }
  if (later) blocks.push({ block: "reverb", type: REVERB_DELAY_LR, slots: delaySlots(later) });
  if (onReverb) {
    delayBlock("reverb", onReverb, Math.hypot(tail, tailOfWet));
    notes.push(...onReverb.notes);
  }
  if (hall) {
    blocks.push({ block: "reverb", type: REVERB_HALL1, slots: { 1: hall.time, 3: 0, 4: 0, 5: hall.lowPass, 13: hall.balance, 14: hall.damp } });
    places.push({ effect: "Reverb", place: "reverb: Hall1", text: `${fm8ReverbSeconds(g.reverbRoomsize).toFixed(2)} s as Rev Time ${hall.time} (${fs1rReverbSeconds(hall.time).toFixed(1)} s), High Damp ${hall.damp}, low pass ${hall.lowPass}, ${db(Math.hypot(tail, tailOfWet)).toFixed(1)} dB of send` });
    const dark = g.reverbTreble < DARK_TREBLE;
    notes.push({
      item: "Reverb",
      outcome: "approximated",
      weight: dark ? "major" : "minor",
      text: dark
        ? `Treble ${g.reverbTreble.toFixed(2)} lets little through over ${fm8ReverbTrebleHz(g.reverbTreble).toFixed(0)} Hz, and Hall1's low pass falls 6 dB an octave from 1 kHz at the lowest: it is brighter`
        : "Hall1 is fitted to FM8's by octaves and time, about 3 dB rms off",
    });
  } else if (reverbOn) {
    places.push({ effect: "Reverb", place: "dropped", text: "its Dry/Wet is 0" });
  }
  const tone = fm8Tone(g);
  const colours = [...(drives?.coloured ? drives.effects : []), ...(tone?.effects ?? [])];
  if (colours.length > 0 && total.wet > 0) {
    // Of the dry sound, the share the Effects Amount leaves out of the chain has none of the curve. The echoes and the
    // tail all have it, and are apart from the dry sound in time: their power goes on top.
    const through = past * leaving.passing;
    const wetPower = (wet * variationTap) ** 2 + (hall ? HALL1_GAIN ** 2 : 1) * (tail ** 2 + tailOfWet ** 2) + (onInsertion ? past * onInsertion.wet * onInsertion.echo : 0) ** 2;
    const curve = (hz: number): number => {
      const one = { re: 1, im: 0 };
      const { re, im } = times(drives ? drives.colour(hz) : one, tone ? tone.at(hz) : one);
      return 10 * Math.log10(Math.max(1e-12, (total.dry + through * re) ** 2 + (through * im) ** 2 + wetPower * (re * re + im * im)));
    };
    // The insertion's own bands take part where its block leaves them flat, and its 3-Band EQ where it has no block.
    const block = blocks.find((one) => one.block === "insertion");
    const type = block?.type ?? INSERTION_EQ;
    const driven = type === INSERTION_DISTORTION || type === INSERTION_OVERDRIVE;
    let spare: readonly InsertionBand[] = driven && block?.slots[10] !== 127 ? [] : (INSERTION_BANDS[type] ?? []).filter((band) => (block?.slots[band.slots.gain] ?? 64) === 64);
    const open = driven && block?.slots[10] === 127 && block.slots[4] === LOW_PASS_OPEN;
    let fit = fitFs1rEq(curve, spare, open);
    // With no block there, a Distortion at Drive 0 is a low pass and two bands: a cabinet asks for that.
    const passed = block ? null : fitFs1rEq((hz) => curve(hz) - stillDistortionDb(hz), AFTER_THE_DRIVE, true);
    const asLowPass = passed !== null && passed.lowPass !== LOW_PASS_OPEN && passed.rmsDb < fit.rmsDb - WORTH_STILL_DB;
    if (asLowPass) {
      const { at } = passed;
      fit = { ...passed, at: (hz) => at(hz) + stillDistortionDb(hz) };
      spare = AFTER_THE_DRIVE;
    }
    const { low, mid, high } = fit.eq;
    const names = colours.join(" and ");
    if ([low, mid, high].some((band) => band.gain !== 64)) section.eq = fit.eq;
    section.volumeDownDb = Math.max(0, meanGainDb(fit.at));
    const bandsText = (set: readonly Fs1rEqBand[]): string => set.filter((band) => band.gain !== 64).map((band) => `${band.gain > 64 ? "+" : ""}${band.gain - 64} dB at ${fs1rEqHz(band.freq).toFixed(0)} Hz`).join(", ");
    let bands = bandsText([low, mid, high]) || "flat";
    const more = spare.filter(({ place }) => fit.insertion[place]);
    if (more.length > 0 || fit.lowPass !== LOW_PASS_OPEN) {
      const slots = block?.slots ?? (asLowPass ? STILL_DISTORTION : { 1: 64, 3: 64, 5: 64 });
      for (const { place, slots: at } of more) {
        const band = fit.insertion[place]!;
        Object.assign(slots, { [at.freq]: band.freq, [at.gain]: band.gain, ...(at.q === undefined ? {} : { [at.q]: band.q }) });
      }
      if (fit.lowPass !== LOW_PASS_OPEN) slots[4] = fit.lowPass;
      if (!block) blocks.push({ block: "insertion", type: asLowPass ? INSERTION_DISTORTION : INSERTION_EQ, slots });
      if (fit.lowPass !== LOW_PASS_OPEN) bands += `; the insertion's low pass at ${fs1rEqHz(fit.lowPass).toFixed(0)} Hz`;
      if (more.length > 0) bands += `; on the insertion's own EQ ${bandsText(more.map(({ place, under }) => ({ ...fit.insertion[place]!, freq: fit.insertion[place]!.freq - under })))}`;
    }
    const made = `${colours.length > 1 ? `${names} as one curve: ` : ""}${bands}; ${fit.rmsDb.toFixed(1)} dB rms off`;
    // A gentle drive has its place already, and this is where it went.
    if (drives?.coloured && !drives.block) for (const place of places) if (drives.effects.some((effect) => effect === place.effect)) place.text += `: ${made}`;
    for (const effect of tone?.effects ?? []) places.push({ effect, place: "EQ", text: made });
    if (fit.rmsDb > FLAT_DB) {
      notes.push({
        item: names,
        outcome: "approximated",
        weight: fit.rmsDb > EQ_FAR_DB ? "major" : "minor",
        text: `the FS1R's ${more.length > 0 || fit.lowPass !== LOW_PASS_OPEN ? "EQ and its insertion's" : "three bands"} are ${fit.rmsDb.toFixed(1)} dB rms off the curve, at most ${Math.abs(fit.worst.db).toFixed(1)} dB at ${fit.worst.hz.toFixed(0)} Hz`,
        db: fit.rmsDb,
      });
    }
    if (g.talkWahOn !== 0 && g.talkWahModWheel !== 0) notes.push({ item: "Talk Wah", outcome: "dropped", weight: "major", text: "the wheel moves its Mouth in FM8; here it stays as it is with the wheel down" });
    if (g.cabinetOn !== 0 && g.cabinetAir > 0.1) notes.push({ item: "Cabinet", outcome: "dropped", weight: "minor", text: `Air ${g.cabinetAir.toFixed(2)}, which sets the two sides apart, is not carried` });
  }
  if (blocks.some((block) => block.block === "insertion")) {
    section.insertion = { dryLevel: section.dryLevel, reverbSend: section.reverbSend, variationSend: section.variationSend };
  }
  return section;
}

/** The variation's Flanger for a chorus-like Chorus/Delay, or null where the swing is past it and the Chorus has it. */
function flangedChorus(choice: DelayChoice): ReturnType<typeof fs1rFlangerChorus> {
  const { left, right, synced } = choice.chorus!;
  const flanged = fs1rFlangerChorus((choice.left + choice.right) / 2, (left.seconds + right.seconds) / 2, Math.sqrt(left.hz * right.hz), choice.feedback, synced);
  if (!synced || !flanged) {
    choice.notes.push({
      item: choice.effect,
      outcome: "approximated",
      weight: "minor",
      text: !flanged
        ? `the FS1R's Chorus moves the two sides against each other, where FM8 moves them ${synced ? "as one" : "half a semitone apart"}`
        : "FM8's two sides move half a semitone apart, each with more than one moving tap; here one tap a side moves, the two a set share of a turn apart",
    });
  }
  return flanged;
}

/** The Chorus's slots for a chorus-like Chorus/Delay: its middle, the swing's peak and rate, and the feedback. */
function chorusSlots(choice: DelayChoice): { slots: Record<number, number>; text: string } {
  const swing = choice.chorus!;
  // One swing for both sides: their mean; FM8's two sides differ by a semitone in rate at most.
  const seconds = (swing.left.seconds + swing.right.seconds) / 2;
  const hz = Math.sqrt(swing.left.hz * swing.right.hz);
  const rate = fs1rChorusRateStep(hz);
  const depth = Math.min(127, Math.max(0, Math.round(seconds / CHORUS_DEPTH_STEP)));
  if (seconds > 127 * CHORUS_DEPTH_STEP) {
    choice.notes.push({ item: choice.effect, outcome: "approximated", weight: "major", text: `a swing of ${(1000 * seconds).toFixed(1)} ms is past the Chorus's ${(127 * CHORUS_DEPTH_STEP * 1000).toFixed(1)} ms, where it is set` });
  }
  // The Chorus swings from its Delay Offset up: the offset is FM8's middle less the swing.
  const middle = (choice.left + choice.right) / 2;
  const from = Math.max(0, middle - depth * CHORUS_DEPTH_STEP);
  let offset = 0;
  for (let step = 1; step < CHORUS_OFFSETS.length; step++) if (Math.abs(CHORUS_OFFSETS[step]! - from) < Math.abs(CHORUS_OFFSETS[offset]! - from)) offset = step;
  const made = CHORUS_OFFSETS[offset]! + depth * CHORUS_DEPTH_STEP;
  if (Math.abs(made - middle) > 0.001) {
    choice.notes.push({ item: choice.effect, outcome: "approximated", weight: "minor", text: `the chorus's middle is at ${(1000 * made).toFixed(1)} ms for FM8's ${(1000 * middle).toFixed(1)} ms: the Delay Offset steps by 1.1 to 1.6 ms over 10 ms` });
  }
  const most = CHORUS_FEEDBACK_AT_127 * (63 / 64);
  if (Math.abs(choice.feedback) > most) {
    choice.notes.push({ item: choice.effect, outcome: "approximated", weight: Math.abs(choice.feedback) > 0.9 ? "major" : "minor", text: `feedback ${choice.feedback.toFixed(2)} a pass is past the Chorus's ${most.toFixed(2)}, where it is set` });
  }
  const feedback = Math.min(127, Math.max(1, 64 + Math.round((64 * choice.feedback) / CHORUS_FEEDBACK_AT_127)));
  return {
    slots: { 1: rate, 2: depth, 3: feedback, 4: offset, ...shelfSlots(choice.cuts, 6) },
    text: `${(1000 * made).toFixed(1)} ms swung by ${(1000 * depth * CHORUS_DEPTH_STEP).toFixed(2)} ms at ${FS1R_LFO_HZ[rate]!.toFixed(2)} Hz, feedback ${choice.feedback.toFixed(2)} a pass`,
  };
}
