// FM8 to FS1R, by Wouter van Nifterick
/**
 * Converted presets as a `.synpack`: one zip with the pack's facts, its cover and a patch for each preset
 * (https://github.com/WouterVanNifterick/synp, spec/format.md). FSVR and FS1x read it.
 */

import { FS1R_CATEGORY_TO_SYNP } from "../converter/synp/categories";
import { newUid, type SynpMeta } from "../converter/synp/meta";
import { itemRow, SYNPACK_INDEX_COLUMNS, SYNPACK_INDEX_FORMAT, SYNPACK_INDEX_VERSION, type SynpackFile } from "../converter/synp/packIndex";
import { synpContent, synpEntries } from "../converter/synp/synp";
import { deflateRaw, writeZip, zipTime, type ZipFileEntry } from "../converter/synp/zip";

import type { ConvertedPreset } from "./convertPreset";

/** Who converted them: in every patch and every pack. */
export const CONVERTED_BY = "Wouter van Nifterick";
export const PAGE = "https://woutervannifterick.github.io/fm8-to-fs1r/";

/** Program numbers have three digits, from 001; a pack with more patches goes into several files. */
export const PATCHES_A_PACK = 999;

export interface PackPatch extends Pick<ConvertedPreset, "fs1" | "info" | "grade" | "notes"> {
  /** The preset's file, by its path as it was dropped. */
  file: string;
}

export interface PackFile {
  name: string;
  bytes: Uint8Array;
}

const encoder = new TextEncoder();
const json = (value: unknown): Uint8Array => encoder.encode(`${JSON.stringify(value, null, 2)}\n`);
const sha256 = async (bytes: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
/** The same patch gets the same id each time, so a star a player gave it stays. */
const UID_TIME = Date.UTC(2026, 11, 27);
const uidOf = async (seed: Uint8Array): Promise<string> => newUid(UID_TIME, (await sha256(seed)).subarray(0, 10));

/** A name as a file name every system takes. */
export function fileName(name: string): string {
  const safe = name.normalize("NFC").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 80);
  return safe === "" ? "Untitled" : safe;
}

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** What the player shows with a patch: its author's words, who made it, who converted it, and what the FS1R does differently. */
export function describe({ info, notes }: Pick<PackPatch, "info" | "notes">): string {
  const about = new Map<string, Set<string>>();
  for (const note of notes) {
    if (note.weight !== "major") continue;
    const [, operator, rest] = /^operator ([A-FXZ]) ?(.*)$/.exec(note.item) ?? [];
    const key = operator ? `${rest || "sound"} of an operator` : note.item;
    const text = operator ? (/repeats/.test(note.text) ? "a stretch that repeats is held on its mean level" : "only near FM8's") : note.text;
    about.set(key, (about.get(key) ?? new Set()).add(text));
  }
  const said = [...about].map(([item, texts]) => `- ${item}: ${[...texts].join("; ")}`);
  const lines = info.comment ? [info.comment, ""] : [];
  lines.push(`Converted by ${CONVERTED_BY} from the FM8 preset "${info.name}"${info.creators.length > 0 ? ` by ${info.creators.join(" and ")}` : ""}.`);
  if (said.length > 0) lines.push("", "What the FS1R does differently:", ...said.slice(0, 6), ...(said.length > 6 ? [`- and ${said.length - 6} more`] : []));
  return lines.join("\n");
}

async function patchMeta(patch: PackPatch, title: string): Promise<SynpMeta> {
  const { info, grade } = patch;
  const shared = info.category ? FS1R_CATEGORY_TO_SYNP[info.category] : undefined;
  return {
    format: "synp",
    version: 1,
    uid: await uidOf(patch.fs1),
    name: info.name,
    kind: "performance",
    synth: "fs1r",
    ...(shared ? { category: [shared], categoryNative: info.category! } : {}),
    creators: info.creators,
    description: describe(patch),
    tags: info.tags,
    primary: true,
    payload: [{ file: "patch.syx", type: "sysex", holds: ["performance", "voice"] }],
    origin: { instrument: "FM8", maker: "Native Instruments", file: patch.file },
    provenance: { made: "translation", from: `FM8, ${title}`, owner: "third-party", cleared: false, notes: `Converted by ${CONVERTED_BY}. The conversion is ${grade}.`, convertedBy: CONVERTED_BY, tool: PAGE },
    licence: "The original preset's author's",
  };
}

export interface PackOptions {
  title: string;
  /** A PNG for a number of patches, or none. */
  cover?: (count: number, title: string) => Promise<Uint8Array | null>;
  progress?: (done: number) => void;
}

