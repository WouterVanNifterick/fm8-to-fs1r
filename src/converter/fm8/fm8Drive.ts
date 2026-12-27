// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's Overdrive and Tube Amp, and where they go on the FS1R's insertion, as measured on both through the
 * host and on the effect section alone.
 *
 * The Overdrive is a Tube Screamer: the sound itself, plus a copy that is high-passed by Bass, raised by Drive and
 * clipped at one level for every setting, and then both through Tone's low pass. So its clean part stays, and Drive
 * says how much of the clipped one is under it. The FS1R's Dry/Wet gives the same two parts, but its dry sound has no
 * filter: Tone goes on the performance's EQ, with the rest of what only colours the sound.
 *
 * The Tube Amp is one curve whose way in goes up 60 dB over Drive, and one filter behind it. The FS1R's Overdrive,
 * all wet, has a curve and a low pass near it.
 *
 * How hard either is driven is a matter of the level going in, and a converted sound stands at another level than
 * FM8's: the FS1R's Drive makes up for the difference.
 */

import { between } from "./fm8Effects";
import { over, times, type Complex } from "./complex";
import type { Fm8Preset } from "./model";

type Globals = Fm8Preset["globals"];
export type Fm8OverdriveSettings = Pick<Globals, "overdriveDrive" | "overdriveTone" | "overdriveBass" | "overdriveVolume">;
export type Fm8TubeAmpSettings = Pick<Globals, "tubeAmpDrive" | "tubeAmpVolume">;

const db = (x: number): number => 20 * Math.log10(x);
const gainOf = (level: number): number => 10 ** (level / 20);
const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));

/** The Overdrive by its settings at quarters of their way: what is between them goes by the logarithm. */
const QUARTERS = [0, 0.25, 0.5, 0.75, 1];
const PATH_GAIN = [0.967, 1.731, 3.501, 6.591, 9.963];
const TONE_HZ = [393, 465, 812, 1877, 8957];
const BASS_HZ = [4317.3, 1724.9, 555.7, 196.7, 68.2];
const byQuarters = (values: readonly number[], x: number): number => Math.exp(between(QUARTERS, values.map(Math.log), x));
/** The whole at Volume 0.5, and the filter behind every setting: a two-pole low pass. */
const OVERDRIVE_GAIN = 0.943;
const OVERDRIVE_FALL_HZ = 14696;
const OVERDRIVE_FALL_Q = 0.834;

/** The clipped part's gain on the way into the clipper, by Drive 0..1. */
export const fm8OverdriveGain = (drive: number): number => byQuarters(PATH_GAIN, drive);
/** Where that part's high pass is, by Bass 0..1. */
export const fm8OverdriveBassHz = (bass: number): number => byQuarters(BASS_HZ, bass);
/** Where the whole's low pass is, by Tone 0..1. */
export const fm8OverdriveToneHz = (tone: number): number => byQuarters(TONE_HZ, tone);

/** What the Overdrive makes of a sine at `hz` that nothing clips, the clipped part left out: Tone, Volume and the fixed fall. */
export function fm8OverdriveTone(g: Fm8OverdriveSettings, hz: number): Complex {
  const x = hz / OVERDRIVE_FALL_HZ;
  const poles = times({ re: 1, im: hz / fm8OverdriveToneHz(g.overdriveTone) }, { re: 1 - x * x, im: x / OVERDRIVE_FALL_Q });
  return over({ re: 2 * clamp(g.overdriveVolume, 0, 1) * OVERDRIVE_GAIN, im: 0 }, poles);
}

/** The clipped part's gain at `hz` against the sound's own, where nothing clips. */
export function fm8OverdrivePath(g: Fm8OverdriveSettings, hz: number): Complex {
  const x = hz / fm8OverdriveBassHz(g.overdriveBass);
  return over({ re: 0, im: x * fm8OverdriveGain(g.overdriveDrive) }, { re: 1, im: x });
}

