// FM8 to FS1R, by Wouter van Nifterick
/** What the page draws of a preset and of its conversion: FM8's matrix, the FS1R's algorithms, and the spectrum of a note of both. */

import { readNfm8 } from "../converter/fm8/readNfm8";
import { FM8_MATRIX_NODES, FM8_OPERATORS, type Fm8Preset } from "../converter/fm8/model";
import { fm8GlobalsAt, fm8LinkWeights, fm8MorphWeights, fm8OperatorAt, fm8WaveformAt } from "../converter/fm8/morph";
import { fm8EnvelopeLevels, fm8EnvelopeShape } from "../converter/fm8/fm8Laws";
import { fm8WaveAt } from "../converter/fm8/fm8Waves";
import { algorithms } from "../converter/fs1r/fs1v/fs1r-algorithms";
import { partIsOff, readFs1 } from "../converter/fs1r/fs1v/fs1";
import { bandsOf, distanceDb, type Heard } from "../converter/judge/distance";
import { playFm8 } from "../converter/judge/fm8Player";
import { egKeyCode, egRateScale, egRegistersOf, HW_RATE } from "../converter/spectrum/envelope/eg";
import { egLevels, egSegments } from "../converter/spectrum/envelope/egCurve";
import { commonOf, unvoicedOf, voicedOf } from "../converter/spectrum/patch/voice";
import { RATE, type Fs1r } from "../engine/fs1r";

export interface Fm8View {
  /** A to F, X and Z. The wave is one turn of it, -1 to 1; X and Z have none. */
  operators: { name: string; on: boolean; ratio: number; offset: number; wave: number[] | null; envelope: Course }[];
  /** Amounts 0 to 100 by source and destination, A to Z and then Out. */
  links: { from: string; to: string; amount: number }[];
}
export interface PartView {
  /** From 1. */
  algorithm: number;
  /** By operator, the operators it modulates. */
  outputs: number[][];
  feedback: { src: number; dst: number } | null;
  /** Output levels 0 to 99, voiced and unvoiced, the voiced operator's spectral form 0 to 7, and the envelope of the louder of the two. */
  operators: { level: number; noise: number; form: number; envelope: Course }[];
  filter: boolean;
  /** Plays the note that is drawn: a part can have keys or velocities of its own. */
  drawn: boolean;
  /** What the FS1R's display shows of a part, 0 to 127; the cutoff only where the filter is on, the shift in semitones. */
  shows: { channel: number; volume: number; cutoff: number | null; pan: number; reverb: number; variation: number; insertion: boolean; shift: number };
}
/** An envelope over the note, 0 to 100 for -60 to 0 dB under its own top. */
export type Course = number[];
/** What a sound comes to: its level by band over the whole note and its level over time, in dB under the most FM8's has. */
export interface Curves {
  bands: number[];
  time: number[];
}
/** Levels 0 to 255 over `ROWS` moments and the bands from 50 Hz to 15 kHz, 255 the loudest. */
export type Ridges = number[][];
export interface View {
  fm8: Fm8View;
  /** Null until it is converted. */
  fs1r: { parts: (PartView | null)[]; sequence: boolean } | null;
  spectra: { fm8: Ridges; fs1r: Ridges | null };
  curves: { fm8: Curves; fs1r: Curves | null };
  /** dB the FS1R's spectra stand over FM8's as they are drawn, each under its own loudest: what makes the two one level. */
  offset: number;
}
/** What the list draws of a converted preset, and dB the two are apart over the note that is drawn. */
export interface Look {
  fm8: number[];
  fs1r: number[];
  apart: number | null;
}

const ROWS = 30;
/** The note that is drawn: C2 at velocity 100, held for a while. */
export const SECONDS = 2.4;
export const HELD = 1.8;
export const NOTE = { pitch: 48, velocity: 100 };
const COURSE = 120;
/** The least a curve shows. */
const CURVE_DB = 60;
const DOWN_DB = 54;
const POINTS = 48;
const PART_BYTES = 52;

const courseOf = (db: ArrayLike<number>): Course => {
  const top = Math.max(-300, ...Array.from(db));
  return Array.from(db, (one) => Math.round(100 * Math.max(0, 1 + (one - top) / CURVE_DB)));
};
const fm8Course = ({ envelope, parameters }: Fm8Preset["operators"][(typeof FM8_OPERATORS)[number]]): Course =>
  courseOf(fm8EnvelopeLevels(fm8EnvelopeShape(envelope, parameters, { velocity: NOTE.velocity }), { stepSeconds: SECONDS / COURSE, steps: COURSE, keyOffSeconds: HELD }).map((level) => 20 * Math.log10(Math.max(1e-9, level))));
