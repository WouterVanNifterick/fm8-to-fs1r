// FM8 to FS1R, by Wouter van Nifterick
/**
 * Converts presets as the page does and holds each beside a conversion made before.
 *
 *   tsx tools/compare.ts <presets> <converted .fs1 folder> <every n-th> <which>
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { readNfm8 } from "../src/converter/fm8/readNfm8";
import { bandsOf, distanceDb } from "../src/converter/judge/distance";
import { playFm8 } from "../src/converter/judge/fm8Player";
import { loudestLufs } from "../src/converter/fm8/loudness";
import { convertPreset } from "../src/core/convertPreset";
import { Fs1r, RATE } from "../src/engine/fs1r";

const [presets, reference, every, which] = [process.argv[2]!, process.argv[3]!, Number(process.argv[4]), Number(process.argv[5])];
const quick = process.argv.includes("--quick");
const engine = await Fs1r.from(new WebAssembly.Module(readFileSync(new URL("../src/engine/fs1r.wasm", import.meta.url))));
const rows = JSON.parse(readFileSync(path.join(reference, "report.json"), "utf8")) as { file: string; report?: object; way?: string; measured?: Record<string, number>; loudness?: { after: number } }[];
const hear = (fs1: Uint8Array, effects: boolean) => {
  const { left, right } = engine.play({ fs1, events: [{ at: 512, bytes: [0x90, 60, 100] }], samples: 572 + Math.round(2.4 * RATE), effects });
  return { left: left.subarray(572), right: right.subarray(572) };
};
for (const row of rows.filter((_, i) => i % every === which)) {
  const name = row.file.replaceAll("\\", "/");
  const bytes = new Uint8Array(readFileSync(path.join(presets, name)));
  const started = Date.now();
  const made = convertPreset(engine, { name: path.basename(name, ".nfm8"), bytes, quick });
  const seconds = (Date.now() - started) / 1000;
  if (!made.ok || !row.report) {
    console.log(JSON.stringify({ name, seconds, refused: made.ok ? "only before" : row.report ? `only now: ${made.reason}` : "both" }));
    continue;
  }
  const before = new Uint8Array(readFileSync(path.join(reference, name.replace(/\.nfm8$/i, ".fs1"))));
  const read = readNfm8(bytes);
  if (!read.ok) throw new Error(name);
  const should = [bandsOf(playFm8(read.preset, { pitch: 60, velocity: 100, seconds: 2.4, seed: 1 }))];
  const [was, is] = [before, made.fs1].map((fs1) => distanceDb(should, [bandsOf(hear(fs1, false))]));
  const lufs = [before, made.fs1].map((fs1) => { const { left, right } = hear(fs1, true); return Math.round(10 * loudestLufs(left, right, RATE)) / 10; });
  const differs = before.length === made.fs1.length ? before.reduce((n, byte, i) => n + (byte === made.fs1[i] ? 0 : 1), 0) : -1;
  console.log(JSON.stringify({ name, seconds: Math.round(seconds * 10) / 10, was: Math.round(100 * was!) / 100, is: Math.round(100 * is!) / 100, lufs, differs, way: [row.way, made.way], measured: [row.way && row.measured?.[row.way], made.distance], loud: [row.loudness?.after, Math.round(10 * made.loudness) / 10] }));
}
