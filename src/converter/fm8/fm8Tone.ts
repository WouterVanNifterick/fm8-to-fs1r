// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's effects that only colour the sound: the Shelf EQ, the Peak EQ, the Cabinet and the Talk Wah, each as its gain
 * by frequency, read on FM8 through the host at the harmonics of a bright tone (`scripts/effects.ts`
 * and the notes for the Talk Wah).
 *
 * The two EQs are first-order shelves and second-order peaks made by the bilinear transform with nothing put right for
 * its bend: a corner f stands at pi f over the rate where tan(pi f over the rate) would hold it, so the peak at 20 kHz
 * sounds at 13.5. Their settings are as a preset stores them, 0..1 with every gain and volume 20 dB either way of 0.5.
 */

import { over, times, type Complex } from "./complex";
import { between } from "./fm8Effects";
import type { Fm8Preset } from "./model";

const RATE = 44100;

const unit = (x: number): number => Math.min(1, Math.max(0, x));
/** `hz` on the bilinear transform's own axis, and a filter's corner put on it as it is. */
const axis = (hz: number): number => Math.tan((Math.PI * Math.min(hz, 0.49 * RATE)) / RATE);
const corner = (hz: number): number => (Math.PI * hz) / RATE;

/** An EQ's gain or volume setting, 0..1, in dB. */
export function fm8EqGainDb(setting: number): number {
  return 40 * (unit(setting) - 0.5);
}

/** The Shelf EQ's two corners in hertz, by their settings 0..1: 40 Hz to 2 kHz and 200 Hz to 10 kHz. */
export const fm8ShelfLowHz = (setting: number): number => 40 * 50 ** unit(setting);
export const fm8ShelfHighHz = (setting: number): number => 200 * 50 ** unit(setting);
/** The Peak EQ's frequency in hertz, by its setting 0..1: 20 Hz to 20 kHz. */
export const fm8PeakHz = (setting: number): number => 20 * 1000 ** unit(setting);
/** The Peak EQ's width in octaves, by Quality 0..1: from a thirtieth to two. */
export const fm8PeakOctaves = (quality: number): number => 0.033 + 1.96 * unit(quality);

function lowShelf(hz: number, at: number, db: number): Complex {
  const half = 10 ** (db / 40);
  const w = corner(at);
  const s = axis(hz);
  return over({ re: w * half, im: s }, { re: w / half, im: s });
}

function highShelf(hz: number, at: number, db: number): Complex {
  const half = 10 ** (db / 40);
  const w = corner(at);
  const s = axis(hz);
  return over({ re: w, im: s * half }, { re: w, im: s / half });
}

function peak(hz: number, at: number, db: number, octaves: number): Complex {
  const half = 10 ** (db / 40);
  const width = 2 * Math.sinh((Math.LN2 / 2) * octaves);
  const x = axis(hz) / corner(at);
  return over({ re: 1 - x * x, im: x * width * half }, { re: 1 - x * x, im: (x * width) / half });
}

type Globals = Fm8Preset["globals"];
type ShelfSettings = Pick<Globals, "shelfEqLowFrequency" | "shelfEqLowGain" | "shelfEqHighFrequency" | "shelfEqHighGain" | "shelfEqVolume">;
type PeakSettings = Pick<Globals, "peakEqFrequency1" | "peakEqGain1" | "peakEqQuality1" | "peakEqFrequency2" | "peakEqGain2" | "peakEqQuality2" | "peakEqVolume">;
type CabinetSettings = Pick<Globals, "cabinetType" | "cabinetSize" | "cabinetBass" | "cabinetTreble">;

const volume = (setting: number): Complex => ({ re: 10 ** (fm8EqGainDb(setting) / 20), im: 0 });

/** What the Shelf EQ makes of a sine at `hz`: its gain and phase as one complex factor. */
export function fm8ShelfEq(g: ShelfSettings, hz: number): Complex {
  return times(times(lowShelf(hz, fm8ShelfLowHz(g.shelfEqLowFrequency), fm8EqGainDb(g.shelfEqLowGain)), highShelf(hz, fm8ShelfHighHz(g.shelfEqHighFrequency), fm8EqGainDb(g.shelfEqHighGain))), volume(g.shelfEqVolume));
}

