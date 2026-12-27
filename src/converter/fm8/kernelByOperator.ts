// FM8 to FS1R, by Wouter van Nifterick
/**
 * The bench's model of an FS1R voice, an operator at a time.
 *
 * `renderKernel` goes sample by sample through the whole voice, as only a loop of operators has to. Every other
 * operator hears nothing but what is made before it, so it can be made over its whole length and kept, and a search that
 * changes one operator makes that one and what hears it again. The samples are `renderKernel`'s to the bit, for operators
 * that stand at a level (test/kernelByOperator.test.ts).
 */
import { FORM } from "../spectrum/patch/voice";
import { KERNEL_CLOSED_FORMS, type ModelOperator, type ModelVoice } from "../spectrum/stack/model";

const { exp: EXP, logsin: LOGSIN, windowOf } = KERNEL_CLOSED_FORMS;
const PAGE = 4096;
const TURN = 0x800000;
const SILENT = 0x3fff;
const UNITS_PER_DB = 1024 / (20 * Math.log10(2));
const FULL = EXP[0]!;
/** The operators kept before all of them are let go. */
const KEPT = 1200;

/** What moves an operator's level: dB it is down by at each sample, and a name that is another for another course. */
export interface OperatorSway {
  name: string;
  downDb: Float64Array;
}
export type SwayingOperator = ModelOperator & { sway?: OperatorSway | undefined };

interface Running {
  a: number;
  b: number;
  stepA: number;
  stepB: number;
  level: number;
  /** What a sway adds to the level, by the sample. */
  sway: Int32Array | null;
  window: Int32Array;
  /** The sine is not in the form: a window alone. */
  bare: boolean;
}

function running(op: SwayingOperator, rate: number): Running {
  const step = Math.min(TURN - 1, Math.round((op.hz * TURN) / rate));
  const start = Math.round((op.phase ?? 0) * TURN);
  const odd = op.form === FORM.odd1 || op.form === FORM.odd2;
  const res = op.form === FORM.res1 || op.form === FORM.res2;
  const db = op.amplitude > 0 ? -20 * Math.log10(op.amplitude) : Infinity;
  return {
    a: (res ? start * (op.resonance + 1) : start) & (TURN - 1),
    b: (odd ? 2 * start : start) & (TURN - 1),
    stepA: Math.min(TURN - 1, res ? step * (op.resonance + 1) : step),
    stepB: Math.min(TURN - 1, odd ? 2 * step : step),
    level: db > 0 ? Math.min(SILENT, Math.floor(db * UNITS_PER_DB + 0.5)) : 0,
    sway: op.sway ? Int32Array.from(op.sway.downDb, (down) => Math.floor(down * UNITS_PER_DB + 0.5)) : null,
    window: windowOf(op.form, op.skirt),
    bare: op.form === FORM.all1 || op.form === FORM.all2,
  };
}

function valueAt({ level, sway, window, bare }: Running, a: number, b: number, t: number): number {
  const attenuation = Math.min(Math.min((bare ? 0 : LOGSIN[a]!) + window[b]!, SILENT) + level + (sway ? sway[t]! : 0), SILENT);
  const value = EXP[attenuation & 1023]! >> (attenuation >> 10);
  return !bare && a >= PAGE / 2 ? -value : value;
}

/** Renders voices whose operators have no envelopes and no cut, keeping what each operator puts out. */
export class OperatorRenderer {
  private readonly kept = new Map<string, Int32Array>();

