// FM8 to FS1R, by Wouter van Nifterick
/**
 * Writes FM8's preset layout for the tests, so they need none of Native Instruments' files: a default sound as a model,
 * the parameter block of a model, and the container around a block. Not part of the converter, which only reads.
 */

import type { NiSoundInfo } from "../../src/converter/fm8/container";
import {
  FM8_ARPEGGIATOR,
  FM8_CORNER_GLOBALS,
  FM8_CORNER_OPERATOR_PARAMETERS,
  FM8_CORNERS,
  FM8_EASY,
  FM8_GLOBALS,
  FM8_MATRIX_NODES,
  FM8_OPERATOR_PARAMETERS,
  FM8_OPERATORS,
  type Fm8ArpeggiatorKey,
  type Fm8Corner,
  type Fm8CornerGlobalKey,
  type Fm8EasyKey,
  type Fm8GlobalKey,
  type Fm8Operator,
  type Fm8OperatorName,
  type Fm8OperatorParameterKey,
  type Fm8Preset,
} from "../../src/converter/fm8/model";
import { packFastLz1 } from "./fastlzPack";

const zeroes = <K extends string>(keys: readonly { key: K }[]): Record<K, number> => {
  const out = {} as Record<K, number>;
  for (const { key } of keys) out[key] = 0;
  return out;
};

const perOperator = <T>(make: (operator: Fm8OperatorName) => T): Record<Fm8OperatorName, T> => {
  const out = {} as Record<Fm8OperatorName, T>;
  for (const operator of FM8_OPERATORS) out[operator] = make(operator);
  return out;
};

/** A value as a float32 holds it, so a model written and read back compares equal. */
const f = Math.fround;