/** The Tube Amp's filter behind its curve: its gain and its phase by half octaves from 62.5 Hz to 16 kHz. */
const TUBE_DB = [-0.2, -0.1, 0, 0, 0, 0, 0, 0, -0.2, -0.4, -0.7, -1.5, -2.7, -4.7, -7.8, -12.5, -19.9];
const TUBE_TURN = [0.31, 0.21, 0.09, 0.01, -0.08, -0.17, -0.28, -0.43, -0.63, -0.89, -1.26, -1.77, -2.44, -3.33, -4.48, -5.94, -7.79];
const HALF_OCTAVES = TUBE_DB.map((_, k) => k);

/** The Tube Amp's gain on a sound too quiet for its curve, before Volume. */
export const fm8TubeAmpQuietGain = (drive: number): number => 1.083 + 0.0168 * 1000 ** clamp(drive, 0, 1);

/** What the Tube Amp makes of a sine at `hz` too quiet for its curve: it turns the sound over. */
export function fm8TubeAmp(g: Fm8TubeAmpSettings, hz: number): Complex {
  const at = 2 * Math.log2(Math.max(1, hz) / 62.5);
  const gain = -2 * clamp(g.tubeAmpVolume, 0, 1) * fm8TubeAmpQuietGain(g.tubeAmpDrive) * gainOf(between(HALF_OCTAVES, TUBE_DB, at));
  const turn = between(HALF_OCTAVES, TUBE_TURN, at);
  return { re: gain * Math.cos(turn), im: gain * Math.sin(turn) };
}
/** The most the Tube Amp's curve gives, before Volume, as the level of the fundamental in it. */
const tubeAmpCeiling = (drive: number): number => 2.05 * 1.2 * (1.083 / 1000 ** clamp(drive, 0, 1) + 0.0168);

/** The FS1R's insertion types used here (`INS`; 29 and 31 carry a delay as well). */
export const INSERTION_DISTORTION = 28;
export const INSERTION_DISTORTION_DELAY = 29;
export const INSERTION_OVERDRIVE = 30;
export const INSERTION_OVERDRIVE_DELAY = 31;
export const INSERTION_AMP_SIM = 32;
const AMP_SIM_STACK = 1;
const FLAT = 64;

/**
 * The FS1R's Drive, 0..127, as a gain on the way in: ((704 + 32063 v / 127) / 704)^2 (`CODE:EffectHost::storeDrive`).
 * What comes out is put down by the same up to Drive 10, and by no more after it.
 */
export const fs1rDriveDb = (drive: number): number => 2 * db((704 + (32063 * drive) / 127) / 704);
const DRIVE_MADE_UP_DB = 26.46;
export function fs1rDriveFor(gainDb: number): number {
  return clamp(Math.round((127 * (704 * 10 ** (Math.max(0, gainDb) / 40) - 704)) / 32063), 0, 127);
}
/**
 * The insertion's Dry/Wet, 1..127, and its Output Level that have its clipped part at `ratio` times its dry one: a sine
 * and a cosine over Dry/Wet, a square law over Output Level. A little of the clipped part is set by
 * the Output Level, whose steps are the finer.
 */
const LEAST_WET = 24;
function mixFor(ratio: number): { wet: number; level: number } {
  const wet = (256 / Math.PI) * Math.atan(ratio);
  if (wet >= LEAST_WET) return { wet: Math.min(127, Math.round(wet)), level: 127 };
  return { wet: LEAST_WET, level: Math.round(127 * Math.sqrt(ratio / Math.tan((Math.PI * LEAST_WET) / 256))) };
}

