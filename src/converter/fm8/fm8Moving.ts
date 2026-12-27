// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's effects that move the sound, Phaser, Flanger and Tremolo, and the FS1R's blocks for them, each as
 * measured on both through the host and on the effect section alone.
 *
 * The Phaser and the Flanger are the sound itself and a wet part of it, the wet part in a loop: `dry x + wet q x /
 * (1 - k q)`, where q is a chain of first-order all-passes or a short delay, and an LFO's triangle moves it. The FS1R's
 * are the same with the wet part at one level, so a plan here is the two levels and the block that makes q and k. The
 * block sits on the insertion, whose Dry/Wet mixes the two, or on the variation, where only the wet part comes back.
 *
 * The Tremolo is a gate with a slope either way, and the FS1R's a sine: the sine is set to the gate's first harmonic.
 */

import { FS1R_LFO_HZ, FS1R_DELAY_OFFSET_MS, nearestIndex } from "../fs1r/fx/tables";

import { between } from "./fm8Effects";
import type { Fm8Preset } from "./model";

type Globals = Fm8Preset["globals"];
export type Fm8PhaserSettings = Pick<Globals, "phaserModulationRate" | "phaserColor" | "phaserRotate" | "phaserSweepMinimum" | "phaserSweepMaximum" | "phaserTempoSync" | "phaserDryWet" | "phaserInvert" | "phaserNotches">;
export type Fm8FlangerSettings = Pick<Globals, "flangerModulationRate" | "flangerStatic" | "flangerModulationDepth" | "flangerColor" | "flangerRotate" | "flangerTempoSync" | "flangerInvert" | "flangerDryWet">;
export type Fm8TremoloSettings = Pick<Globals, "tremoloRate" | "tremoloIntensity" | "tremoloTempoSync" | "tremoloStereoPanning" | "tremoloPulseWidth" | "tremoloAttack" | "tremoloDecay">;

const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));
const byLog = (xs: readonly number[], ys: readonly number[], x: number): number => Math.exp(between(xs, ys.map(Math.log), x));

/** A note's length in quarters, plain, dotted or a triplet, whose rate at `bpm` is nearest `hz`: that rate. */
function nearestNoteHz(hz: number, bpm: number): number {
  let best = hz;
  let off = Infinity;
  for (let power = -6; power <= 8; power++) {
    for (const kind of [1, 1.5, 2 / 3]) {
      const one = bpm / 60 / (2 ** power * kind);
      if (Math.abs(Math.log(one / hz)) < off) [best, off] = [one, Math.abs(Math.log(one / hz))];
    }
  }
  return best;
}

// ------------------------------------------------------------------------------------------------- FM8's Phaser

/** The lowest and the highest corner its all-passes go to, in hertz: Sweep Minimum and Maximum each have their own range. */
export function fm8PhaserSweep(g: Pick<Fm8PhaserSettings, "phaserSweepMinimum" | "phaserSweepMaximum" | "phaserColor">): { low: number; high: number } {
  // Color 0 has its corners 1.7 octaves up.
  const up = Math.round(g.phaserColor) === 0 ? 3.22 : 1;
  const most = 20000;
  return { low: Math.min(most, up * 21.6 * 22.6 ** clamp(g.phaserSweepMinimum, 0, 1)), high: Math.min(most, up * 628 * 25 ** clamp(g.phaserSweepMaximum, 0, 1)) };
}

/** The Phaser's sweeps a second, by Modulation Rate 0..1; synced, the note nearest that. */
export function fm8PhaserHz(rate: number, synced: boolean, bpm: number): number {
  const hz = 0.01 * 2000 ** clamp(rate, 0, 1);
  return synced ? nearestNoteHz(hz, bpm) : hz;
}

