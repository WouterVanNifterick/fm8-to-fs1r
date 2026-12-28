// FM8 to FS1R, by Wouter van Nifterick
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { compareOf } from "../src/core/compare";
import { convertPreset } from "../src/core/convertPreset";
import { presetsOf } from "../src/core/dropped";
import { viewOf } from "../src/core/view";
import { CONVERTED_BY, makePacks, PATCHES_A_PACK } from "../src/core/pack";
import { readFs1, writeFs1 } from "../src/converter/fs1r/fs1v/fs1";
import { readZipEntries } from "../src/converter/synp/zip";
import { Fs1r } from "../src/engine/fs1r";
import { turned } from "../src/engine/knobs";

import { route, silent } from "./support/presets";
import { writeNfm8 } from "./support/writeNfm8";

const engine = await Fs1r.from(new WebAssembly.Module(readFileSync(new URL("../src/engine/fs1r.wasm", import.meta.url))));
const bell = (): Uint8Array => writeNfm8(route(silent(), [0, 1, 2, 3], "E>F 40", "F>Out 80"));
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const made = (name: string) => {
  const outcome = convertPreset(engine, { name, bytes: bell(), quick: true });
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome;
};

/** One conversion for the tests that only need one: each takes seconds. */
const first = made("Bell");

describe("convertPreset", () => {
  it("makes FS1R bulks that sound", () => {
    const { fs1 } = first;
    expect([...fs1.subarray(0, 4)]).toEqual([0xf0, 0x43, 0x00, 0x5e]);
    expect(fs1.at(-1)).toBe(0xf7);
    const { left } = engine.play({ fs1, events: [{ at: 0, bytes: [0x90, 60, 100] }], samples: 22050, effects: true });
    expect(left.reduce((most, x) => Math.max(most, Math.abs(x)), 0)).toBeGreaterThan(0.01);
  });
  it("makes the same each time", () => {
    expect(made("Bell").fs1).toEqual(first.fs1);
  });
  it("gives a reason for what it cannot convert", () => {
    expect(convertPreset(engine, { name: "x", bytes: new TextEncoder().encode("hello world, not a preset"), quick: true })).toMatchObject({ ok: false });
    expect(convertPreset(engine, { name: "x", bytes: writeNfm8(silent()), quick: true })).toMatchObject({ ok: false });
  });
});

describe("playing live", () => {
  const strike = (change: readonly number[][] = []): { sound: Float32Array; levels: Float32Array } => {
    engine.load(first.fs1);
    for (const message of [...change, [0x90, 60, 100]]) engine.send(message);
    const [sound, right] = [new Float32Array(11025), new Float32Array(11025)];
    // In the audio thread's blocks, which are not the engine's.
    for (let at = 0; at < sound.length; at += 100) engine.render(sound.subarray(at, at + 100), right.subarray(at, at + 100));
    return { sound, levels: engine.levels() };
  };
  it("sounds, tells the operators' levels and takes the knobs", () => {
    const { sound, levels } = strike();
    expect(Math.max(...sound)).toBeGreaterThan(0.01);
    expect(levels[first.plays[0]!.indexOf("F")]).toBeGreaterThan(-40);
    expect(strike().sound).toEqual(sound);
    expect(strike(turned("FM", 0)).sound).not.toEqual(sound);
    expect(strike(turned("FM", 64)).sound).toEqual(sound);
    // The assignments to the knobs themselves change nothing at rest.
    const { patch } = readFs1(first.fs1.slice());
    for (const voice of patch!.voices) voice.fill(0, 0x40, 0x54);
    const without = engine.play({ fs1: writeFs1(patch!), events: [{ at: 0, bytes: [0x90, 60, 100] }], samples: 11025, effects: true });
    expect(without.left).toEqual(engine.play({ fs1: first.fs1, events: [{ at: 0, bytes: [0x90, 60, 100] }], samples: 11025, effects: true }).left);
  });
});

