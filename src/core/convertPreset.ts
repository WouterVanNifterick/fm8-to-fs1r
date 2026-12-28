// FM8 to FS1R, by Wouter van Nifterick
/** One FM8 preset, from the bytes of its file to a finished FS1R performance. */

import { convertFm8 } from "../converter/fm8/convert";
import { readNfm8 } from "../converter/fm8/readNfm8";
import type { NiSoundInfo } from "../converter/fm8/container";
import { creatorsOf, fs1rCategoryOf, tagsOf } from "../converter/fm8/soundInfo";
import type { Fs1r } from "../engine/fs1r";

import { withKnobs } from "./knobs";
import { level } from "./level";
import { hasVersions, nearest, type Converted } from "./nearest";
import { lookOf, type Look } from "./view";

export interface PresetInfo {
  /** The name the preset has in FM8. */
  name: string;
  creators: string[];
  comment: string;
  tags: string[];
  /** The FS1R's category, by the code its display shows. */
  category: string | null;
}

export interface ConvertedPreset {
  fs1: Uint8Array;
  info: PresetInfo;
  grade: Converted["report"]["grade"];
  notes: { item: string; weight: string; text: string }[];
  /** dB from FM8, where versions were compared. */
  distance: number | null;
  way: string;
  /** By part, the letter of FM8's operator each of the eight operators plays. */
  plays: (string | null)[][];
  /** Where FM8's effects went, "dropped" or a block and type of the FS1R. */
  effects: { effect: string; place: string }[];
  look: Look;
  loudness: number;
}

export type Outcome = ({ ok: true } & ConvertedPreset) | { ok: false; reason: string };

export interface ConvertRequest {
  /** The file's name without its extension. */
  name: string;
  bytes: Uint8Array;
  /** Without the slow last fit of the sound and without comparing versions. */
  quick?: boolean;
  /** How far along it is, 0 to 1, and first of all what the preset says of itself. */
  progress?: (done: number, info?: PresetInfo) => void;
}

/** What a preset says of itself, null when it is not one. */
export function readInfo(name: string, bytes: Uint8Array): PresetInfo | null {
  const read = readNfm8(bytes);
  return read.ok ? infoOf(read, name) : null;
}

const infoOf = ({ info }: { info?: NiSoundInfo | null }, name: string): PresetInfo => ({
  name: info?.name.trim() || name,
  creators: info ? creatorsOf(info) : [],
  comment: info?.comment.trim() ?? "",
  tags: info ? tagsOf(info.tags) : [],
  category: (info && fs1rCategoryOf(info.tags)?.code) ?? null,
});

export function convertPreset(engine: Fs1r, { name, bytes, quick = false, progress = () => {} }: ConvertRequest): Outcome {
  const read = readNfm8(bytes);
  if (!read.ok) return { ok: false, reason: read.reason };
  const category = read.info ? fs1rCategoryOf(read.info.tags) : null;
  const info = infoOf(read, name);
  progress(0.05, info);
  const options = { name, ...(category ? { category: category.value } : {}), ...(quick ? { refit: false } : {}) };
  let converted = convertFm8(read.preset, options);
  if (!converted.ok) return { ok: false, reason: converted.reason };
  progress(0.4);
  let [way, distance] = ["its own", null as number | null];
  if (!quick && hasVersions(converted.report)) {
    const found = nearest(engine, read.preset, options, converted, (part) => progress(0.4 + 0.5 * part));
    ({ converted, way } = found);
    const measured = found.measured[way];
    distance = Number.isFinite(measured) ? measured! : null;
  }
  progress(0.92);
  const drives = converted.report.effects.some(({ place }) => /^insertion: .*(Overdrive|Distortion|Amp)/.test(place));
  const { fs1: levelled, after } = level(engine, converted.fs1, { bass: category?.code === "Ba", drives });
  const fs1 = withKnobs(levelled);
  const look = lookOf(engine, read.preset, fs1);
  progress(1);
  const { grade, notes, parts, effects } = converted.report;
  return { ok: true, fs1, info, grade, notes: notes.map(({ item, weight, text }) => ({ item, weight, text })), distance, way, plays: parts.map(({ plays }) => plays), effects: effects.map(({ effect, place }) => ({ effect, place })), look, loudness: after };
}