/** What the Peak EQ makes of a sine at `hz`. */
export function fm8PeakEq(g: PeakSettings, hz: number): Complex {
  return times(
    times(peak(hz, fm8PeakHz(g.peakEqFrequency1), fm8EqGainDb(g.peakEqGain1), fm8PeakOctaves(g.peakEqQuality1)), peak(hz, fm8PeakHz(g.peakEqFrequency2), fm8EqGainDb(g.peakEqGain2), fm8PeakOctaves(g.peakEqQuality2))),
    volume(g.peakEqVolume),
  );
}

/** Where `CABINET_DB` is read: sixths of an octave from 31.25 Hz to 16 kHz. */
const CABINET_HZ: readonly number[] = Array.from({ length: 55 }, (_, k) => 31.25 * 2 ** (k / 6));
/**
 * The Cabinet's gain in dB by Type 0..9, its other settings in the middle: the mean power over a sixth of an octave, both
 * sides, read on partials 16 Hz apart up to 2.6 kHz and 110 Hz apart over it.
 */
const CABINET_DB: readonly (readonly number[])[] = [
  [-10.2, -8.6, -6.1, -3.5, -1.2, -1.9, -2.9, -2.8, -2.6, -2.1, -1.4, 0.4, 2.4, 4.3, 5.5, 5.6, 4.8, 3.3, 1.6, 0.4, -0.3, -0.7, -0.9, -0.8, -0.4, -0.0, 0.2, 0.2, -0.3, -1.2, -2.4, -2.6, -0.0, -4.3, -4.6, -3.6, -1.9, 1.7, 2.7, -6.3, -4.3, -1.5, -0.6, -0.4, -3.5, -5.7, -11.2, -17.6, -20.0, -21.4, -24.1, -34.4, -31.8, -21.3, -28.2],
  [-14.4, -13.3, -11.4, -9.6, -7.9, -5.6, -2.7, -2.4, -1.7, -1.9, -2.1, -2.3, -2.1, -1.8, -1.3, -0.7, -0.2, 0.6, 1.6, 2.2, 2.5, 2.6, 2.3, 1.7, 1.0, 0.2, -0.4, -1.0, -1.7, -2.4, -3.4, -3.8, -3.7, -4.5, -3.7, -1.6, 0.5, 2.8, 1.7, -3.3, 3.1, 3.5, -0.0, 0.0, -0.6, -1.6, -8.3, -19.2, -21.0, -18.4, -17.3, -25.3, -23.8, -31.4, -30.8],
  [-10.5, -8.9, -6.3, -3.6, -1.2, -1.6, -2.2, -2.0, -1.6, -0.9, -0.0, 2.0, 4.3, 6.4, 7.6, 7.5, 6.4, 4.6, 2.6, 1.3, 0.4, -0.2, -0.7, -0.9, -0.9, -0.6, -0.3, 0.0, 0.3, -0.1, -1.4, -0.8, -2.7, -4.5, -3.8, -3.4, -2.6, -1.5, -2.5, -8.3, -0.8, -4.4, -4.3, -6.1, -11.9, -12.7, -17.8, -21.8, -24.5, -21.2, -21.0, -43.5, -34.2, -36.4, -37.5],
  [-18.4, -16.6, -13.6, -10.6, -7.9, -4.5, -0.1, 3.1, 10.1, 10.3, 10.6, 7.6, 7.3, 8.6, 11.1, 14.0, 13.8, 9.2, 4.1, 1.0, -1.2, -2.7, -4.1, -5.5, -6.7, -7.8, -8.8, -10.0, -12.4, -17.2, -17.6, 3.8, 1.2, -13.4, -4.2, 3.3, -4.8, -15.5, -19.0, -15.3, -4.5, -15.8, -16.6, -24.7, -13.9, -14.6, -34.4, -37.5, -47.2, -38.0, -42.4, -35.6, -38.7, -44.3, -58.7],
  [-12.5, -10.8, -8.0, -5.2, -2.7, 0.1, 3.6, 4.1, 5.0, 3.8, 2.2, -0.0, -1.3, -2.0, -2.2, -2.1, -1.7, -0.7, 0.9, 2.2, 2.7, 2.5, 1.8, 0.9, 0.0, -0.6, -1.1, -1.5, -1.8, -2.1, -2.4, -3.6, -5.5, -1.3, -0.4, -0.0, 1.0, 0.7, 0.5, 2.6, 2.2, -1.7, 4.9, 1.5, -1.6, 0.4, -6.8, -12.5, -12.1, -15.1, -16.4, -16.7, -16.2, -22.4, -25.5],
  [-43.1, -39.8, -34.4, -29.1, -24.2, -17.4, -8.8, -7.2, -3.6, -4.3, -5.3, -6.9, -7.6, -7.9, -7.8, -7.6, -7.2, -6.4, -5.2, -3.8, -2.3, -0.5, 1.3, 0.7, -3.8, -4.8, -2.3, 0.2, 2.5, 3.0, 2.4, 0.3, -0.8, -1.8, -1.0, 2.4, 7.3, 2.8, 0.9, 3.7, 4.6, 1.3, 3.2, 1.0, -2.7, -6.0, -12.0, -21.3, -27.0, -23.7, -25.1, -24.3, -26.2, -32.5, -34.1],
  [-16.5, -14.6, -11.5, -8.4, -5.6, -2.9, 0.4, 0.7, 1.4, 1.7, 2.1, 3.2, 4.3, 5.1, 5.3, 4.9, 4.0, 2.6, 0.9, -0.5, -1.6, -2.5, -3.3, -4.1, -4.5, -0.7, 2.6, -0.7, -2.3, -2.8, -3.2, -4.7, -2.2, -1.7, -1.9, -3.1, -0.6, 2.0, 0.7, -2.4, 3.9, 3.9, -1.6, 1.5, -0.5, -8.8, -22.5, -18.7, -24.8, -25.2, -25.3, -24.8, -20.2, -22.0, -32.3],
  [-25.1, -23.1, -19.8, -16.6, -13.6, -7.9, -0.8, 1.1, 5.0, 4.3, 3.3, 4.2, 6.6, 8.6, 8.0, 5.6, 3.4, 0.9, -1.6, -3.3, -4.6, -5.6, -6.1, -5.4, -2.7, 0.8, 3.5, 4.6, 2.8, -0.4, -2.7, -3.4, -3.3, 1.5, 5.4, -0.9, -4.1, -1.2, -2.2, -5.8, -6.7, -7.1, -3.4, 0.6, -2.9, -10.8, -13.6, -14.8, -22.5, -27.0, -29.6, -26.2, -25.6, -26.0, -35.4],
  [-17.6, -14.6, -9.8, -5.0, -0.7, 1.8, 4.9, 4.5, 3.6, 4.1, 4.9, 5.6, 4.9, 3.8, 2.8, 2.1, 1.7, 1.4, 1.5, 1.4, 0.8, -0.2, -1.3, -2.3, -3.0, -3.5, -3.8, -4.1, -4.6, -5.5, -7.0, 2.1, 1.4, -0.1, 1.3, 4.1, 7.8, 1.5, -1.8, 1.3, -7.0, -7.4, -13.1, -8.9, -10.5, -21.3, -25.1, -37.1, -31.9, -35.0, -34.1, -33.0, -39.4, -36.0, -49.8],
  [-22.4, -19.9, -15.7, -11.4, -7.6, -6.4, -4.9, -4.3, -2.8, -1.4, 0.4, 0.8, 0.3, -0.1, -0.2, -0.2, 0.0, 0.5, 1.0, 1.3, 1.3, 1.0, 0.2, -1.0, -2.3, -3.7, -5.0, -6.1, -7.2, -7.5, -6.5, -0.1, -3.2, -6.4, -6.1, -5.3, -5.5, -6.6, -3.6, -1.0, -3.5, 6.6, 10.9, 12.3, 12.2, 11.6, 10.1, 11.7, 12.6, 10.7, 10.8, 3.1, 8.8, 6.1, 5.5],
];
/** Size moves the whole curve down by this many octaves a unit: a ratio of 6.196 dB over its range. */
const CABINET_OCTAVES = Math.log2(10 ** (6.1960783 / 20)) / 100;
/** Bass and Treble, -50..50: 0.3 dB a unit on a shelf at these. */
const CABINET_BASS_HZ = 349.2;
const CABINET_TREBLE_HZ = 1975.5;
const CABINET_DB_A_UNIT = 0.3;

