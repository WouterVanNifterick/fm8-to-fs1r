// FM8 to FS1R, by Wouter van Nifterick
/**
 * What a preset's file says about it, as an FS1R performance and a `.synp` keep it: the browser's tags as
 * the FS1R's own category, the author's name in one spelling, and the tags that say something of the sound.
 *
 * FM8's tags have two levels, and a preset has both of the ones it is filed under ("Synth Lead", "Soft Lead"). The
 * narrower one names the instrument where it names one, so it is looked at first. The table is ours: FM8 has no
 * category of the FS1R's..
 */

import { FS1R_CATEGORY } from "../fs1r/category";

import type { NiSoundInfo } from "./container";

type Category = keyof typeof FS1R_CATEGORY;

/** Tags that name an instrument, the narrow ones first: the first a preset has decides. */
const BY_TAG: readonly (readonly [Category, readonly string[]])[] = [
  ["Vo", ["Synth Choir", "Male Choir", "Solo Voice", "Vox Lead", "Vocal"]],
  ["Pi", ["Flute", "Synthetic Flute", "Airy Flute", "Pan Pipe"]],
  ["Rd", ["Reed Instruments", "Oboe", "Bassoon", "Clarinet"]],
  ["Br", ["Synthetic Brass", "Brass Ensemble", "Trumpet", "French Horn", "Trombone", "Brass"]],
  ["Et", ["Koto", "Sitar"]],
  ["Gt", ["Digital Guitar", "Distorted E-Guitar", "Clean E-Guitar", "Acoustic Guitar", "Mandolin", "Guitar"]],
  ["Or", ["Digital Organ", "Electric Organ", "Pipe Organ", "Other Organ", "Reed Organ", "Accordion", "Organ"]],
  ["Dr", ["Drum Pattern", "Kick Drum", "Snare Drum", "Closed Hihat", "Open Hihat", "Clap", "Tom", "Cymbal", "Ride", "Drums"]],
  ["Sq", ["Percussion Loop", "Melodic Sequences", "Other Sequences", "Bass Line"]],
  ["Cp", ["Glockenspiel", "Vibraphone", "Marimba", "Xylophone", "Bell", "Chime", "Other Mallet", "Mallet Instruments"]],
  ["Pf", ["Digital Piano", "Electric Piano", "Grand Piano", "Harpsichord", "Clavinet", "Other Piano/Keys", "Piano/Keys"]],
  ["St", ["Synth Strings", "Bowed Strings", "Violin", "Harp", "Other Plucked Strings", "Plucked Strings"]],
  ["Ba", ["Bass"]],
  ["Ld", ["Synth Lead"]],
  ["Pd", ["Synth Pad"]],
  ["Pc", ["Gong", "Cowbell", "Bongo", "Shaker", "Small Metal", "Metal", "Other Percussion", "Percussion"]],
  ["Se", ["Noise", "Wind & Noise", "Water", "Shots", "Sound Effects"]],
  ["Fx", ["Soundscapes", "Sweeps & Swells", "Stabs & Hits", "FX Synth", "Other FX"]],
  ["Sq", ["Sequence/Loop", "Arpeggiated"]],
  ["Co", ["Combination", "Multitrack"]],
  ["Sc", ["Synth Misc", "Percussive Synth", "Classic Synth"]],
];

/** The FS1R category a preset's tags put it in; null where none names an instrument. */
export function fs1rCategoryOf(tags: readonly string[]): { code: Category; value: number } | null {
  const has = new Set(tags);
  const found = BY_TAG.find(([, names]) => names.some((name) => has.has(name)));
  return found ? { code: found[0], value: FS1R_CATEGORY[found[0]] } : null;
}

/** Names the presets spell in more than one way, or by initials. */
const AUTHORS: Readonly<Record<string, string>> = {
  "Marion Freudentaler": "Marion Freudenthaler",
  "Steffen Müller": "Steffen Mueller",
  NI: "Native Instruments",
};

/** The people who made a preset, each by one spelling; the vendor where the file names nobody. */
export function creatorsOf(info: Pick<NiSoundInfo, "author" | "vendor">): string[] {
  const names = info.author.split("/").map((name) => name.trim()).filter(Boolean);
  return (names.length > 0 ? names : [info.vendor.trim()].filter(Boolean)).map((name) => AUTHORS[name] ?? name);
}

/** FM8's tags that say how a sound behaves, as VST3's musical character has them; the others go over as they are. */
const CHARACTER: Readonly<Record<string, string>> = {
  Synthetic: "character:Digital",
  Processed: "character:Processed",
  Percussive: "character:Percussive",
  "Long Release": "character:Long Release",
  "Long/Evolving": "character:Moving",
  "Slow Attack": "character:Slow",
  Dry: "character:Dry",
  Monophonic: "character:Mono",
  "Glide/Pitch Mod": "character:Glide",
};

export const tagsOf = (tags: readonly string[]): string[] => [...new Set(tags.map((tag) => CHARACTER[tag] ?? tag))];
