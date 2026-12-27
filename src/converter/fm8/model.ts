// FM8 to FS1R, by Wouter van Nifterick
/**
 * What an FM8 preset holds, by name. The parameter block of a `.nfm8` is one plain sequence (
 * "The preset"), and this is that sequence with every field named.
 *
 * Names. A field FM8 exposes to a host is named after the host's title for it, and the tables below keep that
 * title beside the name: `hostParameters.ts` pairs every title with its field, and the round trip through FM8
 * (tools/fm8/roundtrip.py) holds the pairing to what an edit of that title moves in FM8's own written state.
 * A field with `title: null` is not exposed to a host. Its name is ours:
 *   - `voices`, `unisonVoices`, `portamentoGlissando` and `unisonDynamic` follow the planning session's reading of
 *     FM8's name table (working notes, not checked by an edit: FM8 lists the second and the fourth as host
 *     parameters and takes no edit of them);
 *   - `stereoSide` is the side an operator's pan was last set to (an edit of a Pan entry writes it);
 *   - the `unnamed` ones are not known. Three of them move when the Phaser, the Flanger or the Tremolo is
 *     switched on.
 */

/** The nine operators in the block's order: six FM operators, noise and saturator, the two filters, the pitch envelope. */
export const FM8_OPERATORS = ["A", "B", "C", "D", "E", "F", "X", "Z", "Pitch"] as const;
export type Fm8OperatorName = (typeof FM8_OPERATORS)[number];

/** The matrix's eleven indices. An entry is addressed source first, destination second. */
export const FM8_MATRIX_NODES = ["A", "B", "C", "D", "E", "F", "X", "Z", "Out", "Pan", "In"] as const;
export type Fm8MatrixNode = (typeof FM8_MATRIX_NODES)[number];

/** The four corners of the morph square in the block's order, by the host's names: bottom left to top left. */
export const FM8_CORNERS = ["BL", "BR", "TR", "TL"] as const;
export type Fm8CornerName = (typeof FM8_CORNERS)[number];

/** The highest version this reader takes, the one FM8 1.4.6 writes; FM8's own reader refuses above it. */
export const FM8_VERSION_MAX = 0xcf;
/**
 * The lowest version this reader takes, the oldest among the installed presets. FM8's own reader takes older ones
 * too and changes some of their values on the way (the planning session's working notes; not read here).
 */
export const FM8_VERSION_MIN = 0xcd;

/** What a host's 0 and 1 stand for in a field: the value at 0, the value at 1. */
export type Fm8Range = readonly [atZero: number, atOne: number];

/**
 * How FM8 brings a host's value onto a field's grid: to the nearest point, a value halfway between two going to
 * the even one, or by dropping the fraction, which is the point nearer 0 (the arpeggiator's whole numbers).
 * Measured on FM8, each title alone.
 */
export type Fm8Rounding = "nearest" | "truncate";

const SWITCH: Fm8Range = [0, 1];
/** A float FM8 keeps as the host sends it. */
const UNIT: Fm8Range = [0, 1];
const PERCENT: Fm8Range = [0, 100];
const BIPOLAR: Fm8Range = [-99, 100];
const HALVES: Fm8Range = [-50, 50];

interface Named<K extends string> {
  readonly tag: number;
  readonly key: K;
  /** The host's title, or null where FM8 exposes no such parameter. */
  readonly title: string | null;
  /** The values a host's 0 and 1 give the field, as FM8 wrote them into its state; null without a title. */
  readonly range: Fm8Range | null;
  /**
   * The grid FM8 rounds a host's value to before it stores it: 1 for whole numbers, 0.0001 for a ratio, 0 for a
   * float kept as the host sends it. A file may hold a value off this grid; an edit through a host does not.
   */
  readonly step: number;
  /** Which way FM8 rounds a host's value to that grid. */
  readonly rounding: Fm8Rounding;
}
const named = <K extends string>(
  tag: number,
  key: K,
  title: string | null,
  range: Fm8Range | null = null,
  step: number = range === UNIT ? 0 : 1,
  rounding: Fm8Rounding = "nearest",
): Named<K> => ({ tag, key, title, range, step, rounding });