/**
 * What the Cabinet makes of a sine at `hz`: the size of its gain by its type's curve, whose phase is not known and is
 * taken as none. Air moves the sound between the two sides and leaves the level: it is not here.
 */
export function fm8Cabinet(g: CabinetSettings, hz: number): Complex {
  const curve = CABINET_DB[Math.min(9, Math.max(0, Math.round(g.cabinetType)))]!;
  const at = Math.min(CABINET_HZ.length - 1, Math.max(0, 6 * (Math.log2(hz / CABINET_HZ[0]!) + CABINET_OCTAVES * g.cabinetSize)));
  const k = Math.min(CABINET_HZ.length - 2, Math.floor(at));
  const own = curve[k]! + (at - k) * (curve[k + 1]! - curve[k]!);
  return times(
    { re: 10 ** (own / 20), im: 0 },
    times(lowShelf(hz, CABINET_BASS_HZ, CABINET_DB_A_UNIT * g.cabinetBass), highShelf(hz, CABINET_TREBLE_HZ, CABINET_DB_A_UNIT * g.cabinetTreble)),
  );
}

type TalkWahSettings = Pick<Globals, "talkWahMouth" | "talkWahSize" | "talkWahBright">;

const MOUTH_AT = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
/** The Talk Wah's three band passes in parallel: each one's frequency by Mouth at Size 0.5, its gain and its Q. */
const FORMANTS: readonly { hz: readonly number[]; gain: readonly number[]; q: number }[] = [
  { hz: [169, 281, 467, 664, 689, 715, 503, 292, 169], gain: [5.5, 5.38, 5.23, 5.21, 5.2, 5.2, 5.24, 5.33, 5.52], q: 7 },
  { hz: [825, 940, 1072, 1232, 1439, 1681, 1878, 2050, 2237], gain: MOUTH_AT.map(() => 2.4), q: 12 },
  { hz: [2064, 2156, 2252, 2332, 2374, 2417, 2617, 2922, 3268], gain: MOUTH_AT.map(() => 1.4), q: 22 },
];
/** Size moves the first formant alone, by this factor over its range. */
const FIRST_BY_SIZE = 3.192;
/** Bright tilts the whole up by 6 dB an octave, about this frequency. */
const BRIGHT_HZ = 900;