/** By Color 0..4: the dry and the wet part at Dry/Wet 0.5, and the loop's gain, whose lows a high pass near 200 Hz takes out. */
const PHASER_COLORS: readonly { dry: number; wet: number; loop: number }[] = [
  { dry: 0.502, wet: 0.741, loop: -0.017 },
  { dry: 0.427, wet: 0.751, loop: 0.155 },
  { dry: 0.314, wet: 0.732, loop: 0.4 },
  { dry: 0.177, wet: 0.649, loop: 0.75 },
  { dry: 0.11, wet: 0.492, loop: 0.86 },
];

/** The Phaser's dry and wet part, and its loop's gain; Invert turns the loop over and leaves the wet part. */
export function fm8PhaserLevels(g: Pick<Fm8PhaserSettings, "phaserColor" | "phaserDryWet" | "phaserInvert">): { dry: number; wet: number; loop: number } {
  const color = PHASER_COLORS[clamp(Math.round(g.phaserColor), 0, 4)]!;
  const mix = clamp(g.phaserDryWet, 0, 1);
  // The dry part goes straight from the whole at 0 to its middle and on to nothing; the wet part rises less past the middle.
  const dry = mix <= 0.5 ? 1 - 2 * mix * (1 - color.dry) : 2 * (1 - mix) * color.dry;
  const wet = color.wet * (mix <= 0.5 ? 2 * mix : 1 + 1.478 * (mix - 0.5));
  return { dry, wet, loop: g.phaserInvert !== 0 ? -color.loop : color.loop };
}

// ------------------------------------------------------------------------------------------------ FM8's Flanger

const FLANGER_FREE_AT = [0, 0.2, 0.4, 0.6, 0.8, 1];
/** Past 0.8 not read: the last stretch's slope goes on. */
const FLANGER_FREE_HZ = [0.0285, 0.0684, 0.2179, 1.062, 5, 23.5];
const FLANGER_SYNC_AT = [0, 0.09, 0.2, 0.31, 0.34, 0.4, 0.5, 0.6, 0.65, 0.72, 0.78, 0.8];
/** At 120 bpm. */
const FLANGER_SYNC_HZ = [1 / 32, 1 / 24, 1 / 16, 1 / 8, 1 / 6, 1 / 4, 1 / 2, 1, 2, 4, 8, 32 / 3];

/** The Flanger's sweeps a second, by Modulation Rate 0..1. */
export function fm8FlangerHz(rate: number, synced: boolean, bpm: number): number {
  return synced ? nearestNoteHz((byLog(FLANGER_SYNC_AT, FLANGER_SYNC_HZ, rate) * bpm) / 120, bpm) : byLog(FLANGER_FREE_AT, FLANGER_FREE_HZ, rate);
}

/** What rounds the Flanger's triangle off, as one pole's time constant in seconds: read from 1 to 11 Hz. */
const FLANGER_SMOOTH = 0.028;

/**
 * The shortest and the longest delay the Flanger moves between, in seconds, `hz` times a second; Static stands still.
 * The faster it goes the less of its triangle is left about the middle: 0.9 at 1 Hz, 0.5 at 4.5, 0.18 at 11.
 */
export function fm8FlangerSweep(depth: number, still: boolean, hz = 0): { short: number; long: number } {
  const d = clamp(depth, 0, 1);
  if (still) return { short: (0.464 + 7.27 * d) / 1000, long: (0.464 + 7.27 * d) / 1000 };
  const [short, long] = [0.24 / 1000, (3.34 + 6.12 * d) / 1000];
  if (!(hz > 0)) return { short, long };
  const quarter = 1 / (4 * FLANGER_SMOOTH * hz);
  const half = ((long - short) / 2) * (1 - Math.tanh(quarter) / quarter);
  return { short: (short + long) / 2 - half, long: (short + long) / 2 + half };
}

const FLANGER_COLOR_AT = [0, 0.25, 0.5, 0.75, 1];
/** By Color, at Dry/Wet 0.5. */
const FLANGER_DRY = [0.629, 0.658, 0.685, 0.72, 0.765];
const FLANGER_WET = [0.633, 0.7, 0.759, 0.848, 0.943];
const FLANGER_LOOP = [0, 0.05, 0.109, 0.174, 0.244];

