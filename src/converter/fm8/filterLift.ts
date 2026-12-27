// FM8 to FS1R, by Wouter van Nifterick
/**
 * How far the FS1R's filter lifts a part's sound over what the part's bus holds.
 *
 * A resonant filter has a peak, 31 dB at the FS1R's highest Resonance, and a part's bus clips before the filter:
 * what the filter adds comes on top. Room for all of the peak makes a part whose partials lie beside the peak
 * play that much under the others, and most do lie beside it. So the room is taken from the sound: the bench's
 * model of the FS1R's operators plays the part at nine keys, and each partial counts for what the filter adds to
 * it, at every place the key follow and the envelope take the cutoff to. A key stands for the three to either
 * side of it: their partials are its own a few semitones off, which is the cutoff as many steps the other way,
 * less what the key follow adds. LFO2 goes past a place in a moment and a narrow peak does not ring up to its height
 * in one, so where the cutoff swings its loudest tenth is left out: what it reaches over the rest of its swing counts.
 *
 * The peak is `carriers + sum(partial * (gain - 1))` over the partials the filter raises: what the carriers add
 * up to, and what the filter adds with every partial in step. That counts a narrow peak on one partial as it
 * is. A wide rise over the many side bands of a bright sound it counts too high, since the side bands add up to
 * more than the sound peaks at, so the peak is held to the carriers times the highest gain on any partial. And
 * a filter that takes most of the sound away, a high pass over it or a band pass beside it, leaves no more than
 * what passes: the partials times their gains, all in step. It is an estimate. The filter turns phases as well,
 * which can raise a peak without raising a partial, and a corner that sweeps past a partial does not ring up to
 * the gain a standing one has; neither is counted.
 */

import { cutoffPlace, filterResponse } from "../spectrum/envelope/filter";
import { spectra } from "../spectrum/score/frames";
import { renderKernel, routingOf, type ModelVoice } from "../spectrum/stack/model";

import { fs1rFilterKeyCutoff } from "./filterFit";

/** One of the part's operators as the model wants it. */
export interface Fs1rLiftOperator {
  /** The algorithm's operator, 0 to 7. */
  at: number;
  /** `FORM`, the skirt, and for the res forms the partial the form sits on, less one. */
  form: number;
  skirt: number;
  resonance: number;
  /** Times the note's frequency, or 0 for an operator on `fixedHz`. */
  ratio: number;
  fixedHz: number;
  /** The operator's amplitude on a key, 1 an operator at no attenuation (`registerAmplitude`). */
  amplitude: (key: number) => number;
}

/** The part's filter as its bytes have it, and what moves the cutoff, in Cutoff steps: the envelope at the least and at the most, and LFO2 either way. */
export interface Fs1rLiftFilter {
  type: number;
  resonance: number;
  cutoff: number;
  /** Key Scaling Depth -64 to 63, counted from note 60. */
  keyDepth: number;
  egLow: number;
  egHigh: number;
  swing: number;
}

const RATE = 48000;
/** The keys the part is played at, and the keys to either side that each stands for. */
const KEYS = [36, 42, 48, 54, 60, 66, 72, 78, 84];
const KEYS_BESIDE = 3;
/** Samples the model plays before the stretch that is read, for a feedback loop to settle, and the stretch. */
const SETTLE = 2048;
const SIZE = 8192;
/** The partials that count: the strongest, down to this under the strongest. */
const LINES = 48;
const LINE_FLOOR = 10 ** (-50 / 20);
/** The cutoff's places are looked at this far apart, in Cutoff steps (the peak is half a step wide at the highest Resonance), and no more than so many. */
const PLACE_STEP = 0.25;
const PLACES_MOST = 400;
/** Of a swing by LFO2 the share of its places that counts, softest first, and the most middles it is looked at from. */
const SWING_COUNTS = 0.9;
const SWING_MIDDLES = 24;
/** A place counts this far to either side: a ratio is some cents off, and the cutoff is a whole byte. */
const PLACE_SLACK = 1;

/**
 * The most a note of the part peaks at behind the filter, 1 an operator at no attenuation: what the carriers add
 * up to on the key and what the filter adds to the partials it raises, no more than the carriers times the
 * filter's highest gain, and no more than what passes the filter. 0 for a part without a carrier that sounds.
 * @param algorithm 0 to 87
 * @param feedback the voice's Feedback level, 0 to 7
 * @param noteHz the frequency of a key
 */
