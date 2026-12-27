// FM8 to FS1R, by Wouter van Nifterick
/**
 * X's saturator on the operators that pass it: the level each one's own partial leaves it with.
 *
 * The saturator is a function of the sample (`fm8Saturate`, measured on FM8): a gain, bent down by a parabola to
 * a top it stays at. An operator far under the top leaves it at the gain; one that fills it leaves it at about
 * the top, whatever it went in with, and with harmonics. Several operators in it at once share the top: each
 * leaves with less than it would alone, and what the saturator makes beside their own partials is harmonics of
 * each and sums and differences of all.
 *
 * An FS1R operator has no saturator after it. What it can have is the level its partial leaves FM8's saturator
 * with, and that is what `fm8SaturatorPass` gives: the operators as sines at the levels they send at, through
 * the law; each one's own partial read off what comes out. The rest, everything the saturator adds, is given as
 * a power against what passes, for the report to say.
 *
 * The sines turn freely against each other: every set of phases comes up as often as any other. So what one
 * operator makes at another's frequency, its third harmonic on an operator three times as high, is not that
 * other's partial; it counts with what the saturator adds. An operator's gain is then what the saturator does
 * to it with the others in it, between nothing and the saturator's own gain, whatever the frequencies are; it
 * also holds for an operator that is modulated, whose sound is a sine with a phase that moves.
 *
 * Senders within `SAME_PARTIAL_HZ` of each other are one partial to the saturator and to the reading: at the
 * same frequency their amplitudes add, and a little apart they beat, where the power of the two is taken.
 */

import { FM8_FILTER_RATE } from "./fm8Filter";
import { fm8Saturate, fm8SaturatorShape, type Fm8XSetting } from "./fm8X";

/** An operator on its way into X: its frequency and its amplitude there, 1 an operator at a matrix amount of 100. */
export interface Fm8SaturatorSender {
  hz: number;
  amplitude: number;
}

export interface Fm8SaturatorPass {
  /** By sender: the amplitude its own partial leaves the saturator with over the amplitude it went in with. */
  gains: number[];
  /**
   * What a small signal beside the senders leaves the saturator with over what it went in with: the saturator's
   * slope, taken over the senders' sum.
   */
  slope: number;
  /**
   * The power of all else that leaves the saturator, harmonics and sums and differences, over the power of the
   * senders' own partials as they leave it. 0 with no sender.
   */
  added: number;
}

/** Senders this near each other are one partial. */
const SAME_PARTIAL_HZ = 8;
/** Senders this near each other are in step: their amplitudes add. */
const IN_STEP_HZ = 0.01;
/** The sets of phases a reading is made over. */
const READ_SAMPLES = 32768;

/**
 * Steps of a turn, one for each of `count` sines, that bring every set of phases up evenly: the powers of the
 * root of x^(count + 1) = x + 1, which for one sine is the golden ratio.
 */
function freeSteps(count: number): number[] {
  let root = 2;
  for (let round = 0; round < 60; round++) root = (1 + root) ** (1 / (count + 1));
  return Array.from({ length: count }, (_, k) => root ** -(k + 1) % 1);
}

/**
 * What the saturator leaves of each sender's own partial, with all of them in it at once.
 * @param scale all senders' amplitudes times this, for the saturator at another level of the same sound
 * @param samples the sets of phases the reading is made over
 */
