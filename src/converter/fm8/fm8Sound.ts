// FM8 to FS1R, by Wouter van Nifterick
/**
 * A note as FM8 plays it, sample by sample, from the laws alone: the six operators with their matrix, envelopes,
 * velocity and key scaling, Z's two filters and X's saturator. It is what a conversion is held against where the FS1R
 * has nothing of FM8's kind, such as the tones a saturator makes between the operators in it.
 *
 * Against 30 presets played on FM8 the thirds of an octave are 1.75 dB off at the median, from none for some to over
 * 10 for a few. Not in it: LFOs, the pitch envelope, controllers, Unison, pan and
 * the effects. The noise is there where it is asked for.
 */
import { fm8SavedMatrix } from "./algorithmFit";
import { FM8_FILTER_RATE, fm8CutoffHz, fm8FilterDamping, fm8LoopCoefficient } from "./fm8Filter";
import { fm8EnvelopeLevels, fm8EnvelopeShape, fm8Gain, fm8Index, fm8KeyScalingDb, fm8LoopStilledUnder, fm8NoteHz, fm8SelfIndex } from "./fm8Laws";
import { FM8_WAVE_POINTS, fm8Wave } from "./fm8Waves";
import { fm8NoiseSamples, fm8SaturatorShape } from "./fm8X";
import { FM8_OPERATORS, type Fm8Preset } from "./model";
import { fm8GlobalsAt, fm8OperatorHz, fm8StartPhase, fm8WaveformAt } from "./morph";
import { fm8VelocityGain } from "./velocity";
import { fm8Lfo, fm8LfoAt, fm8LfoAway, fm8LfoDepth, fm8LfoFadeAt, fm8LfoHz, FM8_LFO_LEVEL_DB } from "./fm8Lfo";

export const FM8_SOUND_RATE = FM8_FILTER_RATE;
const [X, Z, OUT] = [6, 7, 8];
const OPERATORS = [0, 1, 2, 3, 4, 5];
const TABLE = FM8_WAVE_POINTS;
/** Samples from one level of the envelopes to the next. */
const STEP = 88;
const STEP_SECONDS = STEP / FM8_SOUND_RATE;

export interface Fm8SoundOptions {
  /** The note after the Transpose. */
  pitch: number;
  velocity: number;
  seconds: number;
  keyOffSeconds?: number;
  /** Every operator at its level for as long as the key is down. */
  held?: boolean;
  /** A stretch an envelope repeats in less than so many seconds is on its mean level. */
  loopsStillUnder?: number;
  /** Every envelope standing where it is this many seconds into the note. */
  frozenAt?: number;
  /** With FM8's LFOs on the levels of its operators and X, as they turn from the key on, or from `frozenAt` where that is given: not with `levelDb`. */
  lfos?: boolean;
  /** What stands on the level of an operator, X or Z beside its envelope, the velocity and the key, in dB by the operator: what an LFO leaves. */
  levelDb?: ReadonlyMap<number, number>;
  /** What stands on Z's corner beside its envelope, the velocity and the key: the LFOs' mean and the controllers. */
  cornerSemitones?: number;
  /** Semitones a pitch envelope moves the note by at a second, for the operators that follow it. */
  semitonesAt?: (second: number) => number;
  /** X passes what comes in times this, and the saturator is out of it. */
  wire?: number;
  /**
   * With X's noise, which is the same row of samples every time: in all that X sends, or only in what it sends to
   * operators. Left out, without: the conversion has what of it goes to Out apart.
   */
  noise?: "everywhere" | "operators";
}

export interface Fm8Sound {
  /** What reaches Out, 1 an operator's amplitude at an amount of 100. */
  out: Float64Array;
  /** The gain X has over the note, from the power of what goes into it to that of what comes out. */
  gainOfX: number;
}

