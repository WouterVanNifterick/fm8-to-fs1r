// FM8 to FS1R, by Wouter van Nifterick
/// <reference lib="webworker" />
/** Converts one preset at a time, and plays one to listen to, away from the page's own thread. */

import wasmUrl from "../engine/fs1r.wasm?url";
import { Fs1r, RATE } from "../engine/fs1r";

import { convertPreset, readInfo, type Outcome, type PresetInfo } from "./convertPreset";
import { phraseOf } from "./phrase";
import { viewOf, type View } from "./view";

export type Asked =
  | { id: number; ask: "convert"; name: string; bytes: Uint8Array; quick: boolean }
  | { id: number; ask: "view"; preset: Uint8Array; fs1: Uint8Array | null }
  | { id: number; ask: "read"; presets: { name: string; bytes: Uint8Array }[] }
  | { id: number; ask: "play"; fs1: Uint8Array; category: string | null };
export type Told =
  | { id: number; told: "progress"; done: number }
  | { id: number; told: "converted"; outcome: Outcome }
  | { id: number; told: "played"; left: Float32Array; right: Float32Array; rate: number }
  | { id: number; told: "viewed"; view: View }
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

const tell = (message: Told, transfer: Transferable[] = []): void => postMessage(message, { transfer });

onmessage = async ({ data }: MessageEvent<Asked>) => {
  const { id } = data;
  try {
    if (data.ask === "read") return tell({ id, told: "read", infos: data.presets.map(({ name, bytes }) => readInfo(name, bytes)) });
    const fs1r = await engine;
    if (data.ask === "convert") {
      const outcome = convertPreset(fs1r, { name: data.name, bytes: data.bytes, quick: data.quick, progress: (done) => tell({ id, told: "progress", done }) });
      tell({ id, told: "converted", outcome });
      return;
    }
    if (data.ask === "view") return tell({ id, told: "viewed", view: viewOf(fs1r, data.preset, data.fs1) });
    const { events, seconds } = phraseOf(data.category);
    const { left, right } = fs1r.play({ fs1: data.fs1, events, samples: Math.round(seconds * RATE), effects: true });
    tell({ id, told: "played", left, right, rate: RATE }, [left.buffer, right.buffer]);
  } catch (error) {
    tell({ id, told: "failed", reason: error instanceof Error ? error.message : String(error) });
  }
};