export function fs1rFilterPeak(algorithm: number, feedback: number, operators: readonly Fs1rLiftOperator[], filter: Fs1rLiftFilter, noteHz: (key: number) => number): number {
  const routing = routingOf(algorithm);
  // A key up is the partials a semitone up, or the cutoff a step down, and the key follow's steps up.
  const beside = KEYS_BESIDE * Math.abs(fs1rFilterKeyCutoff(filter.keyDepth, 1) - 1);
  const from = filter.egLow - beside - PLACE_SLACK;
  const to = filter.egHigh + beside + PLACE_SLACK;
  const step = Math.max(PLACE_STEP, (to - from + 2 * filter.swing) / PLACES_MOST);
  // The places a swing covers to either side of its middle.
  const beyond = Math.round(filter.swing / step);
  const places = Math.floor((to - from) / step + 1e-9) + 1 + 2 * beyond;
  const peaks = new Float64Array(places);
  const gains = new Float64Array(LINES);
  let most = 0;
  for (const key of KEYS) {
    const carriers = operators.reduce((sum, operator) => sum + (routing.carrier[operator.at] ? operator.amplitude(key) : 0), 0);
    if (!(carriers > 0)) continue;
    const voice: ModelVoice = {
      operators: Array.from({ length: 8 }, (_, at) => {
        const operator = operators.find((one) => one.at === at);
        return {
          form: operator?.form ?? 0,
          skirt: operator?.skirt ?? 0,
          resonance: operator?.resonance ?? 0,
          hz: operator ? (operator.ratio > 0 ? operator.ratio * noteHz(key) : operator.fixedHz) : 0,
          amplitude: operator?.amplitude(key) ?? 0,
          to: routing.to[at]!,
          carrier: routing.carrier[at]!,
          feedbackIn: routing.feedbackIn[at]!,
        };
      }),
      feedback,
      feedbackSource: routing.feedbackSource,
    };
    const sound = renderKernel(voice, SETTLE + SIZE, RATE).subarray(SETTLE);
    // The window spreads a partial of amplitude `a` over three bins that add up to `a`.
    const bins = spectra(sound, SIZE, SIZE)[0]!;
    let top = 0;
    for (let b = 0; b < bins.length; b++) top = Math.max(top, bins[b]!);
    if (!(top > 0)) continue;
    const lines: { hz: number; amplitude: number }[] = [];
    for (let b = 1; b < bins.length - 1; b++) {
      const here = bins[b]!;
      if (here < top * LINE_FLOOR || here < bins[b - 1]! || here <= bins[b + 1]!) continue;
      const amplitude = bins[b - 1]! + here + bins[b + 1]!;
      lines.push({ hz: ((((b - 1) * bins[b - 1]! + b * here + (b + 1) * bins[b + 1]!) / amplitude) * RATE) / SIZE, amplitude });
    }
    lines.sort((a, b) => b.amplitude - a.amplitude);
    lines.length = Math.min(lines.length, LINES);
    const hz = Float64Array.from(lines, (line) => line.hz);
    const out = gains.subarray(0, lines.length);
    // The key follow moves the cutoff word inside its range, the envelope and LFO2 add to it past the range.
    const base = filter.cutoff + fs1rFilterKeyCutoff(filter.keyDepth, key - 60);
    for (let place = 0; place < places; place++) {
      filterResponse(cutoffPlace(base, from + (place - beyond) * step), filter.resonance, filter.type, hz, out);
      let added = 0;
      let highest = 1;
      let passes = 0;
      for (let k = 0; k < lines.length; k++) {
        passes += lines[k]!.amplitude * out[k]!;
        if (!(out[k]! > 1)) continue;
        added += lines[k]!.amplitude * (out[k]! - 1);
        highest = Math.max(highest, out[k]!);
      }
      peaks[place] = Math.min(carriers + added, carriers * highest, passes);
    }
    if (beyond === 0) most = Math.max(most, ...peaks);
    else {
      const covered = 2 * beyond + 1;
      const stride = Math.max(1, Math.floor((places - covered) / SWING_MIDDLES));
      for (let at = 0; at + covered <= places; at += stride) most = Math.max(most, peaks.slice(at, at + covered).sort()[Math.floor(SWING_COUNTS * (covered - 1))]!);
    }
  }
  return most;
}
