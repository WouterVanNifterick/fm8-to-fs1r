// FM8 to FS1R, by Wouter van Nifterick
/**
 * What a voice's operators put out, without the engine: the kernel's arithmetic on the closed forms of its tables.
 *
 * The FS1R kind plays its voiced operators on the operator model
 *. An operator there is a log-sine, a window on a
 * second phase and an attenuation, added in the log domain and decoded through an exponent table; a modulator adds
 * half its sample to the phases of what it feeds, in the same sample; the feedback bus is the sum of the feedback
 * operator's last two samples, shifted. The three tables have closed forms
 * (: the log-sine and the exponent exactly, the window but for two entries
 * of 4096 that are one unit off), so the same arithmetic runs here with no table of Yamaha's:
 *
 * - sine: the log-sine alone;
 * - all1, all2: the window alone, a pulse a period, one-sided;
 * - odd1, odd2: the log-sine under a window that runs twice a period;
 * - res1, res2: the log-sine on partial `r + 1` under a window that runs once a period, `r` the form's resonance;
 * - the window is `sin(pi b)^2` with its attenuation doubled a skirt step; on the forms numbered 1 only the first
 *   half of it is.
 *
 * Phases are the kernel's 12 bits of a 23-bit accumulator, levels its 1024 steps a halving. Left out: the formant
 * form, which is a grain scheduler of its own, and the unvoiced operators. `scripts/facts.ts` (`stack`) measures
 * how far the model is from the engine.
 */

import { algorithms } from "../../fs1r/fs1v/fs1r-algorithms";

import { FORM } from "../patch/voice";

/** dB a level register step (`cal::LEVEL_DB`). */
const LEVEL_DB = 0.376287;
const PAGE = 4096;
const ATTEN_CLAMP = 0x3fff;
/** The kernel's attenuation units a dB: 1024 a halving. */
const UNITS_PER_DB = 1024 / (20 * Math.log10(2));
const ACC_MASK = 0x7fffff;
const ACC_CYCLE = 0x800000;

/** `8 * floor(4096 * 2^(-(i + 1) / 1024))`: the level of an attenuation's mantissa. */
const EXP = Int32Array.from({ length: 1024 }, (_, i) => 8 * Math.floor(4096 * 2 ** (-(i + 1) / 1024)));
/** `floor(-1024 * log2 |sin(2 pi (p + 0.5) / 4096)|)`, and the sine's sign. */
const LOGSIN = Int32Array.from({ length: PAGE }, (_, p) => Math.floor(-1024 * Math.log2(Math.abs(Math.sin((2 * Math.PI * (p + 0.5)) / PAGE)))));
/** `min(16383, floor(-2048 * log2 sin(pi (p + 0.5) / 4096)))`: the window at skirt 0. */
const WINDOW0 = Int32Array.from({ length: PAGE }, (_, p) => Math.min(ATTEN_CLAMP, Math.floor(-2048 * Math.log2(Math.sin((Math.PI * (p + 0.5)) / PAGE)))));
/** The window index up to which the forms numbered 1 raise their window (`WINDOW_ARGMIN`). */
const FIRST_HALF = 2014;
const NO_WINDOW = new Int32Array(PAGE);

const windows = new Map<number, Int32Array>();

/** The window page of a form and skirt: the attenuation at each of 4096 phases. */
function windowOf(form: number, skirt: number): Int32Array {
  if (form === FORM.sine) return NO_WINDOW;
  const whole = form === FORM.all2 || form === FORM.odd2 || form === FORM.res2;
  const k = Math.max(0, Math.min(7, skirt | 0));
  const key = (whole ? 8 : 0) + k;
  let page = windows.get(key);
  if (!page) {
    page = Int32Array.from({ length: PAGE }, (_, p) => Math.min(ATTEN_CLAMP, whole || p <= FIRST_HALF ? WINDOW0[p]! << k : WINDOW0[p]!));
    windows.set(key, page);
  }
  return page;
}

/** An operator at no attenuation peaks at `EXP[0]` of the kernel's units; the model's unit. */
const FULL = EXP[0]!;
/** Cycles a full modulator is meant to move a carrier (`cal::FM_INDEX`); the kind attenuates modulators to it. */
const FM_INDEX_CYCLES = 3.369;
/** That attenuation in dB (`modulatorCompDb`): 1.484. A full sample moves a phase by half its value of 4096 a cycle. */
export const MODULATOR_COMP_DB = 20 * Math.log10(FULL / 2 / PAGE / FM_INDEX_CYCLES);