const lfo = <N extends 1 | 2>(n: N, first: number) =>
  [
    named(first, `lfo${n}On`, `LFO ${n} On/Off`, SWITCH),
    named(first + 1, `lfo${n}Waveform`, `Number of LFO${n} Waveform`, [0, 32]),
    named(first + 2, `lfo${n}Rate`, `LFO ${n} Rate`, PERCENT),
    named(first + 3, `lfo${n}DelayTime`, `LFO ${n} Delay Time`, PERCENT),
    named(first + 4, `lfo${n}KeySync`, `FreeRun or KeySync of LFO ${n}`, SWITCH),
    named(first + 5, `lfo${n}TempoSync`, `MIDI Tempo Sync of LFO ${n} Rate`, SWITCH),
    named(first + 6, `lfo${n}RateVelocityScaling`, `Velocity Scaling of LFO ${n} Rate`, PERCENT),
    named(first + 7, `lfo${n}RateKeyScaling`, `Key Scaling of LFO ${n} Rate`, PERCENT),
  ] as const;

/**
 * The global values, one float each, in the block's order: tags 0 to 137 without 11 and 12 (Input Volume and Master
 * Volume, which a preset does not store).
 */
export const FM8_GLOBALS = [
  named(0, "unnamed0", null),
  named(1, "unnamed1", null),
  named(2, "unnamed2", null),
  named(3, "voices", null),
  named(4, "unisonVoices", null),
  named(5, "unisonDetune", "Unison Detune", PERCENT),
  named(6, "masterTune", "Master Tune", BIPOLAR),
  named(7, "unisonMono", "Unison Mono", SWITCH),
  named(8, "pitchbendMode", "Pitchbend Mode", [0, 3]),
  named(9, "pitchTranspose", "Pitch Transpose", [-24, 24]),
  named(10, "stretchOctaves", "Stretch Octaves", HALVES),
  named(13, "portamentoTime", "Portamento Time", PERCENT),
  named(14, "portamentoAuto", "Portamento Auto", SWITCH),
  named(15, "portamentoOn", "Portamento On/Off", SWITCH),
  named(16, "portamentoGlissando", null),
  named(17, "pitchEnvelopeAmount", "Pitch Envelope Amount", PERCENT),
  named(18, "filterBypass", "Filter Bypass", SWITCH),
  named(19, "saturatorBypass", "Saturator Bypass", SWITCH),
  ...lfo(1, 20),
  ...lfo(2, 28),
  named(36, "overdriveOn", "Overdrive: On/Off", SWITCH),
  named(37, "overdriveDrive", "Overdrive: Drive", UNIT),
  named(38, "overdriveTone", "Overdrive: Tone", UNIT),
  named(39, "overdriveBass", "Overdrive: Bass", UNIT),
  named(40, "overdriveVolume", "Overdrive: Volume", UNIT),
  named(41, "tubeAmpOn", "TubeAmp: On/Off", SWITCH),
  named(42, "tubeAmpDrive", "TubeAmp: Drive", UNIT),
  named(43, "tubeAmpVolume", "TubeAmp: Volume", UNIT),
  named(44, "cabinetOn", "Cabinet: On/Off", SWITCH),
  named(45, "cabinetType", "Cabinet: Type", [0, 9]),
  named(46, "cabinetSize", "Cabinet: Size", HALVES),
  named(47, "cabinetAir", "Cabinet: Air", UNIT),
  named(48, "cabinetBass", "Cabinet: Bass", HALVES),
  named(49, "cabinetTreble", "Cabinet: Treble", HALVES),
  named(50, "shelfEqOn", "ShelfEQ: On/Off", SWITCH),
  named(51, "shelfEqLowFrequency", "ShelfEQ: Low Frequency", UNIT),
  named(52, "shelfEqLowGain", "ShelfEQ: Low Gain", UNIT),
  named(53, "shelfEqHighFrequency", "ShelfEQ: High Frequency", UNIT),
  named(54, "shelfEqHighGain", "ShelfEQ: High Gain", UNIT),
  named(55, "shelfEqVolume", "ShelfEQ: Volume", UNIT),
  named(56, "peakEqOn", "PeakEQ: On/Off", SWITCH),
  named(57, "peakEqFrequency1", "PeakEQ: Frequency 1", UNIT),
  named(58, "peakEqGain1", "PeakEQ: Gain 1", UNIT),
  named(59, "peakEqQuality1", "PeakEQ: Quality 1", UNIT),
  named(60, "peakEqFrequency2", "PeakEQ: Frequency 2", UNIT),
  named(61, "peakEqGain2", "PeakEQ: Gain 2", UNIT),
  named(62, "peakEqQuality2", "PeakEQ: Quality 2", UNIT),
  named(63, "peakEqVolume", "PeakEQ: Volume", UNIT),
  named(64, "talkWahOn", "TalkWah: On/Off", SWITCH),
  named(65, "talkWahMouth", "TalkWah: Mouth", UNIT),
  named(66, "talkWahModWheel", "TalkWah: ModWheel", SWITCH),
  named(67, "talkWahSize", "TalkWah: Size", UNIT),
  named(68, "talkWahBright", "TalkWah: Bright", SWITCH),
  named(69, "phaserOn", "Phaser: On/Off", SWITCH),
  named(70, "phaserModulationRate", "Phaser: Modulation Rate", UNIT),
  named(71, "phaserColor", "Phaser: Color", [0, 4]),
  named(72, "phaserRotate", "Phaser: Rotate", HALVES),
  named(73, "phaserSweepMinimum", "Phaser: Sweep Minimum", UNIT),
  named(74, "phaserSweepMaximum", "Phaser: Sweep Maximum", UNIT),
  named(75, "phaserTempoSync", "Phaser: MIDI Tempo Sync", SWITCH),
  named(76, "phaserDryWet", "Phaser: Dry/Wet", UNIT),
  named(77, "phaserInvert", "Phaser: Invert", SWITCH),
  named(78, "phaserNotches", "Phaser: Notches", [1, 5]),
  named(79, "flangerOn", "Flanger: On/Off", SWITCH),
  named(80, "flangerModulationRate", "Flanger: Modulation Rate", UNIT),
  named(81, "flangerStatic", "Flanger: Static", SWITCH),
  named(82, "flangerModulationDepth", "Flanger: Modulation Depth", UNIT),
  named(83, "flangerColor", "Flanger: Color", UNIT),
  named(84, "flangerRotate", "Flanger: Rotate", HALVES),
  named(85, "flangerTempoSync", "Flanger: MIDI Tempo Sync", SWITCH),
  named(86, "flangerInvert", "Flanger: Invert", SWITCH),
  named(87, "flangerDryWet", "Flanger: Dry/Wet", UNIT),
  named(88, "tremoloOn", "Tremolo: On/Off", SWITCH),
  named(89, "tremoloRate", "Tremolo: Rate", UNIT),
  named(90, "tremoloIntensity", "Tremolo: Intensity", UNIT),
  named(91, "tremoloTempoSync", "Tremolo: MIDI Tempo Sync", SWITCH),
  named(92, "tremoloStereoPanning", "Tremolo: Stereo Panning", SWITCH),
  named(93, "tremoloPulseWidth", "Tremolo: Pulse Width", UNIT),
  named(94, "tremoloAttack", "Tremolo: Attack", UNIT),
  named(95, "tremoloDecay", "Tremolo: Decay", UNIT),
  named(96, "reverbOn", "Reverb: On/Off", SWITCH),
  named(97, "reverbDryWet", "Reverb: Dry/Wet", UNIT),
  named(98, "reverbBright", "Reverb: Bright", UNIT),
  named(99, "reverbRoomsize", "Reverb: Roomsize", UNIT),
  named(100, "reverbTreble", "Reverb: Treble", UNIT),
  named(101, "psycheDelayOn", "PsycheDelay: On/Off", SWITCH),
  named(102, "psycheDelayDryWet", "PsycheDelay: Dry/Wet", UNIT),
  named(103, "psycheDelayDelayTime", "PsycheDelay: Delay Time", UNIT),
  named(104, "psycheDelayReverseDelay", "PsycheDelay: Reverse Delay", SWITCH),
  named(105, "psycheDelayDelayDetune", "PsycheDelay: Delay Detune", HALVES),
  named(106, "psycheDelayFeedback", "PsycheDelay: Feedback", UNIT),
  named(107, "unnamed107", null),
  named(108, "psycheDelayDelayPitchShift", "PsycheDelay: Delay Pitch Shift", [-12, 12]),
  named(109, "psycheDelayTempoSync", "PsycheDelay: MIDI Tempo Sync", SWITCH),
  named(110, "psycheDelayStereo", "PsycheDelay: Stereo", UNIT),
  named(111, "delayDelayTime", "Delay: Delay Time", PERCENT),
  named(112, "delayDiffusion", "Delay: Diffusion", PERCENT),
  named(113, "delayModulationDepth", "Delay: Modulation Depth", PERCENT),
  named(114, "delayFeedback", "Delay: Feedback", PERCENT),
  named(115, "delayHighCut", "Delay: High Cut", PERCENT),
  named(116, "delayLowCut", "Delay: Low Cut", PERCENT),
  named(117, "delayInvert", "Delay: Invert", SWITCH),
  named(118, "delayOn", "Delay: On/Off", SWITCH),
  named(119, "delayDryWet", "Delay: Dry/Wet", PERCENT),
  named(120, "delayModulationRate", "Delay: Modulation Rate", PERCENT),
  named(121, "delaySyncDelays", "Delay: Sync Delays", SWITCH),
  named(122, "delayTempoSync", "Delay: MIDI Tempo Sync", SWITCH),
  named(123, "unnamed123", null),
  named(124, "unnamed124", null),
  named(125, "unnamed125", null),
  named(126, "unnamed126", null),
  named(127, "unnamed127", null),
  named(128, "lfo1Invert", "LFO 1 Invert", SWITCH),
  named(129, "lfo2Invert", "LFO 2 Invert", SWITCH),
  named(130, "unisonPan", "Unison Pan", PERCENT),
  named(131, "unisonDynamic", null),
  named(132, "morphX", "Morph X", UNIT),
  named(133, "morphY", "Morph Y", UNIT),
  named(134, "morphRandomX", "Morph Random X", UNIT),
  named(135, "morphRandomY", "Morph Random Y", UNIT),
  named(136, "morphRandomSeed", "Morph Random Seed", [1, 100]),
  named(137, "microtuneRootNote", "Microtune Root Note", [0, 11]),
] as const;
export type Fm8GlobalKey = (typeof FM8_GLOBALS)[number]["key"];