describe("compareOf", () => {
  it("has the note on both, equally loud, and over at the end", () => {
    const { fm8, fs1r } = compareOf(engine, bell(), first.fs1);
    const power = ({ left, right }: { left: Float32Array; right: Float32Array }): number => [...left, ...right].reduce((sum, x) => sum + x * x, 0);
    expect(fs1r.left.length).toBe(fm8.left.length);
    expect(power(fs1r) / power(fm8)).toBeCloseTo(1, 1);
    for (const { left } of [fm8, fs1r]) {
      expect(left.reduce((most, x) => Math.max(most, Math.abs(x)), 0)).toBeGreaterThan(0.05);
      expect(Math.abs(left.at(-1)!)).toBeLessThan(1e-3);
    }
  });
});

describe("what a conversion says on the way", () => {
  it("is first of all what the preset is", () => {
    const said: (string | undefined)[] = [];
    convertPreset(engine, { name: "Bell", bytes: bell(), quick: true, progress: (_, info) => said.push(info?.name) });
    expect(said[0]).toBe(first.info.name);
  });
});

describe("lookOf", () => {
  it("has a distance for a sound that is over at once", () => {
    const click = route(silent(), [0, 1, 2, 3], "F>Out 80");
    Object.assign(click.operators.F.envelope, { time: [1, 15, 1], level: [1, 0, 0] });
    const outcome = convertPreset(engine, { name: "Click", bytes: writeNfm8(click), quick: true });
    expect(outcome.ok && outcome.look.apart).toBeGreaterThan(0);
    expect(outcome.ok && outcome.look.apart).toBeLessThan(20);
  });
});

describe("viewOf", () => {
  it("draws both sounds at one level, and FM8's alone before it is converted", () => {
    const { curves, fs1r, offset } = viewOf(engine, bell(), first.fs1);
    const mean = (values: readonly number[]): number => values.reduce((sum, one) => sum + 10 ** (one / 10), 0) / values.length;
    expect(Math.max(...curves.fm8.bands)).toBe(0);
    expect(Math.abs(10 * Math.log10(mean(curves.fm8.time) / mean(curves.fs1r!.time)))).toBeLessThan(0.5);
    expect(Math.abs(offset)).toBeLessThan(6);
    expect(first.plays[0]).toContain("F");
    const plays = first.plays[0]!.indexOf("F");
    expect(Math.max(...fs1r!.parts[0]!.operators[plays]!.envelope)).toBe(100);
    expect(viewOf(engine, bell(), null).curves).toEqual({ fm8: curves.fm8, fs1r: null });
  });
});

describe("makePacks", () => {
  it("names the converter in the pack and in every patch", async () => {
    const one = first;
    const packs = await makePacks([{ ...one, file: "a/Bell.nfm8" }, { ...one, file: "b/Bell.nfm8" }], { title: "My sounds" });
    expect(packs.map(({ name }) => name)).toEqual(["My sounds.synpack"]);
    const files = new Map((await readZipEntries(packs[0]!.bytes, { files: 100, bytes: 1e7 })).map(({ name, data }) => [name, data] as const));
    const pack = JSON.parse(text(files.get("my-sounds/pack.json")!));
    expect(pack.vendor).toBe(CONVERTED_BY);
    expect(CONVERTED_BY).toBe("Wouter van Nifterick");
    const metas = [...files].filter(([name]) => name.endsWith("meta.json")).map(([, bytes]) => JSON.parse(text(bytes)));
    expect(metas).toHaveLength(2);
    for (const meta of metas) {
      expect(meta.description).toContain(`Converted by ${CONVERTED_BY}`);
      expect(meta.provenance.convertedBy).toBe(CONVERTED_BY);
    }
    expect(new Set(metas.map(({ uid }) => uid)).size).toBe(2);
  });
  it("splits what has no program number left into another file", async () => {
    const one = first;
    const many = Array.from({ length: PATCHES_A_PACK + 1 }, (_, i) => ({ ...one, file: `${i}.nfm8` }));
    expect(await makePacks(many, { title: "Many" })).toHaveLength(2);
  });
});

describe("presetsOf", () => {
  it("takes the presets and names the rest", async () => {
    const file = (name: string, bytes: Uint8Array) => ({ path: name, file: new File([bytes as Uint8Array<ArrayBuffer>], name) });
    const { presets, others } = await presetsOf([file("Bell.nfm8", bell()), file("notes.txt", new Uint8Array(2))]);
    expect(presets.map(({ path }) => path)).toEqual(["Bell.nfm8"]);
    expect(others).toEqual(["notes.txt"]);
  });
});