/**
 * The clipped part of FM8's Overdrive on the FS1R, by Bass: the gain into the FS1R's drive, and the clipped part's
 * level against the dry sound, both at a Drive of gain 1 with the FS1R's sound 12 dB under FM8's, and what a dB of
 * FM8's own gain adds to each. Fitted at eight settings of Bass over eight of FM8's own sounds.
 * Under Bass 0.8 the Amp Simulator's Stack has it, which takes the bass off ahead of its clipper as FM8 does; over it
 * the Distortion, with its low shelf at FM8's own corner.
 */
const STACK = {
  bass: [0, 0.2, 0.35, 0.5, 0.65],
  gain: [17.1, 23.8, 24.4, 24.9, 29.3],
  gainByDrive: [0.8, 0.51, 0.65, 0.83, 0.79],
  level: [-42.9, -41.3, -39.9, -38.2, -44.4],
  levelByDrive: [0.3, 0.3, 0.2, 0.06, 0.34],
};
const DISTORTION: typeof STACK = {
  bass: [0.75, 0.85, 1],
  gain: [26.4, 26.4, 25],
  gainByDrive: [0.46, 0.57, 0.76],
  level: [-42.5, -41.9, -37.8],
  levelByDrive: [0.58, 0.45, 0.24],
};
const STACK_UNTIL_BASS = 0.8;
const FITTED_AT_DB = -12;
/** The Distortion's EQ Low Freq, 4..40, an octave every six steps with 16 at 125 Hz, whose shelf at -12 dB is FM8's high pass at `hz`. */
const lowShelfStep = (hz: number): number => clamp(Math.round(16 + 6 * Math.log2(hz / 1.088 / 125)), 4, 40);

/** Under this Drive the Overdrive adds next to nothing but its colour, and the EQ has that nearer than any block. */
const OVERDRIVE_COLOUR_UNTIL = 0.22;
/** What is left of the clipped part then: no more than the sound's own level. */
const COLOUR_PATH_MOST = 1;
/** The frequencies whose level stands for a sound's on its way into the Tube Amp, and into the Overdrive's Tone. */
const MIDDLE_HZ = [200, 300, 450, 700, 1000];
const TONE_LEVEL_HZ = [500, 1000, 2000];
/** The Tube Amp's way in: 60 dB over Drive, from this at 0 with both at one level. */
const TUBE_DB_A_DRIVE = 60;
const TUBE_DB_AT_0 = -20;
/** Over this gain in, the Tube Amp's levelling before it clips is heard, which the FS1R's does not do. */
const TUBE_HARD_DB = 40;
/** The FS1R's drives with their Drive low are this much louder than what goes in, at Output Level 127. */
const DRIVE_QUIET_DB = 7.8;
const DRIVE_DELAY_QUIET_DB = 13.6;
/** What FM8's Overdrive ahead of the Tube Amp clips by itself is more drive for the one block, in dB. */
const CLIPPED_TWICE_DB = 6;
/** The Overdrive+Delay needs this much more than the Overdrive for the partials it adds, in dB. */
const DRIVE_DELAY_SOFTER_DB = 9;
/** Overdrive+Delay has a second low pass behind the first: what it takes off is put back on the EQ, as far as this. */
const SECOND_FALL_HZ = 4200;
const SECOND_FALL_MOST = 3;
const secondFall = (hz: number): number => Math.min(SECOND_FALL_MOST, Math.sqrt(1 + (hz / SECOND_FALL_HZ) ** 4));

/** What the drives of a preset come to on the FS1R. */
export interface Fm8DrivePlan {
  /** FM8's effects, in its order. */
  effects: string[];
  /** The insertion's type and slots, or null where the drive is only a colour. */
  block: { type: number; name: string; slots: Record<number, number> } | null;
  /** What is left for the performance's EQ. */
  colour: (hz: number) => Complex;
  /** Whether that is anything at all. */
  coloured: boolean;
  text: string;
  /** What is not as FM8 has it, and whether it is much. */
  off: { text: string; much: boolean } | null;
}

const rms = (values: readonly number[]): number => Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);
const size = (c: Complex): number => Math.hypot(c.re, c.im);
const real = (re: number): Complex => ({ re, im: 0 });