/**
 * The morphed global values, one float for each corner, tags 138 to 156. The host's title is this one followed by
 * a space and the corner's name.
 */
export const FM8_CORNER_GLOBALS = [
  named(138, "inputOn", "Input On/Off", SWITCH),
  named(139, "filterRoutingSerialParallel", "Filt. Routing Serial/Parallel", PERCENT),
  named(140, "filterRoutingMix", "Filter Routing Mix", PERCENT),
  named(141, "filter1Mode", "Filter 1 Mode", PERCENT),
  named(142, "filter2Mode", "Filter 2 Mode", PERCENT),
  named(143, "filterCutoff", "Filter Cutoff", PERCENT),
  named(144, "filterCutoffSpread", "Filter Cutoff Spread", PERCENT),
  named(145, "filterEnvelopeAmount", "Filter Envelope Amount", BIPOLAR),
  named(146, "filter1Resonance", "Filter 1 Resonance", PERCENT),
  named(147, "filter2Resonance", "Filter 2 Resonance", PERCENT),
  named(148, "noiseCutoff", "Noise Cutoff", PERCENT),
  named(149, "noiseResonance", "Noise Resonance", PERCENT),
  named(150, "noiseAmplitude", "Noise Amplitude", PERCENT),
  named(151, "saturatorGain", "Saturator Gain", PERCENT),
  named(152, "saturatorLevel", "Saturator Level", PERCENT),
  named(153, "saturatorAsymmetry", "Saturator Asymmetry", PERCENT),
  named(154, "analogQuality", "Analog Quality", PERCENT),
  named(155, "digitalQuality", "Digital Quality", PERCENT),
  named(156, "effectsAmount", "Effects Amount", PERCENT),
] as const;
export type Fm8CornerGlobalKey = (typeof FM8_CORNER_GLOBALS)[number]["key"];