/** The patches as one `.synpack`, or as several where there are more than a pack can number. */
export async function makePacks(patches: readonly PackPatch[], { title, cover, progress = () => {} }: PackOptions): Promise<PackFile[]> {
  const sorted = [...patches].sort((a, b) => natural.compare(a.info.name, b.info.name) || natural.compare(a.file, b.file));
  const volumes = Array.from({ length: Math.ceil(sorted.length / PATCHES_A_PACK) }, (_, i) => sorted.slice(i * PATCHES_A_PACK, (i + 1) * PATCHES_A_PACK));
  const files: PackFile[] = [];
  let done = 0;
  for (const [i, volume] of volumes.entries()) {
    const own = volumes.length > 1 ? `${title} ${i + 1}` : title;
    const image = cover ? await cover(volume.length, own) : null;
    files.push({ name: `${fileName(own)}.synpack`, bytes: await onePack(volume, own, image, () => progress(++done / sorted.length)) });
  }
  return files;
}

async function onePack(patches: readonly PackPatch[], title: string, cover: Uint8Array | null, step: () => void): Promise<Uint8Array> {
  const now = zipTime();
  const id = fileName(title).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "fm8-presets";
  const entries: ZipFileEntry[] = [];
  const files: SynpackFile[] = [];
  const items: unknown[][] = [];
  const uids = new Set<string>();
  for (const [at, patch] of patches.entries()) {
    const meta = await patchMeta(patch, title);
    // The same preset twice in one pack: each has an id of its own.
    if (uids.has(meta.uid!)) meta.uid = await uidOf(encoder.encode(`${meta.uid} ${patch.file} ${at}`));
    uids.add(meta.uid!);
    const own = synpEntries({ meta, entries: new Map([["patch.syx", patch.fs1]]) }, now);
    const path = `${String(at + 1).padStart(3, "0")} ${fileName(meta.name)}.synp`;
    for (const entry of own) entries.push({ ...entry, name: `${id}/${path}/${entry.name}` });
    files.push([path, "synp", own.reduce((sum, { data }) => sum + data.length, 0), null, await synpContent(own.map(({ name, data }) => [name, data] as const))]);
    items.push(itemRow({
      key: `u:${meta.uid}`, file: at, entry: null, parent: null, section: "", name: meta.name, kind: "performance", synth: "fs1r",
      category: meta.category ?? [], categoryNative: meta.categoryNative ?? null, creators: meta.creators ?? [], tags: meta.tags ?? [],
      group: null, variant: null, primary: true, program: null, flags: 0, preview: false, generated: [], part: null, content: null,
    }));
    step();
  }
  const authors = new Map<string, number>();
  for (const { info } of patches) for (const name of info.creators) authors.set(name, (authors.get(name) ?? 0) + 1);
  const creators = [...authors].sort((a, b) => b[1] - a[1] || natural.compare(a[0], b[0])).map(([name]) => name);
  const pack = {
    schema: 2,
    id,
    uid: await uidOf(encoder.encode(items.map((row) => row[0]).join())),
    title,
    subtitle: `Converted by ${CONVERTED_BY}`,
    description: `${patches.length} FM8 ${patches.length === 1 ? "preset" : "presets"}, converted for the Yamaha FS1R by ${CONVERTED_BY}.\n\nThe sounds are the work of the designers credited with each patch. This conversion is unofficial: neither Native Instruments nor Yamaha has a part in it.`,
    vendor: CONVERTED_BY,
    creators,
    ...(cover ? { image: "cover.png" } : {}),
    accent: "#ff5a3c",
    category: [...new Set(patches.flatMap(({ info }) => (info.category ? [FS1R_CATEGORY_TO_SYNP[info.category]!] : [])))],
    tags: ["FM8", "FM", "conversion"],
    version: "1.0.0",
    owner: "third-party",
    licence: "The original presets' authors'",
    status: "released",
    origin: { tool: PAGE },
  };
  if (cover) {
    entries.push({ name: `${id}/cover.png`, data: cover, modified: now });
    files.push(["cover.png", "png", cover.length, [...(await sha256(cover))].map((byte) => byte.toString(16).padStart(2, "0")).join(""), null]);
  }
  const stamp = [...(await sha256(encoder.encode(JSON.stringify(files) + JSON.stringify(items))))].slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const index = { format: SYNPACK_INDEX_FORMAT, version: SYNPACK_INDEX_VERSION, stamp, pack: { ...pack, items: patches.length }, files, columns: SYNPACK_INDEX_COLUMNS, items };
  entries.push({ name: `${id}/index.json`, data: encoder.encode(`${JSON.stringify(index)}\n`), modified: now }, { name: `${id}/pack.json`, data: json(pack), modified: now });
  const packed = new Map<string, Uint8Array>();
  for (const { name, data } of entries) {
    if (name.endsWith(".png")) continue;
    const small = await deflateRaw(data);
    if (small.length < data.length) packed.set(name, small);
  }
  return writeZip(entries, ({ name }) => packed.get(name));
}
