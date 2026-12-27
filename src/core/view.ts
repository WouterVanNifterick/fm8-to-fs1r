// FM8 to FS1R, by Wouter van Nifterick
/** What the page draws of a preset and of its conversion: FM8's matrix, the FS1R's algorithms, and the spectrum of a note of both. */

import { readNfm8 } from "../converter/fm8/readNfm8";
import { FM8_MATRIX_NODES, FM8_OPERATORS, type Fm8Preset } from "../converter/fm8/model";
import { fm8GlobalsAt, fm8LinkWeights, fm8MorphWeights, fm8OperatorAt, fm8WaveformAt } from "../converter/fm8/morph";
import { fm8WaveAt } from "../converter/fm8/fm8Waves";
import { algorithms } from "../converter/fs1r/fs1v/fs1r-algorithms";
import { partIsOff, readFs1 } from "../converter/fs1r/fs1v/fs1";
import { bandsOf, type Heard } from "../converter/judge/distance";
import { playFm8 } from "../converter/judge/fm8Player";
import { commonOf, unvoicedOf, voicedOf } from "../converter/spectrum/patch/voice";
import { RATE, type Fs1r } from "../engine/fs1r";

export interface Fm8View {
  /** A to F, X and Z. The wave is one turn of it, -1 to 1; X and Z have none. */
  operators: { name: string; on: boolean; ratio: number; offset: number; wave: number[] | null }[];
  /** Amounts 0 to 100 by source and destination, A to Z and then Out. */
  links: { from: string; to: string; amount: number }[];
}
export interface PartView {
  /** From 1. */
  algorithm: number;
  /** By operator, the operators it modulates. */
  outputs: number[][];
  feedback: { src: number; dst: number } | null;
  /** Output levels 0 to 99, voiced and unvoiced, and the voiced operator's spectral form 0 to 7. */
  operators: { level: number; noise: number; form: number }[];
  filter: boolean;
}
/** Levels 0 to 255 over `ROWS` moments and the bands from 50 Hz to 15 kHz, 255 the loudest. */
export type Ridges = number[][];
export interface View {
  fm8: Fm8View;
  /** Null until it is converted. */
  fs1r: { parts: (PartView | null)[]; sequence: boolean } | null;
  spectra: { fm8: Ridges; fs1r: Ridges | null };
}

const ROWS = 30;
const SECONDS = 2.4;
const DOWN_DB = 54;
const POINTS = 48;
/** The FS1R's voice filter switch of a part, in the performance. */
const FILTER_SWITCH = 192 + 7;

function fm8View(preset: Fm8Preset): Fm8View {
  const weights = fm8MorphWeights(preset);
  const isOn = (name: (typeof FM8_OPERATORS)[number]): boolean => preset.corners.some((corner, i) => weights[i]! > 0 && corner.operators[name].on !== 0);
  const operators = FM8_OPERATORS.slice(0, 8).map((name, i) => {
    const on = isOn(name);
    if (i > 5) return { name, on, ratio: 0, offset: 0, wave: null };
    const wave = fm8WaveformAt(preset, i);
    return { name, on, ...fm8OperatorAt(preset, i), wave: Array.from({ length: POINTS }, (_, k) => Math.round(100 * fm8WaveAt(wave, (2 * Math.PI * k) / POINTS)) / 100) };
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

function partView(voice: Uint8Array, filter: boolean): PartView {
  const { algorithm } = commonOf(voice);
  const { outputs, feedback } = algorithms[algorithm]!;
  const operators = Array.from({ length: 8 }, (_, o) => {
    const { level, form } = voicedOf(voice, o);
    return { level, form, noise: unvoicedOf(voice, o).level };
  });
  return { algorithm: algorithm + 1, outputs, feedback, operators, filter };
}

function ridges(sound: Heard): Ridges {
  const rows = bandsOf(sound);
  const loudest = Math.max(1e-20, ...rows.map((row) => Math.max(...row)));
  return Array.from({ length: ROWS }, (_, i) => {
    const row = rows[Math.min(rows.length - 1, Math.round((i * (rows.length - 1)) / (ROWS - 1)))]!;
    return Array.from(row, (power) => Math.round(255 * Math.max(0, 1 + (10 * Math.log10(power / loudest + 1e-12)) / DOWN_DB)));
  });
}

export function viewOf(engine: Fs1r, preset: Uint8Array, fs1: Uint8Array | null): View {
  const read = readNfm8(preset);
  if (!read.ok) throw new Error("nothing to draw");
  const note = { pitch: 48, velocity: 100 };
  const fm8 = fm8View(read.preset);
  const before = ridges(playFm8(read.preset, { ...note, seconds: SECONDS, keyOffSeconds: 1.8, seed: 1 }));
  if (!fs1) return { fm8, fs1r: null, spectra: { fm8: before, fs1r: null } };
  const { patch } = readFs1(fs1);
  if (!patch) throw new Error("nothing to draw");
  const starts = 512;
  const { left, right } = engine.play({ fs1, events: [{ at: starts, bytes: [0x90, note.pitch, note.velocity] }, { at: starts + Math.round(1.8 * RATE), bytes: [0x80, note.pitch, 0] }], samples: starts + Math.round(SECONDS * RATE), effects: false });
  return {
    fm8,
    fs1r: {
      parts: patch.voices.map((voice, part) => (partIsOff(patch.performance, part) ? null : partView(voice, (patch.performance[FILTER_SWITCH + 52 * part]! & 1) === 1))),
      sequence: patch.fseq !== undefined,
    },
    spectra: {
      fm8: before,
      fs1r: ridges({ left: left.subarray(starts), right: right.subarray(starts) }),
    },
  };
}