/**
 * The operator parameters, one signed byte for each of the nine operators, tags 0 to 32. In a title `%s` stands
 * for the operator as the host writes it: "Op. A" to "Op. Z", and "Pitch".
 */
export const FM8_OPERATOR_PARAMETERS = [
  named(0, "envelopeTempoSync", "%s Envelope Tempo Sync", SWITCH),
  named(1, "envelopeSustainPoint", null),
  named(2, "envelopeLoopStart", null),
  named(3, "envelopeLastPoint", null),
  named(4, "keySync", "FreeRun or KeySync of %s", SWITCH),
  named(5, "velocitySensitivity", "%s Velocity Sensivity", BIPOLAR),
  named(6, "envelopeKeyboardScaling", "%s Envelope Keyboard Scaling", PERCENT),
  named(7, "envelopeVelocityScaling", "%s Envelope Velocity Scaling", BIPOLAR),
  named(8, "modulationPitchbendUp", "%s Modulation Pitchbend Up", BIPOLAR),
  named(9, "modulationPitchbendDown", "%s Modulation Pitchbend Down", BIPOLAR),
  named(10, "modulationAftertouch", "%s Modulation Aftertouch", BIPOLAR),
  named(11, "modulationModwheel", "%s Modulation Modwheel", BIPOLAR),
  named(12, "modulationBreath", "%s Modulation Breath Ctlr", BIPOLAR),
  named(13, "modulationController1", "%s Modulation Controller 1", BIPOLAR),
  named(14, "modulationController2", "%s Modulation Controller 2", BIPOLAR),
  named(15, "modulationInputEnvelope", "%s Modulation Input Envelope", BIPOLAR),
  named(16, "modulationLfo1", "%s Modulation LFO 1", BIPOLAR),
  named(17, "modulationLfo1Aftertouch", "%s Modulation LFO 1 * ATC", BIPOLAR),
  named(18, "modulationLfo1Modwheel", "%s Modulation LFO 1 * MW", BIPOLAR),
  named(19, "modulationLfo1Breath", "%s Modulation LFO 1 * BC", BIPOLAR),
  named(20, "modulationLfo1Controller1", "%s Modulation LFO 1 * Ctrl 1", BIPOLAR),
  named(21, "modulationLfo1Controller2", "%s Modulation LFO 1 * Ctrl 2", BIPOLAR),
  named(22, "modulationLfo2", "%s Modulation LFO 2", BIPOLAR),
  named(23, "modulationLfo2Aftertouch", "%s Modulation LFO 2 * ATC", BIPOLAR),
  named(24, "modulationLfo2Modwheel", "%s Modulation LFO 2 * MW", BIPOLAR),
  named(25, "modulationLfo2Breath", "%s Modulation LFO 2 * BC", BIPOLAR),
  named(26, "modulationLfo2Controller1", "%s Modulation LFO 2 * Ctrl 1", BIPOLAR),
  named(27, "modulationLfo2Controller2", "%s Modulation LFO 2 * Ctrl 2", BIPOLAR),
  named(28, "stereoSide", null),
  named(29, "waveInvert", "%s Wave Invert", SWITCH),
  named(30, "pitchEnvelope", "%s Pitch Envelope", SWITCH),
  named(31, "envelopeModeLoop", "%s Envelope Mode Loop", SWITCH),
  named(32, "envelopeModeRelease", "%s Envelope Mode Release", SWITCH),
] as const;
export type Fm8OperatorParameterKey = (typeof FM8_OPERATOR_PARAMETERS)[number]["key"];