/** One row of random numbers, the same every time. */
function seeded(): () => number {
  let state = 1;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export function fm8Sound(preset: Fm8Preset, options: Fm8SoundOptions): Fm8Sound {
  const { pitch, velocity, seconds, held = false } = options;
  const samples = Math.round(seconds * FM8_SOUND_RATE);
  const { amounts } = fm8SavedMatrix(preset);
  const at = fm8GlobalsAt(preset);
  const names = FM8_OPERATORS.slice(0, 8);
  const gain = (from: number, to: number): number => fm8Gain(amounts[from]![to]!);

  const steps = Math.ceil(samples / STEP) + 1;
  const off = options.keyOffSeconds ?? Infinity;
  const envelopes = names.map((name, i) => {
    const { envelope, parameters } = preset.operators[name]!;
    const shape = fm8LoopStilledUnder(fm8EnvelopeShape(envelope, parameters, { velocity, turnedOver: i === Z && at.filterEnvelopeAmount < 0 }), options.loopsStillUnder ?? 0);
    if (held) return Float64Array.from({ length: steps }, (_, i) => ((i + 1) * STEP_SECONDS < off ? 1 : 0));
    if (options.frozenAt !== undefined) {
      const at = Math.max(1, Math.round(options.frozenAt / STEP_SECONDS));
      return new Float64Array(steps).fill(fm8EnvelopeLevels(shape, { stepSeconds: STEP_SECONDS, steps: at })[at - 1]!);
    }
    return fm8EnvelopeLevels(shape, { stepSeconds: STEP_SECONDS, steps, keyOffSeconds: off });
  });
  const levels = names.map((name, i) => {
    const { parameters, keyScaling } = preset.operators[name]!;
    return fm8VelocityGain(velocity, parameters.velocitySensitivity) * (i === Z || !keyScaling ? 1 : 10 ** (fm8KeyScalingDb(keyScaling, pitch) / 20));
  });

  // Phases in cycles.
  const turns = OPERATORS.map((i) => fm8OperatorHz(preset, i, fm8NoteHz(pitch)) / FM8_SOUND_RATE);
  const starts = OPERATORS.map((i) => fm8StartPhase(preset, i));
  const waves = OPERATORS.map((i) => fm8WaveformAt(preset, i)).map((waveform) => (waveform === 0 ? null : fm8Wave(waveform)));
  const index = OPERATORS.map((to) => [...OPERATORS, X, Z].map((from) => (from === to ? fm8SelfIndex(amounts[from]![to]!) : fm8Index(amounts[from]![to]!)) / (2 * Math.PI)));
  const linked = index.map((row) => row.flatMap((value, from) => (value > 0 ? [from] : [])));
  const [intoX, intoZ, intoOut] = [X, Z, OUT].map((to) => OPERATORS.map((from) => gain(from, to))) as [number[], number[], number[]];
  const [zToX, xToZ, xToOut, zToOut] = [gain(Z, X), gain(X, Z), gain(X, OUT), gain(Z, OUT)];

  const filters = preset.globals.filterBypass === 0;
  const damping1 = fm8FilterDamping(at.filter1Resonance);
  const damping2 = fm8FilterDamping(at.filter2Resonance);
  const makeUp = Math.min(0.1, Math.max(0, (2 ** (at.filterCutoffSpread / 24) - 1) * 0.3));
  const [scale1, scale2] = [Math.sqrt(makeUp + damping1), Math.sqrt(makeUp + damping2)];
  const [routing, mix] = [at.filterRoutingSerialParallel / 100, at.filterRoutingMix / 100];
  const z = preset.operators.Z;
  const corner = (options.cornerSemitones ?? 0) + (z.keyScaling ? fm8KeyScalingDb(z.keyScaling, pitch) : 0) + 12 * Math.log2(Math.max(1e-6, levels[Z]!));
  const envelopeTop = 2 ** (at.filterEnvelopeAmount / 12) - 1;
  const through = (low: number, band: number, high: number, mode: number): number => {
    const m = 0.02 * mode;
    return m < 1 ? low * (1 - m) + band * m : band * (2 - m) + high * (m - 1);
  };

  const { wire } = options;
  const saturates = preset.globals.saturatorBypass === 0 && wire === undefined;
  const setting = { noiseCutoff: at.noiseCutoff, noiseResonance: at.noiseResonance, noiseAmplitude: at.noiseAmplitude, saturatorGain: at.saturatorGain, saturatorLevel: at.saturatorLevel, saturatorAsymmetry: at.saturatorAsymmetry, bypass: false };
  const shape = fm8SaturatorShape(setting);
  // The Saturator Bypass takes the noise away.
  const hiss = options.noise && saturates && at.noiseAmplitude > 0 ? fm8NoiseSamples(setting, samples, seeded()) : null;
  const bend = [(shape.gain * shape.gain) / (4 * shape.level), (shape.gain * shape.gain) / (4 * shape.level * shape.asymmetry)];
  const most = [(2 * shape.level) / shape.gain, (2 * shape.level * shape.asymmetry) / shape.gain];

  const out = new Float64Array(samples);
  let [powerIn, powerOut] = [0, 0];
  const now = new Float64Array(8);
  const before = new Float64Array(8);
  /** X as the operators have it, where the noise is in that alone. */
  const apart = hiss !== null && options.noise === "operators";
  let hissing = 0;
  const bent = (x: number): number => {
    const side = x >= 0 ? 0 : 1;
    const size = Math.min(Math.abs(x), most[side]!);
    return (side ? -1 : 1) * (shape.gain * size - bend[side]! * size * size);
  };
  let [low1, band1, low2, band2, first] = [0, 0, 0, 0, 0];
  let [g1, g2] = [0, 0];
  const level = new Float64Array(8);
  const stands = Float64Array.from(level, (_, i) => 10 ** ((options.levelDb?.get(i) ?? 0) / 20));
  /** Cycles the pitch envelope has the operators ahead of where they would be, and what it adds a sample. */
  const [ahead, faster] = [new Float64Array(6), new Float64Array(6)];
  const { semitonesAt } = options;
  const lfos = ([1, 2] as const).flatMap((which) => {
    const lfo = options.lfos ? fm8Lfo(preset, which) : null;
    const depths = names.map((name) => fm8LfoDepth(preset.operators[name]!.parameters, which));
    return lfo && depths.some((depth, i) => i !== Z && depth !== 0) ? [{ lfo, depths, hz: fm8LfoHz(lfo, pitch, velocity) }] : [];
  });
  for (let n = 0; n < samples; n++) {
    if (n % STEP === 0) {
      const step = n / STEP;
      for (let i = 0; i < 8; i++) level[i] = levels[i]! * stands[i]! * envelopes[i]![step]!;
      for (const { lfo, hz, depths } of lfos) {
        const at = (options.frozenAt ?? 0) + n / FM8_SOUND_RATE;
        const away = fm8LfoAway(fm8LfoAt(lfo, hz, at), fm8LfoFadeAt(lfo.delay, at));
        for (let i = 0; i <= X; i++) level[i] = level[i]! * 10 ** ((-FM8_LFO_LEVEL_DB * depths[i]! * away) / 20);
      }
      if (semitonesAt) {
        const note = fm8NoteHz(pitch + semitonesAt(n / FM8_SOUND_RATE));
        for (const i of OPERATORS) if (preset.operators[names[i]!]!.parameters.pitchEnvelope !== 0) faster[i] = fm8OperatorHz(preset, i, note) / FM8_SOUND_RATE - turns[i]!;
      }
      const hz = fm8CutoffHz(at.filterCutoff, corner + 12 * Math.log2(Math.max(1e-3, 1 + envelopes[Z]![step]! * envelopeTop)));
      g1 = fm8LoopCoefficient(hz, at.filter1Resonance);
      g2 = fm8LoopCoefficient(hz * 2 ** (at.filterCutoffSpread / 24), at.filter2Resonance);
    }
    // Every operator, X and Z hear the others and themselves as they were a sample ago, whichever way the link goes.
    before.set(now);
    for (let to = 5; to >= 0; to--) {
      let phase = starts[to]! + turns[to]! * n + ahead[to]!;
      ahead[to] = ahead[to]! + faster[to]!;
      for (const from of linked[to]!) phase += index[to]![from]! * (apart && from === X ? hissing : before[from]!);
      const table = waves[to]!;
      if (table) {
        const place = (phase - Math.floor(phase)) * TABLE;
        const whole = Math.floor(place);
        now[to] = level[to]! * (table[whole]! + (place - whole) * (table[whole + 1 > TABLE ? TABLE : whole + 1]! - table[whole]!));
      } else now[to] = level[to]! * Math.sin(2 * Math.PI * phase);
    }
    let [toX, toZ, toOut] = [zToX * before[Z]!, xToZ * before[X]!, 0];
    for (let i = 0; i < 6; i++) {
      toX += intoX[i]! * before[i]!;
      toZ += intoZ[i]! * before[i]!;
      toOut += intoOut[i]! * now[i]!;
    }
    if (filters) {
      const high1 = scale1 * toZ - low1 - damping1 * band1;
      band1 += g1 * high1;
      low1 += g1 * band1;
      const one = through(low1, band1, high1, at.filter1Mode);
      const high2 = (1 - routing) * scale2 * toZ + routing * first - low2 - damping2 * band2;
      band2 += g2 * high2;
      low2 += g2 * band2;
      first = one;
      now[Z] = one * (1 - mix) + through(low2, band2, high2, at.filter2Mode) * mix;
    } else now[Z] = toZ;
    if (saturates) {
      if (apart) hissing = level[X]! * bent(toX + hiss![n]!);
      else if (hiss) toX += hiss[n]!;
      now[X] = level[X]! * bent(toX);
    } else now[X] = level[X]! * toX * (wire ?? 1);
    powerIn += toX * toX;
    powerOut += now[X]! * now[X]!;
    out[n] = toOut + xToOut * now[X]! + zToOut * now[Z]!;
  }
  return { out, gainOfX: powerIn > 0 ? Math.sqrt(powerOut / powerIn) : 0 };
}
