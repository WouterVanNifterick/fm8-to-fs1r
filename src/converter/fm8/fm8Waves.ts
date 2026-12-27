// FM8 to FS1R, by Wouter van Nifterick
/**
 * FM8's 32 operator waveforms as a turn of samples, each from the law it is made by (
 * describes them). What bends another operator, or is bent, does so by its
 * shape over a turn, which its harmonics' levels alone do not say.
 *
 * Some are rounded by hand in FM8 and are only near here: the Square, the Sawtooth and the PWM Ramp by their edges,
 * the Soft Square by its curve, and the two Tristates by their pulses.
 */

/** The points of a turn; the first is also after the last. */
export const FM8_WAVE_POINTS = 1024;
const TURN = 2 * Math.PI;

const rounded = (x: number): number => x * x * (3 - 2 * x);
/** A pulse of the Soft Tristate's: up and down again over `width` of a turn, from 0. */
function tristate(turn: number, width: number): number {
  const rests = 0.1 * width;
  const pulse = (at: number): number => (at > rests && at < width - rests ? 0.92 * Math.sin((Math.PI * (at - rests)) / (width - 2 * rests)) ** 1.25 : 0);
  return pulse(turn) - pulse(turn - width);
}
const added = (n: number, x: number): number => Math.sin(x) + Math.sin(n * x) / Math.sqrt(n);
const formant = (n: number, x: number): number => Math.sin(n * x) * Math.exp(-0.084 * n * x) * (n * x < Math.PI ? rounded(Math.min(1, (n * x) / (Math.PI / 2))) : 1);

const peaks = new Map<string, number>();
function toPeak(key: string, wave: (x: number) => number): (x: number) => number {
  let peak = peaks.get(key);
  if (peak === undefined) {
    peak = 0;
    for (let i = 0; i < 4096; i++) peak = Math.max(peak, Math.abs(wave((TURN * i) / 4096)));
    peaks.set(key, peak);
  }
  return (x) => wave(x) / peak!;
}

const FORMANTS = [2, 3, 4, 5, 6, 8, 10];

/** The waveform's value at a phase of 0 to 2 pi. */
export function fm8WaveAt(waveform: number, x: number): number {
  const turn = x / TURN;
  const first = x < Math.PI;
  const square = (edge: number): number => {
    // Up at the start and down at the half, over `edge` of a turn on each side.
    const near = (from: number): number => Math.max(-1, Math.min(1, from / edge));
    return turn < 0.25 ? near(turn) : turn < 0.75 ? near(0.5 - turn) : near(turn - 1);
  };
  switch (waveform) {
    case 1: {
      const at = first ? x : x - Math.PI;
      return (first ? 1 : -1) * (Math.PI ** 3 / 32) * ((4 * at * (Math.PI - at)) / Math.PI ** 2);
    }
    case 2:
      return turn < 0.25 ? 4 * turn : turn < 0.75 ? 2 - 4 * turn : 4 * turn - 4;
    case 3:
      return 0.787 * square(4 / 128);
    case 4: {
      const edge = 3 / 128;
      const near = turn < 0.5 ? turn : 1 - turn;
      return (turn < 0.5 ? 0.989 : -0.989) * (near < edge ? ((1 - 2 * edge) * near) / edge : 1 - 2 * near);
    }
    case 5:
      return 0.883 * Math.tanh(2.1 * Math.sin(x));
    case 6:
      return turn < 0.5 ? tristate(turn, 0.5) : -tristate(turn - 0.5, 0.5);
    case 7:
      return tristate(turn, 0.25);
    case 8:
      return turn < 1 - 7 / 128 ? -turn : -(1 - 7 / 128) * rounded((1 - turn) / (7 / 128));
    case 9:
      return Math.sin(x) + Math.sin(3 * x) / 3 + Math.sin(5 * x) / 5;
    case 10:
      return 0.6931 * (Math.sin(x) + Math.sin(2 * x) / 2 + Math.sin(3 * x) / 3);
    case 25:
      return Math.sin(x) * Math.abs(Math.sin(x));
    case 26:
      return first ? Math.sin(x) : 0;
    case 27:
      return first ? Math.sin(x) ** 2 : 0;
    case 28:
      return first ? Math.sin(2 * x) : 0;
    case 29:
      return first ? Math.sin(2 * x) * Math.abs(Math.sin(2 * x)) : 0;
    case 30:
      return first ? Math.abs(Math.sin(2 * x)) : 0;
    case 31:
      return first ? Math.sin(2 * x) ** 2 : 0;
    default:
      break;
  }
  if (waveform >= 11 && waveform <= 17) return toPeak(`added ${waveform}`, (at) => added(waveform - 9, at))(x);
  if (waveform >= 18 && waveform <= 24) return toPeak(`formant ${waveform}`, (at) => formant(FORMANTS[waveform - 18]!, at))(x);
  return Math.sin(x);
}

const tables = new Map<number, Float64Array>();
/** The waveform over a turn, `FM8_WAVE_POINTS` and one more. */
export function fm8Wave(waveform: number): Float64Array {
  let table = tables.get(waveform);
  if (!table) tables.set(waveform, (table = Float64Array.from({ length: FM8_WAVE_POINTS + 1 }, (_, i) => fm8WaveAt(waveform, (TURN * (i % FM8_WAVE_POINTS)) / FM8_WAVE_POINTS))));
  return table;
}