/**
 * The morphed operator parameters, one value for each operator in each corner, tags 33 to 37. Tag 34, the host's
 * Output Level, is not stored: it is the operator's matrix entry to Out. The host writes these titles with the
 * corner straight after them, a space before it only for On/Off.
 */
export const FM8_CORNER_OPERATOR_PARAMETERS = [
  named(33, "on", "%s On/Off", SWITCH),
  named(35, "waveform", "%s Waveform", [0, 31]),
  named(36, "ratio", "%s Frequency Ratio", [0, 64], 0.0001),
  named(37, "offset", "%s Frequency Offset", [-999, 9999], 0.01),
] as const;
export type Fm8CornerOperatorKey = (typeof FM8_CORNER_OPERATOR_PARAMETERS)[number]["key"];

/**
 * The arpeggiator's values in the block's order: seventeen signed bytes, the tempo as a float, one more byte.
 * `fixedVelocityOff` is 1 where the host's "Arpeggiator Fixed Velocity" reads Off. `noteValueVariant` is 1 for
 * the host's "Arpeggiator Tripplets" and 2 for its "Arpeggiator Dotted"; either title at 0 clears it. FM8 takes
 * an edit of `bpm` only while `bpmSync` is off. The split note runs 1 to 126.
 * The eight whole numbers a host sets on a range (steps, note length, tempo, velocity, accent, mode, split note,
 * shuffle) lose their fraction where every other whole number in the block is rounded to the nearest.
 */
