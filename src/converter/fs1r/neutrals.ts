// FM8 to FS1R, by Wouter van Nifterick
// Where the FS1R's spec default is not the value the machine rests at.
//
// The spec (`./fs1v/params.ts`) carries a `defaultValue` per parameter, transcribed from the Data
// List. For a set of signed fields that column is the bottom of the range rather
// than its centre, and writing it is audible: `Voice_Operator_Sns_AmpEGBias` 0 is
// -7 on a -7..+7 scale and silences every note, `PERFORM_COMMON_Fseq_Part` 1
// routes FSEQ pitch onto part 1 even with every operator's Fseq switch off.
//
// The values here are measured over the 191 factory `.fs1` files, not reasoned
// about. Counts are on each group.

/** The per-part filter switch. */
export const FILTER_PART_SWITCH = "VOICE_COMMON_Filter_PartSwitch";

export interface Neutral {
  id: string;
  value: number;
}

/**
 * Applied to a part that carries a voice, on top of the Data List defaults.
 *
 * - Note reserve 4: factory active parts hold 4 in 537 of 563 cases; 0 leaves
 *   the part with no guaranteed voices in the shared 32.
 * - Velocity sense 64/64: factory centre, held by 732 and 727 of 764 parts, and
 *   by no part is the spec's 0.
 * - Pan scaling 50: LCD 0 on -50..+50. Spec default 0 is -50.
 * - Sustain receive on: every factory active part has it on.
 */
export const ACTIVE_PART_DEFAULTS: readonly Neutral[] = [
  { id: "PERFORM_PART_Others_ReserveNote", value: 4 },
  { id: "PERFORM_PART_Others_VelSensDpt", value: 64 },
  { id: "PERFORM_PART_Others_VelSensOfs", value: 64 },
  { id: "PERFORM_PART_Others_PanScaling", value: 50 },
  { id: "PERFORM_PART_Others_SusRecSw", value: 1 },
  { id: FILTER_PART_SWITCH, value: 0 },
];

/**
 * Spec defaults that are not safe on the hardware. Documented in FS1V's
 * calibration baseline (`packages/hw/src/baseline.ts`): FSEQ PART defaults to 1,
 * which routes FSEQ pitch onto part 1 even when every per-operator Fseq switch
 * is off, and that pitch track is enough to silence or detune the whole part.
 * The working research `test.fs1` and the factory corpus keep it at 0.
 *
 * Control Assign depth is not here. The Data List rest is 64 (signed 0); dest
 * Off does not apply the row, so writing 0 only made a fresh matrix read as -64.
 */
export const SAFE_PERFORMANCE_DEFAULTS: readonly Neutral[] = [
  { id: "PERFORM_COMMON_Fseq_Part", value: 0 },
  { id: "PERFORM_COMMON_Fseq_LoopMode", value: 0 },
];

/** Pitch-EG levels whose spec default is a large downward bend, not flat. */
export const SAFE_VOICE_DEFAULTS: readonly Neutral[] = [
  { id: "VOICE_COMMON_PitchEG_Level0", value: 50 },
  { id: "VOICE_COMMON_PitchEG_Level1", value: 50 },
  { id: "VOICE_COMMON_PitchEG_Level2", value: 50 },
  { id: "VOICE_COMMON_PitchEG_Level3", value: 50 },
  { id: "VOICE_COMMON_PitchEG_Level4", value: 50 },
];

/**
 * Per-operator sensitivities stored as 0..14 for -7..+7. Spec default 0 is -7,
 * not centre. Factory patches and the FS1V calibration baseline use 7. Leaving
 * AmpEGBias at 0 silences every note on the hardware.
 *
 * Transpose 24 is 0 semitones on a 0..48 field; it rests there in 95% of the
 * 1801 audible operator slots. The unvoiced half's transpose has no measurement
 * of its own, so it keeps the spec default rather than borrowing this one.
 */
export const SAFE_OPERATOR_CENTRES: readonly Neutral[] = [
  { id: "Voice_Operator_OSC_Transpose", value: 24 },
  { id: "Voice_Operator_OSC_Detune", value: 15 },
  { id: "Voice_Operator_Sns_AmpEGBias", value: 7 },
  { id: "Voice_Operator_Sns_AmpVelocity", value: 7 },
  { id: "Voice_Operator_Sns_FreqBias", value: 7 },
  { id: "Voice_Operator_Sns_WidthBias", value: 7 },
  { id: "Voice_Operator_Sns_FreqVelocity", value: 7 },
  { id: "VOICE_Operator_Sns_AmpEGBias", value: 7 },
  { id: "VOICE_Operator_Sns_AmpVelocity", value: 7 },
  { id: "VOICE_Operator_Sns_FreqBias", value: 7 },
  { id: "VOICE_Operator_Sns_WidthBias", value: 7 },
  { id: "VOICE_Operator_Sns_FreqVelocity", value: 7 },
  // Band width default is 20.
  { id: "Voice_Operator_OSC_BandWidth", value: 20 },
  { id: "VOICE_Operator_Osc_BandWidth", value: 20 },
];

/**
 * All of the above as one lookup, for anything building a fresh field set. A
 * part that carries a voice is the case worth defaulting to, so the active-part
 * values are in here.
 */
export const FS1R_NEUTRALS: Readonly<Record<string, number>> = Object.fromEntries(
  [
    ...SAFE_PERFORMANCE_DEFAULTS,
    ...SAFE_VOICE_DEFAULTS,
    ...SAFE_OPERATOR_CENTRES,
    ...ACTIVE_PART_DEFAULTS,
  ].map((n) => [n.id, n.value]),
);