/** What the Talk Wah makes of a sine at `hz`, Mouth where it is set: the wheel moves it from there with ModWheel on. */
export function fm8TalkWah(g: TalkWahSettings, hz: number): Complex {
  const sum = FORMANTS.reduce<Complex>(
    (made, formant, k) => {
      const at = between(MOUTH_AT, formant.hz, unit(g.talkWahMouth)) * (k === 0 ? FIRST_BY_SIZE ** (unit(g.talkWahSize) - 0.5) : 1);
      const x = hz / at;
      const one = over({ re: 0, im: (between(MOUTH_AT, formant.gain, unit(g.talkWahMouth)) * x) / formant.q }, { re: 1 - x * x, im: x / formant.q });
      return { re: made.re + one.re, im: made.im + one.im };
    },
    { re: 0, im: 0 },
  );
  return g.talkWahBright !== 0 ? times(sum, { re: 0, im: hz / BRIGHT_HZ }) : sum;
}

/** The effects of `g` that only colour the sound, by name, and all of them together; null where none is on. */
export function fm8Tone(g: Globals): { effects: string[]; at: (hz: number) => Complex } | null {
  const on = [
    { name: "Cabinet", on: g.cabinetOn, at: (hz: number) => fm8Cabinet(g, hz) },
    { name: "Shelf EQ", on: g.shelfEqOn, at: (hz: number) => fm8ShelfEq(g, hz) },
    { name: "Peak EQ", on: g.peakEqOn, at: (hz: number) => fm8PeakEq(g, hz) },
    { name: "Talk Wah", on: g.talkWahOn, at: (hz: number) => fm8TalkWah(g, hz) },
  ].filter((one) => one.on !== 0);
  if (on.length === 0) return null;
  return { effects: on.map((one) => one.name), at: (hz) => on.reduce((sum, one) => times(sum, one.at(hz)), { re: 1, im: 0 }) };
}