/**
 * The drives of `g` on the FS1R; null where neither is on.
 * @param mix the shares of the sound that go past FM8's effects and through them
 * @param levelDb how far the converted sound is over FM8's on the way in, in dB
 * @param withDelay whether the insertion is to carry a delay behind the drive
 */
export function fm8Drives(g: Globals, mix: { dry: number; wet: number }, levelDb: number, withDelay: boolean): Fm8DrivePlan | null {
  const overdrive = g.overdriveOn !== 0;
  const tube = g.tubeAmpOn !== 0;
  if ((!overdrive && !tube) || !(mix.wet > 0)) return null;
  const effects = [...(overdrive ? ["Overdrive"] : []), ...(tube ? ["Tube Amp"] : [])];
  /** The Overdrive as a colour: its own Tone, and what its clipped part adds while it is about as loud as the sound. */
  const colourOfOverdrive = (hz: number): Complex => {
    const path = fm8OverdrivePath(g, hz);
    const least = Math.min(1, COLOUR_PATH_MOST / Math.max(1e-9, size(path)));
    return times(fm8OverdriveTone(g, hz), { re: 1 + path.re * least, im: path.im * least });
  };

  if (tube) {
    // Ahead of the Tube Amp the Overdrive is a gain and a colour: the two in series clip as one, and the one that
    // comes last has the last word.
    const before = overdrive ? rms(MIDDLE_HZ.map((hz) => size(colourOfOverdrive(hz)))) : 1;
    const gainDb = TUBE_DB_AT_0 + TUBE_DB_A_DRIVE * clamp(g.tubeAmpDrive, 0, 1) + db(before);
    const drivenDb = gainDb - levelDb + (overdrive ? CLIPPED_TWICE_DB : 0) + (withDelay ? DRIVE_DELAY_SOFTER_DB : 0);
    const own = `Tube Amp Drive ${g.tubeAmpDrive.toFixed(2)}${overdrive ? ` behind the Overdrive at Drive ${g.overdriveDrive.toFixed(2)}` : ""}`;
    if (gainDb <= FITTED_AT_DB) {
      const at = (hz: number): Complex => times(fm8TubeAmp(g, hz), overdrive ? colourOfOverdrive(hz) : real(1));
      return { effects, block: null, colour: at, coloured: true, text: `${own} only colours the sound`, off: null };
    }
    const drive = fs1rDriveFor(drivenDb);
    // Past Drive 10 the clipped part comes out lower the harder it is driven.
    const clippedDb = -0.6 - Math.min(DRIVE_MADE_UP_DB, fs1rDriveDb(drive));
    const wanted = db((mix.wet * 2 * Math.max(1e-6, g.tubeAmpVolume) * tubeAmpCeiling(g.tubeAmpDrive)) / Math.max(1e-6, mix.dry)) + levelDb;
    // All wet, a sound the drive leaves quiet comes out louder than it went in: the Output Level puts that back.
    const louderDb = Math.max(0, (withDelay ? DRIVE_DELAY_QUIET_DB : DRIVE_QUIET_DB) - Math.max(0, fs1rDriveDb(drive) - DRIVE_MADE_UP_DB));
    const { wet, level } = mix.dry > 0.001 ? mixFor(gainOf(wanted - clippedDb)) : { wet: 127, level: Math.round(127 * 10 ** (-louderDb / 40)) };
    const hard = gainDb > TUBE_HARD_DB;
    return {
      effects,
      block: withDelay
        ? { type: INSERTION_OVERDRIVE_DELAY, name: "Overdrive+Delay", slots: { 6: drive, 7: level, 8: FLAT, 9: FLAT, 10: wet } }
        : { type: INSERTION_OVERDRIVE, name: "Overdrive", slots: { 1: drive, 3: FLAT, 4: 60, 5: level, 8: FLAT, 10: wet, 11: 60 } },
      colour: (hz) => real((overdrive ? size(colourOfOverdrive(hz)) / before : 1) * (withDelay ? secondFall(hz) : 1)),
      coloured: overdrive || withDelay,
      text: `${own}: Drive ${drive}, Dry/Wet ${wet}, Output Level ${level}, for ${drivenDb.toFixed(0)} dB in`,
      off: overdrive
        ? { text: "FM8 clips twice, the Overdrive ahead of the Tube Amp; here one block stands for both, with the Overdrive's Tone on the EQ", much: hard }
        : { text: hard ? "driven this hard FM8's Tube Amp levels the sound before it clips, which the FS1R's Overdrive does not: about 4 dB rms off by thirds of an octave" : "the FS1R's Overdrive is within about 1.5 dB rms of FM8's Tube Amp by thirds of an octave", much: hard },
    };
  }

  const own = `Drive ${g.overdriveDrive.toFixed(2)}, Bass ${g.overdriveBass.toFixed(2)}`;
  if (g.overdriveDrive <= OVERDRIVE_COLOUR_UNTIL) {
    return { effects, block: null, colour: colourOfOverdrive, coloured: true, text: `${own} mostly colours the sound`, off: { text: `at Drive ${g.overdriveDrive.toFixed(2)} its clipping is little and is left out; its colour is on the EQ`, much: false } };
  }
  const stack = !withDelay && g.overdriveBass < STACK_UNTIL_BASS;
  const law = stack ? STACK : DISTORTION;
  const read = (values: readonly number[]): number => between(law.bass, values, g.overdriveBass);
  const gained = db(fm8OverdriveGain(g.overdriveDrive));
  const drive = fs1rDriveFor(read(law.gain) + read(law.gainByDrive) * gained - (levelDb - FITTED_AT_DB));
  // Of the dry sound here, what FM8 has through its Tone and what goes past the effects.
  const through = mix.wet * rms(TONE_LEVEL_HZ.map((hz) => size(fm8OverdriveTone(g, hz))));
  const levelOfClipped = read(law.level) + read(law.levelByDrive) * gained + (levelDb - FITTED_AT_DB) + db(Math.max(1e-6, through / (mix.dry + through)));
  const { wet, level } = mixFor(gainOf(levelOfClipped + Math.min(DRIVE_MADE_UP_DB, fs1rDriveDb(drive))));
  const low = lowShelfStep(fm8OverdriveBassHz(g.overdriveBass));
  const much = g.overdriveBass < 0.2 && g.overdriveDrive > 0.5;
  return {
    effects,
    block: stack
      ? { type: INSERTION_AMP_SIM, name: "Amp Simulator", slots: { 1: drive, 2: AMP_SIM_STACK, 3: 60, 4: level, 10: wet, 11: 110 } }
      : withDelay
        ? { type: INSERTION_DISTORTION_DELAY, name: "Distortion+Delay", slots: { 6: drive, 7: level, 8: 52, 9: FLAT, 10: wet } }
        : { type: INSERTION_DISTORTION, name: "Distortion", slots: { 1: drive, 2: low, 3: g.overdriveBass < 0.93 ? 52 : 58, 4: 60, 5: level, 7: 30, 8: FLAT, 9: 10, 10: wet, 11: 110 } },
    colour: (hz) => fm8OverdriveTone(g, hz),
    coloured: true,
    text: `${own}: ${stack ? "Stack, " : ""}Drive ${drive}, Dry/Wet ${wet}, Output Level ${level}, its Tone at ${fm8OverdriveToneHz(g.overdriveTone).toFixed(0)} Hz on the EQ`,
    off: { text: `the FS1R's ${stack ? "Amp Simulator" : "Distortion"} is within about ${much ? "4" : "2"} dB rms of FM8's Overdrive by thirds of an octave`, much },
  };
}