export interface ModelOperator {
  /** `FORM`: 0 sine, 1 all1, 2 all2, 3 odd1, 4 odd2, 5 res1, 6 res2. */
  form: number;
  /** 0 to 7. */
  skirt: number;
  /** The res forms' carrier is on partial `resonance + 1` of the operator's frequency. */
  resonance: number;
  /** The operator's frequency in hertz, as its increment gives it. */
  hz: number;
  /** Its amplitude, 1 an operator at no attenuation. `registerAmplitude` gives it from the registers. */
  amplitude: number;
  /** The operators it modulates, each a higher index. */
  to: readonly number[];
  carrier: boolean;
  /** Reads the feedback bus. */
  feedbackIn: boolean;
  /** Where its phase starts, in cycles. 0 with Key Sync on. */
  phase?: number;
  /** Its envelope a sample, in dB under `amplitude` (0 or less); the last value holds past the end. */
  envelopeDb?: Float64Array;
  /** dB under an operator at no attenuation at or past which it is silent: the kind's cut. None, no cut. */
  cutDb?: number;
  /** The first sample its phase advances at: an operator held under the cut stands still until its envelope starts. */
  runsFrom?: number;
}

export interface ModelVoice {
  /** The eight operators in the kernel's order: a modulator before what it modulates. */
  operators: readonly ModelOperator[];
  /** The voice's feedback level, 0 to 7. */
  feedback: number;
  /** The operator the feedback bus is written from, or -1. */
  feedbackSource: number;
  /** The last sample the note's channel sounds at: the bus is silent after it, with nothing ringing out. None, no end. */
  endSample?: number;
}

/**
 * The amplitude of an operator whose level register (Output Level, velocity, scaling and controllers summed) is
 * `register` and whose envelope is `egDb` under full. A modulator is 1.484 dB under a carrier of the same register.
 */
export const registerAmplitude = (register: number, modulator: boolean, egDb = 0): number => 10 ** ((egDb - LEVEL_DB * register - (modulator ? MODULATOR_COMP_DB : 0)) / 20);

/** How algorithm `algorithm` (0 to 87) wires the eight operators, as the model wants it. */
export function routingOf(algorithm: number): { to: number[][]; carrier: boolean[]; feedbackIn: boolean[]; feedbackSource: number; modulator: boolean[] } {
  const a = algorithms[algorithm];
  if (!a) throw new Error(`algorithm ${algorithm} is not 0..87`);
  const carrier = Array.from({ length: 8 }, (_, op) => a.carriers.includes(op));
  const feedbackIn = Array.from({ length: 8 }, (_, op) => a.feedback?.dst === op);
  const feedbackSource = a.feedback ? a.feedback.src : -1;
  // The kind's rule for the 1.484 dB: an operator that feeds another, or the feedback bus, and is not a carrier.
  const modulator = Array.from({ length: 8 }, (_, op) => !carrier[op] && (a.outputs[op]!.length > 0 || op === feedbackSource));
  return { to: a.outputs.map((targets) => targets.slice()), carrier, feedbackIn, feedbackSource, modulator };
}

/** dB of attenuation as the kernel's word (`toAtt`), silent at or past the cut. */
function attenuationOf(db: number, cutDb: number | undefined): number {
  if (!(db > 0)) return 0;
  if (cutDb !== undefined && db >= cutDb) return ATTEN_CLAMP;
  return Math.min(ATTEN_CLAMP, Math.floor(db * UNITS_PER_DB + 0.5));
}

/**
 * The voice's carriers summed and clamped, a sample at `rate`, in units of one operator at no attenuation: the
 * kernel's own output, before the channel.
 */
