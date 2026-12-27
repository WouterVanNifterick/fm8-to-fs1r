// FM8 to FS1R, by Wouter van Nifterick
/**
 * An FS1R voice's 608 bytes by name: what the analysis writes its answers into.
 *
 * The layout is the one the engine decodes (`decodeVoice`), field for
 * field, and `blankVoice` is its `initBlankVoice`: algorithm 1, every operator a silent sine at ratio 1 on its
 * own sequence track, sensitivities at their centres. Values here are the stored bytes, the way the
 * FS1R's Data List counts them (Transpose 24 is none, Detune 15 is none, a sensitivity nibble 7 is none), not
 * signed displays: an analyser works in the units the laws are written in, and those are the bytes'.
 *
 * `test/voice.test.ts` holds this table to the bridge's named fields (`fs1v/voice.ts`), which were transcribed
 * from the Data List on their own; where the two disagree one of them is wrong.
 */

export const VOICE_BYTES = 608;
export const OPERATORS = 8;
const OP_BASE = 112;
const OP_STRIDE = 62;
const UNVOICED_AT = 35;

/** The spectral forms, in the byte's order (form rates). */
export const FORM = { sine: 0, all1: 1, all2: 2, odd1: 3, odd2: 4, res1: 5, res2: 6, formant: 7 } as const;

export interface VoicedOperator {
  /** Both phases start at zero at key on. Off, a note starts where the channel's phase happens to be. */
  keySync: boolean;
  /** 0..48, 24 none: semitones on a formant's grain rate. */
  transpose: number;
  /** 0..31: the ratio's coarse step, 0 is a half; or a fixed frequency's octave. */
  coarse: number;
  /** 0..127. In ratio mode 100 and up plays the next coarse step. */
  fine: number;
  /** 0..99: how far a fixed or formant frequency follows the key. */
  freqScaling: number;
  /** 0..14, 7 none. */
  widthBias: number;
  /** 0..7, `FORM`. */
  form: number;
  /** Fixed frequency and not a ratio of the note's. */
  fixed: boolean;
  /** 0..7. */
  skirt: number;
  /** 0..7: the sequence track the operator follows when its switch is on. */
  fseqTrack: number;
  /** 0..99: a formant's band width; a res form's harmonic, less one. */
  bandWidth: number;
  /** 0..30, 15 none. */
  detune: number;
  /** Frequency EG: 0..100 with 50 none, and two times 0..99. */
  fegInit: number;
  fegAttack: number;
  fegAttackTime: number;
  fegDecayTime: number;
  /** Amplitude EG levels L1 to L4, 0..99. The EG starts at L4 and returns to it at key off. */
  egLevels: readonly [number, number, number, number];
  /** Amplitude EG times T1 to T4, 0..99. */
  egTimes: readonly [number, number, number, number];
  hold: number;
  /** 0..7. */
  timeScaling: number;
  /** Output Level 0..99. */
  level: number;
  /** Level scaling: break point 0..99, depths 0..99, curves 0..3. */
  breakPoint: number;
  leftDepth: number;
  rightDepth: number;
  leftCurve: number;
  rightCurve: number;
  /** 0..14, 7 none. */
  freqBias: number;
  /** 0..7. */
  pitchModSens: number;
  freqModSens: number;
  ampModSens: number;
  /** 0..14, 7 none. */
  freqVelSens: number;
  ampVelSens: number;
  egBias: number;
}

export interface UnvoicedOperator {
  /** 0..48, 24 none. */
  transpose: number;
  /** 0 normal, 1 linked to the fundamental, 2 linked to the partner's formant. */
  mode: number;
  /** 0..21. */
  coarse: number;
  fine: number;
  freqScaling: number;
  /** 0..99. 0 freezes the generator. */
  bandWidth: number;
  /** 0..14, 7 none. */
  widthBias: number;
  /** 0..7. */
  resonance: number;
  skirt: number;
  fegInit: number;
  fegAttack: number;
  fegAttackTime: number;
  fegDecayTime: number;
  level: number;
  /** 0..14, 7 none. */
  levelScaling: number;
  egLevels: readonly [number, number, number, number];
  egTimes: readonly [number, number, number, number];
  hold: number;
  timeScaling: number;
  freqBias: number;
  freqModSens: number;
  ampModSens: number;
  freqVelSens: number;
  ampVelSens: number;
  egBias: number;
}