/** The Flanger's dry and wet part, and its loop's gain; Invert turns the wet part and the loop both over. */
export function fm8FlangerLevels(g: Pick<Fm8FlangerSettings, "flangerColor" | "flangerDryWet" | "flangerInvert">): { dry: number; wet: number; loop: number } {
  const mix = clamp(g.flangerDryWet, 0, 1);
  const sign = g.flangerInvert !== 0 ? -1 : 1;
  const at = (values: readonly number[]): number => between(FLANGER_COLOR_AT, values, clamp(g.flangerColor, 0, 1));
  return { dry: 2 * (1 - mix) * at(FLANGER_DRY), wet: 2 * mix * sign * at(FLANGER_WET), loop: sign * at(FLANGER_LOOP) };
}

// ------------------------------------------------------------------------------------------------ FM8's Tremolo

/** A synced Tremolo's cycle in quarters, by its Rate in steps of 1/40. */
const TREMOLO_QUARTERS = [8, 6, 16 / 3, 4, 3, 8 / 3, 2, 1.5, 4 / 3, 1, 0.75, 2 / 3, 0.5, 0.375, 1 / 3, 0.25, 3 / 16, 1 / 6, 1 / 8, 3 / 32, 1 / 12, 1 / 16];
const TREMOLO_STEP = [0, 0, 1, 2, 2, 3, 3, 4, 4, 5, 6, 6, 6, 7, 7, 8, 9, 9, 9, 10, 11, 11, 12, 12, 12, 13, 14, 15, 15, 15, 16, 16, 17, 18, 18, 18, 19, 20, 20, 21, 21];

/** The Tremolo's cycles a second, by Rate 0..1. */
export function fm8TremoloHz(rate: number, synced: boolean, bpm: number): number {
  const at = clamp(rate, 0, 1);
  if (!synced) return 0.2543 * (32.7032 / 0.2543) ** at;
  return bpm / 60 / TREMOLO_QUARTERS[TREMOLO_STEP[Math.round(40 * at)]!]!;
}

const SLOPE_AT = [0, 0.25, 0.5, 1];
/** Attack's and Decay's time constant, in cycles. */
const SLOPE_CYCLES = [0.008, 0.03, 0.078, 1.2];

/**
 * The Tremolo's level over one cycle, 0..1 from where the gate opens: open for a part of it that Pulse Width sets, the
 * level going to 1 by Attack's time constant and down to 1 - Intensity by Decay's.
 */
export function fm8TremoloCourse(g: Pick<Fm8TremoloSettings, "tremoloIntensity" | "tremoloPulseWidth" | "tremoloAttack" | "tremoloDecay">, points = 256): number[] {
  const open = 0.115 + 0.775 * clamp(g.tremoloPulseWidth, 0, 1);
  const up = byLog(SLOPE_AT, SLOPE_CYCLES, clamp(g.tremoloAttack, 0, 1));
  const down = byLog(SLOPE_AT, SLOPE_CYCLES, clamp(g.tremoloDecay, 0, 1));
  const [rise, fall] = [Math.exp(-open / up), Math.exp(-(1 - open) / down)];
  // Where the cycle meets itself.
  const from = (fall * (1 - rise)) / (1 - rise * fall);
  const top = 1 + (from - 1) * rise;
  const intensity = clamp(g.tremoloIntensity, 0, 1);
  return Array.from({ length: points }, (_, i) => {
    const t = (i + 0.5) / points;
    return 1 - intensity + intensity * (t < open ? 1 + (from - 1) * Math.exp(-t / up) : top * Math.exp(-(t - open) / down));
  });
}

/** A course's mean and the size of its first harmonic. */
export function swingOf(course: readonly number[]): { mean: number; first: number } {
  let [mean, re, im] = [0, 0, 0];
  course.forEach((level, i) => {
    const at = (2 * Math.PI * (i + 0.5)) / course.length;
    mean += level;
    re += level * Math.cos(at);
    im += level * Math.sin(at);
  });
  return { mean: mean / course.length, first: (2 * Math.hypot(re, im)) / course.length };
}