export function renderKernel(voice: ModelVoice, samples: number, rate = 48000): Float64Array {
  const ops = voice.operators;
  const n = ops.length;
  const accA = new Int32Array(n);
  const accB = new Int32Array(n);
  const incA = new Int32Array(n);
  const incB = new Int32Array(n);
  const envelope = new Int32Array(n);
  const base = new Float64Array(n);
  const window: Int32Array[] = [];
  const sounding: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const op = ops[i]!;
    const inc = Math.min(ACC_CYCLE - 1, Math.round((op.hz * ACC_CYCLE) / rate));
    const start = Math.round((op.phase ?? 0) * ACC_CYCLE);
    const odd = op.form === FORM.odd1 || op.form === FORM.odd2;
    const res = op.form === FORM.res1 || op.form === FORM.res2;
    incA[i] = Math.min(ACC_CYCLE - 1, res ? inc * (op.resonance + 1) : inc);
    incB[i] = Math.min(ACC_CYCLE - 1, odd ? 2 * inc : inc);
    accA[i] = (res ? start * (op.resonance + 1) : start) & ACC_MASK;
    accB[i] = (odd ? 2 * start : start) & ACC_MASK;
    const db = op.amplitude > 0 ? -20 * Math.log10(op.amplitude) : Infinity;
    base[i] = db;
    envelope[i] = attenuationOf(db, op.cutDb);
    sounding[i] = op.amplitude > 0 && (op.envelopeDb !== undefined || envelope[i]! < ATTEN_CLAMP);
    window[i] = windowOf(op.form, op.skirt);
  }
  const mod = new Int32Array(n);
  const out = new Float64Array(samples);
  const shift = 10 - voice.feedback;
  const fed = voice.feedback > 0 && voice.feedbackSource >= 0;
  let prev1 = 0;
  let prev2 = 0;
  for (let t = 0; t < samples; t++) {
    const bus = fed ? (prev1 + prev2) >> shift : 0;
    for (let i = 0; i < n; i++) mod[i] = ops[i]!.feedbackIn ? bus : 0;
    let sum = 0;
    let feedback = 0;
    for (let i = 0; i < n; i++) {
      if (sounding[i]) {
        const op = ops[i]!;
        const a = ((accA[i]! >> 11) + mod[i]!) & (PAGE - 1);
        const b = ((accB[i]! >> 11) + mod[i]!) & (PAGE - 1);
        const all = op.form === FORM.all1 || op.form === FORM.all2;
        const track = op.envelopeDb;
        const level = track ? attenuationOf(base[i]! - track[t < track.length ? t : track.length - 1]!, op.cutDb) : envelope[i]!;
        let attenuation = Math.min((all ? 0 : LOGSIN[a]!) + window[i]![b]!, ATTEN_CLAMP);
        attenuation = Math.min(attenuation + level, ATTEN_CLAMP);
        let value = EXP[attenuation & 1023]! >> (attenuation >> 10);
        if (!all && a >= PAGE / 2) value = -value;
        if (value !== 0) {
          const half = value >> 1;
          for (const target of op.to) mod[target] = mod[target]! + half;
          if (i === voice.feedbackSource) feedback = value & -8;
          if (op.carrier) sum += value;
        }
      }
      if (t >= (ops[i]!.runsFrom ?? 0)) {
        accA[i] = (accA[i]! + incA[i]!) & ACC_MASK;
        accB[i] = (accB[i]! + incB[i]!) & ACC_MASK;
      }
    }
    prev2 = prev1;
    prev1 = feedback;
    out[t] = Math.max(-0x8000, Math.min(0x7fff, sum)) / FULL;
  }
  return out;
}

/**
 * What one note puts on its part's bus: the kernel's output a sample late and through the channel's mean of two
 * samples, which lowers a component at `f` by the cosine of pi `f` over the rate.
 */
export function renderModel(voice: ModelVoice, samples: number, rate = 48000): Float64Array {
  const kernel = renderKernel(voice, samples, rate);
  const out = new Float64Array(samples);
  const end = Math.min(samples - 1, voice.endSample ?? samples - 1);
  for (let t = 2; t <= end; t++) out[t] = (kernel[t - 1]! + kernel[t - 2]!) / 2;
  if (end >= 1) out[1] = kernel[0]! / 2;
  return out;
}

/** The closed forms the model computes on, for a test to hold against the tables the kernel reads. */
export const KERNEL_CLOSED_FORMS = { exp: EXP, logsin: LOGSIN, window0: WINDOW0, windowOf } as const;

/** Cycles of phase a full modulator moves what it feeds, and with it the index in radians of a modulator's amplitude. */
export const modulationIndex = (amplitude: number): number => (2 * Math.PI * amplitude * FULL) / 2 / PAGE;
