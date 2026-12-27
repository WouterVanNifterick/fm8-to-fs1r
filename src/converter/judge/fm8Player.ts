// FM8 to FS1R, by Wouter van Nifterick
/**
 * A whole dry FM8 note from the laws in `src`, in stereo, with what the operators, X and Z do on the way written down.
 *
 * It is a measuring tool for the conversion, not a sound engine: FM8 here takes no preset from a host, so this stands
 * in for it, with the controllers at rest or anywhere, where a comparison wants any note, any velocity, one operator alone, or the cutoff at a moment. It has what
 * `fm8Sound` leaves out: LFOs, the pitch envelope, pans, Unison, and levels that glide between FM8's ticks. How near
 * FM8's own output it is. The waveforms are the laws of `fm8Waves.ts`.
 */

import { fm8SavedMatrix } from "../fm8/algorithmFit";
import { fm8CutoffHz, fm8FilterDamping, fm8LoopCoefficient } from "../fm8/fm8Filter";
import { fm8EnvelopeLevels, fm8EnvelopeShape, fm8Gain, fm8Index, fm8KeyScalingDb, fm8NoteHz, fm8SelfIndex } from "../fm8/fm8Laws";
import { FM8_LFO_CORNER_SEMITONES, FM8_LFO_LEVEL_DB, fm8ControllerGain, fm8ControllerSemitones, fm8Lfo, fm8LfoAway, fm8LfoDepth, fm8LfoFadeAt, fm8LfoHz, fm8LfoWaitSeconds, type Fm8Controllers } from "../fm8/fm8Lfo";
import { fm8PanGains, fm8UnisonVoices } from "../fm8/fm8Stack";
import { fm8WaveAt } from "../fm8/fm8Waves";
import { fm8NoiseSamples, fm8SaturatorShape } from "../fm8/fm8X";
import type { Fm8Preset } from "../fm8/model";
import { fm8GlobalsAt, fm8LinkWeights, fm8OperatorAt, fm8StartPhase, fm8WaveformAt } from "../fm8/morph";
import { fm8TimesAtMiddleC } from "../fm8/timeScaling";
import { fm8Velocity, fm8VelocityGain } from "../fm8/velocity";

export const FM8_PLAYER_RATE = 44100;
/** Samples from one reading of the envelopes and LFOs to the next. */
export const FM8_PLAYER_TICK = 44;

const [TICK, RATE] = [FM8_PLAYER_TICK, FM8_PLAYER_RATE];
const NODES = ["A", "B", "C", "D", "E", "F", "X", "Z"] as const;
const OPERATORS = [0, 1, 2, 3, 4, 5];
const [X, Z, OUT, PAN] = [6, 7, 8, 9];
const TAU = 2 * Math.PI;
/** The LFO waveform that is a new number a cycle. */
const SAMPLE_AND_HOLD = 32;

/** The 32 waveforms on the 128 points FM8 has them on, each with its first point again at the end. */
const POINTS = 128;
let tables: Float64Array | null = null;
function tableOf(): Float64Array {
  if (tables) return tables;
  return (tables = Float64Array.from({ length: 32 * (POINTS + 1) }, (_, i) => {
    const [wave, point] = [Math.floor(i / (POINTS + 1)), i % (POINTS + 1)];
    return fm8WaveAt(wave, (TAU * (point % POINTS)) / POINTS);
  }));
}

export interface Fm8PlayerOptions {
  /** The key, before the preset's Transpose. */
  pitch: number;
  velocity: number;
  seconds: number;
  keyOffSeconds?: number;
  /** Operators that do not start with the key start anywhere, by this seed; at 0 without it. */
  seed?: number;
  /** An LFO that runs free is this many seconds on at the key on: anywhere, in FM8. */
  lfoAhead?: number;
  /** Where the controllers stand; at rest without it. */
  controllers?: Fm8Controllers;
  /** Off: one voice in the middle. */
  unison?: boolean;
}