// ------------------------------------------------------------------------------------------------ the FS1R's blocks

/** The FS1R's types (`INS` and `VAR`): these three have one number on both. */
const FLANGER = 3;
const PHASER1 = 5;
const PHASER2 = 6;
const INSERTION_TREMOLO = 11;
const FLAT = 64;
/** LFO Phase Difference: 64 has the two sides together, 60 a half cycle either way. */
const SIDES_TOGETHER = 64;
const HALF_CYCLE = 60;
/** FB Level on both: the loop's gain is (value - 64) times this. */
const LOOP_A_STEP = 500 / 32768;
/** The wet part of the variation's Phaser and Flanger at send 127 and return 64. */
const VARIATION_WET = 1.01;
/** The Flanger's sweep a step of LFO Depth, in seconds, from its Delay Offset up. */
const FLANGER_DEPTH_STEP = 0.0000839;
/**
 * The low shelf of an inverted Flanger, which takes the lowest notes away in FM8: 12 dB down, at the EQ Low Freq that
 * is best for a longest delay of 4.19 ms, and lower by so many steps an octave of a longer one.
 */
const INVERTED_SHELF = { db: -12, step: 13, long: 0.00419, stepsAnOctave: 13.8 };
/** The Flanger's Delay Offset, 0..127, in seconds: tenths of a millisecond up to 10, then coarser. */
const FLANGER_OFFSETS: readonly number[] = FS1R_DELAY_OFFSET_MS.map((ms) => ms / 1000);
/** The Tremolo's gain at the top of its sine. */
const TREMOLO_TOP = 1.41;

const lfoStep = (hz: number): number => nearestIndex(FS1R_LFO_HZ, hz, 1);
const feedbackStep = (loop: number): number => clamp(64 + Math.round(loop / LOOP_A_STEP), 1, 127);

/** The Phaser's corner in hertz where its Phase Shift Offset and its LFO have brought it, 0..1; and that place for a corner. */
export function fs1rPhaserHz(place: number): number {
  const a = clamp(place, 0, 1) ** 4;
  return (48000 / Math.PI) * Math.atan(a / (2 - a));
}
export function fs1rPhaserPlace(hz: number): number {
  const t = Math.tan((Math.PI * clamp(hz, 1, 11900)) / 48000);
  return ((2 * t) / (1 + t)) ** 0.25;
}
/** The place a step of Phase Shift Offset, and what LFO Depth's 127 steps span: from the offset to the top. */
const PHASER_OFFSET_STEP = 258 / 32768;

interface PhaserFit {
  /** The loop's gain, and the wet part over the dry one against FM8's. */
  loop: number;
  balance: number;
  /** What the loop does to the power of FM8's wet part, for the level. */
  power: number;
  /** The block's own low shelf: its gain in dB, and EQ Low Freq: 135 Hz at 16, an octave every 6 steps. */
  lowDb: number;
  lowStep: number;
  /** Octaves the ends of the sweep go up by: FM8's is even in octaves and the FS1R's is not. */
  low: number;
  high: number;
}
/**
 * The FS1R's Phaser for FM8's by Color, fitted to what FM8 plays: each harmonic's mean level, swing and tops over the
 * sweep, for Colors 2 to 4 over four sweeps and three mixes at once. FM8's loop loses its lows and turns with
 * frequency, the FS1R's does not, so a loop of FM8's own gain is far off, and less of one over a higher sweep is near.
 */
