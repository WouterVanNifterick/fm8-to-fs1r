// FM8 to FS1R, by Wouter van Nifterick
/// <reference lib="webworker" />
/** Converts one preset at a time, and works out what is drawn of it, away from the page's own thread. */

import wasmUrl from "../engine/fs1r.wasm?url";
import { Fs1r } from "../engine/fs1r";

import { compareOf, type Compared } from "./compare";
import { convertPreset, readInfo, type Outcome, type PresetInfo } from "./convertPreset";
import { viewOf, type View } from "./view";

export type Asked =
  | { id: number; ask: "convert"; name: string; bytes: Uint8Array; quick: boolean }
  | { id: number; ask: "view"; preset: Uint8Array; fs1: Uint8Array | null }
  | { id: number; ask: "compare"; preset: Uint8Array; fs1: Uint8Array }
  | { id: number; ask: "read"; presets: { name: string; bytes: Uint8Array }[] };
export type Told =
  | { id: number; told: "progress"; done: number; info?: PresetInfo }
  | { id: number; told: "converted"; outcome: Outcome }
  | { id: number; told: "viewed"; view: View }
  | { id: number; told: "compared"; sounds: Compared }
  | { id: number; told: "read"; infos: (PresetInfo | null)[] }
  | { id: number; told: "failed"; reason: string };

const engine = fetch(wasmUrl)
  .then((response) => {
    if (!response.ok) throw new Error(`the FS1R engine did not load (${response.status})`);
    return response.arrayBuffer();
  })
  .then((bytes) => WebAssembly.compile(bytes))
  .then((module) => Fs1r.from(module));
engine.catch(() => {});

const tell = (message: Told): void => postMessage(message);

onmessage = async ({ data }: MessageEvent<Asked>) => {
  const { id } = data;
  try {
    if (data.ask === "read") return tell({ id, told: "read", infos: data.presets.map(({ name, bytes }) => readInfo(name, bytes)) });
    const fs1r = await engine;
    if (data.ask === "convert") {
      const outcome = convertPreset(fs1r, { name: data.name, bytes: data.bytes, quick: data.quick, progress: (done, info) => tell({ id, told: "progress", done, info }) });
      tell({ id, told: "converted", outcome });
      return;
    }
    if (data.ask === "compare") return tell({ id, told: "compared", sounds: compareOf(fs1r, data.preset, data.fs1) });
    tell({ id, told: "viewed", view: viewOf(fs1r, data.preset, data.fs1) });
  } catch (error) {
    tell({ id, told: "failed", reason: error instanceof Error ? error.message : String(error) });
  }
};