export interface VoiceCommon {
  /** 0..87: algorithm 1 is 0. */
  algorithm: number;
  /** 0..7. */
  feedback: number;
  /** A bit an operator, bit 0 operator 1: the operators a sequence drives. */
  fseqVoiced: number;
  fseqUnvoiced: number;
  /** Carrier level correction per operator, 0..15, 1.5 dB a step. */
  operatorAttenuation: readonly number[];
  /** 0..48, 24 none. */
  noteShift: number;
  lfo1: { wave: number; speed: number; delay: number; keySync: boolean; pitchDepth: number; ampDepth: number; freqDepth: number };
  lfo2: { wave: number; speed: number; phase: number; keySync: boolean };
  /** Pitch EG: levels L0 to L4, 0..100 with 50 none; times T1 to T4. */
  pitchEg: { levels: readonly [number, number, number, number, number]; times: readonly [number, number, number, number]; velocitySens: number; range: number; timeScaling: number };
  filter: {
    /** 0 LPF24, 1 LPF18, 2 LPF12, 3 HPF, 4 BPF, 5 BEF. */
    type: number;
    /** 0..116 as stored: the engine reads it less 16. */
    resonance: number;
    resonanceVelSens: number;
    cutoff: number;
    egDepthVelSens: number;
    lfo1Depth: number;
    lfo2Depth: number;
    /** 64 none. */
    keyScalingDepth: number;
    keyScalingPoint: number;
    /** 0..24, 12 none. */
    inputGain: number;
    /** 64 none. */
    egDepth: number;
    /** Filter EG levels L1 to L4, 0..100 with 50 none, and times. */
    egLevels: readonly [number, number, number, number];
    egTimes: readonly [number, number, number, number];
    attackTimeVelSens: number;
    timeScaling: number;
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

/** The firmware's blank voice (`initBlankVoice`): nothing sounds until an operator is given a level. */
export function blankVoice(name = 'Init'): Uint8Array {
  const b = new Uint8Array(VOICE_BYTES);
  const text = name.padEnd(10).slice(0, 10);
  for (let i = 0; i < 10; i++) b[i] = Math.max(32, Math.min(127, text.charCodeAt(i)));
  b[0x1e] = 24;
  b[0x1f] = b[0x20] = b[0x21] = b[0x22] = b[0x3e] = 50;
  b[0x55] = 16;
  b[0x56] = b[0x58] = 7;
  b[0x57] = 127;
  b[0x5b] = b[0x5c] = 64;
  b[0x5d] = 12;
  b[0x64] = 64;
  b[0x65] = b[0x66] = b[0x67] = b[0x68] = 50;
  for (let o = 0; o < OPERATORS; o++) {
    const p = OP_BASE + o * OP_STRIDE;
    b[p] = 24;
    b[p + 1] = 1;
    b[p + 4] = 7 << 3;
    b[p + 5] = o;
    b[p + 7] = 15;
    b[p + 8] = b[p + 9] = 50;
    b[p + 12] = b[p + 13] = b[p + 14] = 99;
    b[p + 15] = 0;
    b[p + 16] = 0;
    b[p + 17] = b[p + 18] = 50;
    b[p + 19] = 40;
    b[p + 22] = 0;
    b[p + 23] = 39;
    b[p + 31] = 7 << 3;
    b[p + 32] = b[p + 33] = b[p + 34] = 7;
    const q = p + UNVOICED_AT;
    b[q] = 24;
    b[q + 7] = b[q + 8] = 50;
    b[q + 12] = 7;
    b[q + 23] = b[q + 24] = b[q + 25] = b[q + 26] = 7;
  }
  return b;
}

const at = (op: number) => {
  if (op < 0 || op >= OPERATORS) throw new Error(`operator ${op} is not 0..7`);
  return OP_BASE + op * OP_STRIDE;
};

export function voicedOf(voice: Uint8Array, op: number): VoicedOperator {
  const p = at(op);
  const b = voice;
  return {
    keySync: ((b[p]! >> 6) & 1) === 1,
    transpose: b[p]! & 0x3f,
    coarse: b[p + 1]! & 31,
    fine: b[p + 2]!,
    freqScaling: b[p + 3]!,
    widthBias: (b[p + 4]! >> 3) & 0xf,
    form: b[p + 4]! & 7,
    fixed: ((b[p + 5]! >> 6) & 1) === 1,
    skirt: (b[p + 5]! >> 3) & 7,
    fseqTrack: b[p + 5]! & 7,
    bandWidth: b[p + 6]!,
    detune: b[p + 7]!,
    fegInit: b[p + 8]!,
    fegAttack: b[p + 9]!,
    fegAttackTime: b[p + 10]!,
    fegDecayTime: b[p + 11]!,
    egLevels: [b[p + 12]!, b[p + 13]!, b[p + 14]!, b[p + 15]!],
    egTimes: [b[p + 16]!, b[p + 17]!, b[p + 18]!, b[p + 19]!],
    hold: b[p + 20]!,
    timeScaling: b[p + 21]! & 7,
    level: b[p + 22]!,
    breakPoint: b[p + 23]!,
    leftDepth: b[p + 24]!,
    rightDepth: b[p + 25]!,
    leftCurve: b[p + 26]! & 3,
    rightCurve: b[p + 27]! & 3,
    freqBias: (b[p + 31]! >> 3) & 0xf,
    pitchModSens: b[p + 31]! & 7,
    freqModSens: (b[p + 32]! >> 4) & 7,
    freqVelSens: b[p + 32]! & 0xf,
    ampModSens: (b[p + 33]! >> 4) & 7,
    ampVelSens: b[p + 33]! & 0xf,
    egBias: b[p + 34]! & 0xf,
  };
}

/** Writes the fields given onto voiced operator `op`, leaving the rest as they are. */
export function setVoiced(voice: Uint8Array, op: number, fields: Partial<VoicedOperator>): void {
  const p = at(op);
  const v = { ...voicedOf(voice, op), ...fields };
  const b = voice;
  b[p] = ((v.keySync ? 1 : 0) << 6) | clamp(v.transpose, 0, 48);
  b[p + 1] = clamp(v.coarse, 0, 31);
  b[p + 2] = clamp(v.fine, 0, 127);
  b[p + 3] = clamp(v.freqScaling, 0, 99);
  b[p + 4] = (clamp(v.widthBias, 0, 14) << 3) | clamp(v.form, 0, 7);
  b[p + 5] = ((v.fixed ? 1 : 0) << 6) | (clamp(v.skirt, 0, 7) << 3) | clamp(v.fseqTrack, 0, 7);
  b[p + 6] = clamp(v.bandWidth, 0, 99);
  b[p + 7] = clamp(v.detune, 0, 30);
  b[p + 8] = clamp(v.fegInit, 0, 100);
  b[p + 9] = clamp(v.fegAttack, 0, 100);
  b[p + 10] = clamp(v.fegAttackTime, 0, 99);
  b[p + 11] = clamp(v.fegDecayTime, 0, 99);
  for (let i = 0; i < 4; i++) {
    b[p + 12 + i] = clamp(v.egLevels[i]!, 0, 99);
    b[p + 16 + i] = clamp(v.egTimes[i]!, 0, 99);
  }
  b[p + 20] = clamp(v.hold, 0, 99);
  b[p + 21] = clamp(v.timeScaling, 0, 7);
  b[p + 22] = clamp(v.level, 0, 99);
  b[p + 23] = clamp(v.breakPoint, 0, 99);
  b[p + 24] = clamp(v.leftDepth, 0, 99);
  b[p + 25] = clamp(v.rightDepth, 0, 99);
  b[p + 26] = clamp(v.leftCurve, 0, 3);
  b[p + 27] = clamp(v.rightCurve, 0, 3);
  b[p + 31] = (clamp(v.freqBias, 0, 14) << 3) | clamp(v.pitchModSens, 0, 7);
  b[p + 32] = (clamp(v.freqModSens, 0, 7) << 4) | clamp(v.freqVelSens, 0, 14);
  b[p + 33] = (clamp(v.ampModSens, 0, 7) << 4) | clamp(v.ampVelSens, 0, 14);
  b[p + 34] = clamp(v.egBias, 0, 14);
}

export function unvoicedOf(voice: Uint8Array, op: number): UnvoicedOperator {
  const q = at(op) + UNVOICED_AT;
  const b = voice;
  return {
    transpose: b[q]! & 0x3f,
    mode: (b[q + 1]! >> 5) & 3,
    coarse: b[q + 1]! & 0x1f,
    fine: b[q + 2]!,
    freqScaling: b[q + 3]!,
    bandWidth: b[q + 4]!,
    widthBias: b[q + 5]! & 0xf,
    resonance: (b[q + 6]! >> 3) & 7,
    skirt: b[q + 6]! & 7,
    fegInit: b[q + 7]!,
    fegAttack: b[q + 8]!,
    fegAttackTime: b[q + 9]!,
    fegDecayTime: b[q + 10]!,
    level: b[q + 11]!,
    levelScaling: b[q + 12]! & 0xf,
    egLevels: [b[q + 13]!, b[q + 14]!, b[q + 15]!, b[q + 16]!],
    egTimes: [b[q + 17]!, b[q + 18]!, b[q + 19]!, b[q + 20]!],
    hold: b[q + 21]!,
    timeScaling: b[q + 22]! & 7,
    freqBias: b[q + 23]! & 0xf,
    freqModSens: (b[q + 24]! >> 4) & 7,
    freqVelSens: b[q + 24]! & 0xf,
    ampModSens: (b[q + 25]! >> 4) & 7,
    ampVelSens: b[q + 25]! & 0xf,
    egBias: b[q + 26]! & 0xf,
  };
}

/** Writes the fields given onto unvoiced operator `op`, leaving the rest as they are. */
export function setUnvoiced(voice: Uint8Array, op: number, fields: Partial<UnvoicedOperator>): void {
  const q = at(op) + UNVOICED_AT;
  const u = { ...unvoicedOf(voice, op), ...fields };
  const b = voice;
  b[q] = clamp(u.transpose, 0, 48);
  b[q + 1] = (clamp(u.mode, 0, 2) << 5) | clamp(u.coarse, 0, 21);
  b[q + 2] = clamp(u.fine, 0, 127);
  b[q + 3] = clamp(u.freqScaling, 0, 99);
  b[q + 4] = clamp(u.bandWidth, 0, 99);
  b[q + 5] = clamp(u.widthBias, 0, 14);
  b[q + 6] = (clamp(u.resonance, 0, 7) << 3) | clamp(u.skirt, 0, 7);
  b[q + 7] = clamp(u.fegInit, 0, 100);
  b[q + 8] = clamp(u.fegAttack, 0, 100);
  b[q + 9] = clamp(u.fegAttackTime, 0, 99);
  b[q + 10] = clamp(u.fegDecayTime, 0, 99);
  b[q + 11] = clamp(u.level, 0, 99);
  b[q + 12] = clamp(u.levelScaling, 0, 14);
  for (let i = 0; i < 4; i++) {
    b[q + 13 + i] = clamp(u.egLevels[i]!, 0, 99);
    b[q + 17 + i] = clamp(u.egTimes[i]!, 0, 99);
  }
  b[q + 21] = clamp(u.hold, 0, 99);
  b[q + 22] = clamp(u.timeScaling, 0, 7);
  b[q + 23] = clamp(u.freqBias, 0, 14);
  b[q + 24] = (clamp(u.freqModSens, 0, 7) << 4) | clamp(u.freqVelSens, 0, 14);
  b[q + 25] = (clamp(u.ampModSens, 0, 7) << 4) | clamp(u.ampVelSens, 0, 14);
  b[q + 26] = clamp(u.egBias, 0, 14);
}

export function commonOf(voice: Uint8Array): VoiceCommon {
  const b = voice;
  return {
    algorithm: Math.min(87, b[0x2c]!),
    feedback: b[0x3d]! & 7,
    fseqVoiced: ((b[0x28]! & 1) << 7) | (b[0x29]! & 0x7f),
    fseqUnvoiced: ((b[0x2a]! & 1) << 7) | (b[0x2b]! & 0x7f),
    operatorAttenuation: Array.from({ length: OPERATORS }, (_, o) => b[0x2d + o]! & 0xf),
    noteShift: b[0x1e]! & 0x3f,
    lfo1: { wave: b[0x10]!, speed: b[0x11]!, delay: b[0x12]!, keySync: (b[0x13]! & 1) === 1, pitchDepth: b[0x15]!, ampDepth: b[0x16]!, freqDepth: b[0x17]! },
    lfo2: { wave: b[0x18]!, speed: b[0x19]!, phase: b[0x1c]! & 3, keySync: (b[0x1d]! & 1) === 1 },
    pitchEg: {
      levels: [b[0x1f]!, b[0x20]!, b[0x21]!, b[0x3e]!, b[0x22]!],
      times: [b[0x23]!, b[0x24]!, b[0x25]!, b[0x26]!],
      velocitySens: b[0x27]! & 7,
      range: b[0x3b]! & 3,
      timeScaling: b[0x3c]! & 7,
    },
    filter: {
      type: b[0x54]!,
      resonance: b[0x55]! & 0x7f,
      resonanceVelSens: b[0x56]!,
      cutoff: b[0x57]!,
      egDepthVelSens: b[0x58]!,
      lfo1Depth: b[0x59]!,
      lfo2Depth: b[0x5a]!,
      keyScalingDepth: b[0x5b]!,
      keyScalingPoint: b[0x5c]!,
      inputGain: b[0x5d]! & 0x1f,
      egDepth: b[0x64]!,
      egLevels: [b[0x66]!, b[0x67]!, b[0x68]!, b[0x65]!],
      egTimes: [b[0x69]!, b[0x6a]!, b[0x6b]!, b[0x6c]!],
      attackTimeVelSens: (b[0x6e]! >> 3) & 7,
      timeScaling: b[0x6e]! & 7,
    },
  };
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends readonly unknown[] ? T[K] : T[K] extends object ? Partial<T[K]> : T[K] };

/** Writes the common fields given, leaving the rest as they are. */
export function setCommon(voice: Uint8Array, fields: DeepPartial<VoiceCommon>): void {
  const now = commonOf(voice);
  const c: VoiceCommon = {
    ...now,
    ...fields,
    lfo1: { ...now.lfo1, ...fields.lfo1 },
    lfo2: { ...now.lfo2, ...fields.lfo2 },
    pitchEg: { ...now.pitchEg, ...fields.pitchEg },
    filter: { ...now.filter, ...fields.filter },
  } as VoiceCommon;
  const b = voice;
  b[0x2c] = clamp(c.algorithm, 0, 87);
  b[0x3d] = clamp(c.feedback, 0, 7);
  b[0x28] = (c.fseqVoiced >> 7) & 1;
  b[0x29] = c.fseqVoiced & 0x7f;
  b[0x2a] = (c.fseqUnvoiced >> 7) & 1;
  b[0x2b] = c.fseqUnvoiced & 0x7f;
  for (let o = 0; o < OPERATORS; o++) b[0x2d + o] = clamp(c.operatorAttenuation[o] ?? 0, 0, 15);
  b[0x1e] = clamp(c.noteShift, 0, 48);
  b[0x10] = clamp(c.lfo1.wave, 0, 5);
  b[0x11] = clamp(c.lfo1.speed, 0, 99);
  b[0x12] = clamp(c.lfo1.delay, 0, 99);
  b[0x13] = c.lfo1.keySync ? 1 : 0;
  b[0x15] = clamp(c.lfo1.pitchDepth, 0, 99);
  b[0x16] = clamp(c.lfo1.ampDepth, 0, 99);
  b[0x17] = clamp(c.lfo1.freqDepth, 0, 99);
  b[0x18] = clamp(c.lfo2.wave, 0, 5);
  b[0x19] = clamp(c.lfo2.speed, 0, 127);
  b[0x1c] = clamp(c.lfo2.phase, 0, 3);
  b[0x1d] = c.lfo2.keySync ? 1 : 0;
  const peg = c.pitchEg;
  b[0x1f] = clamp(peg.levels[0], 0, 100);
  b[0x20] = clamp(peg.levels[1], 0, 100);
  b[0x21] = clamp(peg.levels[2], 0, 100);
  b[0x3e] = clamp(peg.levels[3], 0, 100);
  b[0x22] = clamp(peg.levels[4], 0, 100);
  for (let i = 0; i < 4; i++) b[0x23 + i] = clamp(peg.times[i]!, 0, 99);
  b[0x27] = clamp(peg.velocitySens, 0, 7);
  b[0x3b] = clamp(peg.range, 0, 3);
  b[0x3c] = clamp(peg.timeScaling, 0, 7);
  const f = c.filter;
  b[0x54] = clamp(f.type, 0, 5);
  b[0x55] = clamp(f.resonance, 0, 116);
  b[0x56] = clamp(f.resonanceVelSens, 0, 14);
  b[0x57] = clamp(f.cutoff, 0, 127);
  b[0x58] = clamp(f.egDepthVelSens, 0, 14);
  b[0x59] = clamp(f.lfo1Depth, 0, 99);
  b[0x5a] = clamp(f.lfo2Depth, 0, 99);
  b[0x5b] = clamp(f.keyScalingDepth, 0, 127);
  b[0x5c] = clamp(f.keyScalingPoint, 0, 127);
  b[0x5d] = clamp(f.inputGain, 0, 24);
  b[0x64] = clamp(f.egDepth, 0, 127);
  b[0x66] = clamp(f.egLevels[0], 0, 100);
  b[0x67] = clamp(f.egLevels[1], 0, 100);
  b[0x68] = clamp(f.egLevels[2], 0, 100);
  b[0x65] = clamp(f.egLevels[3], 0, 100);
  for (let i = 0; i < 4; i++) b[0x69 + i] = clamp(f.egTimes[i]!, 0, 99);
  b[0x6e] = (clamp(f.attackTimeVelSens, 0, 7) << 3) | clamp(f.timeScaling, 0, 7);
}

/** The amplitude EG that is on at once and stays: full from the first sample, no rise, no fall, no release tail. */
export const FLAT_EG = { egLevels: [99, 99, 99, 99] as const, egTimes: [0, 0, 0, 0] as const, hold: 0 };