const PHASER_FIT: readonly PhaserFit[] = [
  { loop: 0, balance: 1, power: 1, lowDb: 0, lowStep: 18, low: 0.1, high: 0.45 },
  { loop: 0.12, balance: 1, power: 1.03, lowDb: -1, lowStep: 18, low: 0.1, high: 0.45 },
  { loop: 0.31, balance: 1, power: 1.25, lowDb: -5, lowStep: 11, low: 2.1, high: 1.5 },
  { loop: 0.58, balance: 1, power: 1.6, lowDb: -9, lowStep: 7, low: 2.7, high: 2.5 },
  { loop: 0.69, balance: 1, power: 2.15, lowDb: -8, lowStep: 12, low: 2.6, high: 2.5 },
];
const PHASER_FIT_INVERTED: readonly PhaserFit[] = [
  PHASER_FIT[0]!,
  { loop: -0.08, balance: 1, power: 1.03, lowDb: 0, lowStep: 18, low: 0.1, high: 0.45 },
  { loop: -0.18, balance: 1, power: 1, lowDb: 2, lowStep: 33, low: 0, high: -1.1 },
  { loop: -0.72, balance: 1.6, power: 1, lowDb: 11, lowStep: 19, low: 2.4, high: 0.8 },
  { loop: -0.87, balance: 0.76, power: 1.65, lowDb: 10, lowStep: 19, low: 2, high: 0.7 },
];
/** How far those are off, in dB rms by octaves, where nothing at all is 4 to 6. */
const PHASER_OFF_DB = [0.5, 0.8, 1.1, 2, 2.3];
/**
 * FM8's single notch is two all-passes and the FS1R has four at least, so two notches: the lower of them on FM8's. For
 * Colors 0 and 1, whose sweep is not up already.
 */
const ONE_NOTCH_LIFT = { low: 1.4, high: 0 };
/** From this Rotate on, 50 being a half cycle, the two sides are nearer to a half cycle apart than together. */
const APART_FROM = 25;
/** Rotate under this is not heard as two sides. */
const TOGETHER_UNTIL = 6;

export interface Fm8MovingNote {
  item: string;
  outcome: "approximated" | "dropped";
  weight: "major" | "minor";
  text: string;
}

export interface MovingBlock {
  type: number;
  name: string;
  slots: Record<number, number>;
  text: string;
  notes: Fm8MovingNote[];
}

/** The Phaser or the Flanger as the FS1R's: the two levels, and the block for each place. */
export interface Fm8MovingPlan {
  effect: "Phaser" | "Flanger";
  /** The dry sound and the block's wet part, against the sound going in. */
  dry: number;
  wet: number;
  /** The wet part of the variation's block at send 127 and return 64. */
  variationWet: number;
  /** How much it does to the sound, 0..1. */
  worth: number;
  /** Whether the two sides are part of a cycle apart, which only the variation's Phaser 2 has right. */
  sidesTurned: boolean;
  block: (at: "insertion" | "variation") => MovingBlock;
}

/** The FS1R's two levels at the fit's balance, as loud with its loop as FM8's are with theirs. */
function levelled(own: { dry: number; wet: number }, fit: PhaserFit): { dry: number; wet: number } {
  const wet = own.wet * fit.balance;
  const gain = Math.sqrt((own.dry ** 2 + own.wet ** 2 * fit.power) / (own.dry ** 2 + wet ** 2 / (1 - fit.loop ** 2)));
  return { dry: own.dry * gain, wet: wet * gain };
}

/** An even balance is where the notches are deepest; all wet, nothing is left but a little vibrato. */
function balanceWorth(dry: number, wet: number): number {
  const [least, most] = [Math.min(Math.abs(dry), Math.abs(wet)), Math.max(Math.abs(dry), Math.abs(wet))];
  return most > 0 ? Math.max(0.15 * (Math.abs(wet) / most), least / most) : 0;
}