  /**
   * @param clips whether the carriers' sum stops at full scale, as a part's bus does. Two at Output Level 99 are over it
   *   already, and a conversion leaves them the room, so that what is searched for one is heard without
   */
  render(voice: Omit<ModelVoice, "operators"> & { operators: readonly SwayingOperator[] }, samples: number, rate: number, clips = true): Float64Array {
    if (this.kept.size > KEPT) this.kept.clear();
    const ops = voice.operators;
    const source = voice.feedback > 0 ? voice.feedbackSource : -1;
    const shift = 10 - voice.feedback;
    const into = ops.map((_, i) => ops.flatMap((op, from) => (op.to.includes(i) ? [from] : [])));
    // On the loop is what hears the feedback and is heard by what is fed back.
    const hears = ops.map(({ feedbackIn }) => source >= 0 && feedbackIn);
    const heard = ops.map((_, i) => i === source);
    ops.forEach((op, i) => hears[i] && op.to.forEach((to) => (hears[to] = true)));
    for (let i = ops.length - 1; i >= 0; i--) if (ops[i]!.to.some((to) => heard[to])) heard[i] = true;
    const loop = ops.flatMap((_, i) => (hears[i] && heard[i] ? [i] : []));

    const named = ({ form, skirt, resonance, hz, phase = 0, amplitude, sway }: SwayingOperator): string => `${form},${skirt},${resonance},${hz},${phase},${amplitude}${sway ? `,${sway.name}` : ""}`;
    const keys: string[] = [];
    const made: Int32Array[] = [];
    let loopKey = "";
    const keyOf = (i: number): string => {
      if (keys[i] !== undefined) return keys[i]!;
      if (loop.includes(i)) {
        loopKey ||= `${voice.feedback}<${loop.map((at) => `${named(ops[at]!)}${at === source ? "!" : ""}${ops[at]!.feedbackIn ? "?" : ""}(${into[at]!.map((from) => (loop.includes(from) ? `#${loop.indexOf(from)}` : keyOf(from))).join("+")})`).join("|")}>`;
        return (keys[i] = `${loopKey}${loop.indexOf(i)}`);
      }
      const bus = source >= 0 && ops[i]!.feedbackIn ? `~${voice.feedback}${keyOf(source)}` : "";
      return (keys[i] = `${named(ops[i]!)}(${into[i]!.map(keyOf).join("+")}${bus})`);
    };
    const sentTo = (i: number, but: readonly number[]): Int32Array => {
      const sum = new Int32Array(samples);
      for (const from of into[i]!) {
        if (but.includes(from)) continue;
        const sound = soundOf(from);
        for (let t = 0; t < samples; t++) sum[t] = sum[t]! + (sound[t]! >> 1);
      }
      return sum;
    };
    const soundOf = (i: number): Int32Array => {
      if (made[i]) return made[i]!;
      const key = `${samples}/${rate}/${keyOf(i)}`;
      const kept = this.kept.get(key);
      if (kept) return (made[i] = kept);
      if (loop.includes(i)) {
        this.goRound(ops, loop, source, shift, loop.map((at) => sentTo(at, loop)), samples, rate).forEach((sound, k) => {
          made[loop[k]!] = sound;
          this.kept.set(`${samples}/${rate}/${keyOf(loop[k]!)}`, sound);
        });
        return made[i]!;
      }
      const bend = sentTo(i, []);
      if (source >= 0 && ops[i]!.feedbackIn) {
        const back = soundOf(source);
        for (let t = 1; t < samples; t++) bend[t] = bend[t]! + (((back[t - 1]! & -8) + (t > 1 ? back[t - 2]! & -8 : 0)) >> shift);
      }
      const op = running(ops[i]!, rate);
      const sound = new Int32Array(samples);
      if (op.level < SILENT) {
        let { a, b } = op;
        for (let t = 0; t < samples; t++) {
          sound[t] = valueAt(op, ((a >> 11) + bend[t]!) & (PAGE - 1), ((b >> 11) + bend[t]!) & (PAGE - 1), t);
          a = (a + op.stepA) & (TURN - 1);
          b = (b + op.stepB) & (TURN - 1);
        }
      }
      this.kept.set(key, sound);
      return (made[i] = sound);
    };

    const out = new Float64Array(samples);
    ops.forEach((op, i) => {
      if (!op.carrier) return;
      const sound = soundOf(i);
      for (let t = 0; t < samples; t++) out[t] = out[t]! + sound[t]!;
    });
    for (let t = 0; t < samples; t++) out[t] = (clips ? Math.max(-0x8000, Math.min(0x7fff, out[t]!)) : out[t]!) / FULL;
    return out;
  }

  /** The operators on the loop, a sample of each in turn. */
  private goRound(ops: readonly SwayingOperator[], loop: readonly number[], source: number, shift: number, bends: readonly Int32Array[], samples: number, rate: number): Int32Array[] {
    const going = loop.map((at) => running(ops[at]!, rate));
    const sounds = loop.map(() => new Int32Array(samples));
    const inside = loop.map((at) => ops[at]!.to.flatMap((to) => (loop.includes(to) ? [loop.indexOf(to)] : [])));
    const back = loop.map((at) => ops[at]!.feedbackIn);
    const fed = loop.indexOf(source);
    const bend = new Int32Array(loop.length);
    let [last, before] = [0, 0];
    for (let t = 0; t < samples; t++) {
      const bus = (last + before) >> shift;
      for (let k = 0; k < loop.length; k++) bend[k] = bends[k]![t]! + (back[k] ? bus : 0);
      for (let k = 0; k < loop.length; k++) {
        const op = going[k]!;
        if (op.level < SILENT) {
          const value = valueAt(op, ((op.a >> 11) + bend[k]!) & (PAGE - 1), ((op.b >> 11) + bend[k]!) & (PAGE - 1), t);
          sounds[k]![t] = value;
          for (const to of inside[k]!) bend[to] = bend[to]! + (value >> 1);
        }
        op.a = (op.a + op.stepA) & (TURN - 1);
        op.b = (op.b + op.stepB) & (TURN - 1);
      }
      before = last;
      last = sounds[fed]![t]! & -8;
    }
    return sounds;
  }
}