export const FM8_ARPEGGIATOR = [
  named(0, "on", "Arpeggiator On", SWITCH),
  named(1, "numberOfSteps", "Arpeggiator Number of Steps", [1, 32], 1, "truncate"),
  named(2, "noteLength", "Arpeggiator Note Length", PERCENT, 1, "truncate"),
  named(3, "tempo", "Arpeggiator Tempo", [0, 4], 1, "truncate"),
  named(4, "noteValueVariant", null),
  named(5, "fixedVelocityOff", null),
  named(6, "velocity", "Arpeggiator Velocity", [0, 127], 1, "truncate"),
  named(7, "accent", "Arpeggiator Accent", [0, 127], 1, "truncate"),
  named(8, "down", "Arpeggiator Down", SWITCH),
  named(9, "mode", "Arpeggiator Mode", [0, 8], 1, "truncate"),
  named(10, "splitOn", "Arpeggiator Split On", SWITCH),
  named(11, "splitNote", "Arpeggiator Split Note", [1, 126], 1, "truncate"),
  named(12, "splitBass", "Arpeggiator Split Bass", SWITCH),
  named(13, "shuffle", "Arpeggiator Shuffle", [-100, 100], 1, "truncate"),
  named(14, "hold", "Arpeggiator Hold", SWITCH),
  named(15, "keySync", "Arpeggiator Key Sync", SWITCH),
  named(16, "bpmSync", "Arpeggiator BPM Sync", SWITCH),
  named(17, "bpm", "Arpeggiator BPM", [10, 500], 0),
  named(18, "oneShot", "Arpeggiator 1 Shot", SWITCH),
] as const;
export type Fm8ArpeggiatorKey = (typeof FM8_ARPEGGIATOR)[number]["key"];

/** The Easy page's 21 values, floats, stored from version 0xCF on. */
export const FM8_EASY = [
  named(0, "effectStrength", "Easy Edit Effect Strength", BIPOLAR),
  named(1, "timbreBrightness", "Easy Edit Timbre Brightness", BIPOLAR),
  named(2, "timbreHarmonic", "Easy Edit Timbre Harmonic", BIPOLAR),
  named(3, "timbreDetune", "Easy Edit Timbre Detune", BIPOLAR),
  named(4, "timbreEnvAmount", "Easy Edit Timbre Env Amount", BIPOLAR),
  named(5, "timbreVelocitySens", "Easy Edit Timbre Velocity Sens.", BIPOLAR),
  named(6, "timbreEnvelopeAttack", "Easy Edit Timbre Envelope Attack", BIPOLAR),
  named(7, "timbreEnvelopeDecay", "Easy Edit Timbre Envelope Decay", BIPOLAR),
  named(8, "timbreEnvelopeSustain", "Easy Edit TimbreEnvelope Sustain", BIPOLAR),
  named(9, "timbreEnvelopeRelease", "Easy Edit TimbreEnvelope Release", BIPOLAR),
  named(10, "lfoRate", "Easy Edit LFO Rate", BIPOLAR),
  named(11, "lfoVibrato", "Easy Edit LFO Vibrato", BIPOLAR),
  named(12, "lfoTimbre", "Easy Edit LFO Timbre", BIPOLAR),
  named(13, "lfoTremolo", "Easy Edit LFO Tremolo", BIPOLAR),
  named(14, "outputVolume", "Easy Edit Output Volume", BIPOLAR),
  named(15, "outputStereoWidth", "Easy Edit Output Stereo Width", BIPOLAR),
  named(16, "outputVelocitySens", "Easy Edit Output Velocity Sens.", BIPOLAR),
  named(17, "volumeEnvelopeAttack", "Easy Edit Volume Envelope Attack", BIPOLAR),
  named(18, "volumeEnvelopeDecay", "Easy Edit Volume Envelope Decay", BIPOLAR),
  named(19, "volumeEnvelopeSustain", "Easy Edit VolumeEnvelope Sustain", BIPOLAR),
  named(20, "volumeEnvelopeRelease", "Easy Edit VolumeEnvelope Release", BIPOLAR),
] as const;
export type Fm8EasyKey = (typeof FM8_EASY)[number]["key"];