/** FM8's Phaser on the FS1R's, or null where its Dry/Wet is 0. */
export function fm8Phaser(g: Fm8PhaserSettings, bpm: number): Fm8MovingPlan | null {
  const levels = fm8PhaserLevels(g);
  if (!(levels.wet > 0)) return null;
  const color = clamp(Math.round(g.phaserColor), 0, 4);
  const fit = (g.phaserInvert !== 0 ? PHASER_FIT_INVERTED : PHASER_FIT)[color]!;
  const notches = Math.max(1, Math.round(g.phaserNotches));
  const lift = notches === 1 && color < 2 ? ONE_NOTCH_LIFT : fit;
  const sweep = fm8PhaserSweep(g);
  const from = fs1rPhaserPlace(sweep.low * 2 ** lift.low);
  const to = Math.max(from, fs1rPhaserPlace(sweep.high * 2 ** lift.high));
  const offset = clamp(Math.round(from / PHASER_OFFSET_STEP), 0, 127);
  const start = offset * PHASER_OFFSET_STEP;
  const depth = clamp(Math.round((127 * (to - start)) / Math.max(1e-6, 1 - start)), 0, 127);
  const hz = fm8PhaserHz(g.phaserModulationRate, g.phaserTempoSync !== 0, bpm);
  const rate = lfoStep(hz);
  const turned = Math.abs(g.phaserRotate);
  const { dry, wet } = levelled(levels, fit);
  return {
    effect: "Phaser",
    dry,
    wet,
    variationWet: VARIATION_WET,
    worth: balanceWorth(levels.dry, levels.wet),
    sidesTurned: turned >= TOGETHER_UNTIL && turned < 50 - TOGETHER_UNTIL,
    block: (at) => {
      const notes: Fm8MovingNote[] = [];
      const note = (weight: "major" | "minor", text: string): void => void notes.push({ item: "Phaser", outcome: "approximated", weight, text });
      // The insertion's Phaser 2 cuts the right side's sweep short anywhere but together or a half cycle apart.
      const apart = at === "variation" ? turned >= TOGETHER_UNTIL : turned >= APART_FROM;
      const stages = clamp(2 * notches, 4, apart ? (at === "insertion" ? 6 : 5) : at === "insertion" ? 12 : 10);
      const phase = SIDES_TOGETHER + (at === "variation" ? Math.round((HALF_CYCLE * clamp(g.phaserRotate, -50, 50)) / 50) : HALF_CYCLE);
      const name = apart ? "Phaser 2" : "Phaser 1";
      if (color >= 2) note(color >= 3 ? "major" : "minor", `Color ${color} feeds back ${levels.loop.toFixed(2)} a pass in FM8 with the lows taken out; the FS1R's loop has no filter, so it is ${fit.loop.toFixed(2)} over a sweep fitted to FM8's sound, about ${PHASER_OFF_DB[color]!.toFixed(1)} dB off in each band's level and swing`);
      if (stages < 2 * notches) note("minor", `${notches} notches are ${stages} stages: Phaser 2, which has the two sides apart, goes no further`);
      if (notches === 1) note("minor", "one notch is 2 stages, and the FS1R's phasers have 4 at least: a second notch comes in over it");
      if (at === "insertion" && turned >= TOGETHER_UNTIL && Math.abs(turned - (apart ? 50 : 0)) >= TOGETHER_UNTIL) note("minor", `Rotate ${g.phaserRotate.toFixed(0)} has the sides ${(turned / 100).toFixed(2)} of a cycle apart; here they are ${apart ? "half a cycle apart" : "together"}`);
      return {
        type: apart ? PHASER2 : PHASER1,
        name,
        slots: { 1: rate, 2: depth, 3: offset, 4: feedbackStep(fit.loop), 6: fit.lowStep, 7: FLAT + fit.lowDb, 9: FLAT, 11: stages, ...(apart ? { 13: phase } : { 12: 0 }) },
        text: `${stages} stages from ${fs1rPhaserHz(start).toFixed(0)} to ${fs1rPhaserHz(start + (depth / 127) * (1 - start)).toFixed(0)} Hz at ${FS1R_LFO_HZ[rate]!.toFixed(2)} Hz, FB Level ${feedbackStep(fit.loop) - 64}`,
        notes,
      };
    },
  };
}