export function fm8SaturatorPass(setting: Fm8XSetting, senders: readonly Fm8SaturatorSender[], scale = 1, samples = READ_SAMPLES, rate = FM8_FILTER_RATE): Fm8SaturatorPass {
  const { gain } = fm8SaturatorShape(setting);
  const gains = senders.map(() => gain);
  // The partials: senders that lie together, by frequency.
  const order = senders.map((_, index) => index).filter((index) => senders[index]!.amplitude * scale > 0 && senders[index]!.hz > 0 && senders[index]!.hz < rate / 2);
  order.sort((a, b) => senders[a]!.hz - senders[b]!.hz);
  const partials: { members: number[]; hz: number; amplitude: number }[] = [];
  for (const index of order) {
    const sender = senders[index]!;
    const amplitude = sender.amplitude * scale;
    const last = partials[partials.length - 1];
    if (last && sender.hz - last.hz < SAME_PARTIAL_HZ) {
      const inStep = sender.hz - senders[last.members[last.members.length - 1]!]!.hz < IN_STEP_HZ;
      const together = inStep ? last.amplitude + amplitude : Math.hypot(last.amplitude, amplitude);
      last.hz = (last.hz * last.amplitude + sender.hz * amplitude) / (last.amplitude + amplitude);
      last.amplitude = together;
      last.members.push(index);
    } else {
      partials.push({ members: [index], hz: sender.hz, amplitude });
    }
  }
  if (partials.length === 0) return { gains, slope: gain, added: 0 };

  const steps = freeSteps(partials.length);
  const on = new Float64Array(partials.length);
  const sines = new Float64Array(partials.length);
  let mean = 0;
  let square = 0;
  let slope = 0;
  // The slope by a step either side of the sum, far smaller than the saturator's bend.
  const step = 1e-4 * Math.max(...partials.map((partial) => partial.amplitude));
  for (let i = 0; i < samples; i++) {
    let sum = 0;
    for (let k = 0; k < partials.length; k++) {
      sines[k] = Math.sin(2 * Math.PI * (((i + 0.5) * steps[k]!) % 1));
      sum += partials[k]!.amplitude * sines[k]!;
    }
    const out = fm8Saturate(sum, setting);
    mean += out;
    square += out * out;
    slope += (fm8Saturate(sum + step, setting) - fm8Saturate(sum - step, setting)) / (2 * step);
    for (let k = 0; k < partials.length; k++) on[k] = on[k]! + out * sines[k]!;
  }
  let passed = 0;
  partials.forEach((partial, k) => {
    // The partial's amplitude as it leaves: what lies on its own sine, which is in step with what went in.
    const left = Math.max(0, (2 * on[k]!) / samples);
    passed += 0.5 * left * left;
    for (const member of partial.members) gains[member] = left / partial.amplitude;
  });
  const power = square / samples - (mean / samples) ** 2;
  return { gains, slope: slope / samples, added: passed > 0 ? Math.max(0, power - passed) / passed : 0 };
}

/**
 * What the saturator makes of one sender with the others in it: harmonics 1 to `count` of its own partial, as
 * amplitudes against that partial as it leaves. As a function of the sender's phase it holds for one that is modulated
 * as well: it is another waveform. The sums and differences with the others are none of the sender's harmonics, but
 * with several in it they are most of what the saturator adds, and between operators in whole ratios they lie on
 * harmonics of the sound: with `added`, the power of all it adds against the partials, the harmonics from the second up
 * are as strong as that together.
 */
export function fm8SaturatedHarmonics(setting: Fm8XSetting, senders: readonly Fm8SaturatorSender[], of: number, count: number, added = 0, samples = 512): number[] {
  const cycle = 256;
  const others = senders.filter((sender, k) => k !== of && sender.amplitude > 0);
  const steps = freeSteps(Math.max(1, others.length));
  const beside = Float64Array.from({ length: others.length === 0 ? 1 : samples }, (_, i) => others.reduce((sum, sender, k) => sum + sender.amplitude * Math.sin(2 * Math.PI * (((i + 0.5) * steps[k]!) % 1)), 0));
  const wave = Float64Array.from({ length: cycle }, (_, t) => {
    const own = senders[of]!.amplitude * Math.sin((2 * Math.PI * t) / cycle);
    return beside.reduce((sum, other) => sum + fm8Saturate(own + other, setting), 0) / beside.length;
  });
  const amplitudes = Array.from({ length: count }, (_, k) => {
    let re = 0;
    let im = 0;
    for (let t = 0; t < cycle; t++) {
      re += wave[t]! * Math.cos((2 * Math.PI * (k + 1) * t) / cycle);
      im += wave[t]! * Math.sin((2 * Math.PI * (k + 1) * t) / cycle);
    }
    return Math.hypot(re, im);
  });
  const harmonics = amplitudes.map((amplitude) => amplitude / Math.max(amplitudes[0]!, 1e-12));
  const own = harmonics.slice(1).reduce((sum, a) => sum + a * a, 0);
  const lift = own > 0 ? Math.max(1, Math.sqrt(added / own)) : 1;
  return harmonics.map((a, k) => (k === 0 ? a : a * lift));
}

/**
 * The first harmonics of one sine through the saturator, as amplitudes against the sine as it went in: the first
 * is the gain `fm8SaturatorPass` gives a sender that is alone.
 */
export function fm8SaturatorHarmonics(setting: Fm8XSetting, amplitude: number, count: number): number[] {
  const cycle = 4096;
  const wave = Float64Array.from({ length: cycle }, (_, i) => fm8Saturate(amplitude * Math.sin((2 * Math.PI * i) / cycle), setting));
  return Array.from({ length: count }, (_, k) => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < cycle; i++) {
      re += wave[i]! * Math.cos((2 * Math.PI * (k + 1) * i) / cycle);
      im += wave[i]! * Math.sin((2 * Math.PI * (k + 1) * i) / cycle);
    }
    return (2 * Math.hypot(re, im)) / cycle / amplitude;
  });
}