/** What a voice does, a point every `FM8_PLAYER_TICK` samples. */
export interface Fm8PlayerTrace {
  /** By operator A to F: its amplitude with everything in it, and its frequency in hertz. */
  operators: number[][];
  hertz: number[][];
  /** X's gain, and Z's cutoff in hertz. */
  x: number[];
  cutoff: number[];
  /** Semitones the LFOs and the pitch envelope have the note off. */
  semitones: number[];
}

export interface Fm8Played {
  left: Float64Array;
  right: Float64Array;
  /** Of the first voice. */
  trace: Fm8PlayerTrace;
  voices: number;
}

/** Z's two filters on one side. */
class SideOfZ {
  private low1 = 0;
  private band1 = 0;
  private low2 = 0;
  private band2 = 0;
  private first = 0;
  constructor(
    private readonly set: { damping1: number; damping2: number; scale1: number; scale2: number; mode1: number; mode2: number; routing: number; mix: number },
  ) {}
  next(x: number, g1: number, g2: number): number {
    const { damping1, damping2, scale1, scale2, mode1, mode2, routing, mix } = this.set;
    const high1 = scale1 * x - this.low1 - damping1 * this.band1;
    this.band1 += g1 * high1;
    this.low1 += g1 * this.band1;
    const one = through(this.low1, this.band1, high1, mode1);
    // In series the second filter hears the first a sample late.
    const high2 = (1 - routing) * scale2 * x + routing * this.first - this.low2 - damping2 * this.band2;
    this.band2 += g2 * high2;
    this.low2 += g2 * this.band2;
    this.first = one;
    return one * (1 - mix) + through(this.low2, this.band2, high2, mode2) * mix;
  }
}

function through(low: number, band: number, high: number, mode: number): number {
  const m = 0.02 * mode;
  return m < 1 ? low * (1 - m) + band * m : band * (2 - m) + high * (m - 1);
}