/** FM8's Flanger on the FS1R's, or null where its Dry/Wet is 0, or where it stands still with Invert on. */
export function fm8Flanger(g: Fm8FlangerSettings, bpm: number): Fm8MovingPlan | null {
  const { dry, wet, loop } = fm8FlangerLevels(g);
  if (wet === 0) return null;
  const still = g.flangerStatic !== 0;
  if (still && wet < 0) return null;
  const hz = fm8FlangerHz(g.flangerModulationRate, g.flangerTempoSync !== 0, bpm);
  const sweep = fm8FlangerSweep(g.flangerModulationDepth, still, hz);
  const offset = nearestIndex(FLANGER_OFFSETS, sweep.short);
  const depth = still ? 0 : clamp(Math.round((sweep.long - FLANGER_OFFSETS[offset]!) / FLANGER_DEPTH_STEP), 0, 127);
  const rate = still ? 0 : lfoStep(hz);
  const phase = still ? SIDES_TOGETHER : SIDES_TOGETHER + Math.round((HALF_CYCLE * clamp(g.flangerRotate, -50, 50)) / 50);
  const from = 1000 * FLANGER_OFFSETS[offset]!;
  const notes: Fm8MovingNote[] = [];
  // Taking the moving part away puts the notches where adding it has the peaks: on the move the two are alike with the
  // loop turned over, but for the lowest notes.
  const fs1rLoop = Math.abs(loop);
  const shelf = wet < 0 ? clamp(Math.round(INVERTED_SHELF.step - INVERTED_SHELF.stepsAnOctave * Math.log2(sweep.long / INVERTED_SHELF.long)), 4, 40) : 0;
  if (wet < 0) notes.push({ item: "Flanger", outcome: "approximated", weight: "minor", text: "Invert takes the moving part away from the sound; the FS1R's Flanger only adds it, so its peaks are where FM8 has its notches, which is about 1 dB off in each band's level and swing" });
  return {
    effect: "Flanger",
    dry,
    wet: Math.abs(wet),
    variationWet: VARIATION_WET,
    worth: balanceWorth(dry, wet),
    sidesTurned: false,
    // The block's EQ has the dry sound as well on the insertion, and its wet part alone on the variation: no shelf there.
    block: (at) => ({
      type: FLANGER,
      name: "Flanger",
      slots: { 1: rate, 2: depth, 3: feedbackStep(fs1rLoop), 4: offset, ...(shelf > 0 && at === "insertion" ? { 6: shelf, 7: FLAT + INVERTED_SHELF.db } : { 7: FLAT }), 9: FLAT, 12: FLAT, 14: phase },
      text: still ? `${from.toFixed(1)} ms, still, FB Level ${feedbackStep(fs1rLoop) - 64}` : `from ${from.toFixed(1)} to ${(from + 1000 * depth * FLANGER_DEPTH_STEP).toFixed(1)} ms at ${FS1R_LFO_HZ[rate]!.toFixed(2)} Hz, FB Level ${feedbackStep(fs1rLoop) - 64}`,
      notes,
    }),
  };
}

/** A swing of `seconds` either way at `hz`, alone: the variation's Flanger without its loop and with its sides together. */
export function fs1rSwing(seconds: number, hz: number): { type: number; wet: number; slots: Record<number, number>; middle: number; swing: number; hz: number } {
  const depth = clamp(Math.round((2 * seconds) / FLANGER_DEPTH_STEP), 0, 127);
  const rate = lfoStep(hz);
  const swing = (depth * FLANGER_DEPTH_STEP) / 2;
  return { type: FLANGER, wet: VARIATION_WET, slots: { 1: rate, 2: depth, 3: feedbackStep(0), 4: 0, 7: FLAT, 9: FLAT, 12: FLAT, 14: SIDES_TOGETHER }, middle: FLANGER_OFFSETS[0]! + swing, swing, hz: FS1R_LFO_HZ[rate]! };
}

/**
 * Steps of LFO Phase Difference between the sides for a chorus whose two sides FM8 has drift apart, half a semitone in
 * rate: what is left minus right is then as loud against the sum as FM8's.
 */
const SIDES_ADRIFT = 11;

