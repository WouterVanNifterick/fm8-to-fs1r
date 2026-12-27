// FM8 to FS1R, by Wouter van Nifterick
/**
 * FSEQ frame buffer: 33 tracks as typed arrays, structured-cloneable for the worklet.
 *
 * One fundamental pitch plus eight voiced and eight unvoiced frequency/level
 * tracks. Frame count is 128/256/384/512 from `frameDataFormat` 0..3
 * (`(1 + format) * 128`). Layout of a 50-byte frame is documented on
 * `readFseqBulk` in the bridge.
 */

export const FSEQ_TRACKS = 8;
export const FSEQ_FRAME_BYTES = 50;
export const FSEQ_HEADER_BYTES = 32;
export const FSEQ_MAX_FRAMES = 512;

export type FseqLoopMode = 0 | 1;
export type FseqPitchMode = 0 | 1;
export type FseqPlayMode = 1 | 2;
export type FseqKeyOnTrig = 0 | 1;

export interface FseqHeader {
  name: string;
  loopStart: number;
  loopEnd: number;
  loopMode: FseqLoopMode;
  speedAdjust: number;
  velTempo: number;
  pitchMode: FseqPitchMode;
  noteAssign: number;
  pitchTuning: number;
  startDelay: number;
  frameDataFormat: number;
  endStep: number;
}

export interface FseqData {
  header: FseqHeader;
  frameCount: number;
  fundamental: Uint16Array;
  voicedFreq: Uint16Array[];
  voicedLevel: Uint8Array[];
  unvoicedFreq: Uint16Array[];
  unvoicedLevel: Uint8Array[];
}

export function frameCountFromFormat(format: number): number {
  const fmt = Math.max(0, Math.min(3, format | 0));
  return (1 + fmt) * 128;
}

export function defaultFseqHeader(): FseqHeader {
  return {
    name: '        ',
    loopStart: 0,
    loopEnd: 127,
    loopMode: 0,
    speedAdjust: 64,
    velTempo: 0,
    pitchMode: 1,
    noteAssign: 60,
    pitchTuning: 63,
    startDelay: 0,
    frameDataFormat: 0,
    endStep: 127,
  };
}

export function emptyFseqData(frameCount = 128): FseqData {
  const n = frameCountFromFormat(((frameCount / 128) | 0) - 1);
  const header = defaultFseqHeader();
  header.frameDataFormat = (n >> 7) - 1;
  header.loopEnd = n - 1;
  header.endStep = n - 1;
  return {
    header,
    frameCount: n,
    fundamental: new Uint16Array(n),
    voicedFreq: Array.from({ length: FSEQ_TRACKS }, () => new Uint16Array(n)),
    voicedLevel: Array.from({ length: FSEQ_TRACKS }, () => new Uint8Array(n).fill(127)),
    unvoicedFreq: Array.from({ length: FSEQ_TRACKS }, () => new Uint16Array(n)),
    unvoicedLevel: Array.from({ length: FSEQ_TRACKS }, () => new Uint8Array(n).fill(127)),
  };
}

/** Linear interpolation between adjacent frames. Out of range clamps. */
export function sampleTrack(track: ArrayLike<number>, index: number): number {
  const n = track.length;
  if (n === 0) return 0;
  if (index <= 0) return track[0]!;
  if (index >= n - 1) return track[n - 1]!;
  const i = Math.floor(index);
  const frac = index - i;
  const a = track[i]!;
  const b = track[i + 1]!;
  return a + (b - a) * frac;
}

export interface FseqSampledFrame {
  fundamental: number;
  voicedFreq: number[];
  voicedLevel: number[];
  unvoicedFreq: number[];
  unvoicedLevel: number[];
}

/** Interpolated values at a fractional frame index. */
export function sampleFseqFrame(data: FseqData, index: number): FseqSampledFrame {
  const voicedFreq: number[] = [];
  const voicedLevel: number[] = [];
  const unvoicedFreq: number[] = [];
  const unvoicedLevel: number[] = [];
  for (let t = 0; t < FSEQ_TRACKS; t++) {
    voicedFreq.push(sampleTrack(data.voicedFreq[t]!, index));
    voicedLevel.push(sampleTrack(data.voicedLevel[t]!, index));
    unvoicedFreq.push(sampleTrack(data.unvoicedFreq[t]!, index));
    unvoicedLevel.push(sampleTrack(data.unvoicedLevel[t]!, index));
  }
  return {
    fundamental: sampleTrack(data.fundamental, index),
    voicedFreq,
    voicedLevel,
    unvoicedFreq,
    unvoicedLevel,
  };
}