const TICKS = Array.from({ length: COURSE }, (_, i) => Math.round(((i + 1) * SECONDS * HW_RATE) / COURSE));
const fs1rCourse = (operator: ReturnType<typeof voicedOf> | ReturnType<typeof unvoicedOf>): Course =>
  courseOf(egLevels(egSegments(egRegistersOf(operator, egRateScale(operator.timeScaling, egKeyCode(NOTE.pitch))), HELD * HW_RATE), TICKS));

function fm8View(preset: Fm8Preset): Fm8View {
  const weights = fm8MorphWeights(preset);
  const isOn = (name: (typeof FM8_OPERATORS)[number]): boolean => preset.corners.some((corner, i) => weights[i]! > 0 && corner.operators[name].on !== 0);
  const operators = FM8_OPERATORS.slice(0, 8).map((name, i) => {
    const on = isOn(name);
    const envelope = on ? fm8Course(preset.operators[name]) : [];
    if (i > 5) return { name, on, ratio: 0, offset: 0, wave: null, envelope };
    const wave = fm8WaveformAt(preset, i);
    return { name, on, ...fm8OperatorAt(preset, i), wave: Array.from({ length: POINTS }, (_, k) => Math.round(100 * fm8WaveAt(wave, (2 * Math.PI * k) / POINTS)) / 100), envelope };
  });
  const links: Fm8View["links"] = [];
  for (let from = 0; from < 8; from++)
    for (let to = 0; to < 9; to++) {
      const by = fm8LinkWeights(preset, from, to);
      const amount = Math.round(Math.sqrt(preset.corners.reduce((sum, corner, i) => sum + by[i]! * Math.max(0, corner.matrix[from]![to]!) ** 2, 0)));
      if (amount > 0) links.push({ from: FM8_MATRIX_NODES[from]!, to: FM8_MATRIX_NODES[to]!, amount });
    }
  // X's noise can be all it does: it has an amplitude and no link into it.
  if (fm8GlobalsAt(preset).noiseAmplitude > 0 && operators[6]) operators[6].on = true;
  return { operators, links };
}

function partView(voice: Uint8Array, performance: Uint8Array, part: number): PartView {
  const { algorithm, filter: { cutoff } } = commonOf(voice);
  const at = (offset: number): number => performance[192 + PART_BYTES * part + offset]!;
  const filter = (at(7) & 1) === 1;
  const { outputs, feedback } = algorithms[algorithm]!;
  const operators = Array.from({ length: 8 }, (_, o) => {
    const [voiced, unvoiced] = [voicedOf(voice, o), unvoicedOf(voice, o)];
    const { level, form } = voiced;
    return { level, form, noise: unvoiced.level, envelope: Math.max(level, unvoiced.level) > 0 ? fs1rCourse(level >= unvoiced.level ? voiced : unvoiced) : [] };
  });
  return { algorithm: algorithm + 1, outputs, feedback, operators, filter, drawn: at(0x0f) <= NOTE.pitch && NOTE.pitch <= at(0x10) && at(0x2a) <= NOTE.velocity && NOTE.velocity <= at(0x2b), shows: { channel: at(4), volume: at(0x0b), cutoff: filter ? cutoff : null, pan: at(0x0e), reverb: at(0x13), variation: at(0x12), insertion: at(0x14) === 1, shift: at(8) - 24 } };
}

function ridges(rows: readonly Float64Array[]): Ridges {
  const loudest = Math.max(1e-20, ...rows.map((row) => Math.max(...row)));
  return Array.from({ length: ROWS }, (_, i) => {
    const row = rows[Math.min(rows.length - 1, Math.round((i * (rows.length - 1)) / (ROWS - 1)))]!;
    return Array.from(row, (power) => Math.round(255 * Math.max(0, 1 + (10 * Math.log10(power / loudest + 1e-12)) / DOWN_DB)));
  });
}

const sum = (row: ArrayLike<number>): number => Array.from(row).reduce((all, one) => all + one, 0);
const db = (power: number): number => 10 * Math.log10(power + 1e-20);