/**
 * A chorus on the variation's Flanger: a tap at `middle` seconds that swings by `seconds` either way. Unlike the
 * Chorus, whose two sides always move against each other, it has them together or a set share of a turn apart. Null
 * where the swing is past its reach.
 */
export function fs1rFlangerChorus(middle: number, seconds: number, hz: number, loop: number, together: boolean): { type: number; wet: number; slots: Record<number, number>; middle: number; swing: number; hz: number } | null {
  const depth = Math.round((2 * seconds) / FLANGER_DEPTH_STEP);
  if (depth > 127) return null;
  const rate = lfoStep(hz);
  const swing = (depth * FLANGER_DEPTH_STEP) / 2;
  const offset = nearestIndex(FLANGER_OFFSETS, Math.max(0, middle - swing));
  return { type: FLANGER, wet: VARIATION_WET, slots: { 1: rate, 2: depth, 3: feedbackStep(loop), 4: offset, 7: FLAT, 9: FLAT, 12: FLAT, 14: SIDES_TOGETHER + (together ? 0 : SIDES_ADRIFT) }, middle: FLANGER_OFFSETS[offset]! + swing, swing, hz: FS1R_LFO_HZ[rate]! };
}

/** FM8's Tremolo: its swing, and the FS1R's insertion Tremolo for it. */
export interface Fm8TremoloPlan {
  effect: "Tremolo";
  worth: number;
  /**
   * The block where `dry` of the sound goes past the Tremolo and `wet` through it, and what has to come out of the
   * block for that: `whole` for the two together, `chain` for what goes on through FM8's effects.
   */
  block: (dry: number, wet: number) => MovingBlock & { whole: number; chain: number };
}

/** FM8's Tremolo on the FS1R's, or null where its Intensity is 0. */
export function fm8Tremolo(g: Fm8TremoloSettings, bpm: number): Fm8TremoloPlan | null {
  if (!(g.tremoloIntensity > 0)) return null;
  const { mean, first } = swingOf(fm8TremoloCourse(g));
  const rate = lfoStep(fm8TremoloHz(g.tremoloRate, g.tremoloTempoSync !== 0, bpm));
  const sides = g.tremoloStereoPanning !== 0;
  return {
    effect: "Tremolo",
    worth: Math.min(1, (2 * first) / mean),
    block: (dry, wet) => {
      // The sine whose first harmonic over its mean is the gate's.
      const over = dry + wet > 0 ? (wet * first) / (dry + wet * mean) : first / mean;
      const depth = Math.round(127 * Math.min(1, (2 * over) / (1 + over)));
      const own = TREMOLO_TOP * (1 - depth / 254);
      const notes: Fm8MovingNote[] = [];
      if (over > 1) notes.push({ item: "Tremolo", outcome: "approximated", weight: "minor", text: "FM8's gate is shut for most of its cycle, which a sine is not" });
      return {
        type: INSERTION_TREMOLO,
        name: "Tremolo",
        slots: { 1: rate, 2: depth, 3: 0, 7: FLAT, 9: FLAT, 12: FLAT, 14: sides ? SIDES_TOGETHER + HALF_CYCLE : SIDES_TOGETHER, 15: 1 },
        text: `a sine ${depth} of 127 deep at ${FS1R_LFO_HZ[rate]!.toFixed(2)} Hz for a gate${sides ? ", the sides against each other" : ""}`,
        notes,
        whole: (dry + wet * mean) / own,
        chain: mean / own,
      };
    },
  };
}

/** The Dry/Wet, 1..127, of the insertion's Phaser and Flanger: the dry sound falls as a cosine and the wet part rises as a sine. */
export function fs1rModulationMix(value: number): { dry: number; wet: number } {
  const at = (Math.PI / 2) * (clamp(value, 1, 127) / 128);
  return { dry: Math.cos(at), wet: Math.sin(at) };
}

/** The Dry/Wet whose wet part is `ratio` times its dry sound, nearest. */
export function fs1rModulationMixFor(ratio: number): number {
  return clamp(Math.round((256 / Math.PI) * Math.atan(ratio)), 1, 127);
}