/** The twelve notes of the microtuning in the block's order, as the host's titles end ("Microtuning of Note C "). */
export const FM8_MICROTUNING_NOTES = ["C ", "C#", "D ", "D#", "E ", "F ", "F#", "G ", "G#", "A ", "A#", "H "] as const;

/**
 * An operator's envelope: three lists as the block stores them, each with its own count. Times are in ms, levels
 * 0 to 1 (the pitch envelope's -1 to 1), slopes 0 to 1 with 0.5 a straight line. The markers
 * into the list are the operator parameters `envelopeSustainPoint`, `envelopeLoopStart` and `envelopeLastPoint`.
 */
export interface Fm8Envelope {
  time: number[];
  level: number[];
  slope: number[];
  /** Not FM8's: the steady level that stands for a repeated stretch is the one of its power (`fm8LoopLevel`). */
  byPower?: boolean;
}

/** An operator's key scaling: three lists, each with its own count. Pitches are note numbers, levels in dB. */
export interface Fm8KeyScaling {
  pitch: number[];
  level: number[];
  slope: number[];
}

export interface Fm8Operator {
  parameters: Record<Fm8OperatorParameterKey, number>;
  envelope: Fm8Envelope;
  /** Null for Pitch: the pitch envelope has no key scaling. */
  keyScaling: Fm8KeyScaling | null;
}

/** One corner of the morph square: everything a preset holds four times. */
export interface Fm8Corner {
  /** The corner's name as the user gave it; a preset that does not morph has the preset's name four times. */
  name: string;
  globals: Record<Fm8CornerGlobalKey, number>;
  operators: Record<Fm8OperatorName, Record<Fm8CornerOperatorKey, number>>;
  /**
   * `matrix[source][destination]` over `FM8_MATRIX_NODES`. Amounts are 0 to 100, to Pan -99 to 100. A source's
   * entry to Out is its output level, its entry to Pan its pan. Out and Pan are no sources.
   */
  matrix: number[][];
}

/** One step of the arpeggiator's pattern: a word (2 in every file read) and six bytes that are not named yet. */
export interface Fm8ArpeggiatorStep {
  version: number;
  values: number[];
}

export interface Fm8Arpeggiator {
  /** The word the section opens with, 4 in every file read. */
  version: number;
  parameters: Record<Fm8ArpeggiatorKey, number>;
  /** 32 steps. */
  steps: Fm8ArpeggiatorStep[];
}

export interface Fm8Preset {
  /** 0xCD, 0xCE or 0xCF. */
  version: number;
  /** The word after the version, 0x23BC in every file read. */
  constant: number;
  globals: Record<Fm8GlobalKey, number>;
  operators: Record<Fm8OperatorName, Fm8Operator>;
  /** Four corners in the order of `FM8_CORNERS`. */
  corners: Fm8Corner[];
  /** Twelve signed bytes, a note's detuning, in the order of `FM8_MICROTUNING_NOTES`. */
  microtuning: number[];
  /**
   * 33 signed bytes, from version 0xCE on. The first nine are one group number an operator, -1 for none: FM8
   * repeats an edit of an envelope on every operator of the group. They steer editing only.
   */
  envelopeLinkGroups: number[] | null;
  arpeggiator: Fm8Arpeggiator;
  /** The Easy page's values, from version 0xCF on. */
  easy: Record<Fm8EasyKey, number> | null;
}