/** A third of an octave wide, as the measure of the distance has it. */
const wide = (bands: readonly number[]): number[] => bands.map((_, band) => { const near = bands.slice(Math.max(0, band - 1), band + 3); return sum(near) / near.length; });

/** Both in dB under the most FM8's has, the FS1R's brought to the same power. */
function curvesOf(rows: readonly Float64Array[], gain: number, tops: readonly [bands: number, time: number]): Curves {
  const low = (value: number): number => Math.round(10 * Math.max(-CURVE_DB, value)) / 10;
  const bands = Array.from(rows[0]!, (_, band) => rows.reduce((all, row) => all + row[band]!, 0));
  return { bands: wide(bands).map((power) => low(db(gain * power) - tops[0])), time: rows.map((row) => low(db(gain * sum(row)) - tops[1])) };
}
const topsOf = (rows: readonly Float64Array[]): readonly [number, number] => {
  const whole = Array.from(rows[0]!, (_, band) => rows.reduce((all, row) => all + row[band]!, 0));
  return [db(Math.max(...wide(whole))), db(Math.max(...rows.map(sum)))];
};

const fm8Bands = (preset: Fm8Preset): Float64Array[] => bandsOf(playFm8(preset, { ...NOTE, seconds: SECONDS, keyOffSeconds: HELD, seed: 1 }));
function fs1rBands(engine: Fs1r, fs1: Uint8Array): Float64Array[] {
  const starts = 512;
  const { left, right } = engine.play({ fs1, events: [{ at: starts, bytes: [0x90, NOTE.pitch, NOTE.velocity] }, { at: starts + Math.round(HELD * RATE), bytes: [0x80, NOTE.pitch, 0] }], samples: starts + Math.round(SECONDS * RATE), effects: false });
  return bandsOf({ left: left.subarray(starts), right: right.subarray(starts) });
}

/** The two sounds of a preset as the list draws them. */
export function lookOf(engine: Fs1r, preset: Fm8Preset, fs1: Uint8Array): Look {
  const [before, after] = [fm8Bands(preset), fs1rBands(engine, fs1)];
  const tops = topsOf(before);
  const every = (values: number[]): number[] => values.filter((_, i) => i % 2 === 0).map(Math.round);
  return { fm8: every(curvesOf(before, 1, tops).bands), fs1r: every(curvesOf(after, gainOf(before, after), tops).bands), apart: apartOf(before, after) };
}
/** A click or a closed hi-hat is over before the measure has enough moments of it: then only those it sounds in count. */
function apartOf(before: readonly Float64Array[], after: readonly Float64Array[]): number | null {
  const whole = distanceDb([before], [after]);
  if (Number.isFinite(whole)) return whole;
  const levels = before.map(sum);
  const sounds = 1 + levels.findLastIndex((level) => level > Math.max(...levels) * 1e-3);
  const short = distanceDb([before.slice(0, sounds)], [after.slice(0, sounds)]);
  return Number.isFinite(short) ? short : null;
}
const gainOf = (before: readonly Float64Array[], after: readonly Float64Array[]): number => before.reduce((all, row) => all + sum(row), 0) / Math.max(1e-20, after.reduce((all, row) => all + sum(row), 0));

export function viewOf(engine: Fs1r, bytes: Uint8Array, fs1: Uint8Array | null): View {
  const read = readNfm8(bytes);
  if (!read.ok) throw new Error("nothing to draw");
  const fm8 = fm8View(read.preset);
  const before = fm8Bands(read.preset);
  const tops = topsOf(before);
  const own = curvesOf(before, 1, tops);
  if (!fs1) return { fm8, fs1r: null, spectra: { fm8: ridges(before), fs1r: null }, curves: { fm8: own, fs1r: null }, offset: 0 };
  const { patch } = readFs1(fs1);
  if (!patch) throw new Error("nothing to draw");
  const after = fs1rBands(engine, fs1);
  const gain = gainOf(before, after);
  const loudest = (rows: readonly Float64Array[]): number => Math.max(...rows.map((row) => Math.max(...row)));
  return {
    fm8,
    fs1r: {
      parts: patch.voices.map((voice, part) => (partIsOff(patch.performance, part) ? null : partView(voice, patch.performance, part))),
      sequence: patch.fseq !== undefined,
    },
    spectra: { fm8: ridges(before), fs1r: ridges(after) },
    curves: { fm8: own, fs1r: curvesOf(after, gain, tops) },
    offset: db(gain * loudest(after)) - db(loudest(before)),
  };
}
