// FM8 to FS1R, by Wouter van Nifterick
/**
 * What the parts of a conversion hold at some moments of a note, by the bench's model of the FS1R's operators with
 * the envelopes standing where they are at the moment: whether a tone FM8 has is there already, and how near the
 * whole is to FM8's.
 */
import { spectra } from "../spectrum/score/frames";
import { routingOf } from "../spectrum/stack/model";

import { OperatorRenderer } from "./kernelByOperator";

const SETTLE = 2048;
const SIZE = 8192;
const RATE = 48000;
/** Bins to either side of a tone that are the tone's, and the share of its power the window leaves in them. */
const REACH = 3;
const WINDOW_POWER = 0.375;

export interface PartAtMoments {
  /** 0 to 87. */
  algorithm: number;
  feedback: number;
  /** An operator's amplitude at each moment, 1 an operator at no attenuation. */
  operators: readonly { at: number; form: number; skirt: number; resonance: number; hz: number; amplitude: readonly number[] }[];
  /** The filter's gain at a moment, null without one. */
  gain: ((moment: number, hz: Float64Array) => ArrayLike<number>) | null;
}

/** A part's spectrum at a moment, before its filter. */
function binsOf(part: PartAtMoments, moment: number): Float64Array {
  const routing = routingOf(part.algorithm);
  const operators = Array.from({ length: 8 }, (_, at) => {
    const operator = part.operators.find((one) => one.at === at);
    return {
      form: operator?.form ?? 0,
      skirt: operator?.skirt ?? 0,
      resonance: operator?.resonance ?? 0,
      hz: operator?.hz ?? 0,
      amplitude: Math.min(1, operator?.amplitude[moment] ?? 0),
      to: routing.to[at]!,
      carrier: routing.carrier[at]!,
      feedbackIn: routing.feedbackIn[at]!,
    };
  });
  // A feedback loop has to settle first.
  const settle = part.feedback > 0 && part.operators.some(({ at }) => routing.feedbackIn[at]) ? SETTLE : 0;
  return spectra(new OperatorRenderer().render({ operators, feedback: part.feedback, feedbackSource: routing.feedbackSource }, settle + SIZE, RATE, false).slice(settle), SIZE, SIZE)[0]!;
}

/** The amplitude the parts have together at each frequency, by moment and then by frequency. */
export function partLevelsAt(parts: readonly PartAtMoments[], moments: number, hertz: readonly number[]): number[][] {
  return Array.from({ length: moments }, (_, moment) => {
    const power = hertz.map(() => 0);
    for (const part of parts) {
      const bins = binsOf(part, moment);
      const gains = part.gain?.(moment, Float64Array.from(hertz));
      hertz.forEach((hz, i) => {
        const middle = Math.round((hz * SIZE) / RATE);
        let sum = 0;
        for (let bin = Math.max(1, middle - REACH); bin <= middle + REACH; bin++) sum += bins[bin]! ** 2;
        power[i]! += (sum / WINDOW_POWER) * (gains ? gains[i]! ** 2 : 1);
      });
    }
    return power.map(Math.sqrt);
  });
}

/** Thirds of an octave from this up. */
const BANDS = 25;
const LOWEST_HZ = 50;
/** How far under a moment's loudest band a band counts, and the most one band counts as off. */
const FLOOR_DB = -36;
const BAND_MOST_DB = 20;
const edge = (k: number): number => LOWEST_HZ * 2 ** ((k - 0.5) / 3);
const dB = (power: number): number => 10 * Math.log10(power + 1e-30);

function bandsOf(bins: Float64Array, rate: number, gains: ArrayLike<number> | null, into = new Float64Array(BANDS)): Float64Array {
  for (let k = 0; k < BANDS; k++) {
    const to = Math.min(bins.length, Math.ceil((edge(k + 1) * SIZE) / rate));
    for (let b = Math.max(1, Math.ceil((edge(k) * SIZE) / rate)); b < to; b++) into[k]! += (bins[b]! * (gains ? gains[b]! : 1)) ** 2;
  }
  return into;
}

/** The power in the thirds of an octave of a sound about some moments, in seconds. */
export const soundBands = (sound: Float64Array, rate: number, seconds: readonly number[]): Float64Array[] =>
  seconds.map((second) => {
    const from = Math.max(0, Math.round(second * rate) - SIZE / 2);
    return bandsOf(spectra(sound.slice(from, from + SIZE), SIZE, SIZE)[0]!, rate, null);
  });

/** The same of the parts together at their moments. */
export function partBands(parts: readonly PartAtMoments[], moments: readonly number[]): Float64Array[] {
  const hertz = Float64Array.from({ length: SIZE / 2 + 1 }, (_, b) => (b * RATE) / SIZE);
  return moments.map((moment) => {
    const bands = new Float64Array(BANDS);
    for (const part of parts) bandsOf(binsOf(part, moment), RATE, part.gain?.(moment, hertz) ?? null, bands);
    return bands;
  });
}

/** How far two sounds' bands are apart in dB squared, the one gain between them free and a loud band counting most. */
export function bandsApart(one: readonly Float64Array[], other: readonly Float64Array[]): number {
  const [topOne, topOther] = [one, other].map((bands) => Math.max(...bands.flatMap((moment) => Array.from(moment)))) as [number, number];
  if (!(topOne > 0 && topOther > 0)) return 0;
  let gain = 0;
  let cost = 0;
  for (let turn = 0; turn < 3; turn++) {
    let [sum, weight, lean] = [0, 0, 0];
    one.forEach((bands, moment) => {
      const under = Math.max(dB(Math.max(...bands)) - dB(topOne), -40);
      bands.forEach((power, k) => {
        const a = Math.max(dB(power) - dB(topOne), under + FLOOR_DB);
        const b = Math.max(dB(other[moment]![k]!) + gain - dB(topOther), under + FLOOR_DB);
        const w = 10 ** (Math.max(a, b) / 30);
        sum += w * Math.min(BAND_MOST_DB ** 2, (b - a) ** 2);
        lean += w * (b - a);
        weight += w;
      });
    });
    cost = sum / weight;
    gain -= lean / weight;
  }
  return cost;
}