/** FM8's default sound: one sine, F, at 80 to the output, every effect off. */
export function defaultFm8Preset(): Fm8Preset {
  const globals: Record<Fm8GlobalKey, number> = {
    ...zeroes<Fm8GlobalKey>(FM8_GLOBALS),
    unnamed0: 0.5,
    unnamed1: 0.5,
    unnamed2: 0.5,
    voices: 8,
    unisonVoices: 1,
    unisonDetune: 20,
    portamentoTime: 30,
    portamentoAuto: 1,
    pitchEnvelopeAmount: 10,
    lfo1On: 1,
    lfo1Waveform: 2,
    lfo1Rate: 50,
    lfo1RateVelocityScaling: 50,
    lfo1RateKeyScaling: 50,
    lfo2On: 1,
    lfo2Waveform: 2,
    lfo2Rate: 50,
    lfo2RateVelocityScaling: 50,
    lfo2RateKeyScaling: 50,
    overdriveDrive: 0.5,
    overdriveTone: 0.5,
    overdriveBass: 0.5,
    overdriveVolume: 0.5,
    tubeAmpDrive: 0.5,
    tubeAmpVolume: 0.5,
    cabinetAir: 0.5,
    shelfEqLowFrequency: f(0.4),
    shelfEqLowGain: 0.5,
    shelfEqHighFrequency: f(0.6),
    shelfEqHighGain: 0.5,
    shelfEqVolume: 0.5,
    peakEqFrequency1: f(0.4),
    peakEqGain1: 0.5,
    peakEqQuality1: 0.5,
    peakEqFrequency2: f(0.6),
    peakEqGain2: 0.5,
    peakEqQuality2: 0.5,
    peakEqVolume: 0.5,
    talkWahMouth: 0.5,
    talkWahSize: 0.5,
    phaserModulationRate: 0.5,
    phaserColor: 1,
    phaserSweepMinimum: 0.5,
    phaserSweepMaximum: 0.5,
    phaserDryWet: 0.5,
    phaserNotches: 2,
    flangerModulationRate: 0.5,
    flangerModulationDepth: 0.5,
    flangerColor: 0.5,
    flangerDryWet: 0.5,
    tremoloRate: 0.5,
    tremoloIntensity: 0.5,
    tremoloPulseWidth: 0.5,
    tremoloAttack: 0.5,
    tremoloDecay: 0.5,
    reverbDryWet: 0.5,
    reverbBright: 0.5,
    reverbRoomsize: 0.5,
    reverbTreble: 0.5,
    psycheDelayDryWet: 0.5,
    psycheDelayDelayTime: 0.5,
    psycheDelayFeedback: 0.5,
    psycheDelayStereo: 0.5,
    delayDelayTime: 20,
    delayModulationDepth: 20,
    delayHighCut: 100,
    delayDryWet: 50,
    delayModulationRate: 50,
    unisonDynamic: 1,
  };

  const operators = perOperator<Fm8Operator>((operator) => ({
    parameters: {
      ...zeroes<Fm8OperatorParameterKey>(FM8_OPERATOR_PARAMETERS),
      envelopeSustainPoint: 1,
      envelopeLastPoint: 2,
      pitchEnvelope: 1,
      envelopeModeLoop: 1,
      envelopeModeRelease: 1,
    },
    envelope: { time: [1, 500, 1], level: [1, 1, 0], slope: [0.5, f(0.9), f(0.9)] },
    keyScaling:
      operator === "Pitch"
        ? null
        : operator === "Z"
          ? { pitch: [0, 127], level: [-60, 67], slope: [0.5, 0.5] }
          : { pitch: [0, 60, 127], level: [0, 0, 0], slope: [0.5, 0.5, 0.5] },
  }));
  operators.Pitch.parameters.modulationPitchbendUp = 2;
  operators.Pitch.parameters.modulationPitchbendDown = -2;
  operators.Pitch.parameters.modulationLfo1Modwheel = 20;
  operators.Pitch.envelope = { time: [100, 500, 500], level: [0, 0, 0], slope: [0.5, f(0.9), f(0.9)] };

  const corners: Fm8Corner[] = FM8_CORNERS.map(() => {
    const matrix = FM8_MATRIX_NODES.map(() => FM8_MATRIX_NODES.map(() => 0));
    matrix[FM8_MATRIX_NODES.indexOf("F")][FM8_MATRIX_NODES.indexOf("Out")] = 80;
    return {
      name: "default",
      globals: {
        ...zeroes<Fm8CornerGlobalKey>(FM8_CORNER_GLOBALS),
        filterRoutingSerialParallel: 100,
        filterRoutingMix: 100,
        filterCutoff: 50,
        filterCutoffSpread: 10,
        filter1Resonance: 50,
        filter2Resonance: 50,
        noiseCutoff: 80,
        noiseResonance: 50,
        saturatorGain: 90,
        saturatorLevel: 75,
        effectsAmount: 100,
      },
      operators: perOperator((operator) => ({ on: operator === "F" ? 1 : 0, waveform: 0, ratio: 1, offset: 0 })),
      matrix,
    };
  });

  return {
    version: 0xcf,
    constant: 0x23bc,
    globals,
    operators,
    corners,
    microtuning: new Array<number>(12).fill(0),
    envelopeLinkGroups: new Array<number>(33).fill(-1),
    arpeggiator: {
      version: 4,
      parameters: {
        ...zeroes<Fm8ArpeggiatorKey>(FM8_ARPEGGIATOR),
        numberOfSteps: 8,
        noteLength: 50,
        tempo: 3,
        velocity: 64,
        accent: 50,
        splitNote: 60,
        splitBass: 1,
        bpmSync: 1,
        bpm: 120,
      },
      steps: Array.from({ length: 32 }, (_, step) => ({ version: 2, values: [1, 0, step === 0 ? 1 : 0, step % 8, 0, 0] })),
    },
    easy: zeroes<Fm8EasyKey>(FM8_EASY),
  };
}