/** Numbers from 0 to 1, the same for a seed. */
function numbers(seed: number): () => number {
  let state = seed >>> 0;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export function playFm8(preset: Fm8Preset, options: Fm8PlayerOptions): Fm8Played {
  const samples = Math.round(options.seconds * RATE);
  const ticks = Math.ceil(samples / TICK) + 2;
  const { velocity, keyOffSeconds = Infinity } = options;
  const g = preset.globals;
  const at = fm8GlobalsAt(preset);
  const { amounts } = fm8SavedMatrix(preset);
  const random = numbers(options.seed ?? 1);
  const table = tableOf();
  const waveAt = (wave: number, cycles: number): number => {
    const place = (cycles - Math.floor(cycles)) * POINTS;
    const point = Math.floor(place);
    const from = table[wave * (POINTS + 1) + point]!;
    return from + (place - point) * (table[wave * (POINTS + 1) + point + 1]! - from);
  };
  /** What is left of a waveform on high notes: its first partial. */
  const fundamental = (wave: number): number => Array.from({ length: POINTS }, (_, k) => table[wave * (POINTS + 1) + k]! * Math.sin((TAU * k) / POINTS)).reduce((sum, one) => sum + one, 0) / (POINTS / 2);

  const left = new Float64Array(samples);
  const right = new Float64Array(samples);
  const note = options.pitch + Math.trunc(g.pitchTranspose);
  const voices = options.unison === false ? [{ semitones: 0, left: 1, right: 1 }] : fm8UnisonVoices(g.unisonVoices, g.unisonDetune, g.unisonPan);

  // What is the same in every voice.
  const waves = OPERATORS.map((i) => fm8WaveformAt(preset, i));
  const firsts = waves.map(fundamental);
  const ratios = OPERATORS.map((i) => fm8OperatorAt(preset, i));
  const gain = (from: number, to: number): number => fm8Gain(amounts[from]![to]!);
  const pans = NODES.map((_, i) => fm8PanGains(fm8LinkWeights(preset, i, PAN).reduce((sum, weight, corner) => sum + weight * preset.corners[corner]!.matrix[i]![PAN]!, 0)));
  const index = OPERATORS.map((to) => NODES.map((_, from) => (from === to ? fm8SelfIndex(amounts[from]![to]!) : fm8Index(amounts[from]![to]!)) / TAU));
  const [intoX, intoZ, intoOut] = [X, Z, OUT].map((to) => NODES.map((_, from) => (from === to ? 0 : gain(from, to)))) as [number[], number[], number[]];
  const filters = g.filterBypass <= 0.5;
  const saturates = g.saturatorBypass <= 0.5;
  const [damping1, damping2] = [fm8FilterDamping(at.filter1Resonance), fm8FilterDamping(at.filter2Resonance)];
  const makeUp = Math.min(0.1, Math.max(0, (2 ** (at.filterCutoffSpread / 24) - 1) * 0.3));
  const zSetting = { damping1, damping2, scale1: Math.sqrt(makeUp + damping1), scale2: Math.sqrt(makeUp + damping2), mode1: at.filter1Mode, mode2: at.filter2Mode, routing: at.filterRoutingSerialParallel / 100, mix: at.filterRoutingMix / 100 };
  const xSetting = { noiseCutoff: at.noiseCutoff, noiseResonance: at.noiseResonance, noiseAmplitude: at.noiseAmplitude, saturatorGain: at.saturatorGain, saturatorLevel: at.saturatorLevel, saturatorAsymmetry: at.saturatorAsymmetry, bypass: false };
  const shape = fm8SaturatorShape(xSetting);
  const bent = (x: number): number => {
    const level = x >= 0 ? shape.level : shape.level * shape.asymmetry;
    const size = Math.min(Math.abs(x), (2 * level) / shape.gain);
    return Math.sign(x) * (shape.gain * size - ((shape.gain * shape.gain) / (4 * level)) * size * size);
  };
  let trace: Fm8PlayerTrace | null = null;

  for (const voice of voices) {
    const pitch = Math.min(127, Math.max(0, note + voice.semitones));
    const { operators } = fm8TimesAtMiddleC({ ...preset, globals: { ...g, pitchTranspose: Math.round(pitch - 60) } });
    const shapeOf = (name: (typeof NODES)[number] | "Pitch", more: { bipolar?: boolean; turnedOver?: boolean } = {}) => fm8EnvelopeShape(operators[name]!.envelope, operators[name]!.parameters, { velocity, ...more });
    const envelope = (name: (typeof NODES)[number] | "Pitch", more: { bipolar?: boolean; turnedOver?: boolean } = {}): Float64Array =>
      fm8EnvelopeLevels(shapeOf(name, more), { stepSeconds: TICK / RATE, steps: ticks, keyOffSeconds });
    const envelopes = NODES.map((name, i) => envelope(name, { turnedOver: i === Z && at.filterEnvelopeAmount < 0 }));
    const pitchDepth = 48 * (g.pitchEnvelopeAmount / 100) ** 2 * (1 + (fm8Velocity(velocity) - 64) * operators.Pitch!.parameters.velocitySensitivity * 0.00015873);
    const pitchEnvelope = pitchDepth === 0 ? null : envelope("Pitch", { bipolar: true });
    const keyDb = (i: number): number => (operators[NODES[i]!]!.keyScaling ? fm8KeyScalingDb(operators[NODES[i]!]!.keyScaling!, pitch) : 0);
    const byVelocity = NODES.map((name) => fm8VelocityGain(velocity, operators[name]!.parameters.velocitySensitivity));
    const stands = NODES.map((name, i) => byVelocity[i]! * (i === Z ? 1 : 10 ** (keyDb(i) / 20) * fm8ControllerGain(operators[name]!.parameters, options.controllers)) * (operators[name]!.parameters.waveInvert > 0.5 ? -1 : 1));
    const corner = keyDb(Z) + 12 * Math.log2(Math.max(1e-6, byVelocity[Z]!)) + fm8ControllerSemitones(operators.Z.parameters, options.controllers);
    const byController = options.controllers ? fm8ControllerSemitones(operators.Pitch.parameters, options.controllers) : 0;
    const envelopeTop = 2 ** (at.filterEnvelopeAmount / 12) - 1;
    const lfos = ([1, 2] as const).flatMap((which) => {
      const lfo = fm8Lfo(preset, which);
      const depths = [...NODES, "Pitch" as const].map((name) => fm8LfoDepth(operators[name]!.parameters, which, options.controllers));
      return lfo && depths.some((depth) => depth !== 0) ? [{ lfo, depths, hz: fm8LfoHz(lfo, pitch, velocity), held: 2 * random() - 1, cycle: 0 }] : [];
    });
    const noise = saturates && at.noiseAmplitude > 0 ? fm8NoiseSamples(xSetting, samples, random) : null;
    const phases = OPERATORS.map((i) => {
      const synced = operators[NODES[i]!]!.parameters.keySync !== 0 || (ratios[i]!.ratio === 0 && ratios[i]!.offset <= 0);
      return synced ? fm8StartPhase(preset, i) : options.seed === undefined ? 0 : random();
    });
    const seen: Fm8PlayerTrace = { operators: OPERATORS.map(() => []), hertz: OPERATORS.map(() => []), x: [], cutoff: [], semitones: [] };
    /** Where the levels and the filters' coefficients are, and where they are on their way to. */
    const level = new Float64Array(NODES.length);
    const target = new Float64Array(NODES.length);
    const turns = new Float64Array(6);
    const [filter, filterTo] = [new Float64Array(2), new Float64Array(2)];

    /** Where everything is at the end of a tick: an envelope's first number is its level there. */
    const read = (tick: number): void => {
      const second = ((tick + 1) * TICK) / RATE;
      const downDb = new Float64Array(NODES.length);
      let [cornerBy, semitones] = [0, 0];
      for (const one of lfos) {
        const { lfo, depths, hz } = one;
        let value = 0;
        if (lfo.waveform === SAMPLE_AND_HOLD) {
          const cycles = Math.floor(hz * Math.max(0, second - fm8LfoWaitSeconds(lfo.delay)));
          for (; one.cycle < cycles; one.cycle++) one.held = 2 * random() - 1;
          value = one.held;
        } else value = waveAt(lfo.waveform, hz * (Math.max(0, second - fm8LfoWaitSeconds(lfo.delay)) + (lfo.keySync ? 0 : (options.lfoAhead ?? 0))));
        if (lfo.invert) value = -value;
        const fade = fm8LfoFadeAt(lfo.delay, second);
        const away = fm8LfoAway(value, fade);
        for (let i = 0; i <= X; i++) downDb[i] = downDb[i]! + FM8_LFO_LEVEL_DB * depths[i]! * away;
        cornerBy += FM8_LFO_CORNER_SEMITONES * depths[Z]! * away;
        semitones += 12 * depths[NODES.length]! * value * fade;
      }
      semitones += byController;
      const step = Math.min(tick, ticks - 1);
      for (let i = 0; i <= X; i++) target[i] = envelopes[i]![step]! * stands[i]! * 10 ** (-downDb[i]! / 20);
      const swept = pitchEnvelope ? pitchEnvelope[step]! * pitchDepth : 0;
      for (const i of OPERATORS) {
        const hz = fm8NoteHz(pitch + semitones + (operators[NODES[i]!]!.parameters.pitchEnvelope !== 0 ? swept : 0));
        turns[i] = Math.max(0, ratios[i]!.ratio * hz + ratios[i]!.offset) / RATE;
      }
      const cutoff = fm8CutoffHz(at.filterCutoff, corner + cornerBy + 12 * Math.log2(Math.max(1e-3, 1 + envelopes[Z]![step]! * envelopeTop)));
      filterTo[0] = fm8LoopCoefficient(cutoff, at.filter1Resonance);
      filterTo[1] = fm8LoopCoefficient(cutoff * 2 ** (at.filterCutoffSpread / 24), at.filter2Resonance);
      for (const i of OPERATORS) {
        seen.operators[i]!.push(target[i]!);
        seen.hertz[i]!.push(turns[i]! * RATE);
      }
      seen.x.push(target[X]!);
      seen.cutoff.push(cutoff);
      seen.semitones.push(semitones + swept);
    };

    read(0);
    // A note comes in from the level its envelopes start on, over the first tick: FM8 has no step at the key on.
    for (let i = 0; i <= X; i++) {
      const { points, lastPoint } = shapeOf(NODES[i]!);
      level[i] = points[lastPoint]!.level * stands[i]!;
    }
    filter.set(filterTo);
    const [glide, filterGlide] = [new Float64Array(NODES.length), new Float64Array(2)];
    const sides = [new SideOfZ(zSetting), new SideOfZ(zSetting)] as const;
    let [zLeft, zRight] = [0, 0];
    const now = new Float64Array(NODES.length);
    const was = new Float64Array(NODES.length);
    for (let n = 0; n < samples; n++) {
      if (n % TICK === 0) {
        if (n > 0) read(n / TICK);
        for (let i = 0; i <= X; i++) glide[i] = (target[i]! - level[i]!) / TICK;
        for (const f of [0, 1]) filterGlide[f] = (filterTo[f]! - filter[f]!) / TICK;
      }
      for (let i = 0; i <= X; i++) level[i] = level[i]! + glide[i]!;
      filter[0] = filter[0]! + filterGlide[0]!;
      filter[1] = filter[1]! + filterGlide[1]!;
      // Everything hears everything as it was a sample ago.
      was.set(now);
      was[Z] = (zLeft + zRight) / 2;
      let [outLeft, outRight, toX, toZLeft, toZRight] = [0, 0, noise ? noise[n]! : 0, 0, 0];
      for (let i = 0; i <= X; i++) {
        const [toLeft, toRight] = [2 * pans[i]!.left * was[i]!, 2 * pans[i]!.right * was[i]!];
        outLeft += intoOut[i]! * toLeft;
        outRight += intoOut[i]! * toRight;
        toZLeft += intoZ[i]! * toLeft;
        toZRight += intoZ[i]! * toRight;
        toX += intoX[i]! * was[i]!;
      }
      toX += intoX[Z]! * was[Z]!;
      outLeft += intoOut[Z]! * 2 * pans[Z]!.left * zLeft;
      outRight += intoOut[Z]! * 2 * pans[Z]!.right * zRight;
      for (const to of OPERATORS) {
        let phase = phases[to]!;
        const links = index[to]!;
        for (let from = 0; from < NODES.length; from++) if (links[from]! > 0) phase += links[from]! * was[from]!;
        const turn = turns[to]!;
        // On high notes FM8 leaves the waveform for a sine, and over half the rate there is nothing.
        now[to] = level[to]! * (turn >= 0.5 ? 0 : turn >= 0.09375 ? firsts[to]! * Math.sin(TAU * phase) : waveAt(waves[to]!, phase));
        phases[to] = (phases[to]! + turn) % 4096;
      }
      now[X] = level[X]! * (saturates ? bent(toX) : toX);
      [zLeft, zRight] = filters ? [sides[0].next(toZLeft, filter[0]!, filter[1]!), sides[1].next(toZRight, filter[0]!, filter[1]!)] : [toZLeft, toZRight];
      left[n] = left[n]! + voice.left * outLeft;
      right[n] = right[n]! + voice.right * outRight;
    }
    trace ??= seen;
  }
  // The output's high pass at 5 Hz.
  for (const side of [left, right]) {
    let mean = 0;
    for (let n = 0; n < samples; n++) {
      mean += (31.415 / RATE) * (side[n]! - mean);
      side[n] = side[n]! - mean;
    }
  }
  return { left, right, trace: trace!, voices: voices.length };
}
