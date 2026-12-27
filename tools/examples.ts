// FM8 to FS1R, by Wouter van Nifterick
/**
 * Makes the page's example sounds, all of our own, and what the page shows of them: `src/ui/examples.json`. With a folder,
 * also the presets themselves there.
 *
 *   tsx tools/examples.ts [folder]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import type { Fm8OperatorName, Fm8Preset } from "../src/converter/fm8/model";
import { convertPreset } from "../src/core/convertPreset";
import { viewOf } from "../src/core/view";
import { Fs1r } from "../src/engine/fs1r";
import { route, silent } from "../test/support/presets";
import { TEST_SOUND_INFO, writeNfm8 } from "../test/support/writeNfm8";

interface Op {
  ratio?: number;
  wave?: number;
  /** Attack, decay and release in ms, and the level held. */
  env?: [attack: number, decay: number, sustain: number, release: number];
}
const sound = (name: string, tags: string[], links: string[], operators: Partial<Record<Fm8OperatorName, Op>>, change: (preset: Fm8Preset) => void = () => {}) => ({ name, tags, links, operators, change });
const EXAMPLES = [
  sound("Tin Bells", ["Bells", "Digital"], ["A>B 30", "B>F 44", "C>D 38", "D>Out 45", "F>Out 80"], { A: { ratio: 7, env: [1, 300, 0, 200] }, B: { ratio: 3.5, env: [1, 1400, 0.05, 900] }, C: { ratio: 5.19, env: [1, 700, 0, 400] }, D: { ratio: 2, env: [1, 1800, 0, 900] }, F: { env: [1, 3200, 0, 1200] } }),
  sound("Rubber Bass", ["Bass", "Digital"], ["A>B 35", "B>F 58", "E>F 40", "F>F 18", "F>Out 85"], { A: { ratio: 2, env: [1, 120, 0.1, 80] }, B: { env: [1, 380, 0.25, 120] }, E: { ratio: 0.5, env: [1, 900, 0.5, 120] }, F: { env: [1, 2400, 0.5, 140] } }),
  sound("Slow Glass", ["Synth Pad", "Warm"], ["A>C 30", "B>D 34", "E>F 26", "C>Out 60", "D>Out 60", "F>Out 55"], { A: { ratio: 2.003, env: [1800, 2000, 0.7, 1500] }, B: { ratio: 3.01, env: [2500, 2000, 0.5, 1500] }, E: { ratio: 1, wave: 1, env: [900, 2000, 0.8, 1500] }, C: { ratio: 1.002, env: [700, 1000, 0.9, 1600] }, D: { ratio: 0.998, env: [900, 1000, 0.9, 1600] }, F: { ratio: 2, env: [1200, 1000, 0.7, 1600] } }, (preset) => { preset.globals.unisonVoices = 2; }),
  sound("Tine Piano", ["Piano/Keys", "Digital"], ["A>B 42", "C>D 36", "E>F 30", "B>Out 45", "D>Out 66", "F>Out 66"], { A: { ratio: 14, env: [1, 160, 0, 80] }, B: { env: [1, 900, 0, 200] }, C: { ratio: 1, env: [1, 1600, 0.1, 200] }, D: { env: [1, 2600, 0, 240] }, E: { ratio: 1, env: [1, 1200, 0.1, 200] }, F: { ratio: 1.002, env: [1, 2400, 0, 240] } }),
  sound("Paper Reed", ["Woodwinds", "Digital"], ["A>F 46", "B>F 30", "E>E 25", "E>Out 32", "F>Out 80"], { A: { ratio: 3, env: [40, 300, 0.7, 90] }, B: { ratio: 1, env: [25, 200, 0.8, 90] }, E: { ratio: 2, env: [60, 300, 0.7, 90] }, F: { env: [30, 200, 0.9, 110] } }),
  sound("Brass Knob", ["Brass", "Digital"], ["A>B 40", "B>F 52", "C>D 50", "D>Out 58", "F>Out 72"], { A: { env: [60, 400, 0.6, 120] }, B: { env: [70, 500, 0.7, 140] }, C: { ratio: 1.003, env: [90, 500, 0.7, 140] }, D: { ratio: 1.003, env: [25, 300, 0.9, 160] }, F: { env: [20, 300, 0.9, 160] } }),
];

const engine = await Fs1r.from(new WebAssembly.Module(readFileSync(new URL("../src/engine/fs1r.wasm", import.meta.url))));
const made = EXAMPLES.map(({ name, tags, links, operators, change }) => {
  const preset = route(silent(), [0, 1, 2, 3], ...links);
  for (const [key, { ratio = 1, wave = 0, env }] of Object.entries(operators) as [Fm8OperatorName, Op][]) {
    for (const corner of preset.corners) Object.assign(corner.operators[key], { ratio: Math.fround(ratio), waveform: wave });
    preset.operators[key].parameters.keySync = 1;
    preset.operators[key].parameters.velocitySensitivity = 30;
    if (env) {
      const [attack, decay, sustain, release] = env;
      preset.operators[key].envelope = { time: [attack, decay, release], level: [1, sustain, 0], slope: [0.5, Math.fround(0.75), Math.fround(0.75)] };
    }
  }
  change(preset);
  const bytes = writeNfm8(preset, { info: { ...TEST_SOUND_INFO, name, author: "Wouter van Nifterick", comment: "", tags, bank: ["FM8", "Examples"] } });
  const outcome = convertPreset(engine, { name, bytes });
  if (!outcome.ok) throw new Error(`${name}: ${outcome.reason}`);
  console.log(name, outcome.grade, outcome.distance, outcome.way, outcome.loudness.toFixed(1), outcome.notes.length);
  return { outcome, bytes, view: viewOf(engine, bytes, outcome.fs1) };
});
writeFileSync(new URL("../src/ui/examples.json", import.meta.url), JSON.stringify(made.map(({ outcome, view }) => ({ name: outcome.info.name, category: outcome.info.category, fs1: Buffer.from(outcome.fs1).toString("base64"), view }))));
const folder = process.argv[2];
if (folder) {
  mkdirSync(folder, { recursive: true });
  for (const { outcome, bytes } of made) writeFileSync(`${folder}/${outcome.info.name}.nfm8`, bytes);
}