/** Bytes appended piece by piece, little-endian. */
class Bytes {
  private readonly parts: number[] = [];
  private readonly scratch = new DataView(new ArrayBuffer(4));
  get length(): number {
    return this.parts.length;
  }
  u8(value: number): this {
    this.parts.push(value & 255);
    return this;
  }
  i8(value: number): this {
    if (!Number.isInteger(value) || value < -128 || value > 127) throw new Error(`${value} is no signed byte`);
    return this.u8(value);
  }
  u32(value: number): this {
    this.scratch.setUint32(0, value, true);
    for (let n = 0; n < 4; n++) this.parts.push(this.scratch.getUint8(n));
    return this;
  }
  u64(value: number): this {
    return this.u32(value).u32(0);
  }
  f32(value: number): this {
    this.scratch.setFloat32(0, value, true);
    for (let n = 0; n < 4; n++) this.parts.push(this.scratch.getUint8(n));
    return this;
  }
  /** Four characters as they stand in the file. */
  mark(text: string): this {
    for (let n = 0; n < 4; n++) this.parts.push(text.charCodeAt(n));
    return this;
  }
  /** A u32 count and one byte a character. */
  text8(text: string): this {
    this.u32(text.length);
    for (let n = 0; n < text.length; n++) this.parts.push(text.charCodeAt(n) & 255);
    return this;
  }
  /** A u32 count of UTF-16 units and the units. */
  text16(text: string): this {
    this.u32(text.length);
    for (let n = 0; n < text.length; n++) this.u8(text.charCodeAt(n)).u8(text.charCodeAt(n) >> 8);
    return this;
  }
  raw(bytes: Uint8Array): this {
    for (const byte of bytes) this.parts.push(byte);
    return this;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

/** The parameter block of a model, in the order `readFm8Block` reads. */
export function writeFm8Block(preset: Fm8Preset): Uint8Array {
  const b = new Bytes();
  b.mark("E8MF").u32(preset.version).u32(preset.constant);
  for (const corner of preset.corners) b.text8(corner.name);
  for (const { key } of FM8_GLOBALS) b.f32(preset.globals[key]);
  for (const corner of preset.corners) {
    for (const { key } of FM8_CORNER_GLOBALS) b.f32(corner.globals[key]);
  }
  for (const { key } of FM8_OPERATOR_PARAMETERS) {
    for (const operator of FM8_OPERATORS) b.i8(preset.operators[operator].parameters[key]);
  }
  for (const corner of preset.corners) {
    for (const { key } of FM8_CORNER_OPERATOR_PARAMETERS) {
      for (const operator of FM8_OPERATORS) {
        const value = corner.operators[operator][key];
        if (key === "ratio" || key === "offset") b.f32(value);
        else b.i8(value);
      }
    }
  }
  const list = (values: number[]): void => {
    if (values.length < 1 || values.length > 256) throw new Error(`a list of ${values.length} values does not fit its count byte`);
    b.u8(values.length - 1);
    for (const value of values) b.f32(value);
  };
  for (const field of ["time", "level", "slope"] as const) {
    for (const operator of FM8_OPERATORS) list(preset.operators[operator].envelope[field]);
  }
  for (const field of ["pitch", "level", "slope"] as const) {
    for (const operator of FM8_OPERATORS) {
      const keyScaling = preset.operators[operator].keyScaling;
      if (keyScaling) list(keyScaling[field]);
    }
  }
  for (let source = 0; source < FM8_MATRIX_NODES.length; source++) {
    for (let destination = 0; destination < FM8_MATRIX_NODES.length; destination++) {
      for (const corner of preset.corners) b.i8(corner.matrix[source][destination]);
    }
  }
  for (const value of preset.microtuning) b.i8(value);
  if (preset.version > 0xcd) {
    if (!preset.envelopeLinkGroups) throw new Error("this version stores the envelope link groups");
    for (const value of preset.envelopeLinkGroups) b.i8(value);
  }
  b.u32(preset.arpeggiator.version);
  for (const { key } of FM8_ARPEGGIATOR) {
    if (key === "bpm") b.f32(preset.arpeggiator.parameters[key]);
    else b.i8(preset.arpeggiator.parameters[key]);
  }
  for (const step of preset.arpeggiator.steps) {
    b.u32(step.version);
    for (const value of step.values) b.i8(value);
  }
  if (preset.version > 0xce) {
    if (!preset.easy) throw new Error("this version stores the Easy page");
    for (const { key } of FM8_EASY) b.f32(preset.easy[key]);
  }
  return b.done();
}

interface FrameSpec {
  kind: number;
  data?: Uint8Array;
}
interface ChildSpec {
  /** The word before a child's mark: 0, 2 and 1 for the three children of a preset in FM8's files. */
  index: number;
  kind: number;
  item: Uint8Array;
}

/** A stack of frames, outermost first, closed by the frame of kind 1. */
function frames(stack: FrameSpec[]): Uint8Array {
  let inner: Uint8Array = new Bytes().u64(24).mark("DSIN").u32(1).u32(1).u32(1).done();
  for (let n = stack.length - 1; n >= 0; n--) {
    const data = stack[n].data ?? new Uint8Array(0);
    inner = new Bytes()
      .u64(20 + inner.length + data.length)
      .mark("DSIN")
      .u32(stack[n].kind)
      .u32(1)
      .raw(inner)
      .raw(data)
      .done();
  }
  return inner;
}

/** An item: its header, its frames, its children. */
function item(stack: FrameSpec[], children: ChildSpec[] = []): Uint8Array {
  const body = new Bytes().raw(frames(stack)).u32(1).u32(children.length);
  for (const child of children) body.u32(child.index).mark("DSIN").u32(child.kind).raw(child.item);
  const rest = body.done();
  return new Bytes()
    .u64(40 + rest.length)
    .u32(1)
    .mark("hsin")
    .u32(1)
    .u32(0)
    .raw(new Uint8Array(16))
    .raw(rest)
    .done();
}

function soundInfoData(info: NiSoundInfo): Uint8Array {
  const b = new Bytes().u32(1).u32(2).u32(1).u32(0);
  b.text16(info.name).text16(info.author).text16(info.vendor).text16(info.comment);
  b.u32(0).u32(0xffffffff).u32(0).u32(0).u32(0).u32(0).u32(0).u32(info.deviceType).u32(1);
  b.u32(info.bank.length);
  for (const text of info.bank) b.text16(text);
  b.u32(info.tags.length);
  for (const text of info.tags) b.text16(text);
  b.u32(0);
  const keys = Object.keys(info.properties);
  b.u32(keys.length);
  for (const key of keys) b.text16(key).text16(info.properties[key]);
  return b.done();
}

/** The sound info the helper writes when a test gives none. */
export const TEST_SOUND_INFO: NiSoundInfo = {
  name: "Test Sound",
  author: "The Tests",
  vendor: "",
  comment: "Written by test/writeNfm8.ts",
  deviceType: 1,
  bank: ["FM8", "Test Bank"],
  tags: ["Synth Lead", "Digital"],
  properties: { "\\@color": "0", "\\@soundtype": "0" },
};

export interface WrapOptions {
  /**
   * "preset": the chunk is the block, as in a `.nfm8`. "state": the chunk is the five sub-chunks FM8 writes for a
   * host, the block the first of them. Default "preset".
   */
  form?: "preset" | "state";
  /** Whether the inner tree is packed (FastLZ level 1), as FM8 writes it. Default true. */
  packed?: boolean;
  /** The sound info frame's content; null leaves the frame out. Default `TEST_SOUND_INFO`. */
  info?: NiSoundInfo | null;
  /** Leaves the packed inner tree out: a sound file with no preset in it. */
  noSubtree?: boolean;
  /** For a damaged file: added to the size the inner tree says it unpacks to. */
  rawSizeOff?: number;
}

/** The chunk of a state: a count and the sub-chunks, each a u64 size, four characters and the bytes. */
function stateChunk(block: Uint8Array): Uint8Array {
  const b = new Bytes().u32(5);
  const sub = (mark: string, data: Uint8Array): void => {
    b.u64(data.length).mark(mark).raw(data);
  };
  sub("tsrp", block);
  sub("knab", new Bytes().u32(0).done());
  // FM8's own "ctni" sub-chunk opens with the block's mark too, and is not the preset.
  sub("ctni", new Bytes().mark("E8MF").u32(0xcf).u32(0).done());
  sub("siug", new Bytes().u32(0).done());
  sub("gptc", new Bytes().u32(0).done());
  return b.done();
}

/** The container around a chunk that holds `block`, as FM8 writes a preset file or a state. */
export function wrapFm8Block(block: Uint8Array, options: WrapOptions = {}): Uint8Array {
  const chunk = options.form === "state" ? stateChunk(block) : block;
  const chunkData = new Bytes().u32(1).u32(1).u32(1).u64(chunk.length).raw(chunk).raw(new Uint8Array(8)).done();
  const inner = item([], [{ index: 0, kind: 109, item: item([{ kind: 109, data: chunkData }]) }]);

  const packed = options.packed ?? true;
  const stored = packed ? packFastLz1(inner) : inner;
  const subtree = new Bytes()
    .u32(1)
    .u8(packed ? 1 : 0)
    .u32(inner.length + (options.rawSizeOff ?? 0))
    .u32(stored.length)
    .raw(stored)
    .done();

  const children: ChildSpec[] = [];
  const info = options.info === undefined ? TEST_SOUND_INFO : options.info;
  if (info) children.push({ index: 0, kind: 108, item: item([{ kind: 108, data: soundInfoData(info) }]) });
  children.push({ index: 2, kind: 121, item: item([{ kind: 121, data: new Bytes().u32(1).u32(1).u32(0).done() }]) });
  if (!options.noSubtree) {
    children.push({
      index: 1,
      kind: 116,
      item: item([
        { kind: 116, data: new Bytes().u32(1).u8(0).done() },
        { kind: 115, data: subtree },
      ]),
    });
  }
  const preset = item([{ kind: 101 }, { kind: 106 }], children);
  return item([{ kind: 118 }, { kind: 106 }], [{ index: 0, kind: 101, item: preset }]);
}

/** A model as the bytes of a preset file (or, by `form`, of a state). */
export function writeNfm8(preset: Fm8Preset, options: WrapOptions = {}): Uint8Array {
  return wrapFm8Block(writeFm8Block(preset), options);
}
