// FM8 to FS1R, by Wouter van Nifterick
/**
 * An FM8 preset as an FS1R performance: the bytes of a `.fs1`, and a report of what the performance holds, what
 * it holds only nearly and what it leaves out.
 *
 * What is converted is the FM core: which operators sound and which modulate which, on an FS1R algorithm found
 * by rewiring (`algorithmFit`), over more than one part where one algorithm does not hold it; every operator's
 * frequency, level, envelope, waveform and feedback. The preset is read at its saved morph position. X and Z are
 * wires (`fm8WiredGains`): what goes into them comes out where they send it, to Out or into an operator. Of
 * what X's saturator does on the way the level is converted, the level each operator's own partial leaves it
 * with (`fm8SaturatorPass`); what it adds beside them is named in the report. X's noise goes on unvoiced
 * operators (`noiseFit`), on a part that is filtered as the noise's own way to Out is. What Z's two filters do to what
 * goes on to Out is the part's filter: the FS1R filter nearest Z's response (`fitFilter`), on the parts whose
 * operators pass Z, with the operators that go to Out beside Z on parts of their own.
 *
 * Each step sets FM8's law against the FS1R's:
 * - A link into an operator is an index in radians (`fm8Index`), and the FS1R modulator gets the Output Level
 *   that gives the same index. A link to Out is an amplitude (`fm8Gain`), and the carriers keep their ratios to
 *   each other, as loud as the part's bus allows.
 * - An operator's feedback goes to the algorithm's own loop where the fit put it there: FM8 adds its index times
 *   the operator's last sample to the phase, the FS1R the mean of the last two samples shifted by its Feedback
 *   level, a factor of two a step. Elsewhere it goes to the form whose spectrum is nearest.
 * - A waveform that is no sine goes to the form and skirt nearest its spectrum (`data/forms.generated`), with its
 *   feedback where the loop does not hold that. A form may be on a multiple of the frequency, and a waveform that no
 *   form is near is on two operators where an algorithm has them beside everything else (`pieced`).
 * - A sine that passes X's saturator to Out goes to the form nearest what that makes of it (`formNearest`).
 * - An envelope is walked as FM8 runs it over a held note (`fm8EnvelopeLevels`) and fitted by the FS1R's (`fitEg`).
 * - A ratio goes to Coarse, Fine and Detune, a ratio of 0 to a fixed frequency. An offset in hertz is counted into the
 *   ratio at middle C, or, where that is over 50 cents off an octave away, goes with the ratio to a fixed frequency
 *   that follows the key in part (`followsKey`).
 * - A velocity sensitivity goes to the Amp Velocity Sens whose curve is nearest (`fitVelocity`), with the
 *   operator's level moved so that the two curves lie on each other.
 * - A key scaling goes to the level scaling whose curve is nearest over the keys 24 to 96 (`fitKeyScaling`), again
 *   with the level moved.
 * - Z's response where its key scaling and its envelope hold the corner at note 60 goes to the FS1R filter type,
 *   Cutoff and Resonance nearest it, with the level of the operators that pass it moved by what the two filters
 *   differ in level, or its response where it is heard on the way there, when that is nearer over the note
 *   (`filterHeardDb`); Z's key scaling goes to the filter's Key Scaling Depth as a straight line.
 * - Z's envelope and velocity sensitivity, which move the corner, go to the FS1R filter's envelope, its depth and
 *   its depth by velocity (`fitFilterMotion`). FM8 shifts the corner by the velocity and the FS1R scales the
 *   envelope by it, so a corner that goes by the velocity stands off the Cutoff on an envelope.
 * - X's noise, as the saturator leaves it, goes to the unvoiced operators whose bands lie nearest its power in
 *   sixths of an octave (`fitNoise`), at centres no key moves, with X's envelope, velocity sensitivity and key
 *   scaling on them. What the saturator lays of the noise about the partials of operators that pass it goes to
 *   unvoiced operators whose centres go with the key (`fm8NoiseParts`). Where the noise goes on through Z, on a
 *   part with the FS1R's filter, the operators are those that come nearest what Z leaves of the noise once that
 *   filter has had them. A preset that is X's noise alone is a part without a voiced operator.
 * - The pitch envelope goes to the part's, or to the operators' own frequency envelopes where only some follow it
 *   (`pitchFit`); the LFOs to LFO1 and LFO2 (`partMotion`, `lfoFit`), one that moves nothing that can be held to
 *   where it stands; the envelopes' times by the key to Time Scaling (`timeScaling`).
 * - The controllers go to the performance's eight control sets (`controlSets`), and what they do to the operators'
 *   levels to EG Bias (`levelControl`).
 * - The voices of Unison and the places between left and right go to copies of the parts where parts are free
 *   (`stackParts`); mono and the portamento to the parts' own (`fitGlide`).
 *
 * `FM8_CONVERSION_LAWS` says of every law whether FM8 was measured to follow it, whether it was read from FM8's
 * code only, or whether it is assumed. What a preset uses and the conversion does not carry yet is in the report.
 */

import { ACTIVE_PART_DEFAULTS, FILTER_PART_SWITCH } from "../fs1r/neutrals";
import { assembleRomPerformance, romVoicePerformance } from "../fs1r/romCorpus";
import { PART_COUNT } from "../fs1r/fs1v/address";
import { performanceField, writePerformanceField } from "../fs1r/fs1v/performance";
import { voiceField, writeVoiceField } from "../fs1r/fs1v/voice";
import { copyStart, startAt } from "./copyPhase";
import { stepGroups } from "./inStep";
import { filterCurvesOff, peaksOff, peakSweeps, FILTER_PRICE, refitBandEdges, refitHertz, REFIT_FILTER_HERTZ, REFIT_FRAME, REFIT_LAST, refitFrames, refitSound, refitWanted, type RefitOperator, type RefitPart, type RefitSway, type RefitView } from "./soundRefit";
import { sentThroughZ } from "./sentThroughZ";
import { spectra } from "../spectrum/score/frames";
import { detuneCents } from "../spectrum/envelope/detune";
import { cutoffPlace, EG_SEMITONES, filterEgAt, filterResponse } from "../spectrum/envelope/filter";
import type { EgBytes } from "../spectrum/envelope/eg";
import { egRegistersOf, egTrack } from "../spectrum/envelope/eg";
import { fitEg } from "../spectrum/envelope/fitEg";
import { lfo1SpeedFor } from "../spectrum/envelope/lfo";
import { outputLevelDb, outputLevelFor } from "../spectrum/envelope/level";
import { lfo2CutoffBytes, lfo2Hz, lfo2SpeedFor, lfo2StartPhase, lfo2Value } from "../spectrum/envelope/lfoFilter";
import { unvoicedFixedBytes, unvoicedLevelScalingDb } from "../spectrum/envelope/unvoiced";
import { FLAT_PITCH_EG, pegLevelCents } from "../spectrum/envelope/pitchEg";
import { blankVoice, commonOf, FORM, setCommon, setUnvoiced, setVoiced, voicedOf } from "../spectrum/patch/voice";
import { MODULATOR_COMP_DB, modulationIndex, registerAmplitude } from "../spectrum/stack/model";
import { setEffectType, slotAt } from "../spectrum/patch/effects";

import { fm8FitAlgorithm, fm8FitByDropping, fm8FitParts, fm8Unrolled, fm8FmGraph, fm8GraphOf, fm8IntoX, fm8SavedMatrix, fm8WiredGains, type Fm8DroppedLink, type Fm8Fit, type Fm8FitOptions, type Fm8FmGraph, type Fm8PartFit, type Fm8SavedMatrix, type Fm8ThroughX, type Fm8ThroughZ } from "./algorithmFit";
import { FM8_WAVEFORMS } from "./census";
import { fm8EffectSection, type Fm8EffectPlace } from "./fm8EffectPlan";
import { FM8_CONTROLLER_NAMES, fm8ControllerGains, fm8ControllersToHear, fm8WithControllers, fm8WithGains } from "./controllers";
import { controlSetsFor, partDetuneFor, type Fs1rControlSet } from "./controlSets";
import { fitRelease, heldRmsDb } from "./releaseFit";
import { fitGlide, fm8Places, panLift, stackParts, volumeUnder, type StackPart } from "./partStack";
import { fm8GlideSeconds, fm8UnisonStep } from "./fm8Stack";
import { FM8_FED_FORMS, FM8_FEEDBACK_FORMS, FM8_PAIR_FORMS, FM8_SECOND_FORMANT_HEARD, FM8_SHAPES_OFF, FM8_SHAPE_PAIRS, FM8_SLOW_FORMS, FM8_STACK_FORMS, FM8_STANDING_FORMS, FM8_STANDING_FROM_DB, FM8_STANDING_STEP_DB, FM8_WAVEFORM_FORMS, type Fm8FormChoice, type Fm8StandingForm } from "./data/forms.generated";
import { fitFilter, fitFilterCutoff, fitFilterOver, fitFilterKeyFollow, fitFilterKeyZones, FS1R_FILTER_TYPES, fs1rFilterDb, fs1rFilterKeyCutoff, type Fm8FilterFit, type Fm8FilterKeyZones } from "./filterFit";
import { fs1rFilterPeak, type Fs1rLiftOperator } from "./filterLift";
import { fitTwoFilters, type PairedFilter } from "./filterPairFit";
import { FILTER_COURSE_HERTZ, filterHeardOff, fitFilterMotion, fs1rFilterEgDepth, type Fm8CornerCourse, type Fm8FilterBytes, type Fm8FilterMotion } from "./filterMotion";
import { fm8CutoffHz, fm8FilterResponse, type Fm8FilterSetting } from "./fm8Filter";
import { FM8_LFO_CORNER_SEMITONES, FM8_LFO_LEVEL_DB, FM8_LFO_RANDOM, fm8ControllerSemitones, fm8ControllerGain, fm8Lfo, fm8LfoDepth, fm8LfoFadeSeconds, fm8LfoHz, fm8LfoStands, fm8LfoWaitSeconds, type Fm8Controllers } from "./fm8Lfo";
import { fm8NoiseCutoffHz, fm8SaturatorShape, type Fm8XSetting } from "./fm8X";
import { FM8_SELF_INDEX_AT_100, fm8EnvelopeLevels, fm8EnvelopeShape, fm8Gain, fm8Index, fm8KeyScalingDb, fm8LoopIsFlat, fm8LoopLevel, fm8LoopSeconds, fm8LoopStilled, fm8LoopStilledUnder, fm8SecondsToSustain, fm8NoteHz, fm8ReleaseSeconds, fm8SecondsToSettle, fm8SelfIndex, fm8Sustains, type Fm8EnvelopeShape } from "./fm8Laws";
import { fs1rAlgorithms } from "./fs1rAlgorithms";
import { fitLevelControl, fm8OpenGains } from "./levelControl";
import { fm8LoopMovesDb, fs1rSequence, planRhythm, type Fm8RhythmOperator, type Fs1rSequence, type Fs1rSequenceOperator } from "./rhythm";
import { fitLevelLoops, fm8LevelLoop, controlOffsetAtTop, fitCornerLfo, fitStretch, fitLfoDelay, fitLfoWave, lfo1Course, slowCorner, SLOW_CORNER_HZ, fitTremolo, fitTurn, lfo2DepthFor } from "./lfoFit";
import { FM8_OPERATORS, type Fm8KeyScaling, type Fm8Preset } from "./model";
import { fm8GlobalsAt, fm8MorphWeights, fm8OperatorAt, fm8OperatorHz, fm8WaveformAt } from "./morph";
import { CONTROL_TO, FM8_CONTROL_SOURCES, fs1rPulses, planPartMotion, sayRate, type Fm8ControlSource, type Fm8ControlWish, type Fm8MovingOperator, type Fm8PartLfo, type Fm8PartMotion } from "./partMotion";
import { fitPitchEnvelope, fm8PitchCourse, type Fm8Audible, type Fm8PitchCourse } from "./pitchFit";
import { FORM_HARMONICS, formHarmonics, nearestForm } from "./formNearest";
import { bentForm } from "./bentForm";
import { ADDED_FRAME_SECONDS, ADDED_FROM_SECONDS, ADDED_KEY_OFF_SECONDS, fm8SaturatorAdds, type Fm8AddedTone } from "./saturatorAdds";
import { bandsApart, partBands, partLevelsAt, soundBands, type PartAtMoments } from "./partSound";
import { FM8_SOUND_RATE, fm8Sound, type Fm8SoundOptions } from "./fm8Sound";
import { FM8_WAVE_POINTS, fm8Wave } from "./fm8Waves";
import { fm8SaturatedHarmonics, fm8SaturatorPass } from "./saturatorFit";
import { fitTimeScaling, fm8TimesAtMiddleC, fm8VelocityTimes } from "./timeScaling";
import type { Fm8LevelLift } from "./velocity";
import { fitNoise, fm8NoiseParts, fm8NoisePeakHz, NOISE_BAND_EDGES, noiseLoudness, type Fm8XSender, type Fs1rNoiseBand, type Fs1rNoiseFit, type NoiseHeardThrough, fs1rNoisePowers } from "./noiseFit";
import { fm8DigitalDb, fs1rHaze } from "./digital";
import { fitFloor, floorBands, floorBehind, floorLevel, floorSpectrum, type FloorAt } from "./floor";
import { fitOvertones, OVERTONE_FORM, type Overtone } from "./overtones";
import { fitHiss, fitPureNoise, followHiss, NOISE_COURSE_STEP, noiseShare, NOISY_SHARE, type Fs1rNoiseCourse } from "./hiss";
import { routingOf } from "../spectrum/stack/model";
import type { Fm8Algorithm } from "./routing";
import { fitKeyScaling, fs1rLevelScalingDb, type Fm8KeyScalingFit } from "./keyScaling";
import { fitVelocity, fm8VelocityGain, fs1rVelocityDb, type Fm8VelocityFit } from "./velocity";

const X = 6;
const Z = 7;
const OUT = 8;
const IN = 10;

/** Where each law the conversion uses comes from. */
export type Fm8LawBasis = "measured" | "code" | "assumed";

export const FM8_CONVERSION_LAWS: readonly { law: string; basis: Fm8LawBasis }[] = [
  { law: "FM8: index into an operator, 13.2795 (amount/100)^2 rad", basis: "measured" },
  { law: "FM8: index of an operator on itself, 6.0311 (amount/100)^2 rad times its last sample", basis: "measured" },
  { law: "FM8: amplitude to Out, (amount/100)^2", basis: "measured" },
  { law: "FM8: an envelope segment's curve by its slope", basis: "measured" },
  { law: "FM8: an envelope starts on its last point's level, repeats the points after the loop start while the key is down, and goes to the segment after the sustain point at key off, whose time is counted from 1.05", basis: "code" },
  { law: "FM8: the 32 waveforms' spectra", basis: "measured" },
  { law: "FM8: Z's response, two sampled loops with their Modes, Routing, Mix and Spread, each input scaled by the root of its damping", basis: "measured" },
  { law: "FM8: Z's key scaling moves the corner a semitone a dB, counted from the note after the Transpose", basis: "measured" },
  { law: "FM8: Z's envelope at its top has the corner the Envelope Amount up in semitones, and Z's velocity sensitivity multiplies the corner by an operator's gain", basis: "measured" },
  { law: "FM8: at a level between, Z's envelope multiplies the corner by 1 + level * (2^(amount/12) - 1)", basis: "code" },
  { law: "FM8: what X and Z put out goes to Out and into operators as an operator's output does, so an operator through them is a link at the product of the gains", basis: "code" },
  { law: "FM8: a sine that passes Z into an operator modulates it at a link's index times the two gains and what the filter leaves of the sine", basis: "measured" },
  { law: "what passes X's saturator leaves it at the level the saturator leaves its own partial with, the operators in it as sines that turn freely against each other at the level they send at their loudest; a sender that is no sine keeps through Z what the filter leaves of its own partial", basis: "assumed" },
  { law: "an operator's gain by velocity is on what goes into X's saturator, and X's own on what leaves it; with the Saturator Bypass on X's own does nothing", basis: "measured" },
  { law: "a level that falls into X's saturator passes it louder, by what the saturator's gain on the operator is at that level with every operator in it fallen as far; that is on the operator's envelope, velocity and key scaling, each with the other two at rest, and X's own envelope and key scaling go for what leaves it as its velocity sensitivity does", basis: "assumed" },
  { law: "FM8: X's noise, one bit a sample through one filter loop as a low pass with its corner at 8.1758 * 2^((1.65 cutoff - 40) / 12) Hz and a gain of amplitude^2 * 0.1 over the corner, and X's saturator, a parabola with a gain that stays at the level it tops out at; the bypass takes the noise away", basis: "measured" },
  { law: "FM8: X's envelope and key scaling scale what leaves the saturator, as X's velocity sensitivity does", basis: "code" },
  { law: "FM8: frequency, ratio times the note's plus the offset", basis: "code" },
  { law: "FM8: key scaling, the level in dB from point to point, bent by the slope of the point arrived at", basis: "code" },
  { law: "FM8: level by velocity, (v * 0.0156) ^ (0.0245 * sensitivity) with v the velocity counted 0 to 100, and 127 - v for a negative sensitivity", basis: "measured" },
  { law: "FM8: a controller's amount v on an operator's level, with a = v^2 / 10000: 1 - a (1 - c) for a positive one and 1 - a c for a negative, c the controller from 0 at rest to 1, the amounts' gains multiplied", basis: "measured" },
  { law: "FM8: the LFOs' rate, delay, waveforms and sync, and their depth 12 semitones on the pitch, 16 dB on a level and 765.6 semitones on Z's corner, times the amount squared", basis: "measured" },
  { law: "FM8: the pitch envelope, a level of 1 at 48 semitones times the amount squared, on the operators that have it switched on", basis: "code" },
  { law: "FM8: the voices of Unison stand a step of the detune's fourth power apart and their sides by the pan amount", basis: "code" },
  { law: "FM8: an operator's pan splits its amplitude so that the two sides add to 1", basis: "measured" },
  { law: "FM8: a glide nears the new key as one pole does, with a time constant of 1 over 2 pi 8.1758 * 2^((25 - 1.25 time) / 12) seconds", basis: "measured" },
  { law: "FM8: envelope times in a preset are milliseconds a segment", basis: "code" },
  { law: "FM8: an envelope's times by the key, 10^(-(key - 60) scaling / 4000), and by the velocity, 10^((v - 64) scaling / 8000) with v the velocity counted 0 to 100, shorter for a segment that rises and longer for one that falls", basis: "measured" },
  { law: "FM8: between the corners of the morph square the gains blend, a ratio goes by whole steps with its remainder blended, a resonance by its damping, and the other values as they stand", basis: "measured" },
  { law: "FM8: Morph Random reads each value at a place of its own about the saved one, up to half the amount away and no further than the edge, by the C library's random row from the seed; a Mac's row, which NI's clips have", basis: "code" },
  { law: "FM8: a corner in which an operator is off has no say in its ratio", basis: "code" },
  { law: "FM8: an operator with no ratio and an offset under zero stands a hundredth of a turn on for each hertz", basis: "code" },
  { law: "FM8: Analog moves each voice's note by its fourth power on a fixed row of 64, the first voice not at all", basis: "code" },
  { law: "FM8: Velocity Scaling makes a rising segment shorter and a falling one longer with the velocity, but for one that goes by the tempo; the FS1R has the times of velocity 100", basis: "code" },
  { law: "FM8: two LFOs with the same settings run together, with Key Sync or without", basis: "code" },
  { law: "FS1R: Output Level in dB, a modulator 1.484 dB under a carrier, 15 register steps at no velocity sensitivity", basis: "measured" },
  { law: "FS1R: a full modulator moves a carrier 3.369 cycles", basis: "measured" },
  { law: "FS1R: feedback, the mean of the last two samples, doubled a level", basis: "measured" },
  { law: "FS1R: EG Bias, the level steps a control set on destination 35 takes an operator down by its Depth and the operator's EG Bias Sens", basis: "code" },
  { law: "a stretch the pitch envelope repeats is LFO1 at its rate, or at the rate of the swings in it, on the operators that follow the envelope alone", basis: "measured" },
  { law: "FM8: Z sends an operator on into another with its side bands, each at the gain Z has there", basis: "measured" },
  { law: "FM8: a slow operator pushes X's saturator to one side and back, and what passes it dips twice a turn or once", basis: "measured" },
  { law: "FS1R: the insertion's Pitch Change, its Dry/Wet at one power throughout, a voice's level the square of its byte, its Fine up to 27 cents and no echo past Init Delay 72", basis: "measured" },
  { law: "FS1R: LFO1 on a level and LFO2 on the filter's corner, by their depths and sensitivities", basis: "code" },
  { law: "FS1R: a part's two sides by its Pan, and its level by its Volume", basis: "code" },
  { law: "FS1R: a glide goes a fixed number of steps a tick by its time and how far off the key is", basis: "code" },
  { law: "FS1R: forms and skirts", basis: "measured" },
  {
    law: "FS1R: without Key Sync an operator's two phases start a note at one place drawn at random, which leaves the window of an odd or res form out of step with its sine: other harmonics and another level every note",
    basis: "measured",
  },
  { law: "FS1R: envelope levels and rates", basis: "measured" },
  { law: "FS1R: level scaling by break point, depth and curve, three keys a step", basis: "code" },
  { law: "FS1R: Amp Velocity Sens, register steps by the firmware's table", basis: "code" },
  { law: "FS1R: the voice filter's response by type, Cutoff and Resonance, as the filter chip's program computes it", basis: "code" },
  { law: "FS1R: the filter's cutoff word follows the key by Key Scaling Depth * 2048 / 384 a key, 169 a cutoff byte, counted from the note after the Note Shift", basis: "code" },
  { law: "FS1R: the filter envelope adds its level over 50 times the EG Depth to the cutoff, 0.034 of a Cutoff step a level and depth step, and the depth goes by the velocity in a straight line, in whole steps", basis: "code" },
  { law: "FS1R: the filter envelope's levels over time, by its four levels and times", basis: "code" },
  { law: "FS1R: ratio by Coarse and Fine, detune in cents by key, fixed frequency 440 * 2^(coarse + fine/128 - 16) Hz", basis: "measured" },
  { law: "FS1R: an unvoiced operator's noise about its centre by Band Width and Skirt, and its level against a voiced operator's at the same Output Level", basis: "measured" },
  { law: "FS1R: an unvoiced operator's centre at Freq Scaling 0, 440 * 2^(coarse + fine/128 - 16) Hz, at Freq Scaling 99 that times the note's ratio to note 60 after the Note Shift, and its level by key, a quarter of a register step a key for every step of its Level Scaling", basis: "code" },
  { law: "FS1R: on the engine an unvoiced operator's noise is 1.4 dB over the model's at a voiced operator's Output Level, alike in every band", basis: "measured" },
  { law: "a noise sounds alike when its power in sixths of an octave is alike where the A curve leaves it within 50 dB of its strongest band, and as loud when its A-weighted power is alike; with operators in the saturator too, X's noise is what is random in what leaves the saturator with them as sines at the level they send at their loudest: what the saturator's mean slope passes of the noise stands, and the rest goes with the key where an octave of the operators moves it an octave", basis: "assumed" },
  { law: "an operator whose ratio and offset come to zero hertz or less stands still, and one that stands sounds as its modulators push its waveform about from the phase it stands at", basis: "measured" },
  { law: "FM8: a waveform that feeds itself is read at the phase plus the index times the operator's own last sample, as a sine is", basis: "measured" },
  { law: "FM8: operators at small whole ratios to each other start every note in step, and so do ours by Key Sync; with a Unison only those that one bends by the other", basis: "measured" },
  { law: "FM8: an operator at 0 Hz with nothing that turns into it is silent", basis: "assumed" },
  { law: "an index over Output Level 99's 11.06 rad is on two operators in step, where an algorithm has them; of one that feeds itself the second is on the form of it, and one that is over it at velocity 127 alone counts too", basis: "measured" },
  { law: "FM8: every link of the matrix is heard a sample late, whichever way it goes, a feedback and what goes into X and Z too", basis: "measured" },
  { law: "partials that beat against each other are held to FM8's by how far each band spreads over the frames, in a sound that beats", basis: "assumed" },
  { law: "a filter's Cutoff is for the note that middle C sounds and its key scaling counts from there; the slope is read where the corner is over most of the note", basis: "assumed" },
  { law: "the forms, levels and Feedback are those with which all parts together come nearest FM8's own sound by its laws, on the bench's model of the FS1R's operators", basis: "measured" },
  { law: "what X's saturator adds between the operators in it sounds alike as harmonics of each, as strong together", basis: "assumed" },
  { law: "a waveform or a feedback on a form sounds alike when the rms and the harmonics are alike", basis: "assumed" },
  { law: "two links whose indexes lie within 0.75 dB are one Output Level", basis: "assumed" },
  { law: "a link that adds less than -60 dB is not heard, and one under -40 dB may be left out", basis: "assumed" },
  { law: "FS1R: the voice filter's Input Gain is 1 dB a step, 12 for none, behind the part's bus and before the filter", basis: "code" },
  { law: "a filter may lift a part's sound 12 dB over what the part's bus holds; the part leaves room for the rest, which is what the filter adds to the partials the bench's model of the part has at nine keys, with the operators as loud and the cutoff where four stretches of velocity have them, and LFO2 but for the loudest tenth of its swing", basis: "assumed" },
  { law: "an operator at 0 Hz that nothing turning bends puts out one value for the whole note, and a link from it moves nothing", basis: "code" },
  { law: "an operator too slow to be heard sways what it bends by its index times its frequency; 5 cents of that is not heard over a note, and 50 count as a side band as loud as what it bends", basis: "assumed" },
  { law: "FS1R: from Resonance 24 the voice filter's peak can be narrower than a sixth of an octave, and is looked for between the fit's frequencies", basis: "code" },
  { law: "a waveform on up to four operators, a form and the sines it lacks fitted together, where a carrier's algorithm has the room", basis: "assumed" },
  { law: "FM8's 2nd Formant bending another at an index of 1.5 and more is a sine on its second harmonic, with its fundamental where there is room: what counts is its shape over a turn", basis: "assumed" },
  { law: "two parts split by key stand for a fixed frequency, or a filter's key scaling, that bends with the key where the FS1R goes in a straight line", basis: "assumed" },
  { law: "operators that feed each other in a ring are gone round once, from a second one of them, where a link over -24.5 dB would be left out", basis: "assumed" },
  { law: "the filter nearest Z is looked for over the whole way its corner goes in a held note, by what is heard of a sound that falls 3 dB an octave", basis: "assumed" },
  { law: "a stretch that envelopes repeat is LFO1 on their level where one of its waves makes seven tenths of it, and on its mean from the first time where that is nearer in power", basis: "assumed" },
  { law: "FM8: Digital is a near-white haze that goes with the sound, with the square of the setting up to 50, and with the index", basis: "measured" },
  { law: "what FM8's chaotic feedback hisses over the FS1R's is on unvoiced operators with the loudest carrier's envelope", basis: "assumed" },
  { law: "a sound that is a noise and little else, soft and hard, is up to three unvoiced operators, each with its own band and envelope, that go down with the pitch envelope", basis: "assumed" },
  { law: "two or three sets of parts split by velocity stand for what one setting of the FS1R's sensitivities is far off, where parts are left", basis: "assumed" },
  { law: "two of FM8's LFOs with one setting, both started by the key, are one LFO with their depths summed", basis: "code" },
  { law: "Z's two filters where they are unlike are a part each, fitted together with a cutoff each at every place of the corner, where one filter over both is 3 dB off or more and two are clearly nearer", basis: "assumed" },
  { law: "the search holds the part's filter against Z's own curve over the note, soft and hard, so that a sweep the operators hide is not given up", basis: "assumed" },
  { law: "a stretch that Z's envelope repeats in less than 4 seconds is LFO2 on the filter, from the one of its four starts nearest the stretch, where it swings the corner more than FM8's LFOs do", basis: "assumed" },
  { law: "a filter's fit to Z counts each frequency by how loud the louder of the two has it", basis: "assumed" },
  { law: "partials the operators leave short of FM8's are formant operators with a velocity and an envelope of their own, on a part of their own where one is left, or on the carriers a part beside the filter leaves free", basis: "assumed" },
  { law: "a waveform that bends another hard is two operators in step where the two have its shape", basis: "assumed" },
  { law: "FS1R: the low pass behind the insertion's Distortion and Overdrive is two poles at a Q of 0.7 on the EQ's frequencies, and at Drive 0 the Distortion is that and two bands", basis: "measured" },
  { law: "operators that go ahead of the key have their ratio right an octave down on a part for the low keys, where parts are left, and before a saturator's tones where velocities have parts of their own too", basis: "assumed" },
  { law: "a noise behind a low pass or a band pass that stands still is heard after Z, on unvoiced operators of a part without a filter, none narrower than Band Width 10", basis: "assumed" },
  { law: "carriers on one note, or a lone carrier on two operators, stand to either side of it where a Unison has twice the voices the parts have copies", basis: "assumed" },
  { law: "the Amp Simulator is driven 6 dB harder with the Overdrive ahead of the Tube Amp", basis: "assumed" },
  { law: "what stands between FM8's partials and the operators do not have, side bands of a saturator or of X's noise in an operator, is up to three unvoiced operators with the loudest carrier's envelope and how far the floor stands over it at five moments of a note", basis: "assumed" },
  { law: "LFOs on Z's corner that turn slower than 0.35 Hz are the first way of theirs, on the filter's envelope, for a key that starts them", basis: "assumed" },
  { law: "an envelope that three segments do not hold follows FM8's best where a note is heard: early, and loud, if it comes within 5 dB of it there", basis: "assumed" },
  { law: "FS1R: an operator that is on a part beside the filter and on one behind it meets itself there, partial by partial, with the filter's phase", basis: "measured" },
  { law: "with a Unison an operator meets itself so where its parts have as many copies each, and one that is all noise does not", basis: "assumed" },
  { law: "an overtone put beside a part's operators gives the part no claim to a copy of its own for a Unison", basis: "assumed" },
  { law: "a part that plays some of the velocities has room on its bus for the loudest of those", basis: "assumed" },
  { law: "the sound the parts are held to has an operator where LFO1 starts from, or at an LFO's mean where nothing plays it, and Z's corner on the way a slow LFO takes it", basis: "measured" },
  { law: "the noise between the partials is set by a soft, a middle and a hard note, with the LFOs turning in FM8 and here", basis: "measured" },
  { law: "a pitch envelope that goes round more than three times a second where LFO1 is taken stands at the mean of its turn from the key down", basis: "assumed" },
  { law: "FM8: with Sync Delays off each side of Chorus/Delay has a share of both taps, and a pass of the echoes loses up to half its power the further the two swing apart", basis: "measured" },
  { law: "FS1R: the variation's Flanger is FM8's chorus, with its sides together for Sync Delays on and 11 steps of LFO Phase Difference apart for off", basis: "measured" },
  { law: "a voice keeps to fewer parts where what the saturator adds, or the copies of a Unison, need the room and the links lost by it are softer than the one, or than -20 dB", basis: "assumed" },
];

export interface Fm8ConvertOptions {
  /** The performance's name; left out, the name of the corner the morph position is nearest. */
  name?: string;
  /** Links that add less than this many dB under what they join are not looked at. 60. */
  dropBelowDb?: number;
  /** The parts a preset may take, 1 to 4. 4. */
  maxParts?: number;
  /** One set of parts for soft notes and one for hard ones where parts are left for it: on where left out. */
  velocityZones?: boolean;
  /** One of two sets by the velocity, whose filter is what they are for: the parts keep what goes round it apart from what goes through. */
  zoneParts?: boolean;
  /** One part is kept for the low keys of the operators that go ahead of the key, over what the saturator or its noise adds. */
  keepsLowKeys?: boolean;
  /**
   * Every operator at its level for as long as the key is down, and silent at once after: what FM8 plays when a
   * host sets a preset's parameters, since the points of an envelope are no parameters of the host.
   */
  heldEnvelopes?: boolean;
  /** Off for the forms, levels and Feedback as the tables have them, without the search by what all the parts make together (`refitSound`). */
  refit?: boolean;
  /** Off for one filter where Z's two would have parts of their own. */
  filterPair?: boolean;
  /** The FS1R's Category for the performance and its voices, 0 to 22 (`fs1rCategoryOf`). */
  category?: number;
  /**
   * What has the performance's one formant sequence where envelopes repeat a stretch: "gathered", as without the
   * option, puts what repeats together in a part first where that leaves out little; "apart" takes the parts as they
   * are, and "second" the next of them; off has every such envelope on the stretch's level.
   */
  sequence?: "gathered" | "apart" | "second" | false;
  /** Off keeps to the algorithms of the sound at rest: what only a controller opens gets no place of its own (`opensWorth`). */
  placesToOpen?: boolean;
  /** "power" has what an envelope repeats, where it is held on one level, on that of its power (`fm8LoopLevel`). */
  repeatsHeld?: "loudness" | "power";
  /** Off leaves the operators' levels where they are when a controller moves Z's corner or X's level behind them. */
  levelsBehind?: boolean;
  /** Off where the parts beside the filter and behind it do not stay in step: the search then adds them as powers. */
  partsMeet?: boolean;
}

/** The performance's formant sequence, where one has the levels of envelopes that repeat. */
export interface Fm8SequenceReport {
  /** The part, 1 to 4, and its operators, 1 to 8, that go by it. */
  part: number;
  operators: number[];
  /** Seconds it takes to come round. */
  seconds: number;
}

export interface Fm8ConversionNote {
  /** What of the preset the note is about: `operator B waveform`, `filter`. */
  item: string;
  /** `dropped`: not in the performance. `approximated`: in it, but not as FM8 plays it. */
  outcome: "dropped" | "approximated";
  /** `major` counts against the grade; `minor` is small enough not to. */
  weight: "major" | "minor";
  text: string;
  /** How far off in dB, where the conversion computed it. */
  db?: number;
}

export interface Fm8PartReport {
  /** The FS1R algorithm, counted from 1. */
  algorithm: number;
  /** For each of the eight operators the letter of FM8's operator it plays, or null where it is silent. */
  plays: (string | null)[];
  /** The voice's Feedback level, 0 to 7. */
  feedback: number;
  /** Semitones the voice's Note Shift moves the part, the ratios scaled the other way. */
  noteShift: number;
  /** The part's filter where its operators pass Z: the type's name, Cutoff 0 to 127, Resonance as stored (16 is none), Key Scaling Depth -64 to 63. */
  filter: {
    type: string;
    cutoff: number;
    resonance: number;
    keyScalingDepth: number;
    /** The filter envelope where Z's envelope or velocity moves the corner: EG Depth -64 to 63, EG Depth Velocity Sens -7 to 7, the levels L1 to L4 and the times T1 to T4. */
    envelope: { depth: number; velocitySens: number; levels: number[]; times: number[] } | null;
    /** LFO2 on the corner, its depth with the controllers at rest, where an LFO of FM8's is on Z. */
    lfo: { wave: number; speed: number; phase: number; keySync: boolean; depth: number } | null;
    /**
     * dB the filter is taken to lift the part's loudest note over what its bus holds on its loudest note without
     * one; under 0 for a filter that takes more away. What is over 12 dB is room the carriers of every part leave.
     */
    liftDb: number;
    /** dB the filter's Input Gain gives back of what the part's operators stand under the others' level for, 0 to 12. */
    inputGain: number;
  } | null;
  /**
   * X's noise on the voice's unvoiced operators, where the part carries it: each one's centre in Hz, Band Width,
   * Skirt and Output Level, and whether the centre goes with the key (it is then the centre at middle C).
   */
  noise?: { centreHz: number; bandWidth: number; skirt: number; level: number; follows: boolean }[];
  /** LFO1 where one of FM8's LFOs is on the pitch or the levels, its depths with the controllers at rest. */
  lfo?: Fm8PartLfo;
  /** The voice's pitch envelope where FM8's moves the pitch of all the part's operators. */
  pitchEnvelope?: { levels: number[]; times: number[]; range: number; velocitySens: number };
  /** FM8's operators that have the pitch envelope on their own frequency envelopes. */
  frequencyEnvelopes?: string[];
  /** Cents of the part's Detune. */
  detuneCents?: number;
  /** The part this one is a copy of, counted from 1: a voice of the Unison, or carriers that stand elsewhere. */
  copyOf?: number;
  /** The keys it plays, where another part plays the rest of them. */
  keys?: [number, number];
  /** The velocities it plays, where other parts play the rest of them. */
  velocities?: [number, number];
  /** The part's Pan, 1 to 127, where it is not in the middle. */
  pan?: number;
  /** Cents the part is off the note as a voice of the Unison. */
  unisonCents?: number;
}

export interface Fm8ConversionReport {
  name: string;
  /** `close`: no major note. `approximate`: at least one. */
  grade: "close" | "approximate";
  /** How the operators went on algorithms: as FM8 has them, with feedback on a form, or with links left out. */
  structure: "as it is" | "feedback on a form" | "links left out";
  /** How far the sound's level is over FM8's on the way into the effects, in dB. */
  levelDb: number;
  parts: Fm8PartReport[];
  /** The performance's control sets, the weightiest first. */
  controls: Fs1rControlSet[];
  /** The formant sequence that has the levels of envelopes that repeat, where there is one. */
  sequence?: Fm8SequenceReport;
  /** The algorithms are others than the sound at rest would have, for what a controller opens. */
  placesToOpen?: true;
  /** An envelope repeats a stretch that goes up and down. */
  repeats?: true;
  /** A controller on Z's corner or X's level moves operators' levels (`Fm8ConvertOptions.levelsBehind`). */
  levelsBehind?: true;
  /** The links left out: FM8's operators by letter, `to` "Out" for an output. The strongest first. */
  dropped: { from: string; to: string; amount: number; db: number }[];
  /** Where each of FM8's effects that is on went: a block and type of the FS1R, or dropped. */
  effects: Fm8EffectPlace[];
  notes: Fm8ConversionNote[];
}

export type Fm8Conversion = { ok: true; fs1: Uint8Array; report: Fm8ConversionReport } | { ok: false; reason: string };

/** Two amounts whose indexes lie this close are one Output Level: one step of it (`outputLevelDb`). */
const SAME_LEVEL_DB = 0.75;
/** A level scaling this near FM8's key scaling, rms over the keys, gets no note. */
const KEY_SCALING_NEAR_DB = 1.5;
/** The keys the carriers' room is looked at over: those the key scaling is fitted on. */
const KEYS_FROM = 24;
const KEYS_TO = 96;
/** An operator with less than this share of its level to Out through Z, or beside it, is taken to go one way. */
const ONE_WAY_SHARE = 0.1;
/** Unless it is at least this much of the loudest operator that way, as a power. */
const LEADS_FROM = 0.5;
/** An FS1R filter this near Z's response, rms over the fit's frequencies, gets no note; past the second the note counts. */
const FILTER_NEAR_DB = 2;
const FILTER_FAR_DB = 4;
/** A key follow that leaves the filter this much further off Z's response over the keys than at key 60, in dB rms, gets no note; past the second the note counts. */
const FILTER_KEYS_NEAR_DB = 1.5;
const FILTER_KEYS_FAR_DB = 4;
/** A filter envelope, or its depth by velocity, that leaves the cutoff within this of where its response is nearest Z's, in Cutoff steps rms, gets no note; past the second the note counts. */
const FILTER_MOTION_NEAR = 2;
const FILTER_MOTION_FAR = 6;
/**
 * A filter may lift a part's sound this far over what the part's bus holds, as a ratio; the part leaves room for
 * the rest. The bus clips before the filter and the engine's filter does not clip, so the room is for how loud a
 * note gets, not for the bus: without any, a part through the most resonant filter plays 27 dB over one without a
 * filter. How far the filter lifts the sound is taken from the sound (`fs1rFilterPeak`): with room for all of the
 * peak whatever the sound, a part whose partials lie beside the peak plays that much under the others. That is an
 * estimate from above, 15 dB over what the engine plays at the median and 3 in the closest twentieth.
 */
const FILTER_PEAK_OVER = 4;
/** The most and the least the filter's Input Gain gives, in dB, in steps of one from 12 on the byte. */
const INPUT_GAIN_MOST_DB = 12;
const INPUT_GAIN_NEUTRAL = 12;
/**
 * The course of Z's corner that the FS1R's filter envelope is fitted to: the instants of a held key, in seconds;
 * the key held half a second past where Z's envelope settles, within one and six seconds; the instants after the
 * key off; and what the place a held key stays at and the instants after the key off count against the others.
 */
const COURSE_SECONDS = [0.004, 0.008, 0.015, 0.025, 0.04, 0.06, 0.09, 0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 0.85, 1, 1.2, 1.4, 1.7, 2, 2.4, 2.8, 4, 5.6];
const COURSE_PAST_SUSTAIN = 0.5;
const COURSE_HELD_LEAST = 1;
const COURSE_HELD_MOST = 6;
const COURSE_RELEASE_SECONDS = [0.01, 0.03, 0.06, 0.12, 0.25, 0.5, 1, 2];
/** The other key offs Z's release is looked at over, as an operator's (`fitRelease`). */
const COURSE_KEY_OFFS = [0.15, 0.3, 0.6, 1.2, 2.4];
const COURSE_STAYS_WEIGHT = 3;
/** An instant with this much of the sound left through the filter counts by the root of it, and one with less as little as this. */
const COURSE_HEARD_LEAST = 0.05;
const COURSE_RELEASE_WEIGHT = 0.5;
const COURSE_STEP_SECONDS = 0.002;
/** The velocities the corner is fitted at where Z has a velocity sensitivity, the first the one FM8 plays as set, and what each counts. */
/** A filter's way this far off, in Cutoff steps rms, is tried with a Cutoff that leaves the key follow less room over it. */
const MOTION_WANTS_ROOM = 3;
const MOTION_ROOM_WORTH = 0.95;
/** What that costs is counted at this key, by this share: most is played under it. */
const FOLLOW_LOST_KEY = 72;
const FOLLOW_LOST_COUNTS = 0.5;
/** Semitones the corner is from where the filter was fitted, over most of a note, from which the key follow is fitted there. */
const FOLLOW_ELSEWHERE = 6;
const COURSE_VELOCITIES = [81, 32, 48, 64, 100, 127];
const COURSE_VELOCITY_WEIGHTS = [1, 0.5, 1, 1, 1, 1];
/** The keys the Cutoff byte leaves the key follow its room at. */
const FOLLOW_LOW_KEY = 36;
const FOLLOW_HIGH_KEY = 84;
/** A dropped link under this is taken as not heard, so a fit that drops no more does not look for more parts. */
const UNHEARD_DROP_DB = -40;
/** The carriers' peaks of a part sum to this much of one operator at no attenuation at the most; the bus clips at 1.19. */
const HEADROOM = 0.9;
/** How far FM8's level is over the converted sound's where both have the amplitude the carriers are set by, in dB: the middle of 84 presets. */
const FM8_LEVEL_OVER_DB = 12.3;
/** An operator the controllers hold down by less than this at rest, in dB, gets no word. */
const CONTROLLER_COUNTS_DB = 1;
/** The unvoiced operators the noise that stands may take of a voice's eight. */
const NOISE_OPERATORS = 4;
/** Those the noise that goes with the key may take, which lies about several partials at once; the two take eight together. */
const NOISE_MOVING_OPERATORS = 6;
const VOICE_OPERATORS = 8;
/** What goes with the key gets operators of its own from this share of the noise's power as the ear weighs it. */
const NOISE_MOVING_FROM = 0.05;
/** What stands gets none where it is this far under what goes with the key as the ear weighs it: a rumble under a noise. */
const NOISE_STANDING_UNHEARD = 0.01;
/** A noise with its corner under this is no noise about the operators' partials but a slow movement of them. */
const SLOW_NOISE_HZ = 20;
/** Such a movement counts where it is within this of what the operators leave the saturator as, in dB. */
const SLOW_NOISE_COUNTS_DB = -20;
/** What the saturator adds beside the operators' own partials counts from this, in dB against them. */
const SATURATOR_ADDS_COUNTS_DB = -20;
/** The levels the saturator's hold on a falling level is read at, in dB against the operators' top. */
const HOLD_LEVELS_DB: readonly number[] = [12, 8, 4, 0, -4, -8, -12, -16, -20, -26, -32, -40, -60];
/** The sets of phases such a reading is made over. */
const HOLD_SAMPLES = 16384;
/** A hold under this, in dB at every level, is not worth a word. */
const HOLD_COUNTS_DB = 0.25;
/** The noise's highest samples over its root mean square, for the room it takes on a part's bus. */
const NOISE_BUS_CREST = 3;
/** A glide with a time constant under this gets no word. */
const GLIDE_HEARD_SECONDS = 0.01;
/** Unvoiced operators this near FM8's noise, rms over the bands, get no note; past the second the note counts. */
const NOISE_NEAR_DB = 2;
const NOISE_FAR_DB = 4;
/** A way to Out that carries the noise this far under its other way is left out. */
const NOISE_WAY_UNHEARD_DB = -40;
/** Noise into an operator that moves its phase by less than this, in radians rms, is a small thing to leave out. */
const NOISE_INTO_MINOR_RAD = 0.3;
/** The level register of an operator with no velocity sensitivity, and what an operator at Output Level 99 is with it. */
const NEUTRAL_REGISTER = 15;
const CARRIER_AT_99 = registerAmplitude(NEUTRAL_REGISTER, false);
const INDEX_AT_99 = modulationIndex(registerAmplitude(NEUTRAL_REGISTER, true));
/** The index in radians the Feedback level 6 gives an operator at no attenuation: the two last samples over 16. */
const FEEDBACK_INDEX_AT_6 = 2 * Math.PI;
/** rms dB between FM8's envelope and the FS1R's over a note, both floored 60 dB under the peak: past the first a note, past the second one that counts. */
const ENVELOPE_NEAR_DB = 2.5;
const ENVELOPE_FAR_DB = 5;
/** The number of FM8's 2nd Formant. */
const SECOND_FORMANT = 18;
/** The highest ratio of Coarse and Fine. */
const HIGHEST_RATIO = 31 * 1.99;
/** How far a form for a waveform that feeds itself may be off, in dB rms, before it is a major note. */
const FED_NEAR_DB = 6;
/** A ratio under this is no pitch but a slow movement, three octaves and more under the note: it becomes a fixed frequency. */
const SLOW_RATIO = 0.12;
/**
 * An operator that turns slower than this, in hertz, sounds as its modulators push its waveform about and not as a
 * wave; slower than the second it stands where it starts for as long as a note is looked at.
 */
const TURNS_HZ = 3;
const STANDS_HZ = 0.05;
/** An envelope that never comes above this is an operator that is not heard: 60 dB under FM8's full level. */
const SILENT_LEVEL = 0.001;
const BANK_INTERNAL = 1;
const BANK_OFF = 0;
const RECEIVE_OFF = 0x7f;

let algorithmsMemo: Fm8Algorithm[] | null = null;
const fs1r = (): Fm8Algorithm[] => (algorithmsMemo ??= fs1rAlgorithms());

const db = (ratio: number): number => 20 * Math.log10(ratio);
const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const letter = (operator: number): string => (operator === OUT ? "Out" : FM8_OPERATORS[operator]!);

interface Structure {
  parts: Fm8PartFit[];
  dropped: Fm8DroppedLink[];
  rung: Fm8ConversionReport["structure"];
  /** The operators, 0 to 5, that stand twice because they are in a ring that is gone round once. */
  once?: number[];
}

/**
 * Which of two ways leaves out less that is heard: under 0 the first, 0 alike. The strongest links left out are
 * compared first, and where those are alike the next ones.
 */
function leavesOut(one: readonly Fm8DroppedLink[], other: readonly Fm8DroppedLink[]): number {
  const [a, b] = [one, other].map((links) => links.map((link) => link.db).filter((level) => level > UNHEARD_DROP_DB)) as [number[], number[]];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const off = (a[i] ?? -Infinity) - (b[i] ?? -Infinity);
    if (Math.abs(off) > 1e-9) return off;
  }
  return 0;
}

/** Operators that feed each other in a ring are gone round once where a link this loud would be left out: for a weaker one the rest is moved about for nothing. */
const RING_HEARD_DB = -24.5;
/**
 * The structure ladder (4.4): one voice as it is, one voice with feedback on a form, then more
 * voices, and only then links left out, in as few voices as leave out nothing that is heard.
 */
function structureOf(graph: Fm8FmGraph, maxParts: number): Structure | null {
  const options = (feedbackOnWaveform: boolean): Fm8FitOptions => ({ copies: true, feedbackOnWaveform, sameLevelDb: SAME_LEVEL_DB });
  for (let parts = 1; parts <= maxParts; parts++) {
    for (const onForm of [false, true]) {
      const fitted = fm8FitParts(graph, fs1r(), options(onForm), parts);
      if (fitted) {
        const used = fitted.some((part) => part.fit.feedbackOnWaveform.length > 0);
        return { parts: fitted, dropped: [], rung: used ? "feedback on a form" : "as it is" };
      }
    }
  }
  let best: { parts: Fm8PartFit[]; dropped: Fm8DroppedLink[]; once?: number[] } | null = null;
  for (let parts = 1; parts <= maxParts; parts++) {
    const fitted = fm8FitByDropping(graph, fs1r(), options(true), parts);
    if (!fitted) continue;
    if (best === null || leavesOut(fitted.dropped, best.dropped) < 0) best = fitted;
    if (leavesOut(fitted.dropped, []) === 0) break;
  }
  // Operators that feed each other in a ring, gone round once, where that leaves out less.
  if (best && best.dropped.some((link) => link.db > RING_HEARD_DB)) {
    for (const once of fm8Unrolled(graph)) {
      for (let parts = 1; parts <= maxParts; parts++) {
        const fitted = fm8FitByDropping(once, fs1r(), options(true), parts);
        if (fitted && leavesOut(fitted.dropped, best.dropped) < 0) best = { ...fitted, once: once.operators.slice(graph.operators.length) };
        if (fitted && leavesOut(fitted.dropped, []) === 0) break;
      }
    }
  }
  return best && { ...best, rung: "links left out" };
}

interface Frequency {
  fixed: boolean;
  coarse: number;
  fine: number;
  detune: number;
  /** Cents the FS1R is off at middle C. */
  cents: number;
}

let detuneAt60: number[] | null = null;

/** Coarse, Fine and Detune for a ratio of the note's frequency, by the least error at middle C. */
function ratioBytes(ratio: number): Frequency {
  detuneAt60 ??= Array.from({ length: 31 }, (_, detune) => detuneCents(detune, 60));
  let best: Frequency | null = null;
  let bestCost = Infinity;
  for (let coarse = 0; coarse <= 31; coarse++) {
    const base = coarse === 0 ? 0.5 : coarse;
    for (let fine = 0; fine <= 99; fine++) {
      const missing = 1200 * Math.log2(ratio / (base * (1 + fine / 100)));
      if (Math.abs(missing) > 40) continue;
      for (let detune = 0; detune <= 30; detune++) {
        const cents = detuneAt60[detune]! - missing;
        // Under half a cent off is near enough: of those the least detune, then the lower fine.
        const cost = Math.max(Math.abs(cents), 0.5) + Math.abs(detune - 15) * 0.01 + fine * 1e-5;
        if (cost < bestCost) {
          bestCost = cost;
          best = { fixed: false, coarse, fine, detune, cents };
        }
      }
    }
  }
  if (best) return best;
  // Out of range: the nearest end.
  const low = ratio < 1;
  return { fixed: false, coarse: low ? 0 : 31, fine: low ? 0 : 99, detune: 15, cents: 1200 * Math.log2((low ? 0.5 : 31 * 1.99) / ratio) };
}

/** Coarse and Fine of a fixed frequency: 440 * 2^(coarse + fine/128 - 16) Hz, coarse up to 21. */
function fixedBytes(hz: number): Frequency {
  const wanted = Math.log2(Math.max(hz, 1e-6) / 440) + 16;
  const steps = clamp(Math.round(wanted * 128), 0, 21 * 128 + 127);
  return { fixed: true, coarse: steps >> 7, fine: steps & 127, detune: 15, cents: 1200 * (steps / 128 - wanted) };
}

interface EnvelopeBytes {
  egLevels: readonly [number, number, number, number];
  egTimes: readonly [number, number, number, number];
  hold: number;
  /** The envelope's full scale against an FM8 operator at level 1, in dB. */
  gainDb: number;
  /** rms dB between FM8's envelope and the fitted one. */
  rmsDb: number;
  notes: { weight: "major" | "minor"; text: string }[];
}

const HELD: EnvelopeBytes = { egLevels: [99, 99, 99, 0], egTimes: [0, 0, 0, 0], hold: 0, gainDb: 0, rmsDb: 0, notes: [] };

/** A stretch an envelope repeats is a rhythm where it takes less than this. */
const RHYTHM_SECONDS = 3;
/** Over so much of a note an envelope is held to it by its power, and so many dB under it, it is on its mean; twice as many where it goes with the first turn to within the second. */
const RHYTHM_HEARD_SECONDS = 2;
const RHYTHM_OFF_DB = 4;
const RHYTHM_FAR_DB = 13;
/** A rhythm that sounds for less of the time than this is hits with rests between them, and no level stands for it. */
const RHYTHM_SOUNDS = 0.2;
/** The step FM8's envelope is walked by, however long it is: the attack of a sound that lasts a minute counts as another's. */
const ENVELOPE_STEP_SECONDS = 0.002;
/** Nearer than this, in dB rms over the held key and the release, no other fit is looked for. */
const ENVELOPE_AS_NEAR_DB = 1;
/**
 * What an instant of a held key counts where an envelope of three segments cannot follow all of FM8's: half as much two
 * seconds after the key on, and half as much 24 dB under the top. An attack of some seconds was too loud at once for the
 * sake of a tail no note is held for.
 */
const ENVELOPE_HEARD_SECONDS = 2;
const ENVELOPE_HEARD_DB = 80;
const ENVELOPE_HEARD_LEAST = 0.03;
/** Such a fit is looked for where the other is this far off by it, in dB rms, and taken where it is nearer by so much. */
const ENVELOPE_HEARD_FAR_DB = 2;
const ENVELOPE_HEARD_NEARER_DB = 0.5;
/** Farther off than this it does not follow the course either, as with a loop of peaks and gaps: the plain fit is nearer to the ear there. */
const ENVELOPE_HEARD_MOST_DB = 5;
/** How long the level a held key stays on, and the level a release ends on, are followed. */
const ENVELOPE_STAYS_SECONDS = 8;

/** Whether an envelope's release ends on a level that is heard: it stays on it until the note's longest release is over. */
const endsOverSilence = (shape: Fm8EnvelopeShape): boolean => shape.releases && shape.points[shape.lastPoint]!.level > SILENT_LEVEL;

/** The fits already made, by envelope: the operators of a preset often share one, and so do presets. */
const fitted = new Map<string, EnvelopeBytes | null>();
const FITS_KEPT = 2000;

/**
 * An FM8 envelope as the FS1R envelope that follows it best over one note at middle C, the bytes with the rate steps
 * off that Time Scaling adds there.
 */
function envelopeBytes(shape: Fm8EnvelopeShape, noteEnds: number, lift: Fm8LevelLift | null = null, behind: Fm8EnvelopeShape | null = null, rateScale = 0): EnvelopeBytes | null {
  const ends = endsOverSilence(shape) ? noteEnds : 0;
  const key = `${JSON.stringify(shape)} ${ends} ${rateScale}${lift ? ` ${lift.key} ${behind ? JSON.stringify(behind) : ""}` : ""}`;
  let bytes = fitted.get(key);
  if (bytes === undefined) {
    bytes = fitEnvelope(shape, lift, behind, rateScale, ends);
    if (fitted.size >= FITS_KEPT) fitted.clear();
    fitted.set(key, bytes);
  }
  return bytes;
}

/**
 * With `lift` the envelope is the one that is heard behind X: FM8's levels, each with what the saturator lets
 * through louder at that level, times X's own envelope `behind` where it has one.
 * @param noteEnds seconds from the key off to the end of the note's longest release, for an envelope that ends over
 *   silence: FM8 cuts it there, and an FS1R voice stops with the last of its envelopes as well
 */
function fitEnvelope(shape: Fm8EnvelopeShape, lift: Fm8LevelLift | null, behind: Fm8EnvelopeShape | null, rateScale: number, noteEnds: number): EnvelopeBytes | null {
  const followed = fitCourse(shape, lift, behind, rateScale, noteEnds);
  if (!followed || lift || fm8LoopIsFlat(shape) || fm8LoopSeconds(shape) > RHYTHM_SECONDS || fm8LoopLevel(shape) <= SILENT_LEVEL) return followed;
  // A rhythm that comes round soon: three segments that go after its first turn can leave the operator out where that
  // has more rests than sound. It is on its mean from the first time then.
  const steps = Math.round(RHYTHM_HEARD_SECONDS / ENVELOPE_STEP_SECONDS);
  const power = (levels: ArrayLike<number>): number => db(Math.sqrt(Array.from(levels).reduce((sum, level) => sum + level * level, 0) / steps));
  const levels = fm8EnvelopeLevels(shape, { stepSeconds: ENVELOPE_STEP_SECONDS, steps });
  const theirs = power(levels);
  const loudest = Math.max(...levels);
  const sounds = levels.filter((level) => level > loudest / 10).length / steps;
  const offBy = (bytes: EnvelopeBytes): number => {
    const track = egTrack(egRegistersOf(bytes, rateScale), { samples: RHYTHM_HEARD_SECONDS * 48000, step: ENVELOPE_STEP_SECONDS * 48000, sampleRate: 48000 });
    return power(Array.from(track, (level) => 10 ** ((level + bytes.gainDb) / 20))) - theirs;
  };
  const still = fitCourse(fm8LoopStilled(shape), lift, behind, rateScale, noteEnds);
  // And where an LFO can have the rhythm, which goes up and down about that mean from the key on.
  const pulse = fitLevelLoops([fm8LevelLoop(shape)], [1]);
  return still && (fs1rPulses(pulse) || (sounds >= RHYTHM_SOUNDS && offBy(followed) < (followed.rmsDb > RHYTHM_FAR_DB ? -RHYTHM_OFF_DB : -2 * RHYTHM_OFF_DB) && Math.abs(offBy(still)) < -offBy(followed))) ? { ...still, notes: [{ weight: "major", text: "the envelope repeats a rhythm while the key is down; the FS1R's is on its mean level from the first time" }, ...still.notes] } : followed;
}

function fitCourse(shape: Fm8EnvelopeShape, lift: Fm8LevelLift | null, behind: Fm8EnvelopeShape | null, rateScale: number, noteEnds: number): EnvelopeBytes | null {
  const notes: EnvelopeBytes["notes"] = [];
  const peak = Math.max(...shape.points.map((point) => point.level));
  if (peak <= SILENT_LEVEL) return null;
  const loopKept = fm8LoopIsFlat(shape);
  if (!loopKept) notes.push({ weight: "major", text: "the envelope repeats a stretch that moves while the key is down; the FS1R's stays on the mean level of the stretch" });
  // A key held past the sustain point, or past the envelope's end where it does not sustain, and then the release.
  // Behind X the two envelopes are one: on its level once both are, and gone when the first is.
  const other = lift ? behind : null;
  // What stays is followed for some seconds more, or the FS1R's is let fall slowly past the end of what is compared.
  const stays = fm8Sustains(shape) && (!loopKept || shape.points[shape.sustainPoint]!.level > SILENT_LEVEL);
  const settled = Math.max(fm8SecondsToSettle(shape), other ? fm8SecondsToSettle(other) : 0);
  const down = clamp(settled * 1.25 + (stays ? ENVELOPE_STAYS_SECONDS : 0.5), 1, 40);
  // X's own envelope ends what passes X; what goes by it ends with the operator's.
  const endsOver = endsOverSilence(shape);
  const tail = clamp((endsOver ? noteEnds : fm8ReleaseSeconds(shape)) * 1.1 + 0.1, 0.25, 40);
  if (!shape.releases && fm8Sustains(shape)) {
    notes.push({ weight: "minor", text: "the envelope does not release at key off; the FS1R's does" });
  }
  const stayingOf = (one: Fm8EnvelopeShape) => (fm8LoopIsFlat(one) ? {} : { holdAtSustain: true, holdLevel: fm8LoopLevel(one) });
  const staying = stayingOf(shape);
  const otherStaying = other ? stayingOf(other) : {};
  const trackOver = (seconds: number, keyOffSeconds: number): Float64Array => {
    const walk = { stepSeconds: ENVELOPE_STEP_SECONDS, steps: Math.ceil(seconds / ENVELOPE_STEP_SECONDS), keyOffSeconds };
    const levels = fm8EnvelopeLevels(shape, { ...walk, ...staying });
    const behindLevels = other ? fm8EnvelopeLevels(other, { ...walk, ...otherStaying }) : null;
    const cut = endsOver ? Math.max(1, Math.round((keyOffSeconds + noteEnds) / ENVELOPE_STEP_SECONDS)) : Infinity;
    return Float64Array.from(levels, (level, frame) => {
      if (frame >= cut) return -120;
      const at = db(Math.max(level, 1e-6));
      return lift ? Math.max(-120, at + lift.db(at, behindLevels ? db(Math.max(behindLevels[frame]!, 1e-6)) : 0)) : at;
    });
  };
  const track = trackOver(down + tail, down);
  // The envelope's full scale is FM8's highest level, so that the operator's level is the level it reaches.
  const gainDb = lift ? Math.max(...track) : Math.max(db(peak), ...track);
  const common = { frameSeconds: ENVELOPE_STEP_SECONDS, gainDb, rateScale };
  const heldTrack = track.subarray(0, Math.round(down / ENVELOPE_STEP_SECONDS));
  const withRelease = (bytes: EgBytes): { bytes: EgBytes; heldDb: number; releaseDb: number } => {
    // The key comes up before the envelope has settled in most notes, and FM8's then falls from where it is.
    const release = fitRelease(bytes, rateScale, down, (seconds, keyOff) => {
      const levels = trackOver(seconds[seconds.length - 1]! + ENVELOPE_STEP_SECONDS, keyOff);
      return seconds.map((second) => levels[Math.max(0, Math.round(second / ENVELOPE_STEP_SECONDS) - 1)]! - gainDb);
    }, endsOver ? noteEnds : null);
    return { bytes: release?.bytes ?? bytes, heldDb: heldRmsDb(bytes, rateScale, heldTrack, ENVELOPE_STEP_SECONDS, gainDb), releaseDb: release?.rmsDb ?? 0 };
  };
  const off = (one: { heldDb: number; releaseDb: number }): number => Math.hypot(one.heldDb, one.releaseDb);
  // Fitted to the held key alone, so that the release does not pull on the level that stays; and where that is not near,
  // to the whole note as well, whose L4 may be over silence: the level the envelope starts on, and the one it stays on
  // while the voice's other envelopes go on.
  let best = withRelease(fitEg({ ...common, db: heldTrack }).bytes);
  if (off(best) > ENVELOPE_AS_NEAR_DB) {
    const whole = withRelease(fitEg({ ...common, db: track, keyOffSeconds: down, othersEndSeconds: down + (endsOver ? noteEnds : tail + 1) }).bytes);
    if (off(whole) < off(best)) best = whole;
  }
  const weights = heldTrack.map((level, frame) => Math.max(ENVELOPE_HEARD_LEAST, 10 ** (Math.max(-60, level - gainDb) / ENVELOPE_HEARD_DB) / (1 + ((frame * ENVELOPE_STEP_SECONDS) / ENVELOPE_HEARD_SECONDS) ** 2)));
  const heardOff = (bytes: EgBytes): number => heldRmsDb(bytes, rateScale, heldTrack, ENVELOPE_STEP_SECONDS, gainDb, weights);
  const farOff = heardOff(best.bytes);
  if (farOff > ENVELOPE_HEARD_FAR_DB) {
    const heard = withRelease(fitEg({ ...common, db: heldTrack, weights }).bytes);
    const nearer = heardOff(heard.bytes);
    if (nearer < ENVELOPE_HEARD_MOST_DB && nearer < farOff - ENVELOPE_HEARD_NEARER_DB) best = heard;
  }
  const { bytes, heldDb, releaseDb } = best;
  if (heldDb > ENVELOPE_FAR_DB) notes.push({ weight: "major", text: `the FS1R's envelope is ${heldDb.toFixed(1)} dB rms off FM8's` });
  else if (heldDb > ENVELOPE_NEAR_DB) notes.push({ weight: "minor", text: `the FS1R's envelope is ${heldDb.toFixed(1)} dB rms off FM8's` });
  if (releaseDb > ENVELOPE_FAR_DB) notes.push({ weight: "minor", text: `the FS1R's release is ${releaseDb.toFixed(1)} dB rms off FM8's` });
  return { ...bytes, gainDb, rmsDb: heldDb, notes };
}

/** What one of FM8's operators A to F is, apart from where it sends. */
interface OperatorSound {
  letter: string;
  ratio: number;
  offset: number;
  waveform: number;
  keySync: boolean;
  velocitySensitivity: number;
  keyScaling: Fm8KeyScaling | null;
  envelope: EnvelopeBytes | null;
  /** The envelope and its Time Scaling on a part whose notes are moved up by some semitones. */
  envelopeOn(shift: number): TimedEnvelope;
}

/** An envelope's bytes with the Time Scaling that makes its times go by the key. */
interface TimedEnvelope {
  bytes: EnvelopeBytes;
  timeScaling: number;
  /** The factor the times are off FM8's by, rms over the keys. */
  off: number;
}

/** An envelope fitted again with the rate steps Time Scaling adds at middle C, where FM8's Keyboard Scaling asks for some. */
function timed(scaling: number, shift: number, plain: EnvelopeBytes, refit: (rateScale: number) => EnvelopeBytes | null): TimedEnvelope {
  if (scaling === 0 || plain === HELD) return { bytes: plain, timeScaling: 0, off: 1 };
  const { timeScaling, rateScale, off } = fitTimeScaling(scaling, shift);
  return { bytes: (rateScale === 0 ? null : refit(rateScale)) ?? plain, timeScaling, off };
}

/** The factor an envelope's times are off by from which it is said, and from which it counts. */
const TIMES_NEAR = 1.35;
const TIMES_FAR = 2;

/** What of an envelope's times by the key and the velocity is not in its Time Scaling. */
function timesNotes(item: string, parameters: Fm8Preset["operators"]["A"]["parameters"], off: number, notes: Fm8ConversionNote[]): void {
  const { envelopeKeyboardScaling: byKey, envelopeVelocityScaling: byVelocity } = parameters;
  if (off > TIMES_NEAR) {
    notes.push({ item: `${item} envelope times`, outcome: "approximated", weight: off > TIMES_FAR ? "major" : "minor", text: `Keyboard Scaling ${byKey.toFixed(0)} is off by a factor of ${off.toFixed(1)} over the keys with the nearest Time Scaling${byKey < 0 ? ", which only makes times shorter going up" : ""}` });
  }
  const hardest = fm8VelocityTimes(Math.abs(byVelocity), 100, false);
  if (hardest > TIMES_NEAR) {
    notes.push({ item: `${item} envelope times`, outcome: "approximated", weight: hardest > TIMES_FAR ? "major" : "minor", text: `Velocity Scaling ${byVelocity.toFixed(0)} moves the times by a factor of ${hardest.toFixed(1)} at velocity 127, and an FS1R operator's do not go by the velocity: they are FM8's at velocity 100` });
  }
}

/**
 * A voice before anything is put on it. An FS1R voice sounds until the last of its envelopes is over, those of the
 * operators nothing plays among them, and a new voice's have a release of 0.7 s: here they are over at once.
 */
function idleVoice(name: string): Uint8Array {
  const voice = blankVoice(name);
  for (let at = 0; at < VOICE_OPERATORS; at++) setVoiced(voice, at, { egTimes: [0, 0, 0, 0] });
  return voice;
}

/** Seconds from the key off to where FM8's note is over: the longest release of the operators that are on, X's among them. */
function noteEndSeconds(preset: Fm8Preset, saved: Fm8SavedMatrix): number {
  const sounds = [0, 1, 2, 3, 4, 5, X].filter((row) => (row === X || saved.on[row]) && saved.amounts[row]!.some((amount) => amount > 0));
  return Math.max(0, ...sounds.map((row) => fm8ReleaseSeconds(shapeOf(preset, FM8_OPERATORS[row]!))));
}
const shapeOf = (preset: Fm8Preset, name: (typeof FM8_OPERATORS)[number]): Fm8EnvelopeShape => fm8EnvelopeShape(preset.operators[name].envelope, preset.operators[name].parameters);

/**
 * The form and the index of an operator that hardly turns and is no sine, by what modulates it: the FS1R's forms
 * stand and turn at places of their own, and few are as steep there as FM8's waveforms. Null for any other.
 * @param index the index of its modulators together, in radians, at their loudest
 */
function hardlyTurning(sound: OperatorSound, index: number): Fm8StandingForm | null {
  if (sound.ratio !== 0 || sound.waveform === 0 || sound.offset >= TURNS_HZ || !(index > 0)) return null;
  const rows = (sound.offset < STANDS_HZ ? FM8_STANDING_FORMS : FM8_SLOW_FORMS)[sound.waveform];
  return rows?.[clamp(Math.round((db(index) - FM8_STANDING_FROM_DB) / FM8_STANDING_STEP_DB), 0, rows.length - 1)] ?? null;
}

function operatorSound(preset: Fm8Preset, operator: number, middleC: number, held: boolean, noteEnds: number, lift: Fm8LevelLift | null, behind: Fm8EnvelopeShape | null): OperatorSound {
  const name = FM8_OPERATORS[operator]!;
  const stored = preset.operators[name];
  const envelopeAt = (rateScale: number): EnvelopeBytes | null => envelopeBytes(fm8EnvelopeShape(stored.envelope, stored.parameters), noteEnds, lift, behind, rateScale);
  const envelope = held ? HELD : envelopeAt(0);
  const { ratio, offset } = fm8OperatorAt(preset, operator);
  // FM8 has no frequency under zero: an offset that takes an operator there leaves it standing.
  const turns = ratio * middleC + offset > 0;
  return {
    letter: name,
    ratio: turns ? ratio : 0,
    offset: turns ? offset : 0,
    waveform: fm8WaveformAt(preset, operator),
    keySync: stored.parameters.keySync !== 0,
    velocitySensitivity: stored.parameters.velocitySensitivity,
    keyScaling: stored.keyScaling,
    envelope,
    envelopeOn: (shift) => timed(stored.parameters.envelopeKeyboardScaling, shift, envelope ?? HELD, envelopeAt),
  };
}

/** A part whose graph has some of FM8's operators twice, each of the two with a piece of the waveform. */
interface PiecedPart {
  fit: Fm8PartFit;
  /** By the graph's operator: which piece of how many it plays, or null for the whole waveform. It is on `form` where that is set, and else on `FM8_PAIR_FORMS`'. */
  pieces: ({ piece: number; of: number; form?: Fm8FormChoice } | null)[];
  /** The operators whose second piece plays without what modulates them. */
  alone: number[];
}

/** Two operators for one waveform have to be this much nearer it than the one form, in dB. */
const PAIR_NEARER_DB = 1.5;
/** A carrier this far under the loudest of its part, in dB, is not worth more operators. */
const STACK_FROM_DB = -15;
/** How much nearer, in dB, the sound of a part's carriers has to come for them to go on more operators. */
const STACKED_NEARER_DB = 0.5;
/** The same where no algorithm holds the second one with its modulators, and it goes without. */
const PAIR_ALONE_NEARER_DB = 6;

/**
 * A part with the modulators that send more than an FS1R operator can on two operators each, that turn in step and send
 * half the index: where the FS1R has an algorithm for that with everything else in the part as it was. One operator at
 * Output Level 99 stops at 11 radians, FM8's at 13.
 */
function shared(given: PiecedPart, shares: (p: number) => boolean): PiecedPart {
  let done = given;
  given.fit.graph.operators.forEach((_, p) => {
    const { graph, fit } = done.fit;
    const last = graph.operators.length;
    if (last >= 8 || done.pieces[p] !== null || !shares(p)) return;
    const twice = <T>(row: readonly T[]): T[] => [...row, row[p]!];
    const but = <T>(row: readonly T[], none: T): T[] => [...row, none];
    const half = (from: number, to: number, amount: number): number => ((from === p || from === last) && to !== p && to !== last ? amount * Math.SQRT1_2 : amount);
    /** The two do not modulate each other. */
    const across = (from: number, to: number): boolean => (from === p && to === last) || (from === last && to === p);
    const wider: Fm8FmGraph = {
      operators: twice(graph.operators),
      carrier: but(graph.carrier, false),
      links: twice(graph.links).map((row, from) => twice(row).map((link, to) => link && !across(from, to))),
      amounts: twice(graph.amounts).map((row, from) => twice(row).map((amount, to) => (across(from, to) ? 0 : half(from, to, amount)))),
      out: but(graph.out, 0),
      outThroughZ: but(graph.outThroughZ, 0),
      toX: but(graph.toX, 0),
      toZ: but(graph.toZ, 0),
      hertz: twice(graph.hertz),
      lasting: twice(graph.lasting),
    };
    const onForm = (one: Fm8Fit, of: Fm8FmGraph): Set<number> => new Set(one.feedbackOnWaveform.map((at) => of.operators[one.plays[at]!]!));
    const before = onForm(fit, graph);
    // One loop is all a part has: of two that feed themselves one is on the form of it.
    if (graph.amounts[p]![p]! > 0) before.add(graph.operators[p]!);
    const tried = fm8FitAlgorithm(wider, fs1r(), { copies: true, feedbackOnWaveform: before.size > 0, sameLevelDb: SAME_LEVEL_DB });
    if (!tried || [...onForm(tried, wider)].some((operator) => !before.has(operator))) return;
    done = { ...done, fit: { sounding: done.fit.sounding, graph: wider, fit: tried }, pieces: [...done.pieces, null] };
  });
  return done;
}

/** What each of two operators for one carrier is down, in dB: the two are out of tune, and add by their power. */
const DOUBLED_DOWN_DB = 3;
/** A carrier this far under the loudest of its part, in dB, gets no second operator. */
const DOUBLED_FROM_DB = -20;

/** The carriers of a part that nothing bends, the loudest first, each with an idle place in the algorithm where it can play once more. */
function unisonDoubles(plan: PartPlan, ratios: ReadonlyMap<number, number>, fed: boolean): [number, number][] {
  const { links, loop, carriers } = plan.algorithm;
  const linked = (at: number): boolean => (fed && loop?.includes(at) === true) || links.some(([from, to]) => from !== to && (from === at || to === at));
  const taken = plan.slots.map((slot) => slot.at);
  const idle = carriers.filter((at) => !taken.includes(at) && !linked(at));
  const alone = plan.slots.filter((slot) => slot.carrier && slot.wanted > 0 && ratios.has(slot.at) && !linked(slot.at)).sort((a, b) => b.wanted - a.wanted);
  return alone.filter((slot) => db(slot.wanted / alone[0]!.wanted) > DOUBLED_FROM_DB).slice(0, idle.length).map((slot, i) => [slot.at, idle[i]!]);
}

/** Two ratios this near, in cents, are one note's. */
const ONE_NOTE_CENTS = 3;
/** The softer side of a part's detuned carriers has at least this of the power of both. */
const SIDE_LEAST = 0.15;

/**
 * The operators of a part that can stand to either side of its note, -1 or 1: those of its loudest note, where two or
 * more of FM8's operators are carriers on it. A carrier goes with whatever bends it and with its own other pieces.
 */
function unisonSides(plan: PartPlan, ratios: ReadonlyMap<number, number>): Map<number, number> {
  const slots = plan.slots.filter((slot) => slot.wanted > 0);
  const towers = slots.map((slot) => new Set([slot]));
  const join = (a: Slot, b: Slot): void => {
    const [one, other] = [a, b].map((slot) => towers.findIndex((tower) => tower.has(slot))) as [number, number];
    if (one === other) return;
    for (const slot of towers[other]!) towers[one]!.add(slot);
    towers.splice(other, 1);
  };
  for (const a of slots) for (const b of slots) if (a !== b && (a.operator === b.operator || plan.algorithm.links.some(([from, to]) => from === a.at && to === b.at))) join(a, b);
  const noteOf = (slot: Slot): number => 1200 * Math.log2(ratios.get(slot.at)! / (slot.form.multiple ?? 1));
  const found = towers.flatMap((tower) => {
    const carriers = [...tower].filter((slot) => slot.carrier).sort((a, b) => b.wanted - a.wanted);
    if (carriers.length === 0 || ![...tower].every((slot) => ratios.has(slot.at))) return [];
    return [{ tower, cents: noteOf(carriers[0]!), power: carriers.reduce((sum, slot) => sum + slot.wanted ** 2, 0) }];
  });
  const loudest = found.reduce<(typeof found)[number] | null>((best, one) => (best && best.power >= one.power ? best : one), null);
  const alike = found.filter((one) => Math.abs(one.cents - loudest!.cents) < ONE_NOTE_CENTS).sort((a, b) => b.power - a.power);
  const powers = [0, 0];
  const sides = new Map<number, number>();
  for (const { tower, power } of alike) {
    const side = powers[0]! <= powers[1]! ? 0 : 1;
    powers[side]! += power;
    for (const slot of tower) sides.set(slot.at, side === 0 ? -1 : 1);
  }
  return Math.min(...powers) < SIDE_LEAST * (powers[0]! + powers[1]!) ? new Map() : sides;
}

/** What a waveform's sines have to leave of its shape against what a form or a pair of them leaves, for a modulator to go on them. */
const PARTIALS_NEARER = 0.6;
/** An index in radians from which a modulator's shape over a turn is heard beside its harmonics' levels. */
const PARTIALS_FROM = 0.8;
/** The most sines one modulator goes on. */
const PARTIALS_MOST = 5;
const partialsKnown = new Map<number, { forms: readonly Fm8FormChoice[]; leaves: readonly number[] }>();

/**
 * The harmonics of a waveform that lie as sines that start with it, the strongest first, and what is left of its shape
 * with the first of them, the first two and so on. FM8's bright waveforms are little else, and FS1R operators that start
 * together add up to them, which no form does by its shape.
 */
function waveformPartials(waveform: number): { forms: readonly Fm8FormChoice[]; leaves: readonly number[] } {
  const known = partialsKnown.get(waveform);
  if (known) return known;
  const wave = Array.from(fm8Wave(waveform)).slice(0, FM8_WAVE_POINTS);
  const whole = wave.reduce((sum, value) => sum + value * value, 0) / FM8_WAVE_POINTS;
  const sines = Array.from({ length: 16 }, (_, k) => ({ multiple: k + 1, amplitude: (2 / FM8_WAVE_POINTS) * wave.reduce((sum, value, i) => sum + value * Math.sin((2 * Math.PI * (k + 1) * i) / FM8_WAVE_POINTS), 0) }))
    .filter(({ amplitude }) => amplitude > 0.02)
    .sort((a, b) => b.amplitude - a.amplitude)
    .slice(0, PARTIALS_MOST);
  let left = whole;
  const leaves = sines.map(({ amplitude }) => Math.sqrt(Math.max(0, (left -= amplitude ** 2 / 2)) / whole));
  const found = { forms: sines.map(({ multiple, amplitude }): Fm8FormChoice => ({ form: FORM.sine, skirt: 0, resonance: 0, multiple, gainDb: db(amplitude), errorDb: -db(1 - Math.min(0.9, leaves.at(-1)!)) })), leaves };
  partialsKnown.set(waveform, found);
  return found;
}

/** Self indices in radians that a sine is tried at beside a waveform. */
const FED_INDICES = Array.from({ length: 13 }, (_, i) => 0.2 + 0.1 * i);
const FED_POINTS = 512;
const fedKnown = new Map<number, { amount: number; form: Fm8FormChoice; left: number }>();

/**
 * The sine that bends itself whose shape over a turn is nearest a waveform's: FM8's saw is one at about a radian, jump and
 * all, where the FS1R's own forms have the jump the other way round. `amount` is FM8's on itself.
 */
function waveformFed(waveform: number): { amount: number; form: Fm8FormChoice; left: number } {
  const known = fedKnown.get(waveform);
  if (known) return known;
  const wave = Array.from({ length: FED_POINTS }, (_, i) => fm8Wave(waveform)[Math.round((i * FM8_WAVE_POINTS) / FED_POINTS)]!);
  const whole = wave.reduce((sum, value) => sum + value * value, 0);
  const tried = FED_INDICES.map((index) => {
    const fed = new Float64Array(FED_POINTS);
    let [last, before] = [0, 0];
    for (let turn = 0; turn < 6; turn++) {
      for (let i = 0; i < FED_POINTS; i++) {
        fed[i] = Math.sin((2 * Math.PI * i) / FED_POINTS + (index * (last + before)) / 2);
        [last, before] = [fed[i]!, last];
      }
    }
    const [both, own] = fed.reduce(([sum, square], value, i) => [sum + value * wave[i]!, square + value * value], [0, 0]) as [number, number];
    return { index, gain: both / own, left: both > 0 ? Math.sqrt(Math.max(0, 1 - (both * both) / (own * whole))) : 1 };
  }).reduce((best, one) => (one.left < best.left ? one : best));
  const found = { amount: 100 * Math.sqrt(tried.index / FM8_SELF_INDEX_AT_100), form: { form: FORM.sine, skirt: 0, resonance: 0, gainDb: db(Math.max(1e-3, tried.gain)), errorDb: -db(1 - Math.min(0.9, tried.left)) }, left: tried.left };
  fedKnown.set(waveform, found);
  return found;
}

/**
 * A part with the modulators that bend by a waveform on the waveform's own sines, or on one that bends itself, as many as an algorithm has room for
 * beside everything else in the part.
 */
function onPartials(given: PiecedPart, sinesOf: (p: number) => { forms: readonly Fm8FormChoice[]; leaves: readonly number[]; least: number; worth: number; fed: { amount: number; form: Fm8FormChoice } | null } | null): PiecedPart {
  let done = given;
  const wishes = given.fit.graph.operators.flatMap((_, p) => {
    const ways = done.pieces[p] === null ? sinesOf(p) : null;
    return ways ? [{ p, ...ways }] : [];
  });
  wishes.sort((a, b) => b.worth - a.worth);
  for (const { p, forms, leaves, least, fed } of wishes) {
    const { graph, fit } = done.fit;
    const size = graph.operators.length;
    if (fed && fit.loopHolds < 0) {
      const own: Fm8FmGraph = { ...graph, links: graph.links.map((row, i) => (i === p ? row.map((link, to) => link || to === p) : row)), amounts: graph.amounts.map((row, i) => (i === p ? row.map((amount, to) => (to === p ? fed.amount : amount)) : row)) };
      const tried = fm8FitAlgorithm(own, fs1r(), { copies: true, feedbackOnWaveform: fit.feedbackOnWaveform.length > 0, sameLevelDb: SAME_LEVEL_DB });
      const loop = tried && fs1r()[tried.algorithm - 1]!.loop;
      if (tried && loop && loop[0] === loop[1] && tried.loopHolds >= 0 && tried.plays[tried.loopHolds] === p && !tried.feedbackOnWaveform.some((at) => tried.plays[at] === p)) {
        done = { ...done, fit: { sounding: done.fit.sounding, graph: own, fit: tried }, pieces: done.pieces.map((one, i) => (i === p ? { piece: 0, of: 1, form: fed.form } : one)) };
        continue;
      }
    }
    for (let count = Math.min(forms.length, 9 - size); count >= Math.max(2, least); count--) {
      if (count < forms.length && count >= 3 && leaves[count - 2]! - leaves[count - 1]! < 0.02) continue;
      const all = [...graph.operators.map((_, i) => i), ...new Array<number>(count - 1).fill(p)];
      const apart = (from: number, to: number): boolean => all[from] === p && all[to] === p;
      const row = <T>(values: readonly T[]): T[] => all.map((i) => values[i]!);
      const wider: Fm8FmGraph = {
        operators: row(graph.operators),
        carrier: row(graph.carrier),
        links: all.map((from, f) => all.map((to, t) => !apart(f, t) && graph.links[from]![to]!)),
        amounts: all.map((from, f) => all.map((to, t) => (apart(f, t) ? 0 : graph.amounts[from]![to]!))),
        out: row(graph.out),
        outThroughZ: row(graph.outThroughZ),
        toX: row(graph.toX),
        toZ: row(graph.toZ),
        hertz: row(graph.hertz),
        lasting: row(graph.lasting),
      };
      const onForm = (one: Fm8Fit, of: Fm8FmGraph): Set<number> => new Set(one.feedbackOnWaveform.map((at) => of.operators[one.plays[at]!]!));
      const before = onForm(fit, graph);
      const tried = fm8FitAlgorithm(wider, fs1r(), { copies: true, feedbackOnWaveform: before.size > 0, sameLevelDb: SAME_LEVEL_DB });
      if (!tried || [...onForm(tried, wider)].some((operator) => !before.has(operator))) continue;
      const piece = (k: number): { piece: number; of: number; form: Fm8FormChoice } => ({ piece: k, of: count, form: forms[k]! });
      done = { ...done, fit: { sounding: done.fit.sounding, graph: wider, fit: tried }, pieces: [...done.pieces.map((one, i) => (i === p ? piece(0) : one)), ...Array.from({ length: count - 1 }, (_, k) => piece(k + 1))] };
      break;
    }
  }
  return done;
}

/** An index this many times what one operator can send is worth two. */
const SHARED_FROM = 1.03;

/**
 * A part with the waveforms that no form is near on two operators, where the FS1R has an algorithm for that with
 * everything else in the part as it was: the same links, and no feedback on a form that the loop held before.
 * @param pairs whether an operator of the part's graph may be split at all
 */
function pieced(part: Fm8PartFit, pairs: (p: number) => { nearerDb: number; forms?: readonly [Fm8FormChoice, Fm8FormChoice] } | null, stacks: (p: number) => StackWays | null, shares: (p: number) => boolean, sinesOf: Parameters<typeof onPartials>[1]): PiecedPart {
  let done: PiecedPart = shared(onPartials(stacked(part, stacks), sinesOf), shares);
  const wishes = part.graph.operators.flatMap((_, p) => {
    const wish = pairs(p);
    return wish && wish.nearerDb >= PAIR_NEARER_DB ? [{ p, nearerDb: wish.nearerDb, forms: wish.forms }] : [];
  });
  wishes.sort((a, b) => b.nearerDb - a.nearerDb);
  const onForm = (fit: Fm8PartFit): Set<number> => new Set(fit.fit.feedbackOnWaveform.map((at) => fit.graph.operators[fit.fit.plays[at]!]!));
  const before = onForm(part);
  for (const { p, nearerDb, forms } of wishes) {
    const { graph } = done.fit;
    if (graph.operators.length >= 8) break;
    if (done.pieces[p] !== null) continue;
    const twice = <T>(row: readonly T[]): T[] => [...row, row[p]!];
    // The two do not modulate each other: the forms have the operator's feedback.
    const apart = <T>(rows: T[][], none: T): T[][] => {
      const n = rows.length - 1;
      rows[p]![n] = none;
      rows[n]![p] = none;
      return rows;
    };
    const wider: Fm8FmGraph = {
      operators: twice(graph.operators),
      carrier: twice(graph.carrier),
      links: apart(twice(graph.links).map(twice), false),
      amounts: apart(twice(graph.amounts).map(twice), 0),
      out: twice(graph.out),
      outThroughZ: twice(graph.outThroughZ),
      toX: twice(graph.toX),
      toZ: twice(graph.toZ),
      hertz: twice(graph.hertz),
      lasting: twice(graph.lasting),
    };
    const holds = (tryOf: Fm8FmGraph): Fm8PartFit | null => {
      const fit = fm8FitAlgorithm(tryOf, fs1r(), { copies: true, feedbackOnWaveform: before.size > 0, sameLevelDb: SAME_LEVEL_DB });
      const tried = fit && { sounding: part.sounding, graph: tryOf, fit };
      return tried && ![...onForm(tried)].some((operator) => !before.has(operator)) ? tried : null;
    };
    let tried = holds(wider);
    const last = graph.operators.length;
    // A carrier nothing hears but the output may leave its second piece's modulators out.
    const modulates = graph.links[p]!.some((link, to) => link && to !== p);
    const alone = !tried && nearerDb >= PAIR_ALONE_NEARER_DB && graph.carrier[p]! && !modulates;
    if (alone) {
      const without = <T>(rows: readonly (readonly T[])[], none: T): T[][] => rows.map((row) => row.map((value, to) => (to === last ? none : value)));
      tried = holds({ ...wider, links: without(wider.links, false), amounts: without(wider.amounts, 0) });
    }
    if (!tried) continue;
    done = { fit: tried, pieces: [...done.pieces.map((piece, i) => (i === p ? { piece: 0, of: 2, form: forms?.[0] } : piece)), { piece: 1, of: 2, form: forms?.[1] }], alone: alone ? [...done.alone, graph.operators[p]!] : done.alone };
  }
  return done;
}

/** A fit of some of a part's operators with on the loop what the part had there and nothing else, or null where it is not. */
function asBefore(part: Fm8PartFit, graph: Fm8FmGraph, fit: Fm8Fit): Fm8Fit | null {
  const held = (of: Fm8FmGraph, { loopHolds, plays }: Fm8Fit): number => (loopHolds >= 0 ? of.operators[plays[loopHolds]!]! : -1);
  const [was, is] = [held(part.graph, part.fit), held(graph, fit)];
  if (was === is || (was >= 0 && !graph.operators.includes(was) && is < 0)) return fit;
  if (was >= 0 && graph.operators.includes(was)) return null;
  return { ...fit, loopHolds: -1, feedbackOnWaveform: [...fit.feedbackOnWaveform, fit.loopHolds] };
}

/**
 * The loop goes with a form on the operator's own frequency, and a 2nd Formant that sounds is on twice that: its
 * feedback is on the form.
 */
function formantsOffLoop(part: Fm8PartFit, waveformOf: (operator: number) => number): Fm8PartFit {
  const { graph, fit } = part;
  const { loop, carriers } = fs1r()[fit.algorithm - 1]!;
  if (fit.loopHolds < 0 || !loop || loop[0] !== loop[1] || !carriers.includes(loop[0]) || waveformOf(graph.operators[fit.plays[loop[0]]!]!) !== SECOND_FORMANT) return part;
  return { ...part, fit: { ...fit, loopHolds: -1, feedbackOnWaveform: [...fit.feedbackOnWaveform, loop[0]] } };
}

/** What a free carrier may play its waveform on: `[0]` the one form it has otherwise, the others `FM8_PAIR_FORMS`' and `FM8_STACK_FORMS`'. */
interface StackWays {
  ratio: number;
  forms: readonly (readonly Fm8FormChoice[])[];
}
/** Links that add less than this, in dB, are given up for a Unison's voices to stand apart. */
const UNISON_WORTH_DB = -20;
/** Partials are one where they lie this near, as a share of their frequency. */
const SAME_PARTIAL = 0.01;
/** Partials this far under the strongest do not count, and none counts for lower. */
const PARTIALS_DB = 40;

/** The powers of some operators' partials together, by frequency over the note's; each with the gain it goes to Out at. */
function partialsOf(sounds: readonly { ratio: number; gain: number; forms: readonly Fm8FormChoice[] }[]): Map<number, number> {
  const powers = new Map<number, number>();
  const step = Math.log1p(SAME_PARTIAL);
  for (const { ratio, gain, forms } of sounds) {
    for (const { form, skirt, resonance, multiple = 1, gainDb } of forms) {
      formHarmonics(form, skirt, resonance).forEach((amplitude, h) => {
        const at = Math.round(Math.log(ratio * multiple * (h + 1)) / step);
        powers.set(at, (powers.get(at) ?? 0) + (amplitude * gain * 10 ** (gainDb / 20)) ** 2);
      });
    }
  }
  return powers;
}

/** The rms difference in dB of two sets of partials, over those either has within reach of the strongest. */
function partialsApartDb(wanted: ReadonlyMap<number, number>, got: ReadonlyMap<number, number>): number {
  const level = (powers: ReadonlyMap<number, number>, at: number): number => 10 * Math.log10(Math.max(powers.get(at) ?? 0, 1e-24));
  const floor = 10 * Math.log10(Math.max(...wanted.values())) - PARTIALS_DB;
  const [sum, count] = [...new Set([...wanted.keys(), ...got.keys()])].reduce(
    ([all, n], at) => {
      const [a, b] = [Math.max(level(wanted, at), floor), Math.max(level(got, at), floor)];
      return a === floor && b === floor ? [all, n] : [all + (a - b) ** 2, n + 1];
    },
    [0, 0],
  );
  return Math.sqrt(sum / Math.max(1, count));
}

/**
 * A part with the waveforms of its free operators, which nothing bends and which bend nothing, on two to four operators
 * each, as far as the part has room. Which of them get the room goes by the sound of them all: Chord Violins' lowest
 * operator has a fundamental no other partial covers. The aim is each on its nearest forms.
 */
function stacked(part: Fm8PartFit, waysOf: (p: number) => StackWays | null): PiecedPart {
  const { graph } = part;
  const none: PiecedPart = { fit: part, pieces: graph.operators.map(() => null), alone: [] };
  const loudest = Math.max(...graph.out);
  const free = graph.operators.flatMap((_, p) => {
    const linked = graph.operators.some((__, q) => q !== p && (graph.links[p]![q]! || graph.links[q]![p]!));
    const ways = linked || !graph.carrier[p]! || db(fm8Gain(graph.out[p]!) / fm8Gain(loudest)) < STACK_FROM_DB ? null : waysOf(p);
    return ways ? [{ p, ...ways, gain: fm8Gain(graph.out[p]!) }] : [];
  });
  const room = 8 - graph.operators.length;
  if (room <= 0 || !free.some(({ forms }) => forms.length > 1)) return none;
  const wanted = partialsOf(free.map(({ ratio, gain, forms }) => ({ ratio, gain, forms: [...forms].sort((a, b) => a[0]!.errorDb - b[0]!.errorDb)[0]! })));
  let best = { cost: partialsApartDb(wanted, partialsOf(free.map(({ ratio, gain, forms }) => ({ ratio, gain, forms: forms[0]! })))) - STACKED_NEARER_DB, chosen: free.map(() => 0) };
  const choose = (chosen: number[], left: number): void => {
    if (chosen.length < free.length) {
      free[chosen.length]!.forms.forEach((forms, way) => {
        if (forms.length - 1 <= left) choose([...chosen, way], left - (forms.length - 1));
      });
      return;
    }
    const cost = partialsApartDb(wanted, partialsOf(free.map(({ ratio, gain, forms }, i) => ({ ratio, gain, forms: forms[chosen[i]!]! }))));
    if (cost < best.cost - 1e-9) best = { cost, chosen };
  };
  choose([], room);

  // The pieces neither bend each other nor feed themselves: the forms have the operator's feedback.
  const extra = free.flatMap(({ p, forms }, i) => Array.from({ length: forms[best.chosen[i]!]!.length - 1 }, (_, k) => ({ p, piece: k + 1, of: forms[best.chosen[i]!]!.length, form: forms[best.chosen[i]!]![k + 1]! })));
  if (extra.length === 0) return none;
  const size = graph.operators.length + extra.length;
  const more = <T>(row: readonly T[]): T[] => [...row, ...extra.map(({ p }) => row[p]!)];
  const grid = <T>(rows: readonly (readonly T[])[], empty: T): T[][] => [...rows.map((row) => [...row, ...extra.map(() => empty)]), ...extra.map(() => new Array<T>(size).fill(empty))];
  const wider: Fm8FmGraph = {
    operators: more(graph.operators),
    carrier: more(graph.carrier),
    links: grid(graph.links, false),
    amounts: grid(graph.amounts, 0),
    out: more(graph.out),
    outThroughZ: more(graph.outThroughZ),
    toX: more(graph.toX),
    toZ: more(graph.toZ),
    hertz: more(graph.hertz),
    lasting: more(graph.lasting),
  };
  const fit = fm8FitAlgorithm(wider, fs1r(), { copies: true, feedbackOnWaveform: part.fit.feedbackOnWaveform.length > 0, sameLevelDb: SAME_LEVEL_DB });
  if (!fit) return none;
  const onForms = asBefore(part, wider, fit);
  if (!onForms) return none;
  const first = graph.operators.map((_, p) => {
    const at = free.findIndex((one) => one.p === p);
    const forms = at < 0 ? [] : free[at]!.forms[best.chosen[at]!]!;
    return forms.length < 2 ? null : { piece: 0, of: forms.length, form: forms[0]! };
  });
  return { fit: { sounding: part.sounding, graph: wider, fit: onForms }, pieces: [...first, ...extra.map(({ piece, of, form }) => ({ piece, of, form }))], alone: [] };
}

/**
 * One part in two, by where its operators stand, where nothing bends anything and it has too little room to have every
 * waveform on two operators; null where it has the room or its operators belong together.
 */
function halved(part: Fm8PartFit, waved: (operator: number) => boolean, place: (operator: number, way: "beside Z") => number): Fm8PartFit[] | null {
  const { graph } = part;
  const linked = graph.links.some((row, p) => row.some((on, q) => on && p !== q));
  if (linked || graph.operators.length < 2 || graph.operators.length + graph.operators.filter(waved).length <= 8) return null;
  const across = [...graph.operators].sort((a, b) => place(a, "beside Z") - place(b, "beside Z") || a - b);
  const half = Math.ceil(across.length / 2);
  const parts = [across.slice(0, half), across.slice(half)].map((operators) => {
    const side = fm8GraphOf(graph, operators);
    const fit = fm8FitAlgorithm(side, fs1r(), { copies: true, feedbackOnWaveform: part.fit.feedbackOnWaveform.length > 0, sameLevelDb: SAME_LEVEL_DB });
    const onForms = fit && asBefore(part, side, fit);
    return onForms && { sounding: part.sounding, graph: side, fit: onForms };
  });
  return parts.every((side) => side !== null) ? (parts as Fm8PartFit[]) : null;
}

/** The parts, and which of them have Z's filter. */
interface Ways {
  structure: Structure;
  filtered: boolean[];
  notes: Fm8ConversionNote[];
}

/** A repeated stretch is worth the formant sequence from so many dB of movement, a modulator's by this much of a carrier's. */
const SEQUENCE_FROM_DB = 2;
/** A rest that is deeper than this is a rest. */
const SEQUENCE_MOST_DB = 20;
/** A modulator that moves is so much of a carrier that does, from an index of so many radians. */
const MODULATOR_MOVES = 0.8;
const FULL_INDEX = 2;
const MODULATOR_IN_SEQUENCE = 0.4;
/** A link left out to have what repeats in one part costs this much of each dB it is over the level nobody misses it at. */
const LINK_IN_SEQUENCE = 0.7;
const SEQUENCE_UNHEARD_DB = -36;
/** A Unison gives way to a rhythm of so many dB on what reaches Out: its copies would each want the one sequence. */
const UNISON_GIVES_WAY_DB = 8;
/** dB rms from which it is said that the sequence's one sensitivity is not the operators' own. */
const SEQUENCE_VELOCITY_NEAR_DB = 2;

/** The words of a fixed frequency of Coarse and Fine 0, and of a ratio of one over the note's (`setupOps`). */
const FIXED_WORD_ZERO = 0x28ed;
const RATIO_WORD_ONE = 0x1243;

/** How far EG Bias may have a carrier's level up at rest, in dB: what it takes is taken from the whole sound. */
const CARRIER_ROOM_DB = 3;

/** A controller that opens an operator by less than this gain gives it no other place. */
const OPENED_FROM = 1.12;

/** Whether a structure leaves out no more than another and is no further from FM8's. */
function noWorse(one: Structure, other: Structure): boolean {
  return RUNGS.indexOf(one.rung) <= RUNGS.indexOf(other.rung) && leavesOut(one.dropped, other.dropped) <= 0;
}

/** An operator that a controller opens by this gain or more is shut at rest, wherever the sound at rest has it. */
const SHUT_FROM = 100;

/** How much more the links left out count that are heard at rest than those that a controller brings. */
const REST_COUNTS = 2;

/**
 * Whether a structure with a place for what the controllers open leaves out less, at rest and with them open together,
 * than the one of the sound at rest, which leaves out all of what they open.
 */
function opensWorth(open: Structure, openGraph: Fm8FmGraph, rest: Structure, restGraph: Fm8FmGraph, openGains: readonly number[]): boolean {
  const over = (level: number): number => Math.max(0, level - UNHEARD_DROP_DB);
  const opened = (link: Fm8DroppedLink): number => db(openGains[link.from]!);
  const loudest = Math.max(...openGraph.out.map(fm8Gain));
  // One that is shut at rest has a place there at the level it is shut at, which leaves it no room to open.
  const shut = (operator: number): boolean => openGains[operator]! >= SHUT_FROM;
  const missing = openGraph.operators.flatMap((operator, i) => {
    if (restGraph.operators.includes(operator) && !shut(operator)) return [];
    const links = openGraph.amounts[i]!.flatMap((amount, to) => (to !== i && amount > 0 ? [db(fm8Index(amount) / 2)] : []));
    return [...links, ...(openGraph.out[i]! > 0 ? [db(fm8Gain(openGraph.out[i]!) / loudest)] : [])];
  });
  const sum = (levels: readonly number[]): number => levels.reduce((total, level) => total + over(level), 0);
  const [withPlace, without] = [
    REST_COUNTS * sum(open.dropped.filter((link) => !shut(link.to)).map((link) => link.db - opened(link))) + sum(open.dropped.map((link) => link.db)),
    REST_COUNTS * sum(rest.dropped.map((link) => link.db)) + sum(rest.dropped.filter((link) => !shut(link.from)).map((link) => link.db + opened(link))) + sum(missing),
  ];
  return withPlace < without;
}

/** Where a structure has the operators. */
const placesOf = ({ structure }: Ways, graph: Fm8FmGraph): unknown => structure.parts.map(({ fit }) => [fit.algorithm, fit.plays.map((at) => graph.operators[at] ?? null)]);

const RUNGS: Structure["rung"][] = ["as it is", "feedback on a form", "links left out"];

/**
 * The structure with Z's filter in it (4.5, decision 17): an FS1R voice has one filter after all of
 * its operators, so the operators that go to Out through Z and those that go beside it are on different parts,
 * and one that goes both ways is on both, with what it sends each way.
 */
function waysOf(graph: Fm8FmGraph, hasFilter: boolean, maxParts: number): Ways | null {
  const whole = (filtered: boolean, notes: Fm8ConversionNote[] = []): Ways | null => {
    const structure = structureOf(graph, maxParts);
    return structure && { structure, filtered: structure.parts.map(() => filtered), notes };
  };
  const carriers = graph.carrier.flatMap((is, i) => (is ? [i] : []));
  const share = graph.outThroughZ;
  const percent = (value: number): string => `${(100 * value).toFixed(0)}%`;
  if (!hasFilter || carriers.every((i) => share[i]! <= ONE_WAY_SHARE)) {
    const most = hasFilter ? Math.max(0, ...carriers.map((i) => share[i]!)) : 0;
    return whole(false, most > 0.01 ? [{ item: "filter", outcome: "approximated", weight: "minor", text: `up to ${percent(most)} of an operator's level goes to Out through Z; it is taken as going straight` }] : []);
  }
  if (carriers.every((i) => share[i]! >= 1 - ONE_WAY_SHARE)) {
    const least = Math.min(...carriers.map((i) => share[i]!));
    return whole(true, least < 0.99 ? [{ item: "filter", outcome: "approximated", weight: "minor", text: `up to ${percent(1 - least)} of an operator's level goes to Out beside Z; it is taken as passing Z` }] : []);
  }

  const gain = (amount: number): number => (amount / 100) ** 2;
  /** A small share of a loud operator may be the most there is on its way: E-Bassdrum's B has 8% through Z, 19 dB over the others there. */
  const powerOn = (i: number, throughZ: boolean): number => gain(graph.out[i]!) * (throughZ ? share[i]! : 1 - share[i]!);
  const leads = (i: number, throughZ: boolean): boolean => powerOn(i, throughZ) >= LEADS_FROM * Math.max(...carriers.map((other) => powerOn(other, throughZ)));
  const outOf = (throughZ: boolean): number[] =>
    graph.out.map((amount, i) => {
      if (!graph.carrier[i]) return 0;
      const q = share[i]!;
      if (leads(i, throughZ)) return 100 * Math.sqrt(gain(amount) * (throughZ ? q : 1 - q));
      if (q >= 1 - ONE_WAY_SHARE) return throughZ ? amount : 0;
      if (q <= ONE_WAY_SHARE) return throughZ ? 0 : amount;
      return 100 * Math.sqrt(gain(amount) * (throughZ ? q : 1 - q));
    });
  const wayGraph = (out: number[]): Fm8FmGraph =>
    fm8GraphOf(
      { ...graph, out, carrier: out.map((amount) => amount > 0) },
      out.flatMap((amount, i) => (amount > 0 ? [i] : [])),
    );
  const through = wayGraph(outOf(true));
  const beside = wayGraph(outOf(false));
  const all = (a: Structure, b: Structure): Fm8DroppedLink[] => [...a.dropped, ...b.dropped].sort((one, other) => other.db - one.db);
  let best: { through: Structure; beside: Structure; dropped: Fm8DroppedLink[]; parts: number } | null = null;
  const consider = (a: Structure | null, b: Structure | null): void => {
    if (!a || !b) return;
    const dropped = all(a, b);
    const parts = a.parts.length + b.parts.length;
    const less = best === null ? -1 : leavesOut(dropped, best.dropped);
    if (best === null || less < 0 || (less === 0 && parts < best.parts)) best = { through: a, beside: b, dropped, parts };
  };
  if (maxParts > 1) {
    // What passes Z first, in as few parts as it takes, and the rest in what is left; other splits only where that leaves links out.
    const first = structureOf(through, maxParts - 1);
    if (first) consider(first, structureOf(beside, maxParts - first.parts.length));
    const found = best as { dropped: Fm8DroppedLink[] } | null;
    if (found === null || found.dropped.length > 0) for (let n = 1; n < maxParts; n++) consider(structureOf(through, n), structureOf(beside, maxParts - n));
  }
  const split = best as { through: Structure; beside: Structure; dropped: Fm8DroppedLink[] } | null;
  if (split) {
    return {
      structure: {
        parts: [...split.through.parts, ...split.beside.parts],
        dropped: split.dropped,
        rung: RUNGS[Math.max(RUNGS.indexOf(split.through.rung), RUNGS.indexOf(split.beside.rung))]!,
        once: [...new Set([...(split.through.once ?? []), ...(split.beside.once ?? [])])],
      },
      filtered: [...split.through.parts.map(() => true), ...split.beside.parts.map(() => false)],
      notes: [],
    };
  }
  // No parts for both ways: the way more of the level goes.
  const passing = carriers.reduce((sum, i) => sum + gain(graph.out[i]!) * share[i]!, 0);
  const going = carriers.reduce((sum, i) => sum + gain(graph.out[i]!) * (1 - share[i]!), 0);
  return whole(passing >= going, [
    {
      item: "filter",
      outcome: "approximated",
      weight: "major",
      text: passing >= going ? "operators go to Out beside Z and no part is left for them: they pass the filter with the rest" : "operators pass Z and no part is left for them: the filter is left out",
    },
  ]);
}

/** How far under a part's loudest its sound is followed, in dB. */
const AUDIBLE_DB = 40;

/** How much of a part is heard while the pitch envelope runs: 1 at its loudest, 0 from `AUDIBLE_DB` under it. */
function audibleOf(preset: Fm8Preset, graph: Fm8FmGraph, course: Fm8PitchCourse, held: boolean): Fm8Audible {
  const last = course.seconds[course.seconds.length - 1]!;
  const step = 0.004;
  const steps = Math.ceil(last / step) + 1;
  const power = new Float64Array(steps);
  graph.operators.forEach((operator, i) => {
    const out = graph.out[i]!;
    if (!(out > 0)) return;
    const { envelope, parameters } = preset.operators[FM8_OPERATORS[operator]!];
    const shape = fm8EnvelopeShape(envelope, parameters);
    const levels = held ? null : fm8EnvelopeLevels(shape, { stepSeconds: step, steps, keyOffSeconds: course.keyOffSeconds });
    for (let at = 0; at < steps; at++) power[at]! += (fm8Gain(out) * (levels ? levels[at]! : at * step < course.keyOffSeconds ? 1 : 0)) ** 2;
  });
  const loudest = Math.max(...power);
  if (!(loudest > 0)) return () => 1;
  return (seconds) => clamp(1 + (10 * Math.log10(Math.max(power[clamp(Math.round(seconds / step) - 1, 0, steps - 1)]!, 1e-12) / loudest)) / AUDIBLE_DB, 0, 1);
}

/** Z as the FS1R's filter, and what a pass through Z keeps. */
interface FilterPlan {
  fit: Fm8FilterFit;
  /** Where Z's corner goes over the note and the velocities, in semitones over the setting's, and what each place counts. */
  corners: { semitones: number; weight: number }[];
  /** What the LFOs and the controllers leave on the corner, which the sound that a plan is held to has as well. */
  cornerSemitones: number;
  /** The same at a second of a note, where LFOs that turn slower than a note is long have it on its way. */
  cornerSemitonesAt: (second: number) => number;
  /** The Cutoff, the envelope and its depth by velocity. */
  motion: Fm8FilterMotion;
  /** Z's gain in dB at some frequencies, at an instant of a held note and a velocity. */
  gainAt: (hz: ArrayLike<number>, second: number, velocity: number) => Float64Array;
  /** The amplitude of what Z sends on there, over the most of the note at that velocity. */
  heardAt: (second: number, velocity: number) => number;
  /** How far a filter is off Z by what is heard behind the two, in dB; null where no envelope moves it. */
  heardOff: ((filter: Fm8FilterBytes) => number) | null;
  /** The search over the whole sound goes by `heardOff`. */
  byEar: boolean;
  /** How far the filter is off Z's over a held note, in dB rms, each instant and partial by the power Z or the filter passes there. */
  heardDb: number;
  through: Fm8ThroughZ;
  /** What it leaves of each operator on its way into another with the corner so many semitones from where it is. */
  intoAt: (semitones: number) => readonly number[];
  /**
   * What is left of the power in each band of `NOISE_BAND_EDGES` at note 60: by Z of what goes into it, and by the
   * FS1R filter of an operator at the level a part through Z is written at.
   */
  heard: NoiseHeardThrough;
  /** The FS1R's Key Scaling Depth less 64. */
  keyDepth: number;
  /** The note middle C sounds, which the Cutoff is for. */
  keyPoint: number;
  /** Octaves Z's corner goes by an octave of the key, about middle C. */
  keySlope: number;
  /** Two key follows over two zones of the keys. */
  zones: () => Fm8FilterKeyZones;
  /** LFO2, where one of FM8's LFOs is on Z or a controller puts it there, with its depth on the cutoff. */
  lfo2: { wave: number; speed: number; phase: number; keySync: boolean; depth: number } | null;
  /** What the controllers do to the corner. */
  wishes: Fm8ControlWish[];
  notes: Fm8ConversionNote[];
}

/** Z's two filters each as an FS1R filter of its own, for parts that share a sound between them. */
interface FilterPair {
  /** Each with the gain of its parts over those behind the one filter that stands for both. */
  filters: [{ filter: FilterPlan; gain: number }, { filter: FilterPlan; gain: number }];
}

/**
 * Two filters are worth two parts where one is this far off Z at least, in dB, and two are this much nearer, in dB and as
 * a share, and like Z at all: the parts are the overtones' and the soft notes' otherwise.
 */
const FILTERS_ONE_OFF_DB = 3;
const FILTERS_NEARER_DB = 0.4;
const FILTERS_NEARER_SHARE = 0.9;
const FILTERS_LIKE_DB = 6;
/** A set for some of the velocities has parts of its own as it is, and two filters where they are nearer by this much. */
const FILTERS_SET_NEARER_DB = 0.3;
const FILTERS_SET_NEARER_SHARE = 0.92;
/** The Mix between which both filters are heard. */
const FILTERS_MIX: [number, number] = [8, 92];
const FILTERS_VELOCITIES = [100, 48, 120];

/** Z's two filters as two of the FS1R's, or null where one stands for both as well. */
function filterPairOf(preset: Fm8Preset, single: FilterPlan, held: boolean, controllers: Fm8Controllers, pitch: number, zone: VelocityZone | null): FilterPair | null {
  const { filterRoutingMix: mix } = fm8GlobalsAt(preset);
  if (mix < FILTERS_MIX[0] || mix > FILTERS_MIX[1]) return null;
  const { filters: fitted, rmsDb } = fitTwoFilters(filterSettingOf(preset), single.corners);
  const [first, second] = fitted.map((pair) => filterPlanOf(preset, held, controllers, pitch, zone, { type: pair.type, resonance: pair.resonance, gainDb: pair.gainDb, pair, pairDb: rmsDb }));
  if (!first || !second) return null;
  const filters: FilterPair["filters"] = [
    { filter: first, gain: 10 ** ((first.fit.gainDb - single.fit.gainDb) / 20) },
    { filter: second, gain: 10 ** ((second.fit.gainDb - single.fit.gainDb) / 20) },
  ];
  const instants = held ? [0.3] : REFIT_FILTER_SECONDS;
  const velocities = zone ? [zone.middle, ...zone.ends] : FILTERS_VELOCITIES;
  const wanted = velocities.flatMap((velocity) => instants.map((at) => single.gainAt(REFIT_FILTER_HERTZ, at, velocity)));
  const offOf = (of: readonly { filter: FilterPlan; gain: number }[]): { curves: number; all: number } => {
    const ours = velocities.flatMap((velocity) => instants.map((at) => pairPower(of, REFIT_FILTER_HERTZ, at, velocity, 0).map((power) => 10 * Math.log10(power + 1e-12))));
    const curves = filterCurvesOff(wanted, ours);
    return { curves, all: curves + peaksOff(wanted, ours, wanted.map(() => 1)) };
  };
  const [one, two] = [offOf([{ filter: single, gain: 1 }]), offOf(filters)];
  // A peak in its place is not worth a response that is further off everywhere else.
  if (two.curves > one.curves) return null;
  if (zone) return two.all < one.all - FILTERS_SET_NEARER_DB && two.all < one.all * FILTERS_SET_NEARER_SHARE ? { filters } : null;
  return one.all > FILTERS_ONE_OFF_DB && two.curves < FILTERS_LIKE_DB && two.all < Math.min(one.all - FILTERS_NEARER_DB, one.all * FILTERS_NEARER_SHARE) ? { filters } : null;
}

/** What some filters, each with a gain, leave of the power together at an instant, a velocity and a key off note 60. */
function pairPower(of: readonly { filter: FilterPlan; gain: number }[], hz: ArrayLike<number>, second: number, velocity: number, keys: number): Float64Array {
  const sum = new Float64Array(hz.length);
  for (const { filter: { fit, motion, keyDepth }, gain } of of) {
    const moved = motion.egDepth === 0 ? 0 : EG_SEMITONES * fs1rFilterEgDepth(motion.egDepth, motion.egDepthVelSens, velocity) * filterEgAt(motion, Float64Array.of(second), 60)[0]!;
    const left = filterResponse(cutoffPlace(motion.cutoff + fs1rFilterKeyCutoff(keyDepth, keys), moved), fit.resonance, fit.type, hz);
    for (let i = 0; i < sum.length; i++) sum[i] = sum[i]! + (gain * left[i]!) ** 2;
  }
  return sum;
}

/**
 * Z's filters as the FS1R filter nearest their response where the key scaling and the envelope hold the corner
 * at note 60 and the velocity FM8 plays as set, with the filter envelope and its depth by velocity nearest the
 * course Z's envelope and velocity sensitivity move the corner over. An LFO on Z is LFO2. Null where the filter is
 * bypassed.
 * @param controllers where the controllers stand
 * @param pitch the note FM8 plays middle C at
 */
/**
 * A filter fitted over the whole way of Z's corner is taken over the one nearest it at an instant where it is nearer by
 * this many dB and like Z at all, or nearer by far: where neither is like Z, NI's clips are as often further off for it.
 */
const OVER_NEARER_DB = 0.3;
const OVER_LIKE_DB = 5;
const OVER_FAR_NEARER_DB = 3.5;

/** The longest stretch of Z's envelope, in seconds, that is heard to repeat, and the least it swings the corner, in semitones either way. */
const CORNER_LOOP_LONGEST = 4;
const CORNER_LOOP_SWING = 3;
/** The corner is not followed further down than this, in hertz. */
const CORNER_LOOP_LOWEST = 60;
const CORNER_LOOP_STEPS = 128;
/** Seconds of a slow LFO's way that are kept where every envelope stands. */
const HELD_DRIFT_SECONDS = 2.5;

interface CornerLoop {
  hz: number;
  wave: ReturnType<typeof fitStretch>;
  depth: number;
  /** Semitones either way. */
  swing: number;
  share: number;
  middle: number;
  /** What LFO2 adds, in semitones, so many seconds from the key on. */
  at: (second: number) => number;
}

/** The stretch that Z's envelope repeats while the key is down as a wave of LFO2's on the filter, or null where it repeats none that is heard. */
function cornerLoop(shape: Fm8EnvelopeShape, lifted: (level: number) => number, cornerHz: number): CornerLoop | null {
  if (fm8LoopIsFlat(shape)) return null;
  const period = fm8LoopSeconds(shape);
  if (!(period > 0) || period > CORNER_LOOP_LONGEST) return null;
  // LFO2 starts with the key: the turn is read from a whole number of turns after it, once the stretch goes round.
  const from = period * Math.ceil(fm8SecondsToSustain(shape) / period);
  const step = period / CORNER_LOOP_STEPS;
  const levels = fm8EnvelopeLevels(shape, { stepSeconds: step, steps: Math.round((from + period) / step) + 1 });
  const lowest = 12 * Math.log2(CORNER_LOOP_LOWEST / cornerHz);
  const turn = Float64Array.from({ length: CORNER_LOOP_STEPS }, (_, i) => Math.max(lowest, lifted(levels[Math.round(from / step) + i]!)));
  const middle = turn.reduce((sum, one) => sum + one, 0) / turn.length;
  const wave = fitStretch(turn, 2);
  const depth = lfo2DepthFor(Math.abs(wave.gain));
  const swing = lfo2CutoffBytes(depth);
  if (swing < CORNER_LOOP_SWING) return null;
  const hz = wave.times / period;
  const start = lfo2StartPhase(wave.phase);
  return { hz, wave, depth, swing, share: wave.share, middle, at: (second) => swing * lfo2Value(wave.wave, (((second * hz + start) % 1) + 1) % 1) };
}

/** What a filter is given by where it is not the one nearest Z at an instant. */
type FilterGiven = Pick<Fm8FilterFit, "type" | "resonance" | "gainDb"> & { pair?: PairedFilter; pairDb?: number };

function filterSettingOf(preset: Fm8Preset): Fm8FilterSetting {
  const at = fm8GlobalsAt(preset);
  return {
    cutoff: at.filterCutoff,
    spread: at.filterCutoffSpread,
    resonance1: at.filter1Resonance,
    resonance2: at.filter2Resonance,
    mode1: at.filter1Mode,
    mode2: at.filter2Mode,
    routing: at.filterRoutingSerialParallel,
    mix: at.filterRoutingMix,
  };
}

/** The corner's places over a held note and the velocities, some of them for all, by what is heard there. */
function cornersOf(course: Fm8CornerCourse, semitones: number, stays: number): FilterPlan["corners"] {
  const all = course.semitones.slice(0, stays + 1).flatMap((added, j) =>
    course.velocitySemitones.map((velocity, k) => ({
      semitones: semitones + (course.semitonesBy?.[j]![k] ?? added) + velocity,
      weight: (course.weights[j]! + (j === stays ? course.staysWeight : 0)) * course.velocityWeights[k]! * (course.heard?.[j]![k]! ?? 1),
    })),
  ).sort((a, b) => a.semitones - b.semitones);
  const whole = all.reduce((sum, { weight }) => sum + weight, 0);
  const places: FilterPlan["corners"] = [];
  let [sum, lean, passed] = [0, 0, 0];
  for (const { semitones: at, weight } of all) {
    sum += weight;
    lean += weight * at;
    passed += weight;
    if (passed < ((places.length + 1) * whole) / CORNERS_LOOKED_AT - 1e-9) continue;
    places.push({ semitones: Math.round(lean / sum), weight: sum });
    [sum, lean] = [0, 0];
  }
  return places;
}
const CORNERS_LOOKED_AT = 6;

/** How long a note is followed for what is heard of it through Z, and the stretch about an instant that is read, in seconds. */
const HEARD_SECONDS = 3.5;
const HEARD_ABOUT = 0.02;
const heardNotes = new WeakMap<Fm8Preset, Map<number, Float64Array>>();

/** The amplitude of what Z sends to Out at a second of a note at a velocity, over the most it has in that note; of the whole sound where Z sends it nothing. */
function heardThroughZ(preset: Fm8Preset, pitch: number, keyOffSeconds: number, cornerSemitones: number): (second: number, velocity: number) => number {
  const toOut = preset.corners.some((corner) => corner.matrix[Z]![OUT]! > 0);
  const alone = toOut ? { ...preset, corners: preset.corners.map((corner) => ({ ...corner, matrix: corner.matrix.map((row, from) => (from === Z ? row : row.map((amount, to) => (to === OUT ? 0 : amount)))) })) as unknown as Fm8Preset["corners"] } : preset;
  let notes = heardNotes.get(preset);
  if (!notes) heardNotes.set(preset, (notes = new Map()));
  return (second, velocity) => {
    let levels = notes.get(velocity);
    if (!levels) {
      const { out } = fm8Sound(alone, { pitch, velocity, seconds: Math.min(HEARD_SECONDS, keyOffSeconds + 0.5), keyOffSeconds, loopsStillUnder: RHYTHM_SECONDS, cornerSemitones, noise: "everywhere" });
      const each = Math.round(HEARD_ABOUT * FM8_SOUND_RATE);
      levels = Float64Array.from({ length: Math.floor(out.length / each) }, (_, at) => Math.sqrt(out.subarray(at * each, (at + 1) * each).reduce((sum, one) => sum + one * one, 0)));
      const most = Math.max(...levels);
      levels = levels.map((level) => (most > 0 ? level / most : 1));
      notes.set(velocity, levels);
    }
    return levels[Math.min(levels.length - 1, Math.floor(second / HEARD_ABOUT))]!;
  };
}

const BEFORE_FRAME = 2048;
/** What a power at a frequency counts for the ear, by the A curve of IEC 61672, 1 at 1 kHz. */
const earWeight = (hz: number): number => {
  const f = hz * hz;
  return (1.2589 * (12194 ** 2 * f * f) / ((f + 20.6 ** 2) * Math.sqrt((f + 107.7 ** 2) * (f + 737.9 ** 2)) * (f + 12194 ** 2))) ** 2;
};
/** What goes into Z at some instants of a note at some velocities, and how long each instant stands for. */
function beforeZ(preset: Fm8Preset, pitch: number, keyOffSeconds: number, seconds: readonly number[], velocities: readonly number[]): NonNullable<Fm8CornerCourse["before"]> {
  const alone = {
    ...preset,
    globals: { ...preset.globals, filterBypass: 1 },
    corners: preset.corners.map((corner) => ({ ...corner, matrix: corner.matrix.map((row, from) => row.map((amount, to) => (to === OUT ? (from === Z ? 100 : 0) : amount))) })),
  } as unknown as Fm8Preset;
  const heard = Math.min(HEARD_SECONDS, keyOffSeconds + 0.5);
  const spectra = velocities.map((velocity) => {
    const { out } = fm8Sound(alone, { pitch, velocity, seconds: heard + BEFORE_FRAME / FM8_SOUND_RATE, keyOffSeconds, loopsStillUnder: RHYTHM_SECONDS, noise: "everywhere" });
    return seconds.map((second) => {
      const from = Math.round(Math.max(0, Math.min(second, heard) - BEFORE_FRAME / 2 / FM8_SOUND_RATE) * FM8_SOUND_RATE);
      return second > heard ? new Float64Array(FILTER_COURSE_HERTZ.length).fill(-200) : sixthsOf(out.subarray(from, from + BEFORE_FRAME));
    });
  });
  const ends = [...seconds.slice(1), seconds.at(-1)! + 0.2];
  return {
    sound: seconds.map((_, j) => spectra.map((rows) => rows[j]!)),
    lasting: seconds.map((second, j) => Math.max(0, Math.min(heard, (second + ends[j]!) / 2) - (j === 0 ? 0 : (seconds[j - 1]! + second) / 2))),
  };
}

/** A stretch of sound in dB of power by the sixth of an octave about each of the course's frequencies. */
function sixthsOf(sound: Float64Array): Float64Array {
  const bins = spectra(sound, BEFORE_FRAME, BEFORE_FRAME)[0]!;
  const each = FM8_SOUND_RATE / BEFORE_FRAME;
  return Float64Array.from(FILTER_COURSE_HERTZ, (hz) => {
    const [low, high] = [(hz * 2 ** (-1 / 12)) / each, (hz * 2 ** (1 / 12)) / each];
    let power = 0;
    // A partial between the bins of a narrow band is shared by the bands about it.
    for (let bin = Math.max(1, Math.floor(low)); bin <= Math.min(bins.length - 1, Math.ceil(high)); bin++) power += bins[bin]! ** 2 * Math.max(0, Math.min(high, bin + 0.5) - Math.max(low, bin - 0.5));
    return 10 * Math.log10(power + 1e-20);
  });
}

function filterPlanOf(preset: Fm8Preset, held: boolean, controllers: Fm8Controllers, pitch: number, zone: VelocityZone | null, fittedAt?: number | FilterGiven): FilterPlan | null {
  if (preset.globals.filterBypass !== 0) return null;
  const at = fm8GlobalsAt(preset);
  const setting = filterSettingOf(preset);
  const z = preset.operators.Z;
  const notes: Fm8ConversionNote[] = [];

  // The envelope: the corner over a held key and its release, and where it stays before the key off.
  const amount = at.filterEnvelopeAmount;
  const lifted = (level: number): number => 12 * Math.log2(Math.max(1e-3, 1 + level * (2 ** (amount / 12) - 1)));
  let seconds = [0.5];
  let counts = [1];
  let keyOffSeconds = Infinity;
  let levels = [1];
  let stays = 0;
  let releases: { keyOffSeconds: number; seconds: number[]; levels: number[] }[] = [];
  if (!held) {
    const shape = fm8EnvelopeShape(z.envelope, z.parameters, { turnedOver: at.filterEnvelopeAmount < 0 });
    keyOffSeconds = clamp(fm8SecondsToSettle(shape) + COURSE_PAST_SUSTAIN, COURSE_HELD_LEAST, COURSE_HELD_MOST);
    const steps = Math.ceil((keyOffSeconds + COURSE_RELEASE_SECONDS[COURSE_RELEASE_SECONDS.length - 1]!) / COURSE_STEP_SECONDS) + 1;
    const sampled = fm8EnvelopeLevels(shape, { stepSeconds: COURSE_STEP_SECONDS, steps, keyOffSeconds });
    const before = keyOffSeconds - 2 * COURSE_STEP_SECONDS;
    const down = COURSE_SECONDS.filter((second) => second < before - 0.01);
    seconds = [...down, before, ...COURSE_RELEASE_SECONDS.map((second) => keyOffSeconds + second)];
    counts = [...down.map(() => 1), 1, ...COURSE_RELEASE_SECONDS.map(() => COURSE_RELEASE_WEIGHT)];
    stays = down.length;
    levels = seconds.map((second) => sampled[clamp(Math.round(second / COURSE_STEP_SECONDS) - 1, 0, sampled.length - 1)]!);
    releases = [...COURSE_KEY_OFFS.filter((off) => off < keyOffSeconds), keyOffSeconds].map((off) => {
      const after = COURSE_RELEASE_SECONDS.map((second) => off + second);
      const walked = fm8EnvelopeLevels(shape, { stepSeconds: COURSE_STEP_SECONDS, steps: Math.ceil(after[after.length - 1]! / COURSE_STEP_SECONDS) + 1, keyOffSeconds: off });
      return { keyOffSeconds: off, seconds: after, levels: after.map((second) => walked[Math.round(second / COURSE_STEP_SECONDS) - 1]!) };
    });
  }
  if (held && cornerLfoOf(preset, controllers, pitch, fm8CutoffHz(setting.cutoff), fm8ControllerSemitones(z.parameters, controllers), []).drift) {
    // The envelopes stand, and an LFO that turns slower than a note is long still goes its way.
    seconds = COURSE_SECONDS.filter((second) => second < HELD_DRIFT_SECONDS);
    counts = seconds.map(() => 1);
    levels = counts.slice();
    stays = seconds.length - 1;
    keyOffSeconds = HELD_DRIFT_SECONDS;
  }
  let round = held ? null : cornerLoop(fm8EnvelopeShape(z.envelope, z.parameters, { turnedOver: amount < 0 }), lifted, fm8CutoffHz(setting.cutoff, z.keyScaling ? fm8KeyScalingDb(z.keyScaling, pitch) : 0));
  const staysAt = levels[typeof fittedAt === "number" ? fittedAt : stays]!;
  /** Semitones Z's envelope has on the corner where it stays: the middle of a stretch it repeats. */
  const staysLift = round && typeof fittedAt !== "number" ? round.middle : lifted(staysAt);

  // The velocity: FM8 plays the corner as set at velocity 81.
  const sensitivity = z.parameters.velocitySensitivity;
  const byVelocity = (velocity: number): number => 12 * Math.log2(Math.max(1e-6, fm8VelocityGain(velocity, sensitivity)));
  const [allVelocities, velocityWeights] = zone ? zoneVelocities(zone) : [COURSE_VELOCITIES, COURSE_VELOCITY_WEIGHTS];
  const velocities = sensitivity === 0 ? allVelocities.slice(0, 1) : allVelocities;
  // Where the velocity scales the envelope's times the corner goes another way at each.
  const timesGo = !held && z.parameters.envelopeVelocityScaling !== 0 && amount !== 0;
  const levelsBy = new Map<number, Float64Array>();
  const levelsAt = (velocity: number, steps: number): Float64Array => {
    let sampled = levelsBy.get(velocity);
    if (!sampled || sampled.length < steps) levelsBy.set(velocity, (sampled = fm8EnvelopeLevels(fm8EnvelopeShape(z.envelope, z.parameters, { velocity, turnedOver: amount < 0 }), { stepSeconds: COURSE_STEP_SECONDS, steps, keyOffSeconds })));
    return sampled;
  };
  const levelBy = (second: number, velocity: number): number => levelsAt(velocity, Math.ceil(seconds.at(-1)! / COURSE_STEP_SECONDS) + 1)[Math.max(0, Math.round(second / COURSE_STEP_SECONDS) - 1)]!;
  // What is left of the sound once the filter is shut or the operators have died away says little of where the corner is.
  const heard = held ? null : heardThroughZ(preset, pitch, keyOffSeconds, fm8ControllerSemitones(z.parameters, controllers));
  /** What an instant of a velocity counts by what is heard of it. */
  const counted = (j: number, k: number): number => (heard ? Math.max(COURSE_HEARD_LEAST, Math.sqrt(heard(seconds[j]!, velocities[k]!))) : 1);
  /** Where the first of them, which the filter is fitted at, has the corner. */
  const fittedAhead = byVelocity(velocities[0]!);

  // The key: Z's key scaling is semitones on the corner, and the FS1R's key follow a straight line of the cutoff word.
  const standing = fm8ControllerSemitones(z.parameters, controllers);
  const lfo = cornerLfoOf(preset, controllers, pitch, fm8CutoffHz(setting.cutoff, (z.keyScaling ? fm8KeyScalingDb(z.keyScaling, pitch) : 0) + staysLift + standing), standing, notes);
  // By the key that is played: Z's key scaling goes by the note it sounds, with the Transpose in it.
  const cornerAt = (key: number): number => (z.keyScaling ? fm8KeyScalingDb(z.keyScaling, key + pitch - 60) : 0) + staysLift + standing + lfo.semitones;
  const semitones = cornerAt(60);
  // A stretch the envelope repeats is LFO2's, where it swings the corner more than FM8's LFOs do; the FS1R's envelope has
  // the rest of the way.
  if (round && round.swing > (lfo.lfo2 ? lfo2CutoffBytes(lfo.lfo2.depth) : 0)) {
    const { hz, wave, depth, share } = round;
    lfo.lfo2 = { wave: wave.wave, speed: lfo2SpeedFor(hz), phase: wave.phase, keySync: true, depth };
    notes.push({ item: "filter envelope loop", outcome: "approximated", weight: share < 0.7 ? "major" : "minor", text: `it repeats a stretch ${hz.toFixed(2)} times a second, which is LFO2 on the filter: ${(100 * share).toFixed(0)}% of its movement` });
  } else round = null;
  const drifts = (second: number): number => (lfo.drift?.(second) ?? 0) - (round?.at(second) ?? 0);
  const fit =
    typeof fittedAt === "object"
      ? fittedAt.pair
        ? { type: fittedAt.type, resonance: fittedAt.resonance, gainDb: fittedAt.gainDb, cutoff: clamp(Math.round(fittedAt.pair.placeAt(semitones + fittedAhead).at), 0, 127), rmsDb: fittedAt.pairDb ?? 0, paired: fittedAt.pair }
        : fitFilterCutoff(setting, semitones + fittedAhead, fittedAt)
      : fitFilter(setting, semitones + fittedAhead);
  const course: Fm8CornerCourse = {
    seconds,
    weights: counts,
    heard: seconds.map((_, j) => velocities.map((_, k) => counted(j, k))),
    keyOffSeconds,
    semitones: levels.map((level, j) => lifted(level) - staysLift + drifts(seconds[j]!)),
    ...(timesGo ? { semitonesBy: seconds.map((second) => velocities.map((velocity) => lifted(levelBy(second, velocity)) - staysLift + drifts(second))) } : {}),
    ...(held ? {} : { before: { ...beforeZ(preset, pitch, keyOffSeconds, seconds, velocities), searched: zone !== null } }),
    staysWeight: COURSE_STAYS_WEIGHT,
    velocities,
    velocityWeights: velocityWeights.slice(0, velocities.length),
    velocitySemitones: velocities.map(byVelocity),
    releases: releases.map(({ keyOffSeconds: off, seconds: at, levels: after }) => ({ keyOffSeconds: off, seconds: at, semitones: after.map((level, j) => lifted(level) - staysLift + drifts(at[j]!)) })),
  };
  // The key follow is read off the responses where the corner is over most of the note and the velocities: a filter that
  // stands open where it was fitted is as near Z's whatever the key does to it.
  const corners = cornersOf(course, semitones, stays);
  const most = corners.reduce((sum, { semitones: at, weight }) => sum + at * weight, 0) / corners.reduce((sum, { weight }) => sum + weight, 0);
  const aheadThere = Math.abs(most - semitones - fittedAhead) > FOLLOW_ELSEWHERE ? most - semitones : fittedAhead;
  const fitThere =
    aheadThere === fittedAhead ? fit : fit.paired ? { ...fit, cutoff: clamp(Math.round(fit.paired.placeAt(semitones + aheadThere).at), 0, 127) } : fitFilterCutoff(setting, semitones + aheadThere, fit);
  const follow = fitFilterKeyFollow(setting, fitThere, (key) => cornerAt(key) + aheadThere);
  if (follow.rmsDb > fitThere.rmsDb + FILTER_KEYS_NEAR_DB) {
    notes.push({
      item: "filter key scaling",
      outcome: "approximated",
      weight: follow.rmsDb > fitThere.rmsDb + FILTER_KEYS_FAR_DB ? "major" : "minor",
      text: `the filter follows the key in a straight line and is ${follow.rmsDb.toFixed(1)} dB rms off Z's response over the keys 36 to 84, against ${fitThere.rmsDb.toFixed(1)} dB at key 60`,
    });
  }
  // The Cutoff byte keeps off the ends of its range by what the key follow adds over the keys.
  const keyBytes = [FOLLOW_LOW_KEY, FOLLOW_HIGH_KEY].map((note) => fs1rFilterKeyCutoff(follow.depth, note - 60));
  const range: [number, number] = [Math.ceil(Math.max(0, -Math.min(...keyBytes))), Math.floor(127 - Math.max(0, ...keyBytes))];
  let motion = fitFilterMotion(setting, fit, semitones, course, range);
  // The envelope is added past the Cutoff's end, and the key follow is not: with a depth that goes by the velocity a
  // Cutoff over that room may be worth the follow of the keys over it.
  if (motion.rms > MOTION_WANTS_ROOM && range[1] < 127) {
    const lost = ({ cutoff }: Fm8FilterMotion): number => FOLLOW_LOST_COUNTS * Math.max(0, cutoff + fs1rFilterKeyCutoff(follow.depth, FOLLOW_LOST_KEY - 60) - 127);
    const off = (one: Fm8FilterMotion): number => Math.hypot(one.rms, lost(one));
    for (const top of [Math.round((range[1] + 127) / 2), 127]) {
      const roomier = fitFilterMotion(setting, fit, semitones, course, [range[0], top]);
      if (off(roomier) < MOTION_ROOM_WORTH * off(motion)) motion = roomier;
    }
  }
  const down = { seconds: seconds.slice(0, stays + 1), semitones: levels.slice(0, stays + 1).map((level, j) => cornerAt(60) + lifted(level) - staysLift + drifts(seconds[j]!)) };
  const heardDb = filterHeardDb(setting, fit, motion, keyOffSeconds, { ...down, semitones: down.semitones.map((one) => one + fittedAhead) }, velocities[0]!);
  if (fittedAt === undefined) {
    const instant = heardInstant(setting, down);
    const other = instant === stays ? null : filterPlanOf(preset, held, controllers, pitch, zone, instant);
    const at = other && other.heardDb < heardDb - HEARD_NEARER_DB ? other : null;
    if (!held || velocities.length > 1) {
      const down1 = down.semitones.map((semitones, j) => ({ semitones, weight: Math.max(0.05, seconds[j]! - (seconds[j - 1] ?? 0)) * counted(j, 0), at: j }));
      // By the velocity too, on a grid of the corner that keeps them few.
      const places = new Map<number, number>();
      if (velocities.length > 1) for (const { semitones, weight, at } of down1) for (const [k, velocity] of velocities.entries()) places.set(Math.round((semitones + byVelocity(velocity)) / 2), (places.get(Math.round((semitones + byVelocity(velocity)) / 2)) ?? 0) + ((weight * counted(at, k)) / counted(at, 0)) * velocityWeights[k]!);
      const instants = velocities.length > 1 ? [...places].map(([place, weight]) => ({ semitones: 2 * place, weight })) : down1;
      const over = fitFilterOver(setting, instants, (at ?? { fit }).fit);
      if (over.rmsDb < over.thanDb - (over.rmsDb < OVER_LIKE_DB ? OVER_NEARER_DB : OVER_FAR_NEARER_DB)) return filterPlanOf(preset, held, controllers, pitch, zone, over.fit);
    }
    if (at) return at;
  }
  if (motion.courseRms > FILTER_MOTION_NEAR) {
    notes.push({
      item: "filter envelope",
      outcome: "approximated",
      weight: motion.courseRms > FILTER_MOTION_FAR ? "major" : "minor",
      text: `the filter's envelope leaves the cutoff ${motion.courseRms.toFixed(1)} steps rms off where its response is nearest Z's, over a held key and its release; a filter that stands still is ${motion.stillCourseRms.toFixed(1)} off`,
    });
  }
  if (motion.velocityRms > FILTER_MOTION_NEAR) {
    notes.push({
      item: "filter velocity",
      outcome: "approximated",
      weight: motion.velocityRms > FILTER_MOTION_FAR ? "major" : "minor",
      text: `the filter envelope's depth by velocity leaves the cutoff ${motion.velocityRms.toFixed(1)} steps rms off where its response is nearest Z's, over the velocities 32 to 127; a filter that stands still is ${motion.stillVelocityRms.toFixed(1)} off`,
    });
  }
  if (fit.rmsDb > FILTER_NEAR_DB) {
    notes.push({
      item: "filter",
      outcome: "approximated",
      weight: fit.rmsDb > FILTER_FAR_DB ? "major" : "minor",
      text: `the FS1R's ${FS1R_FILTER_TYPES[fit.type]!} at Resonance ${fit.resonance - 16}, with its corner where Cutoff ${fit.cutoff} has it, is ${fit.rmsDb.toFixed(1)} dB rms off Z's response from 55 Hz to 14 kHz`,
      db: fit.rmsDb,
    });
  }
  // What Z leaves of each operator at middle C, a Transpose with it: the level of what it sends on into an operator.
  const matrix = fm8SavedMatrix(preset).amounts;
  const intoAt = (moved: number): readonly number[] => sentThroughZ(
    [0, 1, 2, 3, 4, 5].map((operator) => fm8OperatorHz(preset, operator, fm8NoteHz(pitch))),
    matrix,
    [0, 1, 2, 3, 4, 5].map((operator) => matrix[operator]![7]! > 0 && matrix[7]![operator]! > 0),
    (hz) => fm8FilterResponse(setting, hz, cornerAt(60) + moved),
  );
  const into = intoAt(0);
  const middles = Float64Array.from({ length: NOISE_BAND_EDGES.length - 1 }, (_, band) => Math.sqrt(NOISE_BAND_EDGES[band]! * NOISE_BAND_EDGES[band + 1]!));
  const toOut = 10 ** (fit.gainDb / 20);
  const heldLevels = held ? null : fm8EnvelopeLevels(fm8EnvelopeShape(z.envelope, z.parameters, { turnedOver: at.filterEnvelopeAmount < 0 }), { stepSeconds: COURSE_STEP_SECONDS, steps: Math.ceil(REFIT_SECONDS / COURSE_STEP_SECONDS) + 1 });
  const gainAt = (hz: ArrayLike<number>, second: number, velocity: number): Float64Array => {
    const level = timesGo ? levelBy(Math.min(second, keyOffSeconds - 2 * COURSE_STEP_SECONDS), velocity) : heldLevels ? heldLevels[clamp(Math.round(second / COURSE_STEP_SECONDS) - 1, 0, heldLevels.length - 1)]! : 1;
    return fm8FilterResponse(setting, hz, cornerAt(60) + lifted(level) - staysLift + (lfo.drift?.(second) ?? 0) + byVelocity(velocity)).map((gain) => 20 * Math.log10(Math.max(gain, 1e-6)));
  };
  // The search over the whole sound moves both, and they are kept for other presets.
  const own = { ...fit };
  return {
    fit: own,
    corners,
    cornerSemitones: standing + lfo.semitones,
    cornerSemitonesAt: (second) => standing + lfo.semitones + (lfo.drift?.(second) ?? 0),
    motion: { ...motion },
    gainAt,
    heardAt: heard ?? (() => 1),
    heardOff: fit.paired ? null : filterHeardOff(setting, semitones, course, fit.gainDb),
    byEar: motion.byEar === true,
    heardDb,
    through: { toOut, into },
    intoAt,
    heard: {
      noise: fm8FilterResponse(setting, middles, semitones).map((gain) => gain * gain),
      operators: fs1rFilterDb(own, middles).map((value) => toOut * toOut * 10 ** (value / 10)),
    },
    keyDepth: follow.depth,
    keyPoint: pitch,
    keySlope: (cornerAt(72) - cornerAt(48)) / 24,
    zones: () => fitFilterKeyZones(setting, fitThere, (key) => cornerAt(key) + aheadThere, follow.depth),
    lfo2: lfo.lfo2,
    wishes: lfo.wishes,
    notes,
  };
}

/** A corner that stays where this much less of a sound passes, in dB, than on its way there is not where the filter is heard. */
const CORNER_SHUT_DB = 12;
/** A fit made there has to be this much nearer, in dB rms: two fits as near are one filter with other bytes. */
const HEARD_NEARER_DB = 1;
/** The sound a filter is heard with: this many partials of note 60, falling with their number. */
const HEARD_PARTIALS = Float64Array.from({ length: 24 }, (_, k) => fm8NoteHz(60) * (k + 1));
const heardPower = (gain: number, k: number): number => (gain / (k + 1)) ** 2;
/** The least a partial counts as, against the strongest there is: what is under it is not heard either way. */
const HEARD_FLOOR_DB = 48;

interface CornerDown {
  /** The instants while the key is down, and the semitones on Z's corner at each. */
  seconds: readonly number[];
  semitones: readonly number[];
}

/**
 * The instant to try the fit at beside the one the corner stays at. Where Z's envelope shuts the filter there is next
 * to nothing to fit a shape to, and the Resonance that happens to be nearest is heard on the whole way down. Then it
 * is the instant nearest the middle of what passes.
 */
function heardInstant(setting: Fm8FilterSetting, { seconds, semitones }: CornerDown): number {
  const stays = seconds.length - 1;
  if (stays === 0) return stays;
  const passed = semitones.map((semitone) => fm8FilterResponse(setting, HEARD_PARTIALS, semitone).reduce((sum, gain, k) => sum + heardPower(gain, k), 0));
  if (10 * Math.log10(Math.max(...passed) / Math.max(passed[stays]!, 1e-30)) < CORNER_SHUT_DB) return stays;
  const weights = passed.map((power, i) => power * (seconds[i]! - (seconds[i - 1] ?? 0)));
  const mean = weights.reduce((sum, weight, i) => sum + weight * semitones[i]!, 0) / weights.reduce((sum, weight) => sum + weight, 0);
  return semitones.reduce((best, semitone, i) => (Math.abs(semitone - mean) < Math.abs(semitones[best]! - mean) ? i : best), 0);
}

/** `heardDb` of a plan: the two responses over the note as they are, the level's shift with them. */
function filterHeardDb(setting: Fm8FilterSetting, fit: Fm8FilterFit, motion: Fm8FilterMotion, keyOffSeconds: number, { seconds, semitones }: CornerDown, velocity: number): number {
  const eg = filterEgAt(motion, Float64Array.from(seconds), keyOffSeconds);
  const depth = EG_SEMITONES * fs1rFilterEgDepth(motion.egDepth, motion.egDepthVelSens, velocity);
  const gain = 10 ** (fit.gainDb / 20);
  const sides = seconds.map((_, i) => ({
    fm8: Array.from(fm8FilterResponse(setting, HEARD_PARTIALS, semitones[i]!), heardPower),
    fs1r: Array.from(filterResponse(cutoffPlace(0, motion.cutoff + depth * eg[i]!), fit.resonance, fit.type, HEARD_PARTIALS), (value, k) => heardPower(value * gain, k)),
  }));
  const floor = Math.max(...sides.flatMap((side) => side.fm8)) * 10 ** (-HEARD_FLOOR_DB / 10);
  let sum = 0;
  let weight = 0;
  sides.forEach(({ fm8, fs1r }, i) => {
    const time = seconds[i]! - (seconds[i - 1] ?? 0);
    fm8.forEach((power, k) => {
      const w = time * Math.sqrt(Math.max(power, fs1r[k]!, floor));
      sum += w * (10 * Math.log10(Math.max(fs1r[k]!, floor) / Math.max(power, floor))) ** 2;
      weight += w;
    });
  });
  return Math.sqrt(sum / weight);
}

/** Semitones an LFO on Z swings the corner from which it is heard, and rms off FM8's from which it is said. */
const CORNER_SWING_HEARD = 0.4;
const CORNER_NEAR = 3;
const CORNER_FAR = 8;
/** A wait of an LFO on Z that LFO2, which has no delay, can do without, in seconds. */
const CORNER_WAIT_HEARD = 0.15;

/** What the LFOs and the controllers do to Z's corner, on LFO2 and as control sets. */
function cornerLfoOf(preset: Fm8Preset, controllers: Fm8Controllers, pitch: number, cornerHz: number, standing: number, notes: Fm8ConversionNote[]): Pick<FilterPlan, "lfo2" | "wishes"> & { semitones: number; drift: ((second: number) => number) | null } {
  const z = preset.operators.Z.parameters;
  const wishes: Fm8ControlWish[] = [];
  const sources = FM8_CONTROL_SOURCES.filter((source) => controllers[source] === 0);
  const lfos = ([1, 2] as const).flatMap((n) => {
    const setting = fm8Lfo(preset, n);
    const rest = setting ? fm8LfoDepth(z, n, controllers) : 0;
    const moved = setting ? sources.map((source) => ({ source, share: fm8LfoDepth(z, n, { ...controllers, [source]: 1 }) })) : [];
    const most = Math.max(Math.abs(rest), ...moved.map(({ share }) => Math.abs(share)));
    return setting && most * FM8_LFO_CORNER_SEMITONES >= 2 * CORNER_SWING_HEARD ? [{ n, setting, rest, moved, most }] : [];
  });
  const loud = (lfo: (typeof lfos)[number]): number => (Math.abs(lfo.rest) * FM8_LFO_CORNER_SEMITONES >= 2 * CORNER_SWING_HEARD ? 1000 + Math.abs(lfo.rest) : lfo.most);
  const [lfo, other] = [...lfos].sort((a, b) => loud(b) - loud(a));
  let lfo2: FilterPlan["lfo2"] = null;
  let semitones = 0;
  let drift: ((second: number) => number) | null = null;
  /** Semitones the corner's middle goes up by for the LFO a controller brings in. */
  const middle = new Map<Fm8ControlSource, number>();
  const still = lfos.filter(({ rest }) => Math.abs(rest) * FM8_LFO_CORNER_SEMITONES >= 2 * CORNER_SWING_HEARD);
  if (still.length > 0 && still.length === lfos.length && lfos.every(({ n, setting }) => setting.waveform !== FM8_LFO_RANDOM && fm8LfoHz(setting, pitch) <= SLOW_CORNER_HZ && sources.every((source) => Math.abs(fm8LfoDepth(z, n, { ...controllers, [source]: 1 }) - fm8LfoDepth(z, n, controllers)) * FM8_LFO_CORNER_SEMITONES < 2 * CORNER_SWING_HEARD))) {
    // A turn takes longer than a note: what is heard is where the corner goes from the key on.
    const slow = slowCorner(still.map(({ setting, rest }) => ({ setting, share: rest, hz: fm8LfoHz(setting, pitch) })));
    ({ semitones, drift } = slow);
    if (still.some(({ setting }) => !setting.keySync)) notes.push({ item: "slow LFO on the filter", outcome: "approximated", weight: "minor", text: "it is on the filter's envelope, which starts with every key: in FM8 it goes on from note to note" });
  } else if (lfo) {
    const { n, setting, rest, moved } = lfo;
    const strongest = [...moved].sort((a, b) => Math.abs(b.share) - Math.abs(a.share))[0];
    const shown = rest !== 0 ? rest : strongest!.share;
    const hz = fm8LfoHz(setting, pitch);
    const wave = fitLfoWave(setting, 2, shown > 0 ? -1 : 1, hz);
    const speed = lfo2SpeedFor(hz);
    // What the one that is left out does on the mean stays.
    const others = other ? FM8_LFO_CORNER_SEMITONES * other.rest * fm8LfoStands(other.setting, fm8LfoHz(other.setting, pitch)).away : 0;
    cornerHz *= 2 ** (others / 12);
    const corner = (share: number): { semitones: number; depth: number; rms: number } => {
      if (Math.abs(share) * FM8_LFO_CORNER_SEMITONES < 2 * CORNER_SWING_HEARD) return { semitones: 0, depth: 0, rms: 0 };
      const fit = fitCornerLfo(share, wave, cornerHz, lfo2CutoffBytes(99));
      return { semitones: fit.semitones, depth: lfo2DepthFor(fit.swing), rms: fit.rms };
    };
    const rests = corner(rest);
    semitones = rests.semitones + others;
    lfo2 = { wave: wave.wave, speed, phase: wave.phase, keySync: setting.keySync, depth: rests.depth };
    if (rests.depth > 0 || rests.semitones !== 0) {
      sayRate(notes, n, setting, hz, lfo2Hz(speed), pitch);
      if (wave.share < 0.9) notes.push({ item: `LFO ${n} waveform`, outcome: "approximated", weight: "minor", text: `the nearest of LFO2's waves makes ${(100 * wave.share).toFixed(0)}% of its movement on the filter` });
      if (rests.rms > CORNER_NEAR) {
        notes.push({ item: `LFO ${n} on the filter`, outcome: "approximated", weight: rests.rms > CORNER_FAR ? "major" : "minor", text: `the corner is ${rests.rms.toFixed(1)} semitones rms off where FM8's goes over a turn, as far as a corner is heard` });
      }
      const wait = fm8LfoWaitSeconds(setting.delay) + fm8LfoFadeSeconds(setting.delay);
      if (wait > CORNER_WAIT_HEARD) notes.push({ item: `LFO ${n} on the filter`, outcome: "approximated", weight: "minor", text: `it comes in after ${wait.toFixed(2)} s in FM8 and is there from the key on: LFO2 has no delay` });
    }
    for (const { source, share } of moved) {
      if (Math.abs(share - rest) * FM8_LFO_CORNER_SEMITONES < 2 * CORNER_SWING_HEARD) continue;
      const top = corner(share);
      middle.set(source, top.semitones - rests.semitones);
      // The Depth the cutoff's LFO2 takes: 99 of it at the controller's top for an offset of 127.
      let depth = 0;
      for (let set = -32; set <= 32; set++) if (Math.abs(Math.trunc((99 * controlOffsetAtTop(set)) / 127) - (top.depth - rests.depth)) < Math.abs(Math.trunc((99 * controlOffsetAtTop(depth)) / 127) - (top.depth - rests.depth))) depth = set;
      if (depth !== 0) wishes.push({ from: source, to: CONTROL_TO.lfo2Filter, depth, counts: Math.abs(top.depth - rests.depth) / 2 });
    }
    if (other) {
      const heard = Math.abs(other.rest) * FM8_LFO_CORNER_SEMITONES >= 2 * CORNER_SWING_HEARD;
      notes.push({ item: `LFO ${other.n} on the filter`, outcome: "dropped", weight: heard ? "major" : "minor", text: heard ? `it moves the corner too, beside LFO ${n}: the filter has LFO2 alone for it` : `a controller brings it in on the corner beside LFO ${n}: the filter has LFO2 alone for it` });
    }
  }
  for (const source of [...sources, "pitchbend"] as const) {
    // The bend goes as far down as up: halfway between FM8's two ways.
    const moves = source === "pitchbend"
      ? (fm8ControllerSemitones(z, { ...controllers, pitchbend: 1 }) - fm8ControllerSemitones(z, { ...controllers, pitchbend: -1 })) / 2
      : fm8ControllerSemitones(z, { ...controllers, [source]: 1 }) - standing + (middle.get(source) ?? 0);
    // The cutoff goes two bytes for one of the Depth's at the controller's top.
    const depth = clamp(Math.sign(moves) * Math.round(Math.abs(moves) / 2) - (moves >= 1 ? 1 : 0), -64, 63);
    const set = moves >= 1 ? Math.max(1, depth) : depth;
    if (Math.abs(moves) >= 1 && set !== 0) wishes.push({ from: source, to: CONTROL_TO.cutoff, depth: set, counts: Math.min(60, Math.abs(moves)) / 3 });
  }
  return { lfo2, wishes, semitones, drift };
}

/** The Level Scaling of an unvoiced operator nearest a key scaling of FM8's, and how far the level has to move. */
interface UnvoicedKeyFit {
  /** The byte, 0 to 14 with 7 none. */
  byte: number;
  shiftDb: number;
  /** dB the level stands above its place at the key where the scaling has it highest. */
  riseDb: number;
  rmsDb: number;
}

/** An unvoiced operator's level by key is one straight line through note 60: the slope nearest FM8's curve over the keys 24 to 96. */
function fitUnvoicedKeyScaling(keyScaling: Fm8KeyScaling | null | undefined): UnvoicedKeyFit {
  const none: UnvoicedKeyFit = { byte: 7, shiftDb: 0, riseDb: 0, rmsDb: 0 };
  if (!keyScaling || keyScaling.level.every((level) => level === 0)) return none;
  let best = none;
  let least = Infinity;
  for (let byte = 0; byte <= 14; byte++) {
    let sum = 0;
    let squares = 0;
    let rise = -Infinity;
    for (let note = KEYS_FROM; note <= KEYS_TO; note++) {
      const has = unvoicedLevelScalingDb(byte, note);
      const off = fm8KeyScalingDb(keyScaling, note) - has;
      sum += off;
      squares += off * off;
      rise = Math.max(rise, has);
    }
    const count = KEYS_TO - KEYS_FROM + 1;
    const mean = sum / count;
    const variance = Math.max(0, squares / count - mean * mean);
    // Between two that are as near, the one that moves the level less.
    if (variance < least - 1e-9 || (variance < least + 1e-9 && Math.abs(byte - 7) < Math.abs(best.byte - 7))) {
      least = variance;
      best = { byte, shiftDb: mean, riseDb: rise, rmsDb: Math.sqrt(variance) };
    }
  }
  return best;
}

/** A carrier under this, in hertz, moves the output and is no sound. */
const UNHEARD_HZ = 16;
/** As many harmonics of a form that is no sine have to be under it. */
const UNHEARD_HARMONICS = 4;
/** A swing is on LFO1 where the wave makes this share of it. */
const SWING_SHARE_LEAST = 0.4;
/** A tone gets an operator where the parts are this far under it. */
const TONE_MISSING_DB = 9;

/** Whether X sends anything on to Out, by itself or through Z. */
const xOnward = ({ amounts }: Fm8SavedMatrix): boolean => amounts[X]![8]! > 0 || (amounts[X]![7]! > 0 && amounts[7]![8]! > 0);

/** The algorithm whose eight operators are all carriers, counted from 0. */
const allCarriers = (): number => fs1r().findIndex((algorithm) => algorithm.carriers.length === VOICE_OPERATORS && algorithm.links.length === 0);

/** A tone of the saturator's as an operator: its level as a carrier's `wanted`, and its envelope. */
/** An unvoiced operator for FM8's hiss. Its envelope is the loudest carrier's where it has none of its own. */
interface HissBand extends Fs1rNoiseBand {
  envelope?: Pick<EnvelopeBytes, "egLevels" | "egTimes" | "hold">;
  /** Octaves its centre goes by an octave of the key: none where left out. */
  follows?: number;
  /** Amp Velocity Sens -7 to 7: the loudest carrier's where left out. */
  velocitySens?: number;
}

interface ToneSlot extends Fm8AddedTone {
  /** A formant about `hz`: a sine where left out. */
  formant?: { skirt: number; width: number };
  wanted: number;
  envelope: Pick<EnvelopeBytes, "egLevels" | "egTimes" | "hold">;
}

/** The carriers of a part's algorithm that nothing of the part plays or bends. */
function freeCarriers({ algorithm, slots }: Pick<PartPlan, "algorithm" | "slots">): number[] {
  const played = new Set(slots.map((slot) => slot.at));
  return algorithm.carriers.filter((at) => !played.has(at) && !algorithm.loop?.includes(at) && !algorithm.links.some(([from, to]) => to === at && played.has(from)));
}

/** The moments of a note its parts are looked at. */
const PART_MOMENTS = [0.1, 0.35, 0.8, 1.6];
const PART_VELOCITY = 100;

/** The parts as they are planned, for the model on one note. An amplitude is a share of the loudest carrier's `wanted`. */
function plannedParts(plans: readonly PartPlan[], zFilter: FilterPlan | null, pitch: number, reference: number, moments: readonly number[] = PART_MOMENTS, velocity: number | null = PART_VELOCITY): PartAtMoments[] {
  const hz = fm8NoteHz(pitch);
  const still = (slot: Slot): number => CARRIER_AT_99 * (slot.carrier ? slot.wanted / reference : Math.min(1, slot.wanted / INDEX_AT_99) * 10 ** (-MODULATOR_COMP_DB / 20));
  return plans.map((plan): PartAtMoments => {
    const filter = plan.filtered ? zFilter : null;
    const eg = filter && filter.motion.egDepth !== 0 ? filterEgAt(filter.motion, Float64Array.from(moments), 60) : null;
    const depth = filter ? EG_SEMITONES * fs1rFilterEgDepth(filter.motion.egDepth, filter.motion.egDepthVelSens, velocity ?? PART_VELOCITY) : 0;
    return {
      algorithm: plan.fit.fit.algorithm - 1,
      feedback: loopFeedback(plan, (at) => plan.slots.filter((slot) => slot.at === at).map(still)[0] ?? 0)?.feedback ?? 0,
      operators: plan.slots.map((slot) => {
        const track = envelopeDb(slot.sound.envelopeOn(0).bytes, moments);
        const level = still(slot) * slot.rest * 10 ** (((velocity === null ? 0 : fs1rVelocityDb(slot.velocity.ampVelSens - 7, velocity)) + fs1rLevelScalingDb(slot.key.scaling, pitch)) / 20);
        // A formant is a sine at its centre here.
        const formant = slot.form.form === FORM.formant;
        return {
          at: slot.at,
          form: formant ? FORM.sine : slot.form.form,
          skirt: formant ? 0 : slot.form.skirt,
          resonance: slot.form.form === FORM.res1 || slot.form.form === FORM.res2 ? slot.form.resonance : 0,
          hz: effectiveRatio(slot.sound, hz) * hz || slot.sound.offset,
          amplitude: track.map((under) => level * 10 ** (under / 20)),
        };
      }),
      gain: filter && ((moment, at) => filterResponse(cutoffPlace(filter.motion.cutoff + fs1rFilterKeyCutoff(filter.keyDepth, pitch - filter.keyPoint), depth * (eg?.[moment] ?? 0)), filter.fit.resonance, filter.fit.type, at)),
    };
  });
}

/** An operator envelope's level at some moments, in dB under its highest. */
function envelopeDb(bytes: Pick<EnvelopeBytes, "egLevels" | "egTimes" | "hold">, moments: readonly number[]): number[] {
  const track = egTrack(egRegistersOf(bytes), { samples: 2 * 48000, step: 480, sampleRate: 48000 });
  return moments.map((second) => track[Math.round(second * 100)]!);
}

const loudestCarrier = (plans: readonly PartPlan[]): number => Math.max(...plans.flatMap((plan) => plan.slots.filter((slot) => slot.carrier).map((slot) => slot.wanted)), 1e-9);

/** The levels the parts hold at some frequencies on a note at `PART_MOMENTS`, as `wanted` counts. */
function plannedLevels(plans: readonly PartPlan[], zFilter: FilterPlan | null, pitch: number, hertz: readonly number[]): number[][] {
  const reference = loudestCarrier(plans);
  return partLevelsAt(plannedParts(plans, zFilter, pitch, reference), PART_MOMENTS.length, hertz).map((levels) => levels.map((level) => (level * reference) / CARRIER_AT_99));
}

/** From this index on, in radians, an operator bends another by its shape and not by its harmonics each for itself. */
const BENDS_HARD = 1.5;
/** A sine on the harmonic a Formant waveform is loudest on stands for it where it is off its shape by no more than this. */
const SINE_SHAPE_NEAR = 0.3;
const loneSine = ({ multiple, gainDb, off }: { multiple: number; gainDb: number; off: number }): Fm8FormChoice => ({ form: FORM.sine, skirt: 0, resonance: 0, multiple, gainDb, errorDb: -db(1 - off) });
/** The most of a waveform's shape two operators may miss that stand for it there. */
const SHAPE_NEAR = 0.25;
/** Two operators in step are taken for the shape of what bends another where they are off it by this share of what one is. */
const SHAPES_WORTH = 0.75;

/**
 * Where FM8's LFOs leave its operators for the sound the parts are held to, in dB: the parts are looked at without LFO1,
 * so an operator it plays stands where the wave starts from, and any other, and X, at the mean. A moment of the LFO
 * would be in the levels and be played on top of them.
 */
function lfoStands(preset: Fm8Preset, plans: readonly PartPlan[], transpose: number): Map<number, number> {
  const stands = new Map(plans.flatMap((plan) => [...plan.motion.lfoDb]));
  const onX = ([1, 2] as const).reduce((sum, n) => {
    const [setting, depth] = [fm8Lfo(preset, n), fm8LfoDepth(preset.operators.X!.parameters, n)];
    return setting && depth !== 0 ? sum - FM8_LFO_LEVEL_DB * depth * fm8LfoStands(setting, fm8LfoHz(setting, 60 + transpose)).away : sum;
  }, 0);
  return onX === 0 ? stands : stands.set(X, onX);
}

/** The keys a filter among the modulators is fitted on, the steps an index is tried in and the most it moves, in dB. */
const BEND_KEYS = [48, 60, 67];
/** The moments of `PART_MOMENTS` it is fitted at. */
const BEND_MOMENTS = [0, 2];
const BEND_STEPS = [3, 1.5];
const BEND_MOST_DB = 6;
/** A step has to bring at least this many dB squared. */
const BEND_WORTH = 0.5;
/** The dB squared a step has to be nearer by for each dB squared it moves: an index stays where nothing is gained. */
const BEND_PRICE = 0.15;

/**
 * Where Z filters what one operator sends into another, the FS1R has the modulator with nothing taken out of it, and
 * its level is right for its strongest partial alone. What bends the modulator, and it itself, are set to where the
 * whole comes nearest FM8's by the laws of both.
 * @returns dB by FM8's operator
 */
function bendsThroughZ(preset: Fm8Preset, plans: readonly PartPlan[], transpose: number, zFilter: FilterPlan | null, held: boolean, senders: readonly number[]): Map<number, number> {
  const moved = new Map<number, number>();
  const modulators = [...new Set(plans.flatMap((plan) => plan.slots.filter((slot) => !slot.carrier && slot.wanted > 0).map((slot) => slot.operator)))].filter((operator) => senders.includes(operator));
  if (modulators.length === 0) return moved;
  const reference = loudestCarrier(plans);
  const keys = BEND_KEYS.map((key) => {
    const pitch = key + transpose;
    const { out } = fm8Sound(preset, { pitch, velocity: PART_VELOCITY, seconds: PART_MOMENTS[BEND_MOMENTS[1]!]! + 0.1, held, cornerSemitones: zFilter?.cornerSemitones ?? 0, levelDb: lfoStands(preset, plans, transpose) });
    return { fm8: soundBands(out, FM8_SOUND_RATE, BEND_MOMENTS.map((moment) => PART_MOMENTS[moment]!)), parts: plannedParts(plans, zFilter, pitch, reference) };
  });
  const off = (dbs: ReadonlyMap<number, number>): number => {
    let sum = 0;
    for (const { fm8, parts } of keys) {
      const set = parts.map((part, p) => ({
        ...part,
        operators: part.operators.map((operator, i) => {
          const slot = plans[p]!.slots[i]!;
          const gain = slot.carrier ? 1 : 10 ** ((dbs.get(slot.operator) ?? 0) / 20);
          return gain === 1 ? operator : { ...operator, amplitude: operator.amplitude.map((amplitude) => amplitude * gain) };
        }),
      }));
      sum += bandsApart(fm8, partBands(set, BEND_MOMENTS)) / keys.length;
    }
    return sum + BEND_PRICE * [...dbs.values()].reduce((all, value) => all + value * value, 0);
  };
  let best = new Map<number, number>();
  let least = off(best);
  for (const step of BEND_STEPS) {
    for (let turn = 0, on = true; on && turn < 3; turn++) {
      on = false;
      for (const operator of modulators) {
        for (const by of [step, -step]) {
          const next = new Map(best).set(operator, (best.get(operator) ?? 0) + by);
          if (Math.abs(next.get(operator)!) > BEND_MOST_DB) continue;
          const cost = off(next);
          if (cost < least - BEND_WORTH) [best, least, on] = [next, cost, true];
        }
      }
    }
  }
  return best;
}

const multipleOf = (sound: OperatorSound, multiple: number): OperatorSound => (multiple === 1 ? sound : { ...sound, ratio: multiple * sound.ratio, offset: multiple * sound.offset });

/** A carrier's feedback this far over a step of the Feedback, in steps, is left on it. */
const FED_STEP_NEAR = 0.15;

/** The keys, before the Transpose, and the velocities the parts are held against FM8 at. */
const REFIT_NOTES = [
  { key: 60, velocity: PART_VELOCITY },
  { key: 48, velocity: 64 },
];
/**
 * The notes looked at beside them, at the moment most is heard, where anything goes by the velocity, and for how many of
 * the others each counts: what the velocity does is in them alone, and most is played from 48 to 100.
 */
const REFIT_SOFT_AND_HARD = [
  { key: 60, velocity: 64, weight: 3 },
  { key: 60, velocity: 32, weight: 1.5 },
  { key: 60, velocity: 127, weight: 1.5 },
];
/** The velocities one set of parts is for: the middle its sound is set by, and the ends it is looked at beside it. */
interface VelocityZone {
  range: [number, number];
  middle: number;
  ends: [number, number];
}
/** The velocities a set's filter is fitted at, the first the one it is set by, and what each counts. */
function zoneVelocities({ middle, ends: [low, high] }: VelocityZone): [number[], number[]] {
  return [[middle, low, Math.round((low + middle) / 2), Math.round((middle + high) / 2), high], [1, 1, 1, 1, 1]];
}

/** By how many sets there are. The softest velocities are hardly played: a set is not looked at under 24. */
const VELOCITY_ZONES: Record<number, readonly VelocityZone[]> = {
  2: [
    { range: [1, 80], middle: 60, ends: [32, 80] },
    { range: [81, 127], middle: 104, ends: [82, 127] },
  ],
  3: [
    { range: [1, 48], middle: 36, ends: [24, 48] },
    { range: [49, 88], middle: 68, ends: [50, 88] },
    { range: [89, 127], middle: 106, ends: [90, 127] },
  ],
};
/** One set of parts this near FM8 over the velocities, in dB, needs no other. */
const ZONES_FROM_DB = 1.5;
/** How far a filter is off Z by what is heard, in dB, from which sets by the velocity are looked at for it, how far off one of them may be as a share of what one set for all is, and their mean. */
const FILTER_ZONES_FROM = 2;
const FILTER_ZONE_MOST = 1.05;
const FILTER_ZONES_WORTH = 0.9;
/** Under this sensitivity of Z, or scaling of its times, the filter is much the same at every velocity: 20 is some 12 semitones between the velocities 32 and 127. */
const FILTER_ZONES_SENSITIVITY = 20;
/** What the sets have to bring against one, as a share of what one is off. */
const ZONES_WORTH = 0.9;
/** The share of it that a set is taken to come to at best before it is tried. */
const ZONES_BEST = 0.7;
/** The middles of how many stretches of a held note, each with as much of it to hear. */
const REFIT_STRETCHES = 2;
/** The same where a peak of the filter goes over an octave or more. */
const REFIT_SWEEP_STRETCHES = 4;
/** The moment of a note's onset, looked at on the first of the keys where an operator is this far from where it is later, in dB. */
const REFIT_ONSET = 0.06;
const REFIT_ONSET_DB = 1.5;
/** The seconds of the note looked at, the step, and the first moment there is a whole frame about. */
const REFIT_SECONDS = 2;
const REFIT_STEP = 0.01;
const REFIT_FIRST = 0.05;
/** The instants of a held note the filter is held against Z at, in seconds. */
const REFIT_FILTER_SECONDS = [0.03, 0.08, 0.16, 0.3, 0.5, 0.8, 1.2, 1.8];
/** An envelope further off FM8's than this, in dB over what there is to hear, has no moment that stands for the sound: a rhythm in a loop. */
const REFIT_ENVELOPE_DB = 5;
const ENVELOPE_FLOOR = 0.01;
/** Levels no further apart than this at two moments are one moment. */
const SAME_MOMENT_DB = 1;
/** Nor with the filter's corner within this, in semitones; an onset is another from this on. */
const SAME_CORNER = 2;
const ONSET_CORNER = 4;
/** A carrier goes up by this at the most, as the others would go down by it. */
const REFIT_CARRIER_MOST = 2;
/** An index from which where a modulator starts is heard in what it bends, in radians. */
const STEPS_BY_INDEX = 0.3;
/** An index a sample from which an operator that feeds itself is a noise. */
const NOISY_INDEX = 1.05;
/** From here nothing is left of its pitch, nor a phase that is the same on two parts: at 1.06 there is, at 2.47 there is not. */
const PITCHLESS_INDEX = 1.6;

/**
 * The operators that sound, and by each the group it turns in step with. Operators of FM8's that turn in step do so here
 * where all of them start with the key, one that plays from two places among them.
 */
function stepsOfPlans(plans: readonly PartPlan[], unisonVoices: number): { playing: Slot[]; stepOf: number[] } {
  const playing = plans.flatMap((plan) => plan.slots.filter((slot) => slot.wanted > 0));
  const turning = stepGroups(playing.map((slot) => slot.sound));
  // The copies of a Unison would go out of step together, which is a flanger's sound: there only what one operator does
  // to another holds them in step, and what stands beside it starts anywhere, as FM8's does.
  const stepOf = unisonVoices > 1 ? turning.map((_, i) => i) : turning;
  if (unisonVoices > 1) {
    const join = (a: Slot, b: Slot): void => {
      const [i, j] = [playing.indexOf(a), playing.indexOf(b)];
      if (i < 0 || j < 0 || turning[i] !== turning[j]) return;
      const [low, high] = [Math.min(stepOf[i]!, stepOf[j]!), Math.max(stepOf[i]!, stepOf[j]!)];
      stepOf.forEach((of, k) => of === high && (stepOf[k] = low));
    };
    for (const one of playing) for (const other of playing) if (one !== other && one.operator === other.operator) join(one, other);
    for (const { algorithm, slots } of plans) {
      for (const [from, to] of algorithm.links) {
        for (const one of slots) for (const other of slots) if (one !== other && one.at === from && other.at === to && !one.carrier && one.wanted > STEPS_BY_INDEX) join(one, other);
      }
    }
  }
  return { playing, stepOf };
}

/**
 * Whether each copy of a Unison has the same operators beside the filter as behind it, at one pitch: every part has as
 * many copies then, and no part has two of a carrier for want of them.
 */
function copiesMeet(parts: number, unisonVoices: number, maxParts: number): boolean {
  if (unisonVoices <= 1) return true;
  const copies = Math.floor(maxParts / parts);
  return copies >= 2 && unisonVoices < 2 * copies;
}

/** Seconds a pure noise is followed, and when its key goes up. */
const PURE_NOISE_SECONDS = 3;
const PURE_NOISE_KEY_OFF = 1.5;
/** The soft note it has to be a noise on as well. */
const PURE_NOISE_SOFT = 32;
/** An LFO on the filter this deep or less is not worth a filter of its own for a noise. */
const PURE_NOISE_LFO = 8;
/** Filters that leave a noise its top, which the unvoiced operators' bands end under: the noise stays behind them. */
const GOES_ON_UP: readonly string[] = ["HPF", "BEF"];
const NOTHING_BUT_TONES = new Float64Array(refitBandEdges.length - 1).fill(1);
/** The least share of a band that is left to the voiced operators under a noise. */
const TONAL_LEAST = 0.01;
/** The share of each of the refit's bands that is no noise, of a sound with a noise in what bends its operators, beside the same sound without. */
function tonalShares(sound: Float64Array, without: Float64Array): Float64Array {
  const power = floorSpectrum(sound);
  const [all, floor, still] = [floorBands(power, false), floorBands(power, true), floorBands(floorSpectrum(without), true)];
  return NOTHING_BUT_TONES.map((_, k) => {
    const hz = Math.sqrt(refitBandEdges[k]! * refitBandEdges[k + 1]!);
    const band = clamp(NOISE_BAND_EDGES.findIndex((edge) => edge > hz) - 1, 0, all.length - 1);
    return all[band]! > 0 ? clamp(1 - Math.max(0, floor[band]! - still[band]!) / all[band]!, TONAL_LEAST, 1) : 1;
  });
}
/** Seconds the floor between the partials is followed, when its key goes up, and the most it was louder at another moment than where its level is read. */
const FLOOR_SECONDS = 2.5;
const FLOOR_KEY_OFF = 1.8;
const FLOOR_LIFT_DB = 20;
const FLOOR_STEP = 0.02;
/** The moments it is read at with the envelopes standing, and the seconds of sound that takes. */
const FLOOR_MOMENTS = [0.02, 0.1, 0.3, 0.8, 1.6];
const FLOOR_READ = 0.75;
/** The Resonance from which a filter's peak is narrower than an unvoiced operator's band. */
const PURE_NOISE_RINGS = 24;
/** dB the noise bands go up by for FM8's level behind the FS1R's filter, each band of the hearing by what is in it. */
function passedDb(courses: readonly Fs1rNoiseCourse[], before: Float64Array, after: Float64Array, { fit }: FilterPlan): number {
  const [into, out] = [floorBands(floorSpectrum(before), false), floorBands(floorSpectrum(after), false)];
  // A peak is narrower than a band: the filter's power is read at some places in each.
  const left = into.map((_, band) => {
    const [low, high] = [NOISE_BAND_EDGES[band]!, NOISE_BAND_EDGES[band + 1]!];
    const gains = fs1rFilterDb(fit, Array.from({ length: PASSED_PLACES }, (__, i) => low * (high / low) ** ((i + 0.5) / PASSED_PLACES)));
    return gains.reduce((sum, gain) => sum + 10 ** (gain / 10), 0) / PASSED_PLACES;
  });
  const sum = (powers: ArrayLike<number>): number => Array.from(powers).reduce((all, one) => all + one, 0);
  const ours = fs1rNoisePowers(courses.map(({ band }) => band));
  const total = sum(ours);
  // The bands' own fit is held to what goes in as a whole, by its power.
  const passes = sum(Array.from(ours, (power, band) => (power / total) * (left[band] ?? 0)));
  return passes > 0 && sum(into) > 0 ? 10 * Math.log10(sum(out) / sum(into) / passes) : 0;
}
const PASSED_PLACES = 16;
/** What is left of the operators that hissed, beside the noise that takes their place. */
const PURE_NOISE_REST = 1e-3;

/** Where nothing but a noise comes out of FM8's operators, the unvoiced ones make it, and the voiced ones are out of it. */
function pureNoiseOf(preset: Fm8Preset, plans: readonly PartPlan[], zFilter: FilterPlan | null, transpose: number, held: boolean): boolean {
  // What a filter that stands still leaves of a noise is a noise of another colour, and needs no filter here.
  const behind = plans.some((plan) => plan.filtered);
  if (behind && zFilter && GOES_ON_UP.includes(FS1R_FILTER_TYPES[zFilter.fit.type]!)) return false;
  const moves = zFilter !== null && (zFilter.motion.egDepth !== 0 || (zFilter.lfo2?.depth ?? 0) > PURE_NOISE_LFO);
  /** A corner that moves, or that rings, is heard as a pitch: no noise band is as narrow or goes anywhere. */
  const through = behind && zFilter !== null && (moves || zFilter.fit.resonance - 16 >= PURE_NOISE_RINGS);
  if (behind && (!zFilter || !plans.every((plan) => plan.filtered))) return false;
  const host = plans.filter((plan) => plan.slots.some((slot) => slot.carrier && slot.wanted > 0)).sort((a, b) => loudestCarrier([b]) - loudestCarrier([a]))[0];
  if (!host) return false;
  const loudest = host.slots.filter((slot) => slot.carrier).reduce((best, slot) => (slot.wanted > best.wanted ? slot : best));
  const pitch = held ? null : fm8PitchCourse(preset);
  /** The pitch envelope over the key as it is held here. */
  const semitonesAt = (second: number): number => {
    if (!pitch) return 0;
    const at = second < PURE_NOISE_KEY_OFF ? Math.min(second, pitch.keyOffSeconds) : pitch.keyOffSeconds + second - PURE_NOISE_KEY_OFF;
    const next = pitch.seconds.findIndex((one) => one >= at);
    return next < 0 ? pitch.semitones.at(-1)! : pitch.semitones[next]!;
  };
  const options: Fm8SoundOptions = { pitch: 60 + transpose, velocity: PART_VELOCITY, seconds: PURE_NOISE_SECONDS, keyOffSeconds: PURE_NOISE_KEY_OFF, loopsStillUnder: RHYTHM_SECONDS, cornerSemitones: zFilter?.cornerSemitones ?? 0, levelDb: lfoStands(preset, plans, transpose), ...(held ? { held } : {}) };
  // What hisses only where it is struck hard is a sound that opens with the velocity, and has the operators for that.
  if (!(noiseShare(fm8Sound(preset, { ...options, velocity: PURE_NOISE_SOFT }).out) >= NOISY_SHARE)) return false;
  const as = (more: Partial<Fm8SoundOptions>): Float64Array => fm8Sound(preset, { ...options, ...more }).out;
  // Behind a filter it is judged by what the operators do at their full levels: a short strike of one is no tone.
  if (behind && !(noiseShare(as({})) >= NOISY_SHARE)) return false;
  // What goes into Z, which the FS1R's filter then has: its level is set by what comes out of the two.
  const open: Fm8Preset = { ...preset, globals: { ...preset.globals, filterBypass: 1 } };
  const before = (more: Partial<Fm8SoundOptions>): Float64Array => fm8Sound(open, { ...options, ...more }).out;
  const courses = through ? fitPureNoise(before({ held: true }), () => before(pitch ? { semitonesAt } : {})) : behind ? fitPureNoise(as({ held: true }), () => as(pitch ? { semitonesAt } : {})) : fitPureNoise(as({}), pitch ? () => as({ semitonesAt }) : undefined);
  if (courses.length === 0) return false;
  const passed = through ? passedDb(courses, before({ held: true }), as({ held: true }), zFilter!) : 0;
  const atKey = fs1rVelocityDb(loudest.velocity.ampVelSens - 7, PART_VELOCITY);
  host.hiss = courses.map(({ band, levels }): HissBand => {
    // The first reading is of the middle of a frame: what was before it goes on from it as the course does.
    const ahead = Math.floor(REFIT_FRAME / 2 / NOISE_COURSE_STEP);
    const before = Array.from({ length: ahead }, (_, step) => Math.min(0, levels[0]! + (ahead - step) * (levels[0]! - levels[1]!)));
    const envelope = held ? HELD : fitEg({ db: Float64Array.from([...before, ...levels]), frameSeconds: NOISE_COURSE_STEP, firstSeconds: REFIT_FRAME / 2 - ahead * NOISE_COURSE_STEP, keyOffSeconds: PURE_NOISE_KEY_OFF, gainDb: 0, floorDb: 60, lastSilent: true }).bytes;
    return { ...band, levelDb: band.levelDb + passed - atKey, envelope, ...(behind && !through ? { follows: clamp(zFilter!.keySlope, 0, 1) } : {}) };
  });
  if (behind && !through) for (const plan of plans) plan.filtered = false;
  for (const plan of plans) for (const slot of plan.slots) if (slot.carrier) slot.wanted *= PURE_NOISE_REST;
  return true;
}

/** Seconds FM8's sound is followed for the envelopes of its overtones, when the key goes up, and the step. */
const OVERTONE_SECONDS = 3;
const OVERTONE_KEY_OFF = 2;
const OVERTONE_STEP = 0.02;
const OVERTONE_DEEPEST_DB = 60;
/** FM8's sound about a frequency from the key on, half an octave to each side, in dB under its top. */
function overtoneCourses(preset: Fm8Preset, plans: readonly PartPlan[], transpose: number, zFilter: FilterPlan | null): (hz: number) => { course: Float64Array; at: (second: number) => number } {
  let frames: Float64Array[] | null = null;
  const known = new Map<number, { course: Float64Array; at: (second: number) => number }>();
  return (hz) => {
    const there = known.get(hz);
    if (there) return there;
    if (!frames) {
      const { out } = fm8Sound(preset, { pitch: 60 + transpose, velocity: PART_VELOCITY, seconds: OVERTONE_SECONDS, keyOffSeconds: OVERTONE_KEY_OFF, loopsStillUnder: RHYTHM_SECONDS, cornerSemitones: zFilter?.cornerSemitones ?? 0, levelDb: lfoStands(preset, plans, transpose) });
      frames = refitWanted(out, Array.from({ length: Math.floor((OVERTONE_SECONDS - REFIT_FRAME) / OVERTONE_STEP) }, (_, step) => step * OVERTONE_STEP));
    }
    const levels = frames.map((bands) => 10 * Math.log10(bands.reduce((sum, power, band) => sum + (refitBandEdges[band]! >= hz / Math.SQRT2 && refitBandEdges[band]! < hz * Math.SQRT2 ? power : 0), 0) + 1e-20));
    const top = Math.max(...levels);
    const course = Float64Array.from(levels, (level) => Math.max(-OVERTONE_DEEPEST_DB, level - top));
    const made = { course, at: (second: number) => course[clamp(Math.round((second - REFIT_FRAME / 2) / OVERTONE_STEP), 0, course.length - 1)]! };
    known.set(hz, made);
    return made;
  };
}

/** A preset of which only some reach Out. */
function onlyToOut(preset: Fm8Preset, passes: (from: number) => boolean): Fm8Preset {
  return { ...preset, corners: preset.corners.map((corner) => ({ ...corner, matrix: corner.matrix.map((row, from) => row.map((amount, to) => (to === OUT && !passes(from) ? 0 : amount))) })) as Fm8Preset["corners"] };
}

/**
 * The forms, levels and Feedback of all the parts set by what they make together (`refitSound`), against FM8's sound
 * from its laws at a few moments of a note on two keys.
 * @param lift what a carrier has more than FM8 for the place its part stands on
 */
function refitPlans(preset: Fm8Preset, plans: readonly PartPlan[], zFilter: FilterPlan | null, transpose: number, waveformOf: (operator: number) => number, lift: (plan: PartPlan, operator: number) => number, held: boolean, zone: VelocityZone | null, pair: FilterPair | null = null, meets = true): { offDb: number; byVelocity: boolean; overtones?: Overtone[] } | null {
  if (pureNoiseOf(preset, plans, zFilter, transpose, held)) return { offDb: 0, byVelocity: false };
  const reference = loudestCarrier(plans);
  const stillOf = (slot: Slot): number => CARRIER_AT_99 * (slot.carrier ? slot.wanted / reference : Math.min(1, slot.wanted / INDEX_AT_99) * 10 ** (-MODULATOR_COMP_DB / 20));
  const steps = Math.round(REFIT_SECONDS / REFIT_STEP);
  const coursesOf = new Map<Slot, Float64Array>();
  for (const plan of plans) {
    for (const slot of plan.slots) {
      if (!coursesOf.has(slot)) {
        coursesOf.set(slot, egTrack(egRegistersOf(slot.sound.envelopeOn(0).bytes), { samples: REFIT_SECONDS * 48000, step: REFIT_STEP * 48000, sampleRate: 48000 }).map((level) => (level > -90 ? 10 ** (level / 20) : 0)));
      }
    }
  }
  const slots = plans.flatMap((plan) => plan.slots);
  const heardNow = (): Float64Array => Float64Array.from({ length: steps }, (_, step) => Math.sqrt(slots.reduce((sum, slot) => sum + (slot.carrier ? (stillOf(slot) * slot.rest * coursesOf.get(slot)![step]!) ** 2 : 0), 0)));
  let heard = heardNow();
  const totalOf = (): number => heard.reduce((sum, one) => sum + one, 0);
  let total = totalOf();
  if (!(total > 0)) return null;
  /** By how much FM8's envelope stands over the slot's own, for the operators whose envelope no FS1R one is near. */
  const coursesFar = new Map<Slot, Float64Array>();
  if (!held) {
    for (const slot of slots) {
      const { envelope, parameters } = preset.operators[FM8_OPERATORS[slot.operator]!]!;
      const theirs = fm8EnvelopeLevels(fm8LoopStilledUnder(fm8EnvelopeShape(envelope, parameters), RHYTHM_SECONDS), { stepSeconds: REFIT_STEP, steps });
      const course = coursesOf.get(slot)!;
      const [top, most] = [Math.max(...course), Math.max(...theirs)];
      if (!(top > 0) || !(most > 0)) continue;
      const off = heard.reduce((sum, one, step) => sum + one * Math.abs(db(Math.max(course[step]! / top, ENVELOPE_FLOOR) / Math.max(theirs[step]! / most, ENVELOPE_FLOOR))), 0) / total;
      if (off <= REFIT_ENVELOPE_DB) continue;
      // A rhythm in a loop has no moment that stands for the sound.
      if (!fm8LoopIsFlat(fm8EnvelopeShape(envelope, parameters))) return null;
      // The sound at a moment is set as if the envelope were FM8's: what it is off is not for the levels to make up.
      const wanted = theirs.map((level) => (level / most) * top);
      coursesFar.set(slot, wanted.map((level, step) => Math.max(level, ENVELOPE_FLOOR * top) / Math.max(course[step]!, ENVELOPE_FLOOR * top)));
      coursesOf.set(slot, wanted);
    }
    // What is heard goes by the filter and by what bends what as well: FM8's sound itself says when.
    const { out } = fm8Sound(preset, { pitch: 60 + transpose, velocity: zone?.middle ?? PART_VELOCITY, seconds: REFIT_SECONDS, loopsStillUnder: RHYTHM_SECONDS, cornerSemitones: zFilter?.cornerSemitones ?? 0, levelDb: lfoStands(preset, plans, transpose) });
    const each = Math.round(REFIT_STEP * FM8_SOUND_RATE);
    const sounding = Float64Array.from({ length: steps }, (_, step) => Math.sqrt(out.subarray(step * each, (step + 1) * each).reduce((sum, one) => sum + one * one, 0)));
    if (sounding.some((one) => one > 0)) heard = sounding;
    else if (coursesFar.size > 0) heard = heardNow();
    total = totalOf();
    if (!(total > 0)) return null;
  }
  const moments: number[] = [];
  const level = (slot: Slot, at: number): number => Math.max(coursesOf.get(slot)![Math.round(at / REFIT_STEP)]!, 1e-3);
  /** Where the filter's envelope has the corner, in semitones. */
  const cornerAt = (second: number): number =>
    zFilter && zFilter.motion.egDepth !== 0 && plans.some((plan) => plan.filtered) ? EG_SEMITONES * fs1rFilterEgDepth(zFilter.motion.egDepth, zFilter.motion.egDepthVelSens, PART_VELOCITY) * filterEgAt(zFilter.motion, Float64Array.of(second), 60)[0]! : 0;
  // A peak that goes over the note lifts another partial at every moment, however weak that one is before it.
  const sweeps = zFilter !== null && !held && plans.some((plan) => plan.filtered) && peakSweeps(REFIT_FILTER_SECONDS.map((second) => zFilter.gainAt(REFIT_FILTER_HERTZ, second, zone?.middle ?? PART_VELOCITY)));
  const stretches = sweeps ? REFIT_SWEEP_STRETCHES : REFIT_STRETCHES;
  // A stroke that is over before the first moment there would be is looked at while it sounds.
  const over = slots.every((slot) => !slot.carrier || coursesOf.get(slot)![Math.round(REFIT_FIRST / REFIT_STEP)]! <= 1e-3 * Math.max(...coursesOf.get(slot)!));
  const soon = over ? REFIT_STEP : REFIT_FIRST;
  let [gone, stretch] = [0, 0];
  heard.forEach((one, step) => {
    gone += one;
    if (gone < ((stretch + 0.5) * total) / stretches) return;
    stretch++;
    const second = Math.max(soon, step * REFIT_STEP);
    if (!moments.some((other) => Math.abs(cornerAt(second) - cornerAt(other)) < SAME_CORNER && slots.every((slot) => Math.abs(db(level(slot, second) / level(slot, other))) < SAME_MOMENT_DB))) moments.push(second);
  });
  // An onset with more to it than the rest of the note is what the ear knows many a sound by.
  const onset = moments.length > 0 && moments[0]! > 2 * REFIT_ONSET && (slots.some((slot) => slot.wanted > 0 && moments.every((other) => Math.abs(db(level(slot, REFIT_ONSET) / level(slot, other))) > REFIT_ONSET_DB)) || moments.every((other) => Math.abs(cornerAt(REFIT_ONSET) - cornerAt(other)) > ONSET_CORNER));
  if (onset) moments.unshift(REFIT_ONSET);
  const saved = fm8SavedMatrix(preset);
  const feedsItself = (index: number): boolean => [0, 1, 2, 3, 4, 5].some((operator) => slots.some((slot) => slot.operator === operator) && fm8SelfIndex(saved.amounts[operator]![operator]!) > index);
  const noisy = feedsItself(NOISY_INDEX);
  const pitchless = feedsItself(PITCHLESS_INDEX);
  /** Whether any two of the operators drift against each other, or one hardly turns. */
  const hertz = slots.map((slot) => effectiveRatio(slot.sound, fm8NoteHz(60)) / (slot.form.multiple ?? 1));
  const drifting = hertz.some((one) => one > 0 && (one < SLOW_RATIO || !Number.isInteger(Math.round(1e5 * 12 * one) / 1e5)));
  // The copies of a Unison start their operators apart, but for those that turn in step.
  const { playing, stepOf } = stepsOfPlans(plans, preset.globals.unisonVoices);
  const apart = preset.globals.unisonVoices > 1 && new Set(stepOf).size > 1;
  const frames = refitFrames(noisy || drifting || apart);
  const notes = zone ? REFIT_NOTES.map(({ key }) => ({ key, velocity: zone.middle })) : REFIT_NOTES;
  const at = notes.flatMap(({ key, velocity }, note) => moments.slice(onset && note > 0 ? 1 : 0).map((second) => ({ key: key + transpose, velocity, second })));
  const trial = Math.floor(at.length / 2);
  const byVelocity = [0, 1, 2, 3, 4, 5, 6, 7].some((operator) => preset.operators[FM8_OPERATORS[operator]!]!.parameters.velocitySensitivity !== 0 && (operator < 6 ? slots.some((slot) => slot.operator === operator) : saved.amounts.some((row) => row[operator]! > 0)));
  const velocitiesFrom = at.length;
  if (byVelocity) {
    const loudest = moments.reduce((best, second) => (heard[Math.round(second / REFIT_STEP)]! > heard[Math.round(best / REFIT_STEP)]! ? second : best));
    at.push(...(zone ? zone.ends.map((velocity) => ({ key: 60, velocity, weight: 1 })) : REFIT_SOFT_AND_HARD).map(({ key, velocity }) => ({ key: key + transpose, velocity, second: loudest })));
  }
  let whole: Float64Array | null = null;
  let floorOptions: Fm8SoundOptions | null = null;
  // X's noise into an operator is a noise about its partials: the voiced operators are for what stands out of it.
  const hissing = saved.noise && preset.globals.saturatorBypass === 0 && [0, 1, 2, 3, 4, 5].some((operator) => saved.amounts[X]![operator]! > 0 && slots.some((slot) => slot.operator === operator));
  /** FM8's spectrum in the views the noise between the partials is looked at in: the one the rest is set by, and a soft and a hard note. */
  const floors: { view: number; spectrum: Float64Array }[] = [];
  /** An LFO on the levels spreads what lies between the partials, in FM8 and here: the noise is looked at with both of them. */
  const tremolo = FM8_OPERATORS.slice(0, 7).some((name) => ([1, 2] as const).some((n) => fm8Lfo(preset, n) && fm8LfoDepth(preset.operators[name]!.parameters, n) !== 0));
  /** FM8 with only what goes round Z on its way out, and with only what comes from Z. */
  const parted = plans.some((plan) => plan.filtered) && plans.some((plan) => !plan.filtered) ? { beside: onlyToOut(preset, (from) => from !== Z), behind: onlyToOut(preset, (from) => from === Z) } : null;
  const views = at.map(({ key, velocity, second }, view): RefitView => {
    const options: Fm8SoundOptions = { pitch: key, velocity, seconds: REFIT_LAST, loopsStillUnder: RHYTHM_SECONDS, cornerSemitones: zFilter?.cornerSemitonesAt(second) ?? 0, levelDb: lfoStands(preset, plans, transpose), ...(hissing ? { noise: "operators" } : {}), ...(held ? { held } : { frozenAt: second }) };
    const { out } = fm8Sound(preset, options);
    if (view === trial) [whole, floorOptions] = [out, tremolo ? { ...options, levelDb: undefined, lfos: true } : options];
    const tonal = hissing ? tonalShares(out, fm8Sound(preset, { ...options, noise: undefined }).out) : NOTHING_BUT_TONES;
    if (view === trial || view >= velocitiesFrom) floors.push({ view, spectrum: floorSpectrum(tremolo ? fm8Sound(preset, { ...options, levelDb: undefined, lfos: true }).out : out) });
    return { ...(view >= velocitiesFrom ? { weight: zone ? 1 : REFIT_SOFT_AND_HARD[view - velocitiesFrom]!.weight } : {}), frames, wanted: refitWanted(out, frames).map((bands) => bands.map((power, band) => power * tonal[band]! * (CARRIER_AT_99 / reference) ** 2)), velocity, second, keyCutoff: zFilter ? fs1rFilterKeyCutoff(zFilter.keyDepth, key - transpose - 60) : 0 };
  });
  const played = new Map(at.map(({ key }) => [key, plannedParts(plans, zFilter, key, reference, moments, null)]));
  const filter = zFilter && { type: zFilter.fit.type, resonance: zFilter.fit.resonance, cutoff: zFilter.motion.cutoff, egDepth: zFilter.motion.egDepth, egDepthVelSens: zFilter.motion.egDepthVelSens, egLevels: zFilter.motion.egLevels, egTimes: zFilter.motion.egTimes, ...(pair ? { pair: at.map(({ key, velocity, second }) => pairPower(pair.filters, refitHertz, second, velocity, key - 60)) } : {}) };
  /** The operators that are no plain sine. */
  const unlike = (operator: number): boolean => waveformOf(operator) !== 0 || saved.amounts[operator]![operator]! > 0;
  /** An operator the saturator gives overtones of its own. */
  const bends = (operator: number): boolean => preset.globals.saturatorBypass === 0 && saved.amounts[operator]![X]! > 0;
  /** A part of a zone that goes round the filter the other goes through. */
  const besideZones = (plan: PartPlan): boolean => zone !== null && !plan.filtered && plans.some((one) => one.filtered);
  const parts = plans.map((plan, p): RefitPart => {
    const views = at.map(({ key, second }) => ({ part: played.get(key)![p]!, moment: moments.indexOf(second) }));
    return {
      algorithm: views[0]!.part.algorithm,
      feedback: views[0]!.part.feedback,
      filter: plan.filtered ? filter : null,
      operators: plan.slots.map((slot, i): RefitOperator => {
        const multiple = slot.form.multiple ?? 1;
        const still = stillOf(slot);
        const { form, skirt, resonance, hz } = views[0]!.part.operators[i]!;
        const amplitude = still / (slot.carrier ? lift(plan, slot.operator) : 1);
        // Bent by nothing it has the form and the level its waveform asks for by itself. In a sum of such carriers others
        // may come nearer, but only for as long as all of them stand as they started. With a Unison they do not.
        const alone = preset.globals.unisonVoices > 1 && slot.carrier && saved.amounts[slot.operator]![slot.operator]! === 0 && !plan.algorithm.links.some(([from, to]) => to === slot.at && from !== to && plan.slots.some((other) => other.at === from && other.wanted > 0));
        // Beside a zone's filter one that stands still only turns its phase, and adds nothing to its partials.
        const stands = (other: Slot): boolean => besideZones(plan) && views[0]!.part.operators[plan.slots.indexOf(other)]!.hz < SLOW_RATIO * fm8NoteHz(at[0]!.key);
        const besides = plan.algorithm.links.some(([from, to]) => from !== to && (from === slot.at || to === slot.at) && plan.slots.some((other) => other.at === (from === slot.at ? to : from) && unlike(other.operator) && !stands(other)));
        return {
          at: slot.at,
          ...(apart ? { apart: stepOf[playing.indexOf(slot)] ?? 0 } : {}),
          form,
          skirt,
          resonance,
          multiple,
          amplitude,
          most: slot.carrier ? amplitude * REFIT_CARRIER_MOST : CARRIER_AT_99 * 10 ** (-(MODULATOR_COMP_DB + slot.key.riseDb) / 20),
          hz: views.map(({ part }) => part.operators[i]!.hz / multiple),
          level: views.map(({ part, moment }) => (still > 0 ? (part.operators[i]!.amplitude[moment]! / still) * (coursesFar.get(slot)?.[Math.min(steps - 1, Math.round(moments[moment]! / REFIT_STEP))] ?? 1) : 0)),
          velocitySens: slot.velocity.ampVelSens - 7,
          highest: (HIGHEST_RATIO / 2 ** plan.octaves) * (fm8NoteHz(at[0]!.key) / (hz / multiple)),
          stays: alone,
          // Beside a filter that shuts, overtones it is given in place of the filter's stay behind when those are gone.
          plain: !alone && !besideZones(plan) && slot.form.form !== FORM.formant && hz >= SLOW_RATIO * fm8NoteHz(at[0]!.key),
          fixed: alone || slot.form.form === FORM.formant || hz < SLOW_RATIO * fm8NoteHz(at[0]!.key) || (!unlike(slot.operator) && !besides && !(plan.filtered && bends(slot.operator))),
        };
      }),
    };
  });
  const ways = filter && !pair
    ? (zone ? [zone.middle, ...zone.ends] : FILTERS_VELOCITIES).flatMap((velocity) =>
        (held ? [0.3] : REFIT_FILTER_SECONDS).map((second) => ({ second, velocity, weight: Math.max(0.1, Math.sqrt(zFilter!.heardAt(second, velocity))), wanted: zFilter!.gainAt(REFIT_FILTER_HERTZ, second, velocity) })),
      )
    : [];
  const found = refitSound(parts, views, CARRIER_AT_99, HEADROOM / CARRIER_AT_99, trial, byVelocity, ways, meets && !pitchless, zFilter?.byEar ? zFilter.heardOff : null);
  /** What the parts want in level to be as loud as FM8 over whole notes at the velocities of the set, in dB. */
  function wholeNoteTrim(): number {
    const samples = Math.round((REFIT_SECONDS - 2 * REFIT_STEP) * FM8_SOUND_RATE);
    const frame = BEFORE_FRAME;
    const count = Math.floor(samples / frame);
    const [scale, gain] = [(CARRIER_AT_99 / reference) ** 2, 10 ** (found.gainDb / 10)];
    const trims = [zone!.middle, ...zone!.ends].flatMap((velocity) => {
      const view = at.findIndex((one) => one.key === 60 + transpose && one.velocity === velocity);
      if (view < 0) return [];
      const moment = Math.min(steps - 1, Math.round(at[view]!.second / REFIT_STEP));
      const sways = new Map<Slot, Float64Array>();
      const envelopes: RefitSway = (p, place, _view, length) => {
        const slot = plans[p]!.slots.find((one) => one.at === place)!;
        const course = coursesOf.get(slot)!;
        let downDb = sways.get(slot);
        if (downDb?.length !== length) {
          const plays = course.map((level, step) => db(Math.max(1e-5, level / (coursesFar.get(slot)?.[step] ?? 1))));
          const from = db(Math.max(1e-3, course[moment]!));
          downDb = new Float64Array(length);
          for (let n = 0; n < downDb.length; n++) downDb[n] = from - plays[Math.min(steps - 1, Math.max(0, Math.round((n - (length - samples)) / FM8_SOUND_RATE / REFIT_STEP)))]!;
          sways.set(slot, downDb);
        }
        return { name: `whole ${slots.indexOf(slot)} ${view}`, downDb };
      };
      const { out } = fm8Sound(preset, { pitch: 60 + transpose, velocity, seconds: samples / FM8_SOUND_RATE, loopsStillUnder: RHYTHM_SECONDS, cornerSemitones: zFilter!.cornerSemitones, levelDb: lfoStands(preset, plans, transpose) });
      const theirs = Array.from(spectra(out, frame, frame), (bins) => Float64Array.from(bins, (bin) => bin * bin * scale));
      const ours = theirs.map((row) => new Float64Array(row.length));
      const filter = found.parts.find((part) => part.filter)?.filter;
      const hertz = Float64Array.from(theirs[0]!, (_, bin) => Math.max(10, (bin * FM8_SOUND_RATE) / frame));
      const ear = hertz.map(earWeight);
      for (const { sound, leaves } of found.sounds(samples, view, envelopes)) {
        Array.from(spectra(sound, frame, frame)).slice(0, count).forEach((bins, j) => {
          const second = ((j + 0.5) * frame) / FM8_SOUND_RATE;
          const passes = leaves && filter ? filterResponse(cutoffPlace(filter.cutoff + views[view]!.keyCutoff, filter.egDepth === 0 ? 0 : EG_SEMITONES * fs1rFilterEgDepth(filter.egDepth, filter.egDepthVelSens, velocity) * filterEgAt(filter, Float64Array.of(second), 60)[0]!), filter.resonance, filter.type, hertz) : null;
          bins.forEach((bin, i) => (ours[j]![i] = ours[j]![i]! + bin * bin * gain * (passes ? passes[i]! ** 2 : 1)));
        });
      }
      const loud = (rows: readonly Float64Array[]): number => rows.slice(0, count).reduce((sum, row) => sum + row.reduce((one, power, i) => one + power * ear[i]!, 0), 0);
      const [wanted, has] = [loud(theirs), loud(ours)];
      return wanted > 0 && has > 0 ? [10 * Math.log10(wanted / has)] : [];
    });
    return trims.length > 0 ? trims.reduce((sum, one) => sum + one, 0) / trims.length : 0;
  }
  const filterNow = found.parts.find((part) => part.filter)?.filter;
  if (zFilter && filterNow && !pair) {
    const { type, resonance, ...motion } = filterNow;
    Object.assign(zFilter.fit, { type, resonance });
    Object.assign(zFilter.motion, motion);
  }
  // The levels are right at the moments that were looked at. The sets for the velocities are to stand right to each other
  // over the note, however the filter goes between them.
  const trimDb = zone && zFilter && plans.some((plan) => plan.filtered) && !pair && !held ? wholeNoteTrim() : 0;
  // A part beside the filter has the hiss: through the filter it would be another.
  const open = plans.filter((plan) => !plan.filtered && plan.slots.some((slot) => slot.carrier && slot.wanted > 0));
  if (whole && open.length > 0) {
    const scale = (reference / CARRIER_AT_99) ** 2 / frames.length;
    const wanted = views[trial]!.wanted.reduce((sum, bands) => sum.map((power, band) => power + bands[band]! * scale), new Float64Array(views[trial]!.wanted[0]!.length));
    const bands = fitHiss(whole, wanted, found.short.map((power) => power * scale * frames.length));
    if (bands.length > 0) {
      const host = open.sort((a, b) => loudestCarrier([b]) - loudestCarrier([a]))[0]!;
      const { algorithm, operators } = found.parts[plans.indexOf(host)]!;
      const loudest = operators.filter(({ at: place }) => routingOf(algorithm).carrier[place]).reduce((best, one) => (one.amplitude > best.amplitude ? one : best));
      // It is what the sound has at the moment and the velocity of that view, and the operator is set without either.
      const down = db(Math.max(1e-3, loudest.level[trial]!));
      const notes = views.map(({ velocity }, view) => ({ velocity, wanted: found.seen[view]!.wanted }));
      host.hiss = bands.map((band) => {
        const { downDb, velocitySens } = followHiss(band, notes, trial);
        return { ...band, levelDb: band.levelDb - downDb - down - fs1rVelocityDb(velocitySens, views[trial]!.velocity), velocitySens };
      });
    }
  }
  if (whole && !plans.some((plan) => plan.hiss)) {
    const unit = (reference / CARRIER_AT_99) ** 2 * 10 ** (found.gainDb / 10);
    // LFO1 goes through the operators in steps, which are a noise of its own.
    const swayOf: RefitSway | undefined = tremolo ? (p, place, view, samples, from) => {
      const plan = plans[p]!;
      const { lfo1, ampModSens } = plan.motion;
      const sens = ampModSens.get(plan.slots.find((slot) => slot.at === place)?.operator ?? -1) ?? 0;
      if (!lfo1 || lfo1.ampDepth === 0 || sens === 0) return undefined;
      const start = (held ? 0 : at[view]!.second) + from;
      return { name: `${lfo1.wave} ${lfo1.speed} ${lfo1.ampDepth} ${sens} ${start}`, downDb: lfo1Course(lfo1, sens, start, samples, FM8_SOUND_RATE) };
    } : undefined;
    const sounds = floors.map(({ view }) => found.sounds(REFIT_LAST * FM8_SOUND_RATE, view, swayOf));
    const sounding = plans.filter((plan) => plan.slots.some((slot) => slot.carrier && slot.wanted > 0)).sort((a, b) => loudestCarrier([b]) - loudestCarrier([a]));
    // It goes the way it has in FM8: one that Z lets through would stay behind beside the filter when that shuts.
    const goesThrough = parted !== null && noiseLoudness(floorBands(floorSpectrum(fm8Sound(parted.behind, floorOptions!).out), true)) > noiseLoudness(floorBands(floorSpectrum(fm8Sound(parted.beside, floorOptions!).out), true));
    const host = sounding.find((plan) => plan.filtered === goesThrough) ?? sounding[0];
    const leaves = sounds.map((parts) => (host?.filtered ? parts.find((one) => one.leaves)?.leaves : null));
    if (host && !leaves.includes(undefined)) {
      const notes = floors.map(({ view, spectrum }, k): FloorAt => {
        const ours = sounds[k]!.map(({ sound, leaves }) => floorBehind(floorSpectrum(sound), leaves)).reduce((sum, power) => sum.map((one, bin) => one + power[bin]!), new Float64Array(spectrum.length)).map((power) => power * unit);
        return { velocity: at[view]!.velocity, floor: floorBands(spectrum, true), all: floorBands(spectrum, false), ours: floorBands(ours, true) };
      });
      const left = leaves.map((gain) => gain && Float64Array.from(NOISE_BAND_EDGES.slice(1), (high, band) => gain[Math.min(gain.length - 1, Math.round(Math.sqrt(high * NOISE_BAND_EDGES[band]!) / refitHertz[1]!))]!));
      const { bands, velocitySens, at: fitted } = fitFloor(notes, left as (Float64Array | null)[]);
      const { view, spectrum } = floors[fitted]!;
      if (bands.length > 0) {
        const { key, velocity } = at[view]!;
        const carrier = found.parts[plans.indexOf(host)]!.operators.filter(({ at: place }) => routingOf(found.parts[plans.indexOf(host)]!.algorithm).carrier[place]).reduce((best, one) => (one.amplitude > best.amplitude ? one : best));
        const sens = velocitySens ?? carrier.velocitySens;
        let down = fs1rVelocityDb(sens, velocity);
        let envelope: HissBand["envelope"] = HELD;
        if (!held) {
          // By how much the floor stands over the carrier's envelope, with every envelope standing where it is at a
          // moment: in a sound that moves, a transform has the partials' own smear between them.
          const loud = host.slots[found.parts[plans.indexOf(host)]!.operators.indexOf(carrier)]!;
          const { envelope: points, parameters } = preset.operators[FM8_OPERATORS[loud.operator]!]!;
          const carries = Float64Array.from(fm8EnvelopeLevels(fm8LoopStilledUnder(fm8EnvelopeShape(points, parameters), RHYTHM_SECONDS), { stepSeconds: FLOOR_STEP, steps: Math.round(FLOOR_SECONDS / FLOOR_STEP), keyOffSeconds: FLOOR_KEY_OFF }), (level) => Math.max(-60, db(Math.max(level, 1e-6))));
          const carriesAt = (moment: number): number => carries[Math.min(carries.length - 1, Math.floor(moment / FLOOR_STEP))]!;
          const over = FLOOR_MOMENTS.map((moment) => floorLevel(floorBands(floorSpectrum(fm8Sound(preset, { pitch: key, velocity, seconds: FLOOR_READ, loopsStillUnder: RHYTHM_SECONDS, cornerSemitones: zFilter?.cornerSemitonesAt(moment) ?? 0, ...(tremolo ? { lfos: true } : { levelDb: lfoStands(preset, plans, transpose) }), ...(hissing ? { noise: "operators" } : {}), frozenAt: moment }).out), true), bands) - carriesAt(moment));
          const course = carries.map((level, step) => {
            const moment = clamp((step + 0.5) * FLOOR_STEP, FLOOR_MOMENTS[0]!, FLOOR_MOMENTS.at(-1)!);
            const next = Math.max(1, FLOOR_MOMENTS.findIndex((one) => one >= moment));
            const [from, to] = [FLOOR_MOMENTS[next - 1]!, FLOOR_MOMENTS[next]!];
            return level + over[next - 1]! + ((over[next]! - over[next - 1]!) * (moment - from)) / (to - from);
          });
          const top = Math.max(...course);
          envelope = fitEg({ db: course.map((level) => Math.max(-60, level - top)), frameSeconds: FLOOR_STEP, firstSeconds: FLOOR_STEP / 2, keyOffSeconds: FLOOR_KEY_OFF, gainDb: 0, floorDb: 60, lastSilent: true }).bytes;
          down += Math.max(-FLOOR_LIFT_DB, floorLevel(floorBands(spectrum, true), bands) - top);
        }
        host.hiss = bands.map((band) => ({ ...band, levelDb: band.levelDb - down, envelope, velocitySens: sens }));
      }
    }
  }
  plans.forEach((plan, p) => {
    const [was, is] = [parts[p]!, found.parts[p]!];
    plan.feedback = is.feedback;
    const source = plan.slots.findIndex((slot) => slot.carrier && slot.at === plan.algorithm.loop?.[0]);
    if (source >= 0 && is.feedback > 0) plan.fed = { slot: plan.slots[source]!, amplitude: is.operators[source]!.amplitude };
    plan.slots.forEach((slot, i) => {
      const [from, to] = [was.operators[i]!, is.operators[i]!];
      if (from.amplitude > 0) slot.wanted = (slot.carrier ? slot.wanted * 10 ** ((found.gainDb + trimDb) / 20) : Math.min(INDEX_AT_99, slot.wanted)) * (to.amplitude / from.amplitude);
      if (to.velocitySens !== from.velocitySens) {
        const shiftDb = slot.velocity.shiftDb + fs1rVelocityDb(from.velocitySens, PART_VELOCITY) - fs1rVelocityDb(to.velocitySens, PART_VELOCITY);
        slot.velocity = { ...slot.velocity, ampVelSens: to.velocitySens + 7, shiftDb, topDb: fs1rVelocityDb(to.velocitySens, 127) };
      }
      if (to.form !== from.form || to.skirt !== from.skirt || to.resonance !== from.resonance || to.multiple !== from.multiple) {
        slot.sound = multipleOf(slot.sound, to.multiple / from.multiple);
        slot.form = { form: to.form, skirt: to.skirt, resonance: to.resonance, multiple: to.multiple, gainDb: 0, errorDb: slot.form.errorDb };
      }
    });
  });
  // What is short of overtones after all has them on operators of their own.
  const overtones = fitOvertones(
    at.map(({ key, velocity, second }, view) => ({ noteHz: fm8NoteHz(key), velocity, second: held ? 0.3 : second, weight: views[view]!.weight ?? 1, ...found.seen[view]! })).filter((view) => view.wanted !== undefined),
    frames.length,
    VOICE_OPERATORS,
    held ? () => ({ course: new Float64Array(1), at: () => 0 }) : overtoneCourses(preset, plans, transpose, zFilter),
  ).map((one): Overtone => ({ ...one, amplitude: (one.amplitude * reference) / CARRIER_AT_99 }));
  return { offDb: found.after, byVelocity, overtones };
}

/** The saturator's tones that the parts do not have, each with the envelope nearest its course. */
function addedTones(added: readonly Fm8AddedTone[], plans: readonly PartPlan[], zFilter: FilterPlan | null, held: boolean, pitch: number): ToneSlot[] {
  if (added.length === 0) return [];
  const middleC = fm8NoteHz(pitch);
  const there = plannedLevels(plans, zFilter, pitch, added.map((tone) => tone.hz));
  const missing = added.flatMap((tone, i): (ToneSlot & { short: number })[] => {
    const ratio = tone.hz / middleC;
    if (ratio < SLOW_RATIO || ratio > HIGHEST_RATIO) return [];
    const top = Math.max(...tone.levels);
    // How far the parts are under it over the note, where it is loud.
    let [short, count] = [0, 0];
    PART_MOMENTS.forEach((second, moment) => {
      const level = tone.levels[clamp(Math.round((second - ADDED_FROM_SECONDS) / ADDED_FRAME_SECONDS), 0, tone.levels.length - 1)]!;
      const weight = 10 ** ((level - top) / 20);
      short += weight * Math.min(40, level - db(Math.max(1e-6, there[moment]![i]!)));
      count += weight;
    });
    if (short / count < TONE_MISSING_DB) return [];
    const wanted = 10 ** ((top - tone.velocityDb) / 20);
    if (held) return [{ ...tone, wanted, envelope: HELD, short: short / count }];
    const { bytes } = fitEg({ db: tone.levels, frameSeconds: ADDED_FRAME_SECONDS, firstSeconds: ADDED_FROM_SECONDS, keyOffSeconds: ADDED_KEY_OFF_SECONDS, gainDb: top, floorDb: 50, lastSilent: true });
    return [{ ...tone, wanted, envelope: bytes, short: short / count }];
  });
  return missing.sort((a, b) => b.wanted - a.wanted).slice(0, VOICE_OPERATORS);
}

/** What X's saturator makes of the operators that pass it. */
interface SaturatorPlan {
  /** By operator A to F: its frequency at middle C where it sends into X, 0 where it does not. */
  hertz: number[];
  through: Fm8ThroughX;
  /** The gains of the operators that send into X, in dB: the least and the most. */
  leastDb: number;
  mostDb: number;
  /** The gain a signal far under the top has, in dB. */
  openDb: number;
  /** What the saturator adds beside the operators' own partials, as a power against theirs, in dB. */
  addedDb: number;
  /**
   * By operator A to F: how much louder than by a wire the operator is heard at a level against its top, with
   * every operator in the saturator at that level and X's own gain behind it; null where it does not pass X.
   */
  held: (Fm8LevelLift | null)[];
  /**
   * By operator A to F: the form of a sine as the saturator leaves it, with what it adds of the sine's own harmonics;
   * null where most of the operator goes past X.
   */
  formOf(operator: number): Fm8FormChoice | null;
  /** The most the saturator holds any of them up under its top, in dB. */
  holdsDb: number;
  /** X's own laws, which go for what leaves it: its velocity sensitivity, its key scaling and its envelope. */
  behind: { sensitivity: number; keyScaling: Fm8KeyScaling | null; envelope: Fm8EnvelopeShape | null };
}

/**
 * The gains of a pass through X's saturator, with the operators that send into it as sines at middle C at the
 * level they send at their loudest. Null where the saturator is bypassed or nothing goes into it: with the
 * bypass on X is a wire, and its own velocity sensitivity does nothing either (scripts/laws.ts, the hold probes).
 */
function saturatorPlanOf(preset: Fm8Preset, saved: Fm8SavedMatrix, zFilter: FilterPlan | null, middleC: number, held: boolean): SaturatorPlan | null {
  if (preset.globals.saturatorBypass !== 0) return null;
  const into = fm8IntoX(saved, zFilter ? zFilter.through : preset.globals.filterBypass !== 0);
  if (!into.some((amplitude) => amplitude > 0)) return null;
  const at = fm8GlobalsAt(preset);
  const setting: Fm8XSetting = {
    noiseCutoff: 0,
    noiseResonance: 0,
    noiseAmplitude: 0,
    saturatorGain: at.saturatorGain,
    saturatorLevel: at.saturatorLevel,
    saturatorAsymmetry: at.saturatorAsymmetry,
    bypass: false,
  };
  const senders = into.map((amplitude, operator) => {
    return { hz: clamp(fm8OperatorHz(preset, operator, middleC), 1, 20000), amplitude };
  });
  const pass = fm8SaturatorPass(setting, senders);
  const sent = pass.gains.filter((_, operator) => into[operator]! > 0);
  // An operator that sends nothing into X itself comes round at what a small signal keeps.
  const through = into.map((amplitude, operator) => (amplitude > 0 ? pass.gains[operator]! : pass.slope));
  // The same sound at other levels, every operator in the saturator moved alike: what the saturator's gain on
  // each is then, against its gain at the top.
  const passes = HOLD_LEVELS_DB.map((level) => (level === 0 ? pass : fm8SaturatorPass(setting, senders, 10 ** (level / 20), HOLD_SAMPLES)));
  const throughZ = zFilter ? zFilter.through : preset.globals.filterBypass !== 0;
  const beside = fm8WiredGains(saved, throughZ, [0, 0, 0, 0, 0, 0]);
  const whole = fm8WiredGains(saved, throughZ, through);
  let holdsDb = 0;
  const lifts = into.map((amplitude, operator): Fm8LevelLift | null => {
    if (amplitude <= 0 || !(pass.gains[operator]! > 0)) return null;
    // Where the operator is heard: at Out if it goes there, in the operators it modulates otherwise.
    const heard = (gains: readonly number[]): number => (whole[operator]![6]! > 0 ? gains[6]! : gains.slice(0, 6).reduce((sum, gain) => sum + gain, 0));
    const all = heard(whole[operator]!);
    if (!(all > 0)) return null;
    // The share of it that passed X; the rest goes by a wire, at every level alike.
    const share = clamp(1 - heard(beside[operator]!) / all, 0, 1);
    if (share <= 0) return null;
    const ratios = passes.map((at) => db(Math.max(at.gains[operator]!, 1e-9) / pass.gains[operator]!));
    const ratioAt = (levelDb: number): number => {
      if (levelDb >= HOLD_LEVELS_DB[0]!) return ratios[0]!;
      for (let at = 1; at < HOLD_LEVELS_DB.length; at++) {
        if (levelDb < HOLD_LEVELS_DB[at]!) continue;
        const along = (levelDb - HOLD_LEVELS_DB[at]!) / (HOLD_LEVELS_DB[at - 1]! - HOLD_LEVELS_DB[at]!);
        return ratios[at]! + along * (ratios[at - 1]! - ratios[at]!);
      }
      return ratios[ratios.length - 1]!;
    };
    const lift = (levelDb: number, behindDb = 0): number => db(Math.max(1e-9, 1 - share + share * 10 ** ((ratioAt(levelDb) + behindDb) / 20)));
    holdsDb = Math.max(holdsDb, ...HOLD_LEVELS_DB.filter((level) => level <= 0).map((level) => lift(level)));
    return { key: `${operator}:${share.toFixed(4)}:${ratios.map((ratio) => ratio.toFixed(2)).join(",")}`, db: lift };
  });
  const x = preset.operators.X;
  const forms = new Map<number, Fm8FormChoice | null>();
  const formOf = (operator: number): Fm8FormChoice | null => {
    if (!forms.has(operator)) {
      const mostly = into[operator]! > 0 && beside[operator]![6]! < whole[operator]![6]! / 2;
      forms.set(operator, mostly ? nearestForm(fm8SaturatedHarmonics(setting, senders, operator, FORM_HARMONICS, pass.added)) : null);
    }
    return forms.get(operator)!;
  };
  return {
    hertz: senders.map(({ amplitude }, operator) => (amplitude > 0 ? fm8OperatorHz(preset, operator, middleC) : 0)),
    through,
    formOf,
    leastDb: db(Math.min(...sent)),
    mostDb: db(Math.max(...sent)),
    openDb: db(fm8SaturatorShape(setting).gain),
    addedDb: 10 * Math.log10(Math.max(pass.added, 1e-12)),
    held: lifts,
    holdsDb,
    behind: { sensitivity: x.parameters.velocitySensitivity, keyScaling: x.keyScaling, envelope: held ? null : fm8EnvelopeShape(x.envelope, x.parameters) },
  };
}

const UNVOICED_OPERATORS = 8;

/** A noise's unvoiced operators on one part. */
interface NoiseBands {
  /** Those that stand, then those whose centres go with the key. */
  bands: { band: Fs1rNoiseBand; follows: boolean }[];
  /** The operators' power together before the part's filter, 1 the square of an operator's amplitude at an amount of 100. */
  fittedPower: number;
  notes: Fm8ConversionNote[];
}

/** X's noise as unvoiced operators, and what X sends on of it. */
interface NoisePlan {
  /** Whether any of the noise is for operators to carry. */
  carried: boolean;
  /**
   * The unvoiced operators on a part: nearest the noise as it is, or, on a part with Z's filter, nearest what Z
   * leaves of the noise once the part's filter has had them.
   */
  on(filter: FilterPlan | null): NoiseBands;
  envelope: EnvelopeBytes;
  envelopeOn(shift: number): TimedEnvelope;
  velocity: Fm8VelocityFit;
  key: UnvoicedKeyFit;
  /** What of the noise reaches Out beside Z, and through Z where Z is a filter, as gains. */
  straight: number;
  throughZ: number;
  notes: Fm8ConversionNote[];
}

/**
 * X's noise as it leaves the saturator, on unvoiced operators, with X's envelope, velocity sensitivity and key
 * scaling. Null where there is none to hear: X off or its Noise Amplitude at 0, the Saturator Bypass on, which
 * takes the noise away, or an envelope that stays at zero.
 */
function noisePlanOf(preset: Fm8Preset, saved: Fm8SavedMatrix, graph: Fm8FmGraph, zFilter: FilterPlan | null, middleC: number, held: boolean): NoisePlan | null {
  if (!saved.noise || preset.globals.saturatorBypass !== 0) return null;
  const gain = (from: number, to: number): number => (saved.amounts[from]![to]! / 100) ** 2;
  const at = fm8GlobalsAt(preset);
  const setting: Fm8XSetting = {
    noiseCutoff: at.noiseCutoff,
    noiseResonance: at.noiseResonance,
    noiseAmplitude: at.noiseAmplitude,
    saturatorGain: at.saturatorGain,
    saturatorLevel: at.saturatorLevel,
    saturatorAsymmetry: at.saturatorAsymmetry,
    bypass: false,
  };
  const x = preset.operators.X;
  const noteEnds = noteEndSeconds(preset, saved);
  const envelope = held ? HELD : envelopeBytes(fm8EnvelopeShape(x.envelope, x.parameters), noteEnds);
  if (envelope === null) return null;
  const envelopeOn = (shift: number): TimedEnvelope => timed(x.parameters.envelopeKeyboardScaling, shift, envelope, (rateScale) => envelopeBytes(fm8EnvelopeShape(x.envelope, x.parameters), noteEnds, null, null, rateScale));

  // What the operators send into the same saturator, as sines at middle C at the level they send at their loudest.
  const senders: Fm8XSender[] = [];
  for (let operator = 0; operator < 6; operator++) {
    if (!saved.on[operator] || !(saved.amounts[operator]![X]! > 0)) continue;
    const { ratio, offset } = fm8OperatorAt(preset, operator);
    const keyHz = ratio * middleC;
    const hz = keyHz + offset;
    if (hz >= 1 && hz <= 20000) senders.push({ hz, keyHz: clamp(keyHz, 0, hz), amplitude: gain(operator, X) });
  }
  const parts = fm8NoiseParts(setting, senders);
  const power = parts.standing.reduce((sum, value, band) => sum + value + parts.moving[band]!, 0);
  if (!(power > 0)) return null;

  const notes: Fm8ConversionNote[] = [];
  const viaZ = gain(X, Z) * gain(Z, OUT);
  const straight = gain(X, OUT) + (zFilter ? 0 : viaZ);
  const throughZ = zFilter ? viaZ * zFilter.through.toOut : 0;
  // Noise into an operator: nothing modulates with noise on the FS1R.
  const rms = Math.sqrt(power);
  const into = graph.operators.filter((operator) => saved.amounts[X]![operator]! > 0);
  if (into.length > 0) {
    const most = Math.max(...into.map((operator) => fm8Index(saved.amounts[X]![operator]!) * rms));
    notes.push({
      item: "noise into operators",
      outcome: "dropped",
      weight: most > NOISE_INTO_MINOR_RAD ? "major" : "minor",
      text: `X's noise into ${into.map(letter).join(", ")} moves a phase by up to ${most.toFixed(2)} rad rms; no noise modulates an operator on the FS1R`,
    });
  }
  const nothing: NoiseBands = { bands: [], fittedPower: 0, notes: [] };
  const none: NoisePlan = { carried: false, on: () => nothing, envelope, envelopeOn, velocity: fitVelocity(0), key: fitUnvoicedKeyScaling(null), straight: 0, throughZ: 0, notes };
  if (!(straight + throughZ > 0)) return none;

  // A noise with its corner under 20 Hz about the operators' partials is narrower than any band of noise: the
  // operators' level and colour moving slowly.
  const slow = fm8NoiseCutoffHz(setting.noiseCutoff) < SLOW_NOISE_HZ;
  const goes = noiseLoudness(parts.moving) >= NOISE_MOVING_FROM * (noiseLoudness(parts.standing) + noiseLoudness(parts.moving));
  if (goes && slow) {
    const against = 10 * Math.log10(noiseLoudness(parts.moving) / Math.max(noiseLoudness(parts.tone), 1e-30));
    notes.push({
      item: "noise",
      outcome: "dropped",
      weight: against > SLOW_NOISE_COUNTS_DB ? "major" : "minor",
      text: `X's noise has its corner at ${fm8NoiseCutoffHz(setting.noiseCutoff).toFixed(1)} Hz: about the partials of the operators in the saturator it is a slow movement of them and no noise, ${against.toFixed(0)} dB against what they leave the saturator as; it is left out`,
    });
  }
  // A centre on the partial of the operator that sends most.
  const loudest = senders.reduce((most, sender) => (sender.amplitude > most.amplitude ? sender : most), senders[0] ?? { hz: 0, amplitude: 0 });
  const fits = new Map<FilterPlan | null, NoiseBands>();
  const on = (filter: FilterPlan | null): NoiseBands => {
    const known = fits.get(filter);
    if (known) return known;
    const through = filter ? filter.heard : null;
    const loudness = (powers: Float64Array): number => noiseLoudness(through ? powers.map((value, band) => value * through.noise[band]!) : powers);
    // What goes with the key has operators of its own where it is enough of the noise; else all of it stands.
    let standing: Float64Array | null = parts.standing;
    let moving: Float64Array | null = parts.moving;
    const standsLoud = loudness(parts.standing);
    const movesLoud = loudness(parts.moving);
    if (movesLoud < NOISE_MOVING_FROM * (standsLoud + movesLoud)) {
      standing = parts.standing.map((value, band) => value + parts.moving[band]!);
      moving = null;
    } else {
      // Under a noise about the operators' partials, the noise's own slow part is a rumble the ear leaves out.
      if (standsLoud < NOISE_STANDING_UNHEARD * movesLoud) standing = null;
      if (slow) moving = null;
    }
    const fitStanding = (most: number): Fs1rNoiseFit | null => (standing ? fitNoise(standing, most, fm8NoisePeakHz(setting), through) : null);
    const fitMoving = (most: number): Fs1rNoiseFit | null => (moving ? fitNoise(moving, most, loudest.hz > 0 ? loudest.hz : null, through) : null);
    // The louder of the two takes its operators first, and the other what is left of the eight.
    let stands: Fs1rNoiseFit | null;
    let moves: Fs1rNoiseFit | null;
    if (moving && movesLoud > standsLoud) {
      moves = fitMoving(NOISE_MOVING_OPERATORS);
      stands = fitStanding(Math.min(NOISE_OPERATORS, VOICE_OPERATORS - (moves?.bands.length ?? 0)));
    } else {
      stands = fitStanding(NOISE_OPERATORS);
      moves = fitMoving(Math.min(NOISE_MOVING_OPERATORS, VOICE_OPERATORS - (stands?.bands.length ?? 0)));
    }
    const where = through ? ", both as the part's filter leaves them" : "";
    const said: Fm8ConversionNote[] = [];
    if (stands && stands.bands.length > 0 && stands.rmsDb > NOISE_NEAR_DB) {
      said.push({
        item: "noise",
        outcome: "approximated",
        weight: stands.rmsDb > NOISE_FAR_DB ? "major" : "minor",
        text: `the unvoiced operators are ${stands.rmsDb.toFixed(1)} dB rms off X's noise over the sixths of an octave within 30 dB of its strongest as the ear weighs them${where}`,
        db: stands.rmsDb,
      });
    }
    if (moves && moves.bands.length > 0 && moves.rmsDb > NOISE_NEAR_DB) {
      said.push({
        item: "noise",
        outcome: "approximated",
        weight: moves.rmsDb > NOISE_FAR_DB ? "major" : "minor",
        text: `the unvoiced operators that go with the key are ${moves.rmsDb.toFixed(1)} dB rms off the noise about the partials of the operators in the saturator, over the sixths of an octave within 30 dB of its strongest as the ear weighs them${where}`,
        db: moves.rmsDb,
      });
    }
    const fit: NoiseBands = {
      bands: [...(stands?.bands ?? []).map((band) => ({ band, follows: false })), ...(moves?.bands ?? []).map((band) => ({ band, follows: true }))],
      fittedPower: (stands?.fittedPower ?? 0) + (moves?.fittedPower ?? 0),
      notes: said,
    };
    fits.set(filter, fit);
    return fit;
  };
  // Slow about the partials and a rumble beside them: nothing of it is for an operator.
  if (goes && slow && noiseLoudness(parts.standing) < NOISE_STANDING_UNHEARD * noiseLoudness(parts.moving)) return none;

  if (senders.length > 0) {
    notes.push({
      item: "noise",
      outcome: "approximated",
      weight: "minor",
      text: `operators pass the saturator with the noise; the noise is as the saturator leaves it with them as sines at the level they send at their loudest${goes && !slow ? ", and what lies about their partials goes with the key" : ""}`,
    });
  }
  for (const said of envelope.notes) notes.push({ item: "noise envelope", outcome: "approximated", weight: said.weight, text: said.text });
  const velocity = fitVelocity(x.parameters.velocitySensitivity);
  if (velocity.rmsDb > 1) {
    notes.push({
      item: "noise velocity",
      outcome: "approximated",
      weight: velocity.rmsDb > 3 ? "major" : "minor",
      text: `Amp Velocity Sens ${velocity.ampVelSens - 7} is ${velocity.rmsDb.toFixed(1)} dB rms off X's sensitivity ${x.parameters.velocitySensitivity.toFixed(0)} over the velocities 32 to 127`,
      db: velocity.rmsDb,
    });
  }
  const key = fitUnvoicedKeyScaling(x.keyScaling);
  if (key.rmsDb > KEY_SCALING_NEAR_DB) {
    notes.push({
      item: "noise key scaling",
      outcome: "approximated",
      weight: key.rmsDb > 4 ? "major" : "minor",
      text: `an unvoiced operator's level goes by the key in a straight line, ${key.rmsDb.toFixed(1)} dB rms off X's key scaling over the keys 24 to 96`,
      db: key.rmsDb,
    });
  }
  return { carried: true, on, envelope, envelopeOn, velocity, key, straight, throughZ, notes };
}

/**
 * The forms an FS1R operator makes of two phases, a sine under a window: with Key Sync off the two start a note
 * at one place drawn at random, where the window has to be at twice or a part of the sine's phase.
 */
const TWO_PHASE_FORMS: readonly number[] = [FORM.odd1, FORM.odd2, FORM.res1, FORM.res2];

/** One of an algorithm's operators with what it plays worked out, before the levels are set. */
interface Slot {
  /** The algorithm's operator, which is the voice's, and FM8's that it plays, 0 to 5. */
  at: number;
  operator: number;
  /** Its sound is what X's saturator lets through. */
  behindX: boolean;
  /** The gain its level has over what its amounts in the graph say, where a controller is on it. */
  controlled: number;
  /** What EG Bias leaves of its level with the controllers at rest. */
  rest: number;
  sound: OperatorSound;
  carrier: boolean;
  form: Fm8FormChoice;
  /**
   * A carrier: its amplitude against the loudest amount to Out there could be. A modulator: its index in radians.
   * Both as the FS1R operator has to have them at no velocity sensitivity for its curve to lie on FM8's.
   */
  wanted: number;
  velocity: Fm8VelocityFit;
  key: Fm8KeyScalingFit;
}

interface PartPlan {
  fit: Fm8PartFit;
  /** The Feedback where the part's sound chose it, and not the index alone. */
  feedback?: number;
  /** The amplitude that Feedback asks of the loop's operator, where that is a carrier: as loud as the rest of the performance lets it be. */
  fed?: { slot: Slot; amplitude: number };
  /** The part's operators pass Z: the voice has the filter. */
  filtered: boolean;
  algorithm: Fm8Algorithm;
  slots: Slot[];
  /** Octaves the ratios are scaled up by, the part's notes shifted down by as many. */
  octaves: number;
  /** What moves: the pitch envelope, LFO1 and the controllers. */
  motion: Fm8PartMotion;
  /** The unvoiced operators for the noise that FM8 has over what the part's operators make. */
  hiss?: HissBand[];
}

/**
 * An FM8 preset as an FS1R performance.
 * @returns the `.fs1` and the report, or why the preset is not converted
 */
export function convertFm8(given: Fm8Preset, options: Fm8ConvertOptions = {}): Fm8Conversion {
  const stored = options.repeatsHeld === "power" ? repeatsByPower(given) : given;
  if (stored.globals.unisonVoices > 1 && options.sequence !== false && options.heldEnvelopes !== true && loudestRepeatDb(stored) >= UNISON_GIVES_WAY_DB) {
    const one = convertZone({ ...stored, globals: { ...stored.globals, unisonVoices: 1 } }, options, null) as Fm8Conversion;
    if (one.ok && one.report.sequence) {
      one.report.notes.push({ item: "unison", outcome: "dropped", weight: "major", text: `${stored.globals.unisonVoices} voices in FM8 and one here: the envelopes' rhythm is on the formant sequence, which one part has` });
      one.report.grade = "approximate";
      return one;
    }
  }
  return convertZone(stored, options, null) as Fm8Conversion;
}

/** A preset whose envelopes' repeated stretches count by their power. */
function repeatsByPower(preset: Fm8Preset): Fm8Preset {
  const operators = { ...preset.operators };
  for (const name of FM8_OPERATORS) operators[name] = { ...operators[name], envelope: { ...operators[name].envelope, byPower: true } };
  return { ...preset, operators };
}

/** How far the envelope of what reaches Out goes up and down in a stretch it repeats, in dB, by how much of the sound it is. */
function loudestRepeatDb(preset: Fm8Preset): number {
  const { operators, out } = fm8FmGraph(preset, 40);
  const power = out.map((amount) => fm8Gain(amount) ** 2);
  const all = power.reduce((sum, one) => sum + one, 0);
  return all > 0 ? operators.reduce((sum, operator, i) => sum + (power[i]! / all) * Math.min(SEQUENCE_MOST_DB, fm8LoopMovesDb(fm8EnvelopeShape(preset.operators[FM8_OPERATORS[operator]!].envelope, preset.operators[FM8_OPERATORS[operator]!].parameters))), 0) : 0;
}

/** A part as the performance has it. */
interface PlayedPart {
  voice: Uint8Array;
  report: Fm8PartReport;
  filtered: boolean;
  shift: number;
  detuneCents: number;
  wishes: readonly Fm8ControlWish[];
  pan: number;
  downDb: number;
  keys: [number, number] | null;
}

/** The parts of one velocity zone, with what brings its sets to one loudness. */
interface ZoneParts {
  played: PlayedPart[];
  reference: number;
  offDb: number;
  /** The same with what the filter is off. */
  withFilterDb: number;
}

/** The preset with its envelopes' times at a velocity where nothing says another. */
const timesAt = (preset: Fm8Preset, velocity: number): Fm8Preset => ({
  ...preset,
  operators: Object.fromEntries(Object.entries(preset.operators).map(([name, operator]) => [name, { ...operator, parameters: { ...operator.parameters, envelopeTimesVelocity: velocity } }])) as unknown as Fm8Preset["operators"],
});

/** The conversion, or with a `zone` the parts for its velocities alone. */
function convertZone(stored: Fm8Preset, options: Fm8ConvertOptions, zone: VelocityZone | null): Fm8Conversion | ZoneParts {
  // The operators at the level the controllers leave them where nothing but a key is touched.
  const controllers = fm8ControllersToHear(stored);
  const preset = fm8TimesAtMiddleC(fm8WithControllers(zone ? timesAt(stored, zone.middle) : stored, controllers.at));
  const weights = fm8MorphWeights(preset);
  const main = weights.indexOf(Math.max(...weights));
  const name = (options.name ?? preset.corners[main]!.name).trim() || "FM8";
  const saved = fm8SavedMatrix(preset);
  const transpose = Math.round(preset.globals.pitchTranspose);
  const zFilter = filterPlanOf(preset, options.heldEnvelopes === true, controllers.at, 60 + transpose, zone);
  let pair = zFilter && options.filterPair !== false ? filterPairOf(preset, zFilter, options.heldEnvelopes === true, controllers.at, 60 + transpose, zone) : null;
  const course = fm8PitchCourse(preset);
  /** What FM8 plays middle C at, which is where an offset in hertz is counted into a ratio. */
  const middleC = fm8NoteHz(60 + transpose);
  const saturator = saturatorPlanOf(preset, saved, zFilter, middleC, options.heldEnvelopes === true);
  const resting = fm8FmGraph(preset, options.dropBelowDb ?? 60, zFilter?.through, saturator?.through);
  const maxParts = clamp(options.maxParts ?? PART_COUNT, 1, PART_COUNT);
  const noise = noisePlanOf(preset, saved, resting, zFilter, middleC, options.heldEnvelopes === true);
  const noiseHeard = noise !== null && noise.carried && noise.straight + noise.throughZ > 0;
  const operatorsHeard = resting.operators.length > 0 && resting.carrier.some(Boolean);
  if (!operatorsHeard && !noiseHeard) {
    return { ok: false, reason: "none of the operators A to F is heard and X's noise does not reach Out: the sound is the input alone, or noise into operators that do not sound" };
  }
  // What the saturator makes beside the operators' own partials, and how a slow operator in it moves them.
  const adds = saturator && operatorsHeard && xOnward(saved) ? fm8SaturatorAdds(preset, 60 + transpose, saturator.hertz, options.heldEnvelopes === true) : null;
  /**
   * The parts of a graph, fewer than there are where something else is worth more than the links that gives up: one
   * for what the saturator adds, or half of them for a Unison to have its voices on both sides. Legatino's two copies
   * beside its filter had them all, and it had none of its overtones and one voice of six.
   */
  const partsOf = (graph: Fm8FmGraph): Ways | null => {
    const all = waysOf(graph, zFilter !== null, maxParts);
    if (!all) return null;
    const unison = preset.globals.unisonVoices > 1 && preset.globals.unisonDetune > 0;
    const most = unison ? Math.floor(maxParts / 2) : maxParts - 1;
    if (most < 1 || options.zoneParts || all.structure.parts.length <= most || (!unison && !adds?.tones.length)) return all;
    const fewer = waysOf(graph, zFilter !== null, most);
    if (!fewer || (unison && fewer.filtered.some(Boolean) !== all.filtered.some(Boolean))) return all;
    const added = unison ? UNISON_WORTH_DB : Math.max(...adds!.tones.flatMap((tone) => tone.levels)) - db(fm8Gain(Math.max(...graph.out)));
    const lost = fewer.structure.dropped.filter((link) => !all.structure.dropped.some(({ from, to }) => from === link.from && to === link.to));
    return lost.every((link) => link.db < added) ? fewer : all;
  };
  // With no operator to hear, the noise is a part of its own and there is no algorithm to find.
  const restingWays: Ways | null = operatorsHeard ? partsOf(resting) : { structure: { parts: [], dropped: [], rung: "as it is" }, filtered: [], notes: [] };
  // What a controller opens has a place too, where the algorithms hold it without leaving out more of what sounds at
  // rest: the operators as loud as the controllers have them at the most.
  const openGains = fm8OpenGains(stored, controllers.at);
  const open = operatorsHeard && Math.max(...openGains) > OPENED_FROM ? fm8FmGraph(fm8WithGains(preset, openGains), options.dropBelowDb ?? 60, zFilter?.through, saturator?.through) : null;
  const openWays = open && restingWays && partsOf(open);
  const opens = options.placesToOpen !== false && openWays !== null && restingWays !== null && (noWorse(openWays.structure, restingWays.structure) || opensWorth(openWays.structure, open!, restingWays.structure, resting, openGains));
  const [graph, allWays] = opens ? [open!, openWays] : [resting, restingWays];
  /** The operators of a graph with their envelopes, for the sequence. */
  const repeatsOf = (own: Fm8FmGraph): Fm8RhythmOperator[] => {
    const loudest = Math.max(1e-9, ...graph.out.map(fm8Gain));
    return own.operators.map((operator, i): Fm8RhythmOperator => {
      const { envelope, parameters } = preset.operators[FM8_OPERATORS[operator]!];
      const weight = own.out[i]! > 0 ? fm8Gain(own.out[i]!) / loudest : MODULATOR_IN_SEQUENCE * Math.min(1, Math.max(...own.amounts[i]!.map((amount, to) => (to === i ? 0 : fm8Index(amount)))));
      return { operator, shape: fm8EnvelopeShape(envelope, parameters, { velocity: PART_VELOCITY }), weight };
    });
  };
  /** How loud what reaches Out from an operator is while the key is held, its repeated stretch on the whole. */
  const heldOf = (own: Fm8FmGraph, i: number): number => {
    const { envelope, parameters } = preset.operators[FM8_OPERATORS[own.operators[i]!]!];
    const shape = fm8EnvelopeShape(envelope, parameters, { velocity: PART_VELOCITY });
    return fm8Gain(own.out[i]!) * (shape.loops ? fm8LoopLevel(shape) : 1);
  };
  const loudestHeld = Math.max(1e-9, ...graph.operators.map((_, i) => heldOf(graph, i)));
  /** dB that the carriers of a graph go up and down in what envelopes repeat, theirs or their modulators', by how loud each is. */
  const movesOf = (own: Fm8FmGraph): number => {
    const shapes = repeatsOf(own).map(({ shape }) => Math.min(SEQUENCE_MOST_DB, fm8LoopMovesDb(shape)));
    const reaching = (i: number, seen: ReadonlySet<number>): number => {
      let most = shapes[i]!;
      own.operators.forEach((_, from) => {
        if (seen.has(from)) return;
        const index = fm8Index(own.amounts[from]![i]!);
        if (index > 0) most = Math.max(most, MODULATOR_MOVES * Math.min(1, index / FULL_INDEX) * reaching(from, new Set([...seen, from])));
      });
      return most;
    };
    return own.operators.reduce((sum, _, i) => sum + (own.out[i]! > 0 ? (heldOf(own, i) / loudestHeld) * reaching(i, new Set([i])) : 0), 0);
  };
  const partsMove = (ways: Ways): number[] => ways.structure.parts.map((part) => movesOf(part.graph));
  const sequences = options.sequence !== false && options.heldEnvelopes !== true && !zone && preset.globals.unisonVoices <= 1;
  // One part alone has the performance's formant sequence: what repeats is put together in one where that leaves out little.
  let gathered = allWays;
  if (sequences && (options.sequence ?? "gathered") === "gathered" && allWays && allWays.structure.parts.length > 1 && Math.max(...partsMove(allWays)) >= SEQUENCE_FROM_DB) {
    const worth = (ways: Ways): number => Math.max(...partsMove(ways)) - LINK_IN_SEQUENCE * ways.structure.dropped.reduce((sum, link) => sum + Math.max(0, link.db - SEQUENCE_UNHEARD_DB), 0);
    const total = movesOf(graph);
    if (total > worth(allWays) + 1) {
      for (let most = allWays.structure.parts.length - 1; most >= 1; most--) {
        const fewer = waysOf(graph, zFilter !== null, most);
        // Both sides of the filter keep a part.
        if (fewer && new Set(fewer.filtered).size === new Set(allWays.filtered).size && worth(fewer) > worth(gathered!) + 0.5) gathered = fewer;
      }
    }
  }
  const found = gathered;
  if (found === null) return { ok: false, reason: "no FS1R algorithm holds even one of the operators that sound" };
  /** How far an operator's level can go up from where it rests: a modulator's to Output Level 99, a carrier's at the cost of all the others'. */
  const roomOf = (i: number): number => {
    const operator = graph.operators[i]!;
    const below = opens ? db(openGains[operator]!) : 0;
    if (graph.carrier[i]) return below + CARRIER_ROOM_DB;
    const most = Math.max(0, ...graph.amounts[i]!.map((amount, to) => (to === i ? 0 : fm8Index(amount))));
    const shift = fitVelocity(preset.operators[FM8_OPERATORS[operator]!].parameters.velocitySensitivity).shiftDb;
    return most > 0 ? Math.max(0, below + db(INDEX_AT_99 / most) - Math.max(0, shift)) : 0;
  };
  /**
   * A controller on Z's corner, or on X's level where the saturator is out, moves what an operator sends through them
   * into others, which on the FS1R is that operator's level.
   */
  const onwardOf = (i: number): ((at: Fm8Controllers) => number) | undefined => {
    if (graph.carrier[i]) return undefined;
    const operator = graph.operators[i]!;
    const sent = (at: Fm8Controllers): number => {
      const moved = fm8ControllerSemitones(stored.operators.Z.parameters, at) - fm8ControllerSemitones(stored.operators.Z.parameters, controllers.at);
      const ofX = saturator?.held[operator] ? 1 : fm8ControllerGain(stored.operators.X.parameters, at) / fm8ControllerGain(stored.operators.X.parameters, controllers.at);
      const gains = fm8WiredGains(ofX === 1 ? saved : fm8SavedMatrix(fm8WithGains(preset, [1, 1, 1, 1, 1, 1, ofX])), zFilter ? { ...zFilter.through, into: moved === 0 ? zFilter.through.into : zFilter.intoAt(moved) } : true, saturator?.through);
      return Math.hypot(...graph.operators.map((to, p) => (p === i || !(graph.amounts[i]![p]! > 0) ? 0 : gains[operator]![to]!)));
    };
    const rest = sent(controllers.at);
    if (!(rest > 0)) return undefined;
    const known = new Map<string, number>();
    return (at) => {
      const key = JSON.stringify(at);
      let there = known.get(key);
      if (there === undefined) known.set(key, (there = db(Math.max(1e-4, sent(at) / rest))));
      return there;
    };
  };
  /** The operators and X's noise on EG Bias, where a controller moves their levels. */
  const levelControlWith = (behind: boolean) =>
    fitLevelControl(
      stored,
      [
        ...graph.operators.map((operator, i) => ({ operator, carrier: graph.carrier[i]!, lift: saturator?.held[operator] ?? null, onwardDb: behind ? onwardOf(i) : undefined, roomDb: roomOf(i) })),
        ...(noiseHeard ? [{ operator: X, carrier: true, lift: null, roomDb: CARRIER_ROOM_DB }] : []),
      ],
      controllers.at,
    );
  const levelControl = levelControlWith(options.levelsBehind !== false);
  const levelsBehind = options.levelsBehind !== false && levelControl.wishes.length > 0 && JSON.stringify([...levelControl.operators]) !== JSON.stringify([...levelControlWith(false).operators]);
  /** The gain an operator's level is set at over what the graph has it at. */
  const controlled = (operator: number): number => 10 ** ((levelControl.operators.get(operator)?.levelDb ?? 0) / 20) / (opens ? openGains[operator]! : 1);
  const biasOf = (operator: number): number => 7 + (levelControl.operators.get(operator)?.sens ?? 0);
  const biased = (operators: readonly number[]): readonly Fm8ControlWish[] => (operators.some((operator) => biasOf(operator) !== 7) ? levelControl.wishes : []);
  // Two parts for one where the waveforms want the room, each with the operators of one side, as copies would have them.
  const waveformOf = (operator: number): number => fm8WaveformAt(preset, operator);
  const together = sequences && Math.max(0, ...partsMove(found)) >= SEQUENCE_FROM_DB;
  const only = !together && found.structure.parts.length === 1 && preset.globals.unisonVoices <= 1 && maxParts > 1 && !noiseHeard ? formantsOffLoop(found.structure.parts[0]!, waveformOf) : null;
  const halves = only && halved(only, (operator) => waveformOf(operator) !== 0 && only.graph.hertz[only.graph.operators.indexOf(operator)]! >= SLOW_RATIO * middleC, fm8Places(preset, () => 0));
  const ways: Ways = halves ? { ...found, structure: { ...found.structure, parts: halves }, filtered: halves.map(() => found.filtered[0]!) } : found;
  const structure = ways.structure;

  const notes: Fm8ConversionNote[] = [...ways.notes];
  if (zFilter && ways.filtered.some(Boolean)) notes.push(...zFilter.notes);
  const noteEnds = noteEndSeconds(preset, saved);
  const sounds = new Map<number, OperatorSound>();
  /** Whether more of what an operator sends to some others goes there through X, or X and Z, than straight. */
  const throughX = (part: Fm8FmGraph, from: number, to: readonly number[]): boolean => {
    const all = to.reduce((sum, q) => sum + fm8Gain(part.amounts[from]![q]!), 0);
    const straight = to.reduce((sum, q) => sum + fm8Gain(saved.amounts[part.operators[from]!]![part.operators[q]!]!), 0);
    return straight < all / 2;
  };
  /** X's laws are on what leaves it, so a copy that modulates straight has none of them, whatever else the operator does. */
  const soundOf = (operator: number, behindX: boolean): OperatorSound => {
    const key = 2 * operator + (behindX ? 1 : 0);
    let sound = sounds.get(key);
    if (!sound) {
      sound = operatorSound(preset, operator, middleC, options.heldEnvelopes === true, noteEnds, (behindX ? saturator?.held[operator] : null) ?? null, saturator?.behind.envelope ?? null);
      sounds.set(key, sound);
      const item = `operator ${sound.letter} envelope`;
      for (const said of sound.envelope?.notes ?? []) if (!notes.some((note) => note.item === item && note.text === said.text)) notes.push({ item, outcome: "approximated", weight: said.weight, text: said.text });
    }
    return sound;
  };

  if (noise) notes.push(...noise.notes);
  notes.push(...levelControl.notes);
  const placeOf = fm8Places(preset, (operator) => graph.outThroughZ[graph.operators.indexOf(operator)] ?? 0);
  /** Where what a part plays stands: what passes the part's filter, what does not where there is one, and else all of it. */
  const placeOn = (operator: number, filtered: boolean): number => placeOf(operator, filtered ? "through Z" : zFilter ? "beside Z" : "all");
  const swingWave = adds?.swing ? [1, 2].map((times) => ({ times, ...fitTurn(adds.swing!.turn, 1, false, times) })).reduce((best, one) => (one.share > best.share + 0.05 ? one : best)) : null;
  const swingLfo = (downDb: readonly number[]): { lfo1: NonNullable<Fm8PartMotion["lfo1"]>; sens: number[] } | null => {
    if (!swingWave || !adds?.swing || swingWave.share < SWING_SHARE_LEAST || !downDb.some((down) => down > 0)) return null;
    const { depth, sens } = fitTremolo(swingWave, downDb, downDb, downDb);
    // LFO1 starts at the bottom of its triangle, and FM8's operator with the tones at their top: the attack is kept
    // clear by the delay, and the dips are where the wave has them.
    const hz = adds.swing.hz * swingWave.times;
    return depth === 0 ? null : { lfo1: { wave: swingWave.wave, speed: lfo1SpeedFor(hz), delay: fitLfoDelay(0.5 / hz).delay, keySync: true, pitchDepth: 0, ampDepth: depth }, sens };
  };
  // The part with the most of what envelopes repeat has it on the performance's one formant sequence.
  const repeated = partsMove(ways);
  const [first, second] = repeated.map((moves, part) => ({ moves, part })).sort((a, b) => b.moves - a.moves);
  const sequencedPart = !together ? -1 : options.sequence === "second" && second && second.moves >= SEQUENCE_FROM_DB ? second.part : first!.part;
  const rhythm = sequencedPart >= 0 ? planRhythm(repeatsOf(structure.parts[sequencedPart]!.graph)) : null;
  const planned: PartPlan[] = structure.parts.map((found, part) => {
    const whole = formantsOffLoop(found, waveformOf);
    /** What hardly turns, by its place in the graph, with the index its modulators send together. */
    /** The row of the tables by feedback that an operator's amount on itself is nearest. */
    const feedbackStep = (p: number, graph: Fm8FmGraph): number => clamp(Math.round((graph.amounts[p]![p]! * Math.sqrt(controlled(graph.operators[p]!))) / 5), 0, FM8_FEEDBACK_FORMS.length - 1);
    const standing = whole.graph.operators.map((operator, p) => {
      const sent = whole.graph.operators.map((from, q) => (q === p ? 0 : fm8Index(whole.graph.amounts[q]![p]!) * 10 ** ((soundOf(from, throughX(whole.graph, q, [p])).envelope?.gainDb ?? -Infinity) / 20) * controlled(from)));
      return hardlyTurning(soundOf(operator, whole.graph.out[p]! > 0), Math.hypot(...sent));
    });
    // A part with a low operator goes down by up to two octaves and every ratio as much up: no form may take that room.
    const low = Math.min(...whole.graph.operators.map((operator) => effectiveRatio(soundOf(operator, true), middleC)).filter((ratio) => ratio >= SLOW_RATIO));
    const highest = HIGHEST_RATIO / (low < 0.4975 / 2 ? 4 : low < 0.4975 ? 2 : 1);
    const { fit, pieces, alone } = pieced(whole, (p) => {
      const { waveform, ratio, offset, envelope } = soundOf(whole.graph.operators[p]!, true);
      // Its feedback is on the forms, unless the loop has it.
      const self = whole.graph.amounts[p]![p]!;
      if (self > 0 && whole.fit.plays.some((q, at) => q === p && !whole.fit.feedbackOnWaveform.includes(at))) return null;
      const step = feedbackStep(p, whole.graph);
      const pair = FM8_PAIR_FORMS[waveform]?.[step];
      if (!pair || standing[p] || envelope === null) return null;
      if (Math.max(...pair.map((form) => form.multiple ?? 1)) * (ratio + offset / middleC) > highest) return null;
      // What bends another hard does it by its shape over a turn, and the two are taken where they have that.
      const { graph } = whole;
      const most = Math.max(...graph.operators.map((_, q) => (q === p ? 0 : fm8Index(graph.amounts[p]![q]!)))) * controlled(graph.operators[p]!);
      const shape = FM8_SHAPES_OFF[waveform]!;
      const lone = shape.sine;
      const inStep = FM8_SHAPE_PAIRS[waveform];
      const single = Math.min(shape.form, lone?.off ?? Infinity);
      if (step === 0 && graph.out[p]! <= 0 && most >= BENDS_HARD && inStep && inStep.off <= SHAPES_WORTH * single && Math.max(...inStep.forms.map((form) => form.multiple ?? 1)) * (ratio + offset / middleC) <= highest) {
        return { nearerDb: db(single / Math.max(0.01, inStep.off)), forms: inStep.forms };
      }
      if (step === 0 && graph.out[p]! <= 0 && most >= BENDS_HARD && lone && lone.multiple > 1 && lone.off <= SINE_SHAPE_NEAR) {
        // The sine it is loudest on, and its fundamental, without which what it bends has every other partial alone.
        return { nearerDb: db(shape.form / lone.off), forms: [loneSine(lone), loneSine({ ...lone, multiple: 1, gainDb: lone.fundamentalDb })] };
      }
      if (step === 0 && graph.out[p]! <= 0 && most >= BENDS_HARD) return shape.pair <= SHAPE_NEAR ? { nearerDb: db(shape.form / shape.pair) } : null;
      return { nearerDb: FM8_FED_FORMS[waveform]![step]!.errorDb - pair[0].errorDb };
    }, (p) => {
      const { waveform, ratio, offset, envelope } = soundOf(whole.graph.operators[p]!, true);
      const self = whole.graph.amounts[p]![p]!;
      if (standing[p] || envelope === null || waveform === 0 || (self > 0 && whole.fit.plays.some((q, at) => q === p && !whole.fit.feedbackOnWaveform.includes(at)))) return null;
      const step = feedbackStep(p, whole.graph);
      const turns = ratio + offset / middleC;
      const fits = (forms: readonly Fm8FormChoice[]): boolean => Math.max(...forms.map((form) => form.multiple ?? 1)) * turns <= highest;
      const one = (waveform === SECOND_FORMANT ? FM8_SECOND_FORMANT_HEARD[step] : undefined) ?? FM8_FED_FORMS[waveform]![step]!;
      return { ratio: turns, forms: [fits([one]) ? [one] : [FM8_WAVEFORM_FORMS[waveform]!], ...[FM8_PAIR_FORMS[waveform]?.[step], ...(FM8_STACK_FORMS[waveform]?.[step] ?? [])].filter((forms) => forms != null && one.errorDb - forms[0]!.errorDb >= PAIR_NEARER_DB && fits(forms)) as (readonly Fm8FormChoice[])[]] };
    }, (p) => {
      const { graph } = whole;
      const { envelope, velocitySensitivity } = soundOf(graph.operators[p]!, true);
      if (options.refit === false || standing[p] || envelope === null) return false;
      const most = Math.max(...graph.amounts[p]!.map((amount, q) => (q === p || !graph.links[p]![q] ? 0 : fm8Index(amount))));
      return most * controlled(graph.operators[p]!) * Math.max(fm8VelocityGain(PART_VELOCITY, velocitySensitivity), fm8VelocityGain(127, velocitySensitivity)) > SHARED_FROM * INDEX_AT_99;
    }, (p) => {
      const { graph } = whole;
      if (p >= graph.operators.length || graph.out[p]! > 0 || standing[p] || graph.amounts[p]![p]! > 0) return null;
      const { waveform, ratio, offset, envelope } = soundOf(graph.operators[p]!, true);
      if (waveform === 0 || envelope === null) return null;
      const most = Math.max(...graph.amounts[p]!.map((amount, q) => (q === p || !graph.links[p]![q] ? 0 : fm8Index(amount)))) * controlled(graph.operators[p]!);
      if (most < PARTIALS_FROM) return null;
      const { forms, leaves } = waveformPartials(waveform);
      const kept = forms.filter((form) => form.multiple! * (ratio + offset / middleC) <= highest);
      if (kept.some((form, i) => form !== forms[i])) return null;
      const shape = FM8_SHAPES_OFF[waveform]!;
      const now = Math.min(shape.form, shape.pair, shape.sine?.off ?? Infinity);
      const enough = leaves.findIndex((left) => left <= PARTIALS_NEARER * now) + 1;
      const loop = waveformFed(waveform);
      // Any few sines leave the jump of a saw out, and what is high in what it bends is made there.
      const fed = loop.left <= Math.min(PARTIALS_NEARER * now, leaves[Math.min(2, leaves.length - 1)]!) ? loop : null;
      return fed || (enough > 0 && enough <= kept.length) ? { forms: kept, leaves, least: enough > 0 ? Math.max(2, enough) : Infinity, worth: most * now, fed } : null;
    });
    for (const operator of alone) {
      notes.push({ item: `operator ${letter(operator)} waveform`, outcome: "approximated", weight: "minor", text: "its upper partials are on an operator of their own, with what modulates them in FM8 as the width of a formant at the most: no algorithm has room for that" });
    }
    const algorithm = fs1r()[fit.fit.algorithm - 1]!;
    const plays = fit.fit.plays;
    const slots: Slot[] = [];
    const moving = whole.graph.operators.map((operator, p): Fm8MovingOperator => ({
      operator,
      carrier: whole.graph.out[p]! > 0,
      pitched: soundOf(operator, whole.graph.out[p]! > 0).ratio >= SLOW_RATIO || (soundOf(operator, whole.graph.out[p]! > 0).ratio > 0 && effectiveRatio(soundOf(operator, whole.graph.out[p]! > 0), middleC) >= SLOW_RATIO),
      lift: saturator?.held[operator] ?? null,
    }));
    const motion = planPartMotion(preset, moving, course, controllers.at, course ? audibleOf(preset, whole.graph, course, options.heldEnvelopes === true) : () => 1, 60 + transpose, options.heldEnvelopes === true || (rhythm !== null && part === sequencedPart));
    // The dips a slow operator in the saturator makes in what passes it, on LFO1 where nothing else has it.
    if (adds && !motion.lfo1) {
      const carriers = whole.graph.operators.filter((operator, p) => whole.graph.out[p]! > 0 && adds.downDb[operator]! > 0);
      const swings = swingLfo(carriers.map((operator) => adds.downDb[operator]!));
      if (swings) {
        motion.lfo1 = swings.lfo1;
        motion.ampModSens = new Map([...motion.ampModSens, ...carriers.map((operator, k): [number, number] => [operator, swings.sens[k]!])]);
        motion.levelDb = new Map([...motion.levelDb, ...carriers.map((operator): [number, number] => [operator, (motion.levelDb.get(operator) ?? 0) + adds.riseDb[operator]!])]);
        if (!notes.some((note) => note.item === "saturator swing")) notes.push({ item: "saturator swing", outcome: "approximated", weight: "minor", text: `an operator at ${adds.swing!.hz.toFixed(2)} Hz pushes the saturator about, and what passes it dips with that: LFO1 makes the dips` });
      }
    }
    for (const said of motion.notes) if (!notes.some((note) => note.item === said.item && note.text === said.text)) notes.push(said);
    const still = fit.graph.operators.map((operator) => standing[whole.graph.operators.indexOf(operator)]!);
    // The operator's own waveform, or with its feedback where the loop does not hold that: a form, on a multiple of the
    // frequency where the waveform is strongest on a harmonic. The algorithm's loop goes with the frequency itself.
    /** The level a modulator's envelope has on the mean over a held key, by how loud what it bends is. */
    const soundsWith = (sender: number, bends: number): number => {
      if (options.heldEnvelopes === true) return 1;
      const [own, other] = [sender, bends].map((one) => {
        const { envelope, parameters } = preset.operators[FM8_OPERATORS[one]!]!;
        return fm8EnvelopeLevels(fm8EnvelopeShape(envelope, parameters), { stepSeconds: 0.02, steps: 100 });
      }) as [Float64Array, Float64Array];
      const total = other.reduce((sum, level) => sum + level, 0);
      return total > 0 ? own.reduce((sum, level, i) => sum + level * other[i]!, 0) / total : 1;
    };
    const formAt = (at: number): Fm8FormChoice => {
      const p = plays[at]!;
      const { waveform, ratio, offset } = soundOf(fit.graph.operators[p]!, true);
      const plain = FM8_WAVEFORM_FORMS[waveform] ?? FM8_WAVEFORM_FORMS[0]!;
      if (still[p]) return still[p];
      const step = feedbackStep(p, fit.graph);
      const piece = pieces[p] ?? null;
      if (piece !== null) {
        if (piece.form) return piece.form;
        const own = FM8_PAIR_FORMS[waveform]![step]![piece.piece]!;
        // One that goes without its modulators is a band as wide as they make it, where the FS1R's formant has one near.
        if (piece.piece !== 1 || own.form !== FORM.sine || !alone.includes(fit.graph.operators[p]!)) return own;
        const { graph } = whole;
        const from = graph.operators.indexOf(fit.graph.operators[p]!);
        const bent = bentForm({ ratios: graph.operators.map((one) => effectiveRatio(soundOf(one, true), middleC)), amounts: graph.amounts.map((row, sender) => row.map((amount) => amount * Math.sqrt(sender === from ? 1 : soundsWith(graph.operators[sender]!, graph.operators[from]!)))), operator: from, harmonic: own.multiple ?? 1 }, middleC);
        return bent ? { ...bent, gainDb: bent.gainDb + own.gainDb } : own;
      }
      const self = fit.graph.amounts[p]![p]! * Math.sqrt(controlled(fit.graph.operators[p]!));
      const looped = self > 0 && !fit.fit.feedbackOnWaveform.includes(at);
      if (looped) return plain;
      if (waveform === 0) return step > 0 ? FM8_FEEDBACK_FORMS[step]! : plain;
      // What bends another hard does it by its shape over a turn, and one sine may have more of that than any form.
      const shape = FM8_SHAPES_OFF[waveform]?.sine;
      const bends = Math.max(0, ...algorithm.links.flatMap(([from, to]) => (from === at && plays[to]! >= 0 && plays[to] !== p ? [fm8Index(fit.graph.amounts[p]![plays[to]!]!)] : []))) * controlled(fit.graph.operators[p]!);
      if (shape && step === 0 && !algorithm.carriers.includes(at) && bends >= BENDS_HARD && shape.multiple > 1 && shape.off <= SINE_SHAPE_NEAR && shape.multiple * (ratio + offset / middleC) <= highest) {
        return loneSine(shape);
      }
      const form = (waveform === SECOND_FORMANT && algorithm.carriers.includes(at) ? FM8_SECOND_FORMANT_HEARD[step] : undefined) ?? FM8_FED_FORMS[waveform]![step]!;
      return (form.multiple ?? 1) * (ratio + offset / middleC) <= highest ? form : plain;
    };
    const forms = plays.map((p, at) => (p < 0 ? null : formAt(at)));
    for (let at = 0; at < plays.length; at++) {
      const p = plays[at]!;
      if (p < 0) continue;
      const operator = fit.graph.operators[p]!;
      const carrier = algorithm.carriers.includes(at);
      const behindX = carrier || throughX(fit.graph, p, algorithm.links.flatMap(([from, to]) => (from === at && plays[to]! >= 0 && plays[to] !== p ? [plays[to]!] : [])));
      const sound = soundOf(operator, behindX);
      if (sound.envelope === null) continue;
      const self = fit.graph.amounts[p]![p]! * Math.sqrt(controlled(operator));
      let form = forms[at]!;
      const item = `operator ${sound.letter}`;
      if (fit.fit.feedbackOnWaveform.includes(at) && self > 0) {
        if (sound.waveform === 0 || !still[p]) {
          notes.push({
            item: `${item} feedback`,
            outcome: "approximated",
            weight: form.errorDb > (sound.waveform === 0 ? 3 : FED_NEAR_DB) ? "major" : "minor",
            text: `feedback ${self.toFixed(0)}${sound.waveform === 0 ? "" : ` on ${FM8_WAVEFORMS[sound.waveform] ?? sound.waveform}`} is on the operator's form, ${form.errorDb.toFixed(1)} dB rms off over its harmonics, and does not move with the envelope`,
            db: form.errorDb,
          });
        } else {
          notes.push({ item: `${item} feedback`, outcome: "dropped", weight: "major", text: `feedback ${self.toFixed(0)} on an operator that hardly turns has no place` });
        }
      }
      if ((self === 0 || form === FM8_WAVEFORM_FORMS[sound.waveform] || form === still[p]) && sound.waveform !== 0 && !notes.some((said) => said.item === `${item} waveform`)) {
        notes.push({
          item: `${item} waveform`,
          outcome: "approximated",
          weight: form.errorDb > 3 ? "major" : "minor",
          text: still[p]
            ? `the operator turns at ${sound.offset.toFixed(2)} Hz and sounds as its modulators push ${FM8_WAVEFORMS[sound.waveform] ?? sound.waveform} about; the nearest form, with their index ${still[p].indexDb.toFixed(1)} dB up, is ${form.errorDb.toFixed(1)} dB rms off over the thirds of an octave of what one sine at that index leaves`
            : pieces[p] != null
              ? pieces[p]!.of === 1 ? `${FM8_WAVEFORMS[sound.waveform] ?? sound.waveform} is a sine that bends itself, ${form.errorDb.toFixed(1)} dB rms off` : `${FM8_WAVEFORMS[sound.waveform] ?? sound.waveform} is on ${["two", "three", "four", "five"][pieces[p]!.of - 2]} operators, ${form.errorDb.toFixed(1)} dB rms off`
              : `${FM8_WAVEFORMS[sound.waveform] ?? sound.waveform} is the nearest form, ${form.errorDb.toFixed(1)} dB rms off over its harmonics`,
          db: form.errorDb,
        });
      }
      // A sine that is bent by the saturator on its way to Out is another waveform, modulated or not.
      if (carrier && sound.waveform === 0 && form === FM8_WAVEFORM_FORMS[0]) form = saturator?.formOf(operator) ?? form;
      const gain = 10 ** ((form.gainDb + sound.envelope.gainDb) / 20) * controlled(operator);
      let wanted: number;
      if (carrier) wanted = fm8Gain(fit.graph.out[p]!) * gain * panLift(placeOn(operator, ways.filtered[part]!));
      else {
        // One Output Level for everything it feeds: the matcher let amounts apart by a step at the most stand together.
        const fed = algorithm.links
          .filter(([from, to]) => from === at && plays[to]! >= 0 && fit.graph.amounts[p]![plays[to]!]! > 0)
          .map(([, to]) => db(fm8Index(fit.graph.amounts[p]![plays[to]!]!)) + (still[plays[to]!]?.indexDb ?? 0) + db(forms[to]!.multiple ?? 1));
        wanted = fed.length === 0 ? 0 : 10 ** (fed.reduce((sum, index) => sum + index, 0) / fed.length / 20) * gain;
      }
      // The level by key: the FS1R's level scaling nearest FM8's key scaling, and the level moved to lie on it.
      // Behind X the level by key and by velocity is the one that is heard: a lower level passes the saturator
      // louder, and X's own key scaling and velocity sensitivity go for what leaves it.
      const lift = (behindX ? saturator?.held[operator] : null) ?? undefined;
      const key = fitKeyScaling(sound.keyScaling, lift, saturator?.behind.keyScaling);
      if (key.rmsDb > KEY_SCALING_NEAR_DB) {
        notes.push({
          item: `${item} key scaling`,
          outcome: "approximated",
          weight: key.rmsDb > 4 ? "major" : "minor",
          text: `the level scaling is ${key.rmsDb.toFixed(1)} dB rms off FM8's key scaling over the keys 24 to 96`,
          db: key.rmsDb,
        });
      }
      wanted *= 10 ** ((key.shiftDb + (motion.levelDb.get(operator) ?? 0)) / 20);
      // A modulator's level stops at Output Level 99, less what its level scaling rises: the room the velocity
      // fit's shift has. The carriers are set against each other afterwards, so theirs has all it needs.
      const velocity = fitVelocity(sound.velocitySensitivity, carrier || wanted <= 0 ? Infinity : db(INDEX_AT_99 / wanted) - key.riseDb, lift, saturator?.behind.sensitivity ?? 0);
      if (velocity.held && velocity.rmsDb > SAME_LEVEL_DB) {
        notes.push({
          item: `${item} level`,
          outcome: "approximated",
          weight: velocity.rmsDb > 3 ? "major" : "minor",
          text: `at Output Level 99 with Amp Velocity Sens ${velocity.ampVelSens - 7} the index is ${velocity.rmsDb.toFixed(1)} dB rms off FM8's over the velocities 32 to 127`,
          db: velocity.rmsDb,
        });
      } else if (velocity.rmsDb > 1 && !notes.some((said) => said.item === `${item} velocity`)) {
        notes.push({
          item: `${item} velocity`,
          outcome: "approximated",
          weight: velocity.rmsDb > 3 ? "major" : "minor",
          text: `Amp Velocity Sens ${velocity.ampVelSens - 7} is ${velocity.rmsDb.toFixed(1)} dB rms off FM8's sensitivity ${sound.velocitySensitivity.toFixed(0)}${lift ? " as it is heard behind X" : ""} over the velocities 32 to 127`,
          db: velocity.rmsDb,
        });
      }
      const multiple = form.multiple ?? 1;
      slots.push({ at, operator, behindX, controlled: controlled(operator), rest: 10 ** (-(levelControl.operators.get(operator)?.restDb ?? 0) / 20), sound: multipleOf(sound, multiple), carrier, form, wanted: wanted * 10 ** (velocity.shiftDb / 20), velocity, key });
    }

    // Ratios under a half have no Coarse: the whole part an octave or two down, and every ratio as much up.
    const ratios = slots.map((slot) => effectiveRatio(slot.sound, middleC) * 2 ** ((motion.ratioSemitones.get(slot.operator) ?? 0) / 12)).filter((ratio) => ratio >= SLOW_RATIO);
    let octaves = 0;
    while (octaves < 2 && ratios.length > 0 && Math.min(...ratios) * 2 ** octaves < 0.4975 && Math.max(...ratios) * 2 ** (octaves + 1) <= HIGHEST_RATIO) octaves++;
    return { fit, filtered: ways.filtered[part]!, algorithm, slots, octaves, motion };
  });

  // An operator that turns too slowly to be heard, and that nothing bends, takes no part of its own.
  const heardPlans = planned.filter((plan) => !plan.slots.filter((slot) => slot.carrier).every((slot) => (effectiveRatio(slot.sound, middleC) * middleC || Math.abs(slot.sound.offset)) * (slot.form.form === FORM.sine ? 1 : UNHEARD_HARMONICS) < UNHEARD_HZ && !plan.algorithm.links.some(([, to]) => to === slot.at && plan.slots.some((other) => other.at !== slot.at))));
  const plans = heardPlans.length > 0 ? heardPlans : planned;
  // Two filters take twice the parts: a Unison's copies share them, and a part by itself needs another.
  const behindZ = plans.filter((plan) => plan.filtered).length;
  const sequencedPlan = rhythm ? plans.indexOf(planned[sequencedPart]!) : -1;
  if (sequencedPlan >= 0 || behindZ === 0 || (noise && noise.throughZ > 0) || plans.length + behindZ > maxParts) pair = null;

  // The operators whose way into another is through Z, and those that bend them. Not with X in the sound, whose levels
  // are fitted to what its saturator makes of them, nor with a pitch that moves, which the reference does not have.
  const operators = [0, 1, 2, 3, 4, 5];
  const zBends = zFilter !== null && operators.some((to) => saved.amounts[7]![to]! > 0);
  const pitchStands = plans.every((plan) => plan.motion.pitchEg.levels.every((level) => level === 50) && plan.motion.freqEg.size === 0);
  if (options.refit === false && zBends && !xOnward(saved) && pitchStands) {
    const intoZ = operators.filter((operator) => saved.amounts[operator]![7]! > 0);
    const bending = operators.filter((operator) => intoZ.includes(operator) || intoZ.some((to) => saved.amounts[operator]![to]! > 0));
    const bends = bendsThroughZ(preset, plans, transpose, zFilter, options.heldEnvelopes === true, bending);
    for (const plan of plans) for (const slot of plan.slots) if (!slot.carrier) slot.wanted *= 10 ** ((bends.get(slot.operator) ?? 0) / 20);
  }

  let refit: ReturnType<typeof refitPlans> = null;
  if (options.refit !== false) {
    // The search has a repeated stretch on its mean level, on FM8's side and here.
    const pulsed = (by: 1 | -1): void => plans.forEach((plan) => plan.slots.forEach((slot) => (slot.wanted *= 10 ** ((by * (plan.motion.pulseDb?.get(slot.operator) ?? 0)) / 20))));
    pulsed(-1);
    refit = refitPlans(preset, plans, zFilter, transpose, waveformOf, (plan, operator) => panLift(placeOn(operator, plan.filtered)), options.heldEnvelopes === true, zone, pair, options.partsMeet !== false && copiesMeet(plans.length, preset.globals.unisonVoices, maxParts));
    pulsed(1);
    if (!plans.some((plan) => plan.filtered)) pair = null;
  }

  // One reference for every part, so that the carriers keep their ratios to each other across the parts. No
  // carrier above Output Level 99 on the key where its level scaling stands highest, and a part's carriers
  // within the headroom on the key where they are loudest together, at the velocity that has each loudest: the
  // hardest note, or the softest for a carrier whose sensitivity is negative.
  let reference = 0;
  const lifts = new Map<PartPlan, number>();
  /** What each part asks of the reference: for its bus, and for what leaves it, which is less behind a filter that takes the sound away. */
  const asks: { bus: number; out: number }[] = [];

  // The noise goes on a part that is filtered as its own way to Out is: one of the operators' parts, or a part
  // of its own where they have none of that kind and one is left.
  const forLowKeys = options.keepsLowKeys ? 1 : 0;
  const noiseOn: { part: number; gain: number; fit: NoiseBands }[] = [];
  const noiseParts: boolean[] = [];
  if (noise && noiseHeard) {
    const routes = [
      { filtered: false, gain: noise.straight * panLift(placeOn(X, false)) },
      { filtered: true, gain: noise.throughZ * panLift(placeOn(X, true)) },
    ].filter((way) => way.gain > 0);
    const strongest = Math.max(...routes.map((way) => way.gain));
    for (const way of routes) {
      if (db(way.gain / strongest) < NOISE_WAY_UNHEARD_DB) continue;
      let part = plans.findIndex((plan) => plan.filtered === way.filtered);
      const own = part < 0 && plans.length + noiseParts.length < maxParts - forLowKeys;
      // Through Z's filter on a part that has it, the operators are those nearest what Z leaves of the noise.
      const fit = noise.on(way.filtered && (part >= 0 || own) && zFilter ? zFilter : null);
      if (fit.bands.length === 0) continue;
      if (own) {
        noiseParts.push(way.filtered);
        part = plans.length + noiseParts.length - 1;
      }
      if (part < 0) {
        part = 0;
        notes.push({
          item: "noise",
          outcome: "approximated",
          weight: "major",
          text: way.filtered ? "X's noise passes Z and no part is left for it: it goes to Out beside the filter" : "X's noise goes to Out beside Z and no part is left for it: it passes the filter with the rest",
        });
      }
      const there = noiseOn.find((on) => on.part === part);
      if (there) {
        // Both ways on one part: the noise as it is, whatever the part's filter does to it.
        there.gain = Math.hypot(there.gain, way.gain);
        there.fit = noise.on(null);
      } else {
        noiseOn.push({ part, gain: way.gain, fit });
      }
    }
    for (const fit of new Set(noiseOn.map((on) => on.fit))) notes.push(...fit.notes);
  }
  if (!operatorsHeard && noiseOn.length === 0) {
    return { ok: false, reason: "none of the operators A to F is heard, and what Z leaves of X's noise is nothing an unvoiced operator stands for" };
  }
  /** The amplitude a voiced sine operator would have at the Output Level an unvoiced operator of the noise needs. */
  const noiseWanted = (band: Fs1rNoiseBand, gain: number): number => (noise ? gain * 10 ** ((band.levelDb + noise.envelope.gainDb + noise.velocity.shiftDb + noise.key.shiftDb) / 20) : 0);
  /** The noise's highest samples on a part's bus, on the note and at the velocity that have it loudest. */
  const noisePeak = (part: number): number => {
    const on = noiseOn.find((host) => host.part === part);
    if (!noise || !on) return 0;
    return NOISE_BUS_CREST * Math.sqrt(on.fit.fittedPower) * on.gain * 10 ** ((noise.envelope.gainDb + noise.velocity.shiftDb + loudestByVelocityDb(noise.velocity, zone?.range) + noise.key.shiftDb + noise.key.riseDb) / 20);
  };
  // An LFO on X moves the noise too: with the part's LFO1 where that is the one, and its own where the part has none.
  const noiseMotion = new Map<number, Fm8PartMotion>();
  for (const on of noiseOn) {
    const alone = planPartMotion(preset, [{ operator: FM8_OPERATORS.indexOf("X"), carrier: true, pitched: false, lift: null }], null, controllers.at, () => 1, 60 + transpose, options.heldEnvelopes === true);
    noiseMotion.set(on.part, alone);
    const host = plans[on.part];
    if (!host || !alone.lfo1) continue;
    if (!host.motion.lfo1) {
      host.motion.lfo1 = alone.lfo1;
      host.motion.wishes.push(...alone.wishes.filter((wish) => wish.to === CONTROL_TO.tremolo));
    } else if (host.motion.lfo1.wave !== alone.lfo1.wave || host.motion.lfo1.speed !== alone.lfo1.speed || host.motion.lfo1.ampDepth === 0) {
      noiseMotion.delete(on.part);
      notes.push({ item: "noise", outcome: "dropped", weight: "minor", text: "the LFO on X's level moves the noise in FM8, and the part's LFO1 is another: the noise stands" });
    }
  }
  // The saturator's tones on a part of their own, where one is left and Unison does not need it more.
  const toned = plans.length + noiseParts.length;
  // They are found with the pitch standing, and one that a pitch envelope sweeps leaves none of them where it was.
  // A pair of filters needs its parts more.
  const leavesRoom = toned < (preset.globals.unisonVoices > 1 ? 2 : maxParts - forLowKeys) && !(pair && 2 * plans.length >= maxParts);
  // Or on the carriers that a part beside the filter leaves free: a part of its own costs a Unison one of its voices.
  const seats = plans.flatMap((plan, part) => (plan.filtered ? [] : freeCarriers(plan).map((at) => ({ part, at }))));
  const ownSeats = leavesRoom && !(preset.globals.unisonVoices > 1 && seats.length > 0) ? VOICE_OPERATORS : 0;
  const most = Math.max(ownSeats, seats.length);
  // On a part that all the velocities share they would stay where the filter has shut.
  const tones = adds && pitchStands && !options.zoneParts ? addedTones(adds.tones, plans, zFilter, options.heldEnvelopes === true, 60 + transpose).slice(0, most) : [];
  const toneGain = panLift(placeOn(X, false));
  const saturatorTones = tones.length;
  if (most > 0) {
    for (const one of (options.zoneParts ? [] : (refit?.overtones ?? [])).slice(0, most - tones.length)) {
      const envelope = options.heldEnvelopes ? HELD : fitEg({ db: one.course, frameSeconds: OVERTONE_STEP, firstSeconds: REFIT_FRAME / 2, keyOffSeconds: OVERTONE_KEY_OFF, gainDb: 0, floorDb: 50, lastSilent: true }).bytes;
      tones.push({ hz: one.hz, levels: [], velocitySens: one.velocitySens, velocityDb: 0, downDb: 0, wanted: one.amplitude / toneGain, envelope, formant: { skirt: one.skirt, width: one.width } });
    }
    if (tones.length > saturatorTones) notes.push({ item: "overtones", outcome: "approximated", weight: "minor", text: `what the operators leave short about ${tones.slice(saturatorTones).map((tone) => tone.hz.toFixed(0)).join(", ")} Hz on middle C is on formants of its own` });
  }
  const ownPart = tones.length > 0 && ownSeats > 0;
  /** The tones a part has beside its operators, on its free carriers. */
  const seated = (part: number): { tone: ToneSlot; at: number; index: number }[] => (ownPart ? [] : tones.flatMap((tone, index) => (seats[index]!.part === part ? [{ tone, at: seats[index]!.at, index }] : [])));
  const tonesLoudest = (of: readonly ToneSlot[]): number => of.reduce((sum, tone) => sum + tone.wanted * 10 ** (fs1rVelocityDb(tone.velocitySens, zone?.range[1] ?? 127) / 20), 0) * toneGain;
  if (tones.length > 0) {
    if (ownPart) {
      const bus = Math.max(...tones.map((tone) => tone.wanted * toneGain), (tonesLoudest(tones) * CARRIER_AT_99) / HEADROOM);
      asks[toned] = { bus, out: bus };
    }
    if (saturatorTones > 0) notes.push({ item: "saturator tones", outcome: "approximated", weight: "minor", text: `what the saturator makes at ${tones.slice(0, saturatorTones).map((tone) => tone.hz.toFixed(0)).join(", ")} Hz on middle C is on operators of its own` });
  }
  for (const on of noiseOn) {
    const bands = Math.max(...on.fit.bands.map(({ band }) => noiseWanted(band, on.gain) * 10 ** (noise!.key.riseDb / 20)));
    const bus = on.part >= plans.length ? Math.max(bands, (noisePeak(on.part) * CARRIER_AT_99) / HEADROOM) : bands;
    asks[on.part] = { bus, out: bus };
  }
  plans.forEach((plan, part) => {
    const carriers = plan.slots.filter((slot) => slot.carrier);
    let loudest = 0;
    for (let note = KEYS_FROM; note <= KEYS_TO; note += 3) {
      loudest = Math.max(
        loudest,
        carriers.reduce((sum, slot) => sum + slot.wanted * 10 ** ((loudestByVelocityDb(slot.velocity, zone?.range) + fs1rLevelScalingDb(slot.key.scaling, note)) / 20), 0),
      );
    }
    const beside = seated(part).map(({ tone }) => tone);
    loudest += tonesLoudest(beside);
    const highest = Math.max(...beside.map((tone) => tone.wanted * toneGain), ...carriers.map((slot) => slot.wanted * 10 ** (slot.key.riseDb / 20)), ...(plan.hiss ?? []).map((band) => 10 ** (band.levelDb / 20)));
    // A resonant filter lifts what lies at its corner: the part leaves room for what it lifts of this sound, but for
    // the first 12 dB, and one that takes most of it away leaves room for what it takes, up to what the filter's
    // Input Gain gives back. The lift is a ratio of the carriers' sum on the loudest note, read with the carriers
    // where no room has them.
    const lift = plan.filtered && zFilter ? Math.max(...(pair ? pair.filters.map(({ filter }) => filter) : [zFilter]).map((filter) => filterLiftOf(plan, filter, Math.max(highest, (loudest * CARRIER_AT_99) / HEADROOM), loudest, middleC, zone?.range))) : 1;
    lifts.set(plan, lift);
    const peak = ((loudest + noisePeak(part)) * CARRIER_AT_99) / HEADROOM;
    const bus = Math.max(asks[part]?.bus ?? 0, highest, peak);
    asks[part] = { bus, out: lift > 1 ? Math.max(bus, (peak * lift) / FILTER_PEAK_OVER) : bus * lift };
  });
  const givesBack = plans.map((plan) => (plan.filtered && zFilter ? 10 ** (INPUT_GAIN_MOST_DB / 20) : 1));
  asks.forEach(({ bus, out }, part) => (reference = Math.max(reference, out, bus / (givesBack[part] ?? 1))));
  // A carrier's own feedback goes by its level, and the Feedback goes in steps of a factor of two: between two steps
  // the whole performance goes down to where the loudest of them has its index on one.
  const fedPlans = plans.flatMap((plan, part) => (plan.fed && plan.fed.slot.wanted > 0 ? [{ plan, part, fed: plan.fed }] : [])).sort((a, b) => b.fed.slot.wanted - a.fed.slot.wanted);
  /** The Feedback, in steps and parts of one, that gives a carrier the index it is to have at the level it ends up with. */
  const stepsOf = ({ plan, part, fed }: (typeof fedPlans)[number]): number =>
    plan.feedback! + Math.log2((fed.amplitude * reference * Math.max(1, asks[part]!.bus / reference)) / (CARRIER_AT_99 * fed.slot.wanted));
  if (fedPlans.length > 0 && reference > 0) {
    const steps = stepsOf(fedPlans[0]!);
    const up = Math.ceil(steps - FED_STEP_NEAR);
    if (up <= 7 && up > steps) reference *= 2 ** (up - steps);
    for (const one of fedPlans) one.plan.feedback = clamp(Math.round(stepsOf(one)), 0, 7);
  }
  /** The filter's Input Gain on each part, in whole dB: what its bus has to be under the others for its operators to stay inside it. */
  const inputGains = asks.map(({ bus }) => (reference > 0 ? clamp(Math.ceil(db(bus / reference) - 1e-6), 0, INPUT_GAIN_MOST_DB) : 0));
  /** The amplitude an operator at Output Level 99 has on a part's bus, as `wanted` counts. */
  const fullOn = (part: number): number => reference * 10 ** ((inputGains[part] ?? 0) / 20);
  if (reference <= 0) return { ok: false, reason: "no operator reaches Out with a level: every envelope on the way stays at zero" };

  /**
   * The noise's unvoiced operators on a voice, at the gain of the way to Out the voice stands for.
   * @param noteShift the semitones the voice's Note Shift moves its notes
   */
  const putNoise = (voice: Uint8Array, part: number, noteShift: number): Fm8PartReport["noise"] => {
    const on = noiseOn.find((host) => host.part === part);
    if (!noise || !on) return undefined;
    const times = noise.envelopeOn(noteShift);
    timesNotes("noise", preset.operators.X.parameters, times.off, notes);
    return on.fit.bands.map(({ band, follows }, index) => {
      const level = outputLevelFor(Math.min(0, db(noiseWanted(band, on.gain) / fullOn(part))));
      // A centre that goes with the key is the centre at note 60 after the Note Shift, which is where key 60 plays.
      const place = follows ? unvoicedFixedBytes(band.centreHz * 2 ** (-noteShift / 12)) : band;
      setUnvoiced(voice, index, {
        transpose: 24,
        mode: 0,
        coarse: place.coarse,
        fine: place.fine,
        // No key moves the centre of what stands, as none moves the corner of FM8's noise; what lies about the
        // operators' partials goes with the key as they do.
        freqScaling: follows ? 99 : 0,
        bandWidth: band.setting.bandwidth,
        skirt: band.setting.skirt,
        resonance: band.setting.resonance,
        level,
        levelScaling: noise.key.byte,
        ampVelSens: noise.velocity.ampVelSens,
        ampModSens: noiseMotion.get(part)?.ampModSens.get(X) ?? 0,
        egBias: biasOf(X),
        egLevels: times.bytes.egLevels,
        egTimes: times.bytes.egTimes,
        hold: times.bytes.hold,
        timeScaling: times.timeScaling,
      });
      return { centreHz: Math.round(band.centreHz), bandWidth: band.setting.bandwidth, skirt: band.setting.skirt, level, follows };
    });
  };
  /** An unvoiced operator with the course of a carrier, some dB over the level it is fitted at. */
  const putBand = (voice: Uint8Array, plan: PartPlan, loudest: Slot, part: number, at: number, band: HissBand, overDb: number): void => {
    const level = outputLevelFor(Math.min(0, band.levelDb + overDb - db(fullOn(part))));
    if (level === 0) return;
    const times = loudest.sound.envelopeOn(plan.motion.shift - 12 * plan.octaves);
    const bytes = band.envelope ?? times.bytes;
    // A centre that goes with the key is the centre at note 60 after the Note Shift.
    const follows = band.follows ?? 0;
    const place = follows > 0 ? unvoicedFixedBytes(band.centreHz * 2 ** ((-follows * clamp(transpose + plan.motion.shift - 12 * plan.octaves, -24, 24)) / 12)) : band;
    setUnvoiced(voice, at, {
      transpose: 24,
      mode: 0,
      coarse: place.coarse,
      fine: place.fine,
      freqScaling: Math.round(99 * follows),
      bandWidth: band.setting.bandwidth,
      skirt: band.setting.skirt,
      resonance: band.setting.resonance,
      level,
      levelScaling: fitUnvoicedKeyScaling(null).byte,
      ampVelSens: band.velocitySens === undefined ? loudest.velocity.ampVelSens : band.velocitySens + 7,
      ampModSens: plan.motion.ampModSens.get(loudest.operator) ?? 0,
      egBias: biasOf(loudest.operator),
      egLevels: bytes.egLevels,
      egTimes: bytes.egTimes,
      hold: bytes.hold,
      timeScaling: band.envelope ? 0 : times.timeScaling,
    });
  };
  /** What FM8's Digital quality lays over a part's operators, on an unvoiced one with the envelope of the loudest. */
  const putHaze = (voice: Uint8Array, plan: PartPlan, part: number, taken: number): void => {
    const digital = fm8GlobalsAt(preset).digitalQuality;
    const carriers = plan.slots.filter((slot) => slot.carrier && slot.wanted > 0).sort((a, b) => b.wanted - a.wanted);
    const [loudest] = carriers;
    if (!loudest || taken >= UNVOICED_OPERATORS) return;
    for (const band of plan.hiss ?? []) if (taken < UNVOICED_OPERATORS - 1) putBand(voice, plan, loudest, part, taken++, band, 0);
    if (!(digital > 0)) return;
    // What bends a carrier fades as its envelope does, and the haze of it.
    const courseOf = (slot: Slot): Float64Array => Float64Array.from(envelopeDb(slot.sound.envelopeOn(0).bytes, PART_MOMENTS), (level) => 10 ** (level / 20));
    const course = courseOf(loudest);
    const heard = course.reduce((sum, level) => sum + level * level, 0);
    if (!(heard > 0)) return;
    const power = carriers.reduce((sum, carrier) => {
      const benders = plan.algorithm.links.flatMap(([from, to]) => (to === carrier.at && from !== to ? plan.slots.filter((slot) => slot.at === from && !slot.carrier && slot.wanted > 0) : [])).map((slot) => ({ index: slot.wanted, course: courseOf(slot) }));
      const over = course.reduce((total, level, moment) => total + level * level * 10 ** (fm8DigitalDb(digital, Math.hypot(...benders.map((one) => one.index * one.course[moment]!))) / 10), 0);
      return sum + (carrier.wanted ** 2 * over) / heard;
    }, 0);
    putBand(voice, plan, loudest, part, taken, fs1rHaze(), db(Math.sqrt(power)));
  };
  /** A tone on a carrier of a voice: `full` is the amplitude Output Level 99 has there. */
  const putTone = (voice: Uint8Array, at: number, tone: ToneSlot, motion: Fm8PartMotion, wantedShift: number, octaves: number, full: number, ampModSens: number): void => {
    const frequency = tone.formant ? fixedBytes(tone.hz * 2 ** ((motion.shift - clamp(wantedShift, -24, 24)) / 12)) : ratioBytes((tone.hz / middleC) * 2 ** octaves);
    setVoiced(voice, at, {
      keySync: true,
      fixed: frequency.fixed,
      coarse: frequency.coarse,
      fine: frequency.fine,
      detune: frequency.detune,
      freqScaling: tone.formant ? 99 : 0,
      ...(tone.formant ? { form: OVERTONE_FORM, skirt: tone.formant.skirt, bandWidth: tone.formant.width, transpose: 24 + 12 * octaves } : { form: FORM.sine }),
      level: outputLevelFor(Math.min(0, db((tone.wanted * toneGain) / full))),
      ampVelSens: 7 + tone.velocitySens,
      pitchModSens: motion.pitchModOn ? 0 : motion.pitchModSens,
      ampModSens,
      egLevels: tone.envelope.egLevels,
      egTimes: tone.envelope.egTimes,
      hold: tone.envelope.hold,
    });
  };
  /** Z's filter on a voice whose notes are moved up by some semitones beside FM8's Transpose. */
  const putFilter = (voice: Uint8Array, filter: FilterPlan, semitones: number, inputGain: number): void => {
    // The Cutoff is the corner with middle C played, which the FS1R counts as the note it sounds.
    setCommon(voice, {
      filter: {
        type: filter.fit.type,
        cutoff: filter.motion.cutoff,
        resonance: filter.fit.resonance,
        keyScalingDepth: 64 + filter.keyDepth,
        keyScalingPoint: clamp(60 + transpose + semitones, 0, 127),
        lfo2Depth: filter.lfo2?.depth ?? 0,
        inputGain: INPUT_GAIN_NEUTRAL + inputGain,
        egDepth: 64 + filter.motion.egDepth,
        egDepthVelSens: 7 + filter.motion.egDepthVelSens,
        egLevels: [...filter.motion.egLevels],
        egTimes: [...filter.motion.egTimes],
      },
      ...(filter.lfo2 ? { lfo2: { wave: filter.lfo2.wave, speed: filter.lfo2.speed, phase: filter.lfo2.phase, keySync: filter.lfo2.keySync } } : {}),
    });
  };
  const filterReport = (filter: FilterPlan, liftDb: number, inputGain: number): NonNullable<Fm8PartReport["filter"]> => ({
    type: FS1R_FILTER_TYPES[filter.fit.type]!,
    cutoff: filter.motion.cutoff,
    resonance: filter.fit.resonance,
    keyScalingDepth: filter.keyDepth,
    envelope: filter.motion.egDepth === 0 ? null : { depth: filter.motion.egDepth, velocitySens: filter.motion.egDepthVelSens, levels: [...filter.motion.egLevels], times: [...filter.motion.egTimes] },
    lfo: filter.lfo2,
    liftDb,
    inputGain,
  });

  /** The parts of the structure, before Unison and the pans take what is left. */
  const voices: Uint8Array[] = [];
  const reports: Fm8PartReport[] = [];
  const stack: StackPart[] = [];
  /** What goes on a part beside its voice: the rest of its Note Shift, its Detune and what the controllers do. */
  const moves: { shift: number; pitchEg: Fm8PartMotion["pitchEg"]; detuneCents: number; wishes: readonly Fm8ControlWish[] }[] = [];
  /** X's noise as one of the things that stand somewhere on a part. */
  const noiseStands = (part: number, filtered: boolean): StackPart["noise"] => {
    const on = noiseOn.find((host) => host.part === part);
    return on ? { power: on.fit.bands.reduce((sum, { band }) => sum + (noiseWanted(band, on.gain) / reference) ** 2, 0), place: placeOn(X, filtered) } : null;
  };
  const motionReport = (motion: Fm8PartMotion): Partial<Fm8PartReport> => {
    const { levels, times, range, velocitySens } = motion.pitchEg;
    return {
      ...(motion.lfo1 ? { lfo: motion.lfo1 } : {}),
      ...(levels.some((level) => level !== 50) ? { pitchEnvelope: { levels: [...levels], times: [...times], range, velocitySens } } : {}),
      ...(motion.freqEg.size > 0 ? { frequencyEnvelopes: [...motion.freqEg.keys()].map(letter) } : {}),
      ...(Math.abs(motion.detuneCents) >= 0.5 ? { detuneCents: Math.round(10 * motion.detuneCents) / 10 } : {}),
    };
  };
  /** By the voice, the operators whose frequency goes with the key in part, and how much of what is heard is off by it. */
  const bent: { at: number; sound: OperatorSound; weight: number; bytes: (line: KeyLine) => Frequency }[][] = [];
  /** By the voice, the ratio of each operator that goes with the key. */
  const tuned: Map<number, number>[] = [];
  /** By the voice, its filter once more with another key follow. */
  const refilter: (((voice: Uint8Array, keyDepth: number, cutoff: number) => void) | null)[] = [];
  const { playing, stepOf } = stepsOfPlans(plans, preset.globals.unisonVoices);
  const steps = new Map(playing.map((slot, i) => [slot, stepOf[i]!]));
  const withOthers = (slot: Slot): boolean => stepOf.filter((of) => of === steps.get(slot)).length > 1;
  const sequenced: Fs1rSequenceOperator[] = [];
  for (const plan of plans) {
    const voice = idleVoice(name);
    const full = fullOn(voices.length);
    const onSequence = rhythm && voices.length === sequencedPlan ? rhythm.levelAt : null;
    const amplitude = new Map<number, number>();
    const lines: (typeof bent)[number] = [];
    const ratios = new Map<number, number>();
    // What is past the voice's two octaves goes on the part's own Note Shift.
    const wantedShift = transpose - 12 * plan.octaves + plan.motion.shift;
    for (const slot of plan.slots) {
      const item = `operator ${slot.sound.letter}`;
      const wantedDb = slot.carrier ? db(slot.wanted / full) : slot.wanted > 0 ? db(slot.wanted / INDEX_AT_99) : -Infinity;
      const level = wantedDb === -Infinity ? 0 : outputLevelFor(Math.min(0, wantedDb));
      // What the level scaling rises counts: the attenuation stops at none.
      const over = wantedDb + slot.key.riseDb;
      if (over > SAME_LEVEL_DB) {
        notes.push({
          item: `${item} level`,
          outcome: "approximated",
          weight: over > 3 ? "major" : "minor",
          text:
            slot.key.riseDb > 0
              ? `the index wanted is ${over.toFixed(1)} dB above what Output Level 99 gives on the keys where its key scaling is highest`
              : `the index wanted is ${over.toFixed(1)} dB above what Output Level 99 gives`,
          db: over,
        });
      }
      amplitude.set(slot.at, CARRIER_AT_99 * 10 ** ((outputLevelDb(level) - (slot.carrier ? 0 : MODULATOR_COMP_DB)) / 20));

      // With what the pitch envelope holds an operator at that follows it on its own, or, where no Note Shift
      // reaches a fixed frequency, all of them.
      const own = plan.motion.ratioSemitones.get(slot.operator) ?? 0;
      const ratio = effectiveRatio(slot.sound, middleC) * 2 ** (own / 12);
      const noteShift = transpose - 12 * plan.octaves + plan.motion.shift;
      const follows = followsKey(slot.sound, middleC);
      let freqScaling = 0;
      let frequency: Frequency;
      if (slot.form.form === FORM.formant) {
        // A formant's centre is a fixed frequency that goes with the key by its Freq Scaling, which sees the part's shift.
        frequency = fixedBytes(ratio * middleC * 2 ** ((plan.motion.shift - noteShift) / 12));
        freqScaling = 99;
      } else if (ratio > 0 && ratio < SLOW_RATIO) {
        // Too slow for a ratio: the frequency it has at middle C, at every key.
        frequency = fixedBytes(ratio * middleC * 2 ** (plan.motion.shift / 12));
        if (!notes.some((said) => said.item === `${item} frequency`)) {
          notes.push({ item: `${item} frequency`, outcome: "approximated", weight: "minor", text: `ratio ${ratio.toFixed(4)} is under the FS1R's lowest; the operator stands at the ${(ratio * middleC).toFixed(2)} Hz it has at middle C` });
        }
      } else if (follows !== null) {
        // The frequency at middle C, less what the scaling makes of the part's own shift.
        const bytes = ({ slope, centre }: KeyLine): Frequency => fixedBytes(ratio * middleC * 2 ** ((plan.motion.shift - slope * noteShift) / 12 + centre));
        frequency = bytes(follows);
        freqScaling = follows.scaling;
        lines.push({ at: slot.at, sound: slot.sound, weight: follows.cents * (slot.carrier ? slot.wanted / reference : Math.min(1, slot.wanted)), bytes });
        if (!notes.some((said) => said.item === `${item} offset`)) {
          notes.push({ item: `${item} offset`, outcome: "approximated", weight: "minor", text: `the offset of ${slot.sound.offset.toFixed(2)} Hz is a fixed frequency with Freq Scaling ${freqScaling}: right at middle C, and up to ${follows.cents.toFixed(0)} cents off an octave to either side, where a ratio is ${follows.ratioCents.toFixed(0)}` });
        }
      } else if (ratio > 0) {
        frequency = ratioBytes(ratio * 2 ** plan.octaves);
        ratios.set(slot.at, ratio * 2 ** plan.octaves);
        if (Math.abs(frequency.cents) > 3) {
          notes.push({ item: `${item} frequency`, outcome: "approximated", weight: Math.abs(frequency.cents) > 15 ? "major" : "minor", text: `ratio ${ratio.toFixed(4)} is ${Math.abs(frequency.cents).toFixed(0)} cents off` });
        }
        const ahead = slot.sound.offset < 0 ? Math.abs(1200 * aheadLine(slot.sound, middleC, ZONE_OCTAVE).centre) : 0;
        // Ahead of the key no Freq Scaling goes: a part for the low keys has the ratio that is right an octave down.
        if (ahead > OFFSET_NEAR_CENTS) lines.push({ at: slot.at, sound: slot.sound, weight: ahead * (slot.carrier ? slot.wanted / reference : Math.min(1, slot.wanted)), bytes: ({ centre }) => ratioBytes(ratio * 2 ** (plan.octaves + centre)) });
        if (slot.sound.offset !== 0 && !notes.some((said) => said.item === `${item} offset`)) {
          notes.push({ item: `${item} offset`, outcome: "approximated", weight: ahead > OFFSET_FAR_CENTS ? "major" : "minor", text: `the offset of ${slot.sound.offset.toFixed(2)} Hz is right at middle C and follows the key elsewhere${ahead > OFFSET_NEAR_CENTS ? `: ${ahead.toFixed(0)} cents off an octave down, where FM8's operator goes ahead of the key` : ""}` });
        }
      } else {
        frequency = fixedBytes(slot.sound.offset);
        if (slot.sound.offset === 0 && !notes.some((said) => said.item === `${item} frequency`)) {
          notes.push({ item: `${item} frequency`, outcome: "approximated", weight: "minor", text: "an operator that stands still is at the lowest fixed frequency" });
        }
      }
      const times = slot.sound.envelopeOn(wantedShift);
      const envelope = times.bytes;
      if (slot.sound.envelope !== HELD) timesNotes(item, preset.operators[FM8_OPERATORS[slot.operator]!].parameters, times.off, notes);
      // A form of two phases is the form the table chose only with the two in step, which Key Sync is.
      const inStep = TWO_PHASE_FORMS.includes(slot.form.form) && !withOthers(slot);
      if (inStep && !slot.sound.keySync) {
        notes.push({
          item: `${item} key sync`,
          outcome: "approximated",
          weight: "minor",
          text: "the operator runs free in FM8 and starts every note at phase zero here: its form needs its two phases in step",
        });
      }
      setVoiced(voice, slot.at, {
        keySync: slot.sound.keySync || inStep || withOthers(slot),
        fixed: frequency.fixed,
        coarse: frequency.coarse,
        fine: frequency.fine,
        detune: frequency.detune,
        freqScaling,
        form: slot.form.form,
        skirt: slot.form.skirt,
        bandWidth: slot.form.form === FORM.res1 || slot.form.form === FORM.res2 || slot.form.form === FORM.formant ? slot.form.resonance : 0,
        // A formant's harmonics are the note's, which the part's octaves down must not move.
        ...(slot.form.form === FORM.formant ? { transpose: 24 + 12 * plan.octaves } : {}),
        level,
        ampVelSens: slot.velocity.ampVelSens,
        pitchModSens: plan.motion.pitchModOn?.has(slot.operator) === false ? 0 : plan.motion.pitchModSens,
        ampModSens: plan.motion.ampModSens.get(slot.operator) ?? 0,
        egBias: biasOf(slot.operator),
        ...(plan.motion.freqEg.get(slot.operator) ?? {}),
        // FM8's key scaling goes by the note after the Transpose (measured on Z), the FS1R's by the note after its
        // Note Shift, which is that note less the octaves the part is moved down: the break point moves with them.
        breakPoint: clamp(slot.key.scaling.breakPoint - 12 * plan.octaves + plan.motion.shift, 0, 99),
        leftDepth: slot.key.scaling.leftDepth,
        rightDepth: slot.key.scaling.rightDepth,
        leftCurve: slot.key.scaling.leftCurve,
        rightCurve: slot.key.scaling.rightCurve,
        egLevels: envelope.egLevels,
        egTimes: envelope.egTimes,
        hold: envelope.hold,
        timeScaling: times.timeScaling,
      });
      const levelAt = onSequence?.get(slot.operator);
      // Off the note's own line there is nothing a frame could follow the key with.
      if (levelAt && slot.sound.envelope && level > 0 && slot.form.form !== FORM.formant && !(frequency.fixed && freqScaling > 0) && !plan.motion.freqEg.has(slot.operator)) {
        const { gainDb } = slot.sound.envelope;
        const behind = slot.behindX ? saturator?.held[slot.operator] : null;
        sequenced.push({
          at: slot.at,
          word: frequency.fixed ? FIXED_WORD_ZERO + 8 * (128 * frequency.coarse + frequency.fine) : RATIO_WORD_ONE + Math.round(1024 * Math.log2(frequency.coarse || 0.5)) + Math.round(1024 * Math.log2(1 + frequency.fine / 100)),
          downDb: (velocity) => -outputLevelDb(level) - fs1rVelocityDb(slot.velocity.ampVelSens - 7, velocity) - fs1rLevelScalingDb(slot.key.scaling, 60 + transpose),
          under: (second) => {
            const now = db(Math.max(1e-6, levelAt(second)));
            return Math.max(0, gainDb - now - (behind ? behind.db(now, 0) : 0));
          },
          weight: slot.carrier ? slot.wanted / reference : 0.4,
        });
        setVoiced(voice, slot.at, { fseqTrack: slot.at, egLevels: [99, 99, 99, envelope.egLevels[3]], egTimes: [0, 0, 0, envelope.egTimes[3]], hold: 0 });
        setCommon(voice, { fseqVoiced: commonOf(voice).fseqVoiced | (1 << slot.at) });
      }
    }

    const beside = seated(voices.length);
    for (const { tone, at } of beside) putTone(voice, at, tone, plan.motion, wantedShift, plan.octaves, full, 0);

    bent.push(lines);
    tuned.push(ratios);

    const loop = loopFeedback(plan, (at) => amplitude.get(at) ?? 0);
    const feedback = loop?.feedback ?? 0;
    if (loop?.source && Math.abs(loop.off) > 1.5) {
      notes.push({
        item: `operator ${loop.source.sound.letter} feedback`,
        outcome: "approximated",
        weight: Math.abs(loop.off) > 3.02 ? "major" : "minor",
        text: `feedback ${loop.amount.toFixed(0)} is ${Math.abs(loop.off).toFixed(1)} dB ${loop.off > 0 ? "above" : "under"} what Feedback ${loop.feedback} gives; the levels are a factor of two apart`,
        db: Math.abs(loop.off),
      });
    }
    const noteShift = clamp(wantedShift, -24, 24);
    const { lfo1, pitchEg } = plan.motion;
    setCommon(voice, { algorithm: plan.fit.fit.algorithm - 1, feedback, noteShift: 24 + noteShift, pitchEg, ...(lfo1 ? { lfo1 } : {}) });
    const filter = plan.filtered && zFilter ? zFilter : null;
    const inputGain = inputGains[voices.length]!;
    if (filter) putFilter(voice, filter, plan.motion.shift - 12 * plan.octaves, inputGain);
    refilter.push(filter ? (copy, keyDepth, cutoff) => putFilter(copy, { ...filter, keyDepth, motion: { ...filter.motion, cutoff } }, plan.motion.shift - 12 * plan.octaves, inputGain) : null);
    const noiseBands = putNoise(voice, voices.length, noteShift);
    putHaze(voice, plan, voices.length, noiseBands?.length ?? 0);
    stack.push({
      carriers: [
        ...plan.slots
          .filter((slot) => slot.carrier && slot.wanted > 0)
          .map((slot) => ({
            at: slot.at,
            power: (slot.wanted / reference) ** 2,
            place: placeOn(slot.operator, plan.filtered),
            modulates: plan.algorithm.links.some(([from, to]) => from === slot.at && to !== slot.at && plan.slots.some((other) => other.at === to)),
          })),
        ...beside.map(({ tone, at }) => ({ at, power: ((tone.wanted * toneGain) / reference) ** 2, place: placeOn(X, false), modulates: false, added: true })),
      ],
      noise: noiseStands(voices.length, plan.filtered),
    });
    voices.push(voice);
    moves.push({ shift: clamp(wantedShift - noteShift, -24, 24), pitchEg, detuneCents: plan.motion.detuneCents, wishes: [...plan.motion.wishes, ...(filter?.wishes ?? []), ...biased([...plan.slots.map((slot) => slot.operator), ...(noiseBands ? [X] : [])])] });
    reports.push({
      algorithm: plan.fit.fit.algorithm,
      plays: plan.fit.fit.plays.map((p, at) => {
        if (p >= 0 && plan.slots.some((slot) => slot.at === at)) return letter(plan.fit.graph.operators[p]!);
        const tone = beside.find((one) => one.at === at);
        return tone ? (tone.index < saturatorTones ? "X" : "+") : null;
      }),
      feedback,
      noteShift: wantedShift,
      filter: filter && filterReport(filter, Math.round(10 * db(lifts.get(plan) ?? 1)) / 10, inputGains[voices.length - 1]!),
      ...(noiseBands ? { noise: noiseBands } : {}),
      ...motionReport(plan.motion),
    });
  }
  // The parts that are the noise alone: no voiced operator has a level on a blank voice.
  for (const filtered of noiseParts) {
    const voice = idleVoice(name);
    const noteShift = clamp(transpose, -24, 24);
    const motion = noiseMotion.get(voices.length);
    setCommon(voice, { algorithm: 0, feedback: 0, noteShift: 24 + noteShift, ...(motion?.lfo1 ? { lfo1: motion.lfo1 } : {}) });
    const filter = filtered && zFilter ? zFilter : null;
    if (filter) putFilter(voice, filter, 0, 0);
    moves.push({ shift: 0, pitchEg: { ...FLAT_PITCH_EG, velocitySens: 0 }, detuneCents: 0, wishes: [...(motion?.wishes ?? []), ...(filter?.wishes ?? []), ...biased([X])] });
    const noiseBands = putNoise(voice, voices.length, noteShift);
    stack.push({ carriers: [], noise: noiseStands(voices.length, filtered) });
    voices.push(voice);
    reports.push({ algorithm: 1, plays: new Array<string | null>(8).fill(null), feedback: 0, noteShift, filter: filter && filterReport(filter, 0, 0), ...(noiseBands ? { noise: noiseBands } : {}), ...(motion ? motionReport(motion) : {}) });
  }
  if (ownPart) {
    const voice = idleVoice(name);
    const { motion } = plans[0]!;
    const wantedShift = transpose + motion.shift;
    const noteShift = clamp(wantedShift, -24, 24);
    const swings = motion.lfo1 && motion.lfo1.pitchDepth > 0 ? null : swingLfo(tones.map((tone) => tone.downDb));
    const lfo1 = swings?.lfo1 ?? motion.lfo1;
    tones.forEach((tone, at) => putTone(voice, at, tone, motion, wantedShift, 0, fullOn(toned), swings?.sens[at] ?? 0));
    setCommon(voice, { algorithm: allCarriers(), feedback: 0, noteShift: 24 + noteShift, pitchEg: motion.pitchEg, ...(lfo1 ? { lfo1 } : {}) });
    moves.push({ shift: clamp(wantedShift - noteShift, -24, 24), pitchEg: motion.pitchEg, detuneCents: motion.detuneCents, wishes: motion.wishes.filter((wish) => wish.to !== CONTROL_TO.tremolo) });
    stack.push({ carriers: tones.map((tone, at) => ({ at, power: ((tone.wanted * toneGain) / reference) ** 2, place: placeOn(X, false), modulates: false })), noise: null });
    voices.push(voice);
    reports.push({ algorithm: allCarriers() + 1, plays: Array.from({ length: VOICE_OPERATORS }, (_, at) => (at < saturatorTones ? "X" : at < tones.length ? "+" : null)), feedback: 0, noteShift: wantedShift, filter: null, ...motionReport({ ...motion, lfo1, freqEg: new Map() }) });
  }
  const filteredParts = [...plans.map((plan) => plan.filtered), ...noiseParts, ...(ownPart ? [false] : [])];

  // What Unison and the pans make of them: copies of a part, and parts of it.
  const { unisonVoices, unisonDetune, unisonPan } = preset.globals;
  const { placed, notes: stacked } = stackParts(stack, { voices: unisonVoices, detune: unisonDetune, pan: unisonPan, analog: fm8GlobalsAt(preset).analogQuality }, sequenced.length > 0 ? Math.min(maxParts, stack.length) : maxParts);
  // The search took every part to have as many copies as the others.
  const copiesOf = plans.map((_, from) => placed.filter((place) => place.from === from).length);
  if (refit && options.partsMeet !== false && new Set(copiesOf).size > 1 && new Set(plans.map((plan) => plan.filtered)).size > 1 && copiesMeet(plans.length, unisonVoices, maxParts)) {
    return convertZone(stored, { ...options, partsMeet: false }, zone);
  }
  notes.push(...stacked);
  /** Which of the two filters a copy has: the outermost of four the first, so that both beat. */
  const pairedAt = (k: number, count: number): 0 | 1 => (count === 4 ? (k === 0 || k === 3 ? 0 : 1) : k % 2 === 0 ? 0 : 1);
  const pairedWith = (voice: Uint8Array, report: Fm8PartReport, from: number, which: 0 | 1): void => {
    const plan = plans[from]!;
    const { filter } = pair!.filters[which];
    putFilter(voice, filter, plan.motion.shift - 12 * plan.octaves, inputGains[from]!);
    report.filter = filterReport(filter, report.filter?.liftDb ?? 0, inputGains[from]!);
  };
  const played: PlayedPart[] = placed.map((place, part): PlayedPart => {
    const own = moves[place.from]!;
    const voice = voices[place.from]!.slice();
    for (const at of place.silent) setVoiced(voice, at, { level: 0 });
    if (place.noiseSilent) for (let at = 0; at < VOICE_OPERATORS; at++) setUnvoiced(voice, at, { level: 0 });
    // The copies of a Unison start in step only where FM8's do.
    const apart = [...new Set(placed.map((other) => other.cents))].sort((a, b) => a - b);
    if (apart.length > 1) {
      // Operators in step move on together: one envelope moves each by its own frequency's share.
      const starts = new Map<number, ReturnType<typeof startAt>>();
      const slots = (plans[place.from]?.slots ?? []).filter((slot) => slot.wanted > 0 && !slot.sound.keySync && (withOthers(slot) || (slot.carrier && TWO_PHASE_FORMS.includes(slot.form.form))));
      const moved = plans[place.from]?.motion.freqEg;
      for (const slot of slots) {
        const step = steps.get(slot)!;
        const together = slots.filter((other) => steps.get(other) === step);
        if (together.some((other) => moved!.has(other.operator))) continue;
        if (!starts.has(step)) {
          // An operator on parts beside the filter and behind it starts at one place on both, or the two would not meet in step.
          const everywhere = playing.filter((other) => steps.get(other) === step);
          const lead = everywhere.filter((other) => other.carrier).sort((a, b) => b.wanted - a.wanted)[0] ?? slot;
          starts.set(step, startAt(copyStart(apart.indexOf(place.cents), apart.length, lead.operator), effectiveRatio(lead.sound, middleC) * middleC));
        }
        const start = starts.get(step);
        if (start) setVoiced(voice, slot.at, start);
      }
    }
    // Carriers on one note are voices of the Unison too, where FM8 has more of them than there are copies.
    const alikeCents = placed.flatMap((other) => (other.from === place.from ? [other.cents] : []));
    if (unisonVoices >= 2 * alikeCents.length && plans[place.from]) {
      const span = alikeCents.length > 1 ? (Math.max(...alikeCents) - Math.min(...alikeCents)) / (alikeCents.length - 1) : (fm8UnisonStep(unisonDetune) * (unisonVoices - 1)) / 2;
      let doubled = 0;
      const sides = unisonSides(plans[place.from]!, tuned[place.from]!);
      for (const [at, side] of sides) {
        const { fixed, coarse, fine, detune } = ratioBytes(tuned[place.from]!.get(at)! * 2 ** ((side * span) / 4 / 1200));
        setVoiced(voice, at, { fixed, coarse, fine, detune });
      }
      for (const [from, to] of sides.size > 0 ? [] : unisonDoubles(plans[place.from]!, tuned[place.from]!, commonOf(voice).feedback > 0)) {
        const own = voicedOf(voice, from);
        const level = outputLevelFor(outputLevelDb(own.level) - DOUBLED_DOWN_DB);
        for (const [at, side] of [[from, -1], [to, 1]] as const) {
          const { fixed, coarse, fine, detune } = ratioBytes(tuned[place.from]!.get(from)! * 2 ** ((side * span) / 4 / 1200));
          setVoiced(voice, at, { ...own, level, fixed, coarse, fine, detune });
        }
        doubled++;
      }
      if (sides.size + doubled > 0 && !notes.some((note) => note.item === "unison carriers")) notes.push({ item: "unison carriers", outcome: "approximated", weight: "minor", text: `${doubled > 0 ? "carriers have a second operator each, and the two" : "carriers on one note"} stand ${(span / 2).toFixed(1)} cents apart, as more of the ${unisonVoices} voices` });
    }
    // A pitch envelope that stands still holds cents on every key alike; a part's Detune is narrower up the keys.
    const { levels, range } = own.pitchEg;
    const still = levels.every((level) => level === levels[0]);
    const cents = place.cents + own.detuneCents + (still ? pegLevelCents(levels[0], range) : 0);
    const semitones = place.cents === 0 ? 0 : Math.round(cents / 100);
    const standing = still && place.cents !== 0 ? fitPitchEnvelope(null, cents - 100 * semitones, () => 1) : null;
    if (standing) setCommon(voice, { pitchEg: standing.bytes });
    const detuneCents = standing ? standing.leftCents : cents - 100 * semitones - (still ? pegLevelCents(levels[0], range) : 0);
    const report: Fm8PartReport = {
      ...reports[place.from]!,
      ...(placed.findIndex((other) => other.from === place.from) < part ? { copyOf: placed.findIndex((other) => other.from === place.from) + 1 } : {}),
      plays: reports[place.from]!.plays.map((letter, at) => (place.silent.includes(at) ? null : letter)),
      ...(place.pan !== 64 ? { pan: place.pan } : {}),
      ...(place.cents !== 0 ? { unisonCents: Math.round(10 * place.cents) / 10 } : {}),
    };
    if (pair && filteredParts[place.from]) {
      const alike = placed.flatMap((other, i) => (other.from === place.from ? [i] : []));
      pairedWith(voice, report, place.from, pairedAt(alike.indexOf(part), alike.length));
    }
    return { voice, report, filtered: filteredParts[place.from]!, shift: clamp(own.shift + semitones, -24, 24), detuneCents, wishes: own.wishes, pan: place.pan, downDb: place.downDb, keys: null };
  });
  if (pair) {
    // Each filter has as much of the sound as FM8's, however many of the copies are behind it.
    const levels = placed.map((place, part) => {
      if (!filteredParts[place.from]) return 1;
      const alike = placed.flatMap((other, i) => (other.from === place.from ? [i] : []));
      const own = pairedAt(alike.indexOf(part), alike.length);
      const share = alike.length === 1 ? 1 : alike.length / alike.filter((_, k) => pairedAt(k, alike.length) === own).length;
      return pair!.filters[own]!.gain * Math.sqrt(share);
    });
    // A part that has no copy to share them with has a second with the other filter.
    placed.forEach((place, part) => {
      if (!filteredParts[place.from] || placed.filter((other) => other.from === place.from).length > 1) return;
      const own = played[part]!;
      const voice = own.voice.slice();
      const report = { ...own.report, copyOf: part + 1 };
      pairedWith(voice, report, place.from, 1);
      played.push({ ...own, voice, report });
      levels.push(pair!.filters[1].gain);
    });
    if (played.length > maxParts) return convertZone(stored, { ...options, filterPair: false }, zone);
    const loudest = Math.max(...levels);
    reference *= loudest;
    played.forEach((part, k) => (part.downDb += db(loudest / levels[k]!)));
    notes.push({ item: "filter pair", outcome: "approximated", weight: "minor", text: `Z's two filters, ${pair.filters.map(({ filter }) => `${FS1R_FILTER_TYPES[filter.fit.type]!} at Resonance ${filter.fit.resonance - 16}`).join(" and ")}, are on parts of their own` });
  }
  // A part that is left over plays the low keys of the one whose fixed frequencies or filter are the furthest off over
  // the keys: the FS1R's go with the key in a straight line, and two lines are nearer FM8's curve than one.
  const room = unisonVoices > 1 ? 0 : maxParts - played.length;
  const filterZones = room > 0 && zFilter && !pair && played.some((part) => part.filtered) ? zFilter.zones() : null;
  const filterGainsDb = filterZones?.nearerDb ?? 0;
  for (let left = room; left > 0; left--) {
    const weightOf = (k: number): number =>
      played[k]!.keys || (sequenced.length > 0 && placed[k]!.from === sequencedPlan) ? 0 : (bent[placed[k]!.from] ?? []).reduce((sum, { weight }) => sum + weight, 0) / ZONED_FROM_CENTS + (refilter[placed[k]!.from] ? filterGainsDb / ZONED_FROM_DB : 0);
    const at = placed.reduce((most, _, k) => (weightOf(k) > weightOf(most) ? k : most), 0);
    if (weightOf(at) < 1) break;
    const whole = played[at]!;
    const from = placed[at]!.from;
    const filtered = filterGainsDb >= ZONED_FROM_DB ? refilter[from] ?? null : null;
    const meetAt = filtered ? filterZones!.meetAt : ZONES_AT;
    const middle = (meetAt - 60) / 12;
    const zone = (keys: [number, number], [low, high]: [number, number], keyDepth: number): (typeof played)[number] => {
      const voice = whole.voice.slice();
      const octaves = [...Array.from({ length: 5 }, (_, k) => low + ((high - low) * k) / 4), ...(keys[0] <= 60 && keys[1] >= 60 ? [0] : [])];
      for (const { at: operator, sound, bytes } of bent[from] ?? []) {
        const line = sound.offset < 0 ? aheadLine(sound, middleC, keys[0] > 0 ? 0 : ZONE_OCTAVE) : keyLine(sound, middleC, octaves);
        const { fixed, coarse, fine, detune } = bytes(line);
        setVoiced(voice, operator, { fixed, coarse, fine, detune, freqScaling: line.scaling });
      }
      const cutoff = zFilter?.motion.cutoff ?? 0;
      filtered?.(voice, keyDepth, cutoff);
      const { filter } = whole.report;
      return { ...whole, voice, keys, report: { ...whole.report, keys, filter: filter && filtered ? { ...filter, cutoff, keyScalingDepth: keyDepth } : filter } };
    };
    const low = zone([0, meetAt - 1], [Math.min(-2, middle - 1), middle - 1 / 12], filterZones?.low.depth ?? 0);
    played[at] = zone([meetAt, 127], [middle, Math.max(1, middle + 0.5)], filterZones?.high.depth ?? 0);
    played.push({ ...low, report: { ...low.report, copyOf: at + 1 } });
    // What one line for all the keys was off by is no longer so.
    for (let k = notes.length - 1; filtered && k >= 0; k--) if (notes[k]!.item === "filter key scaling") notes.splice(k, 1);
    const off = filtered ? ` of their own, the filter ${filterZones!.rmsDb.toFixed(1)} dB rms off Z's over them` : " of their own";
    notes.push({ item: "key zones", outcome: "approximated", weight: "minor", text: `part ${played.length} plays part ${at + 1}'s keys under ${meetAt}, with ${filtered ? "its frequencies and its filter's key follow" : "its frequencies"} on lines${off}` });
  }
  /** How far the sound is off, with what the filter is off over the whole note: the moments looked at hardly see it move. */
  const withFilterDb = (refit?.offDb ?? Infinity) + (zFilter?.heardOff ? FILTER_PRICE * zFilter.heardOff({ ...zFilter.motion, type: zFilter.fit.type, resonance: zFilter.fit.resonance }) : 0);
  if (zone) return { played, reference, offDb: refit?.offDb ?? Infinity, withFilterDb };
  // The parts that are left play the soft notes, each set fitted to its own: FM8's velocity moves a filter's corner, or
  // an index, in ways one setting of the FS1R's sensitivities has not.
  // Overtones that fall short are what the sets are for as well.
  const plain = placed.filter(({ from }) => from !== toned || saturatorTones > 0).length + (pair ? played.length - placed.length : 0);
  const setsFit = refit !== null && refit.byVelocity && refit.offDb > ZONES_FROM_DB && ((unisonVoices <= 1 && 2 * plain <= maxParts) || (plans.length + noiseParts.length === 1 && maxParts === PART_COUNT));
  // A filter the velocity moves as no depth of the FS1R's envelope does is worth more than a Unison's copies are.
  const filterOff = zFilter && zFilter.corners.length > 0 && Math.max(Math.abs(preset.operators.Z.parameters.velocitySensitivity), Math.abs(preset.operators.Z.parameters.envelopeVelocityScaling)) >= FILTER_ZONES_SENSITIVITY ? (zFilter.motion.heardDb ?? 0) : 0;
  const filterWants = refit !== null && maxParts === PART_COUNT && filterOff > FILTER_ZONES_FROM && noiseParts.length === 0;
  if (options.velocityZones !== false && sequenced.length === 0 && refit && (setsFit || filterWants)) {
    // With a Unison each set keeps two parts, for a voice and its copy, or for each of two filters.
    // What goes round the filter plays all the velocities in one part, and what goes through it has the other three.
    const shares = filterWants && plans.length === 2 && plans.filter((plan) => plan.filtered).length === 1;
    const most = shares || (!filterWants && unisonVoices <= 1 && 3 * played.length <= maxParts) ? 3 : 2;
    const least = ZONES_WORTH * refit.offDb;
    // Operators that are far off on the low keys keep the part that has them right there.
    const keepsLowKeys = played.some((part) => part.keys !== null) && Object.values(bent).some((lines) => (lines ?? []).reduce((sum, { weight }) => sum + weight, 0) > LOW_KEYS_KEPT_CENTS);
    // Two sets are nearer than one at times where three are not: a third that has the softest notes to itself can be far off.
    for (let count = most; count >= 2; count--) {
      const sets: (ZoneParts & { zone: VelocityZone })[] = [];
      let off = 0;
      for (const one of VELOCITY_ZONES[count]!) {
        // The sets that are left would have to be far nearer than the whole for these to be worth it.
        if (!filterWants && off + ((count - sets.length) / count) * ZONES_BEST * refit.offDb > least) break;
        const own = convertZone(stored, { ...options, maxParts: shares && count === 3 ? 2 : Math.floor(maxParts / count), keepsLowKeys, ...(filterWants ? { zoneParts: true } : {}) }, one) as ZoneParts;
        const set = { zone: one, ...own };
        off += set.offDb / count;
        sets.push(set);
      }
      if (shares && count === 3) {
        // The set in the middle has the one that goes round.
        if (sets.some((set) => set.played.length !== 2 || set.played.filter((part) => part.filtered).length !== 1)) { continue; }
        sets.forEach((set, i) => (set.played = set.played.filter((part) => part.filtered || i === 1)));
      }
      // For a filter it is enough that the sets are somewhat nearer on the mean and none of them is much further off.
      const nearer = filterWants && sets.reduce((sum, set) => sum + set.withFilterDb, 0) < FILTER_ZONES_WORTH * count * withFilterDb && sets.every((set) => set.withFilterDb < FILTER_ZONE_MOST * withFilterDb);
      if (sets.length === count && ((setsFit && off < least) || nearer) && sets.reduce((sum, set) => sum + set.played.length, 0) <= maxParts) {
        // Each set stands as high as its own loudest note lets it: the parts' volumes bring them to one.
        reference = Math.max(...sets.map((set) => set.reference));
        played.length = 0;
        // What was said of the one set's two filters is not so of these.
        for (let k = notes.length - 1; k >= 0; k--) if (notes[k]!.item === "filter pair") notes.splice(k, 1);
        for (const set of sets) {
          const first = played.length;
          for (const part of set.played) {
            const { copyOf } = part.report;
            played.push({ ...part, downDb: part.downDb + db(reference / set.reference), report: { ...part.report, ...(copyOf ? { copyOf: copyOf + first } : {}), ...(shares && count === 3 && !part.filtered ? {} : { velocities: set.zone.range }) } });
          }
        }
        notes.push({ item: "velocity zones", outcome: "approximated", weight: "minor", text: `the velocities ${sets.map((set) => set.zone.range.join(" to ")).join(", ")} have parts of their own, each set to FM8's sound there` });
        break;
      }
    }
  }
  const parts = played.map((part) => part.report);
  let sequence: Fs1rSequence | null = null;
  const sequencedAt = sequenced.length > 0 ? placed.flatMap(({ from }, k) => (from === sequencedPlan ? [k] : [])) : [];
  // A copy of the part would stand open without the sequence.
  if (sequencedAt.length > 1) return convertZone(stored, { ...options, sequence: false }, zone);
  if (sequencedAt.length === 1) {
    sequence = fs1rSequence(rhythm!, sequenced);
    const plays = sequenced.map(({ at }) => parts[sequencedAt[0]!]!.plays[at]).join(", ");
    for (let k = notes.length - 1; k >= 0; k--) if (sequenced.some(({ at }) => notes[k]!.item === `operator ${parts[sequencedAt[0]!]!.plays[at]} envelope`)) notes.splice(k, 1);
    notes.push({
      item: "envelopes that repeat",
      outcome: "approximated",
      weight: rhythm!.pulled > 0.03 ? "major" : "minor",
      text: `a formant sequence has the levels of ${plays} and goes round every ${rhythm!.turn.toFixed(2)} s with them; all the notes that sound go by the last one struck${rhythm!.pulled > 0.003 ? `, and their own times are ${(100 * rhythm!.pulled).toFixed(1)}% off` : ""}`,
    });
    if (sequence.velocityOffDb > SEQUENCE_VELOCITY_NEAR_DB) notes.push({ item: "velocity", outcome: "approximated", weight: "minor", text: `the levels on the formant sequence have one sensitivity together, ${sequence.velocityOffDb.toFixed(1)} dB rms off their own` });
  }

  const kept = new Set(structure.parts.flatMap((part) => part.graph.operators));
  for (const operator of graph.operators) {
    if (!kept.has(operator)) {
      notes.push({ item: `operator ${letter(operator)}`, outcome: "dropped", weight: "major", text: "is not heard once the links that fit no algorithm are left out" });
    }
  }
  for (const operator of structure.once ?? []) {
    notes.push({ item: `ring of operator ${letter(operator)}`, outcome: "approximated", weight: "major", text: "operators that feed each other in a ring fit no algorithm; the ring is gone round once, from a second one of this operator that the ring does not feed" });
  }
  for (const link of structure.dropped) {
    notes.push({
      item: `link ${letter(link.from)} to ${letter(link.to)}`,
      outcome: "dropped",
      weight: link.db > UNHEARD_DROP_DB ? "major" : "minor",
      text: `amount ${link.amount.toFixed(0)}, which adds ${link.db.toFixed(0)} dB, fits no algorithm with the rest`,
      db: link.db,
    });
  }
  notes.push(...notCarried(preset, saved, graph, saturator, main), ...controllerNotes(stored, controllers, (operator) => biasOf(operator) !== 7));

  const glide = glideOf(preset, notes);
  const levelDb = db(1 / reference) - FM8_LEVEL_OVER_DB;
  const fx = fm8EffectSection(preset, fm8GlobalsAt(preset).effectsAmount, levelDb);
  notes.push(...fx.notes);
  const performance = romVoicePerformance(name);
  writePerformanceField(performance, performanceField("PERFORM_COMMON_Others_Catgry"), options.category ?? 0);
  for (const { voice } of played) writeVoiceField(voice, voiceField("VOICE_COMMON_Catgry"), options.category ?? 0);
  writeEffects(performance, fx);
  for (let part = 0; part < PART_COUNT; part++) {
    const put = (id: string, value: number): void => writePerformanceField(performance, performanceField(id, part), value);
    const own = played[part];
    if (!own) {
      put("GLOBAL_BankNumber", BANK_OFF);
      put("GLOBAL_RcvCh", RECEIVE_OFF);
      continue;
    }
    for (const neutral of ACTIVE_PART_DEFAULTS) put(neutral.id, neutral.value);
    if (own.filtered && zFilter) put(FILTER_PART_SWITCH, 1);
    put("PERFORM_PART_Pitch_NoteShift", 24 + own.shift);
    put("PERFORM_PART_Pitch_Detune", partDetuneFor(own.detuneCents));
    put("PERFORM_PART_Others_Pan", own.pan);
    if (own.keys) {
      put("PERFORM_PART_Others_NoteLimitL", own.keys[0]);
      put("PERFORM_PART_Others_NoteLimitH", own.keys[1]);
    }
    if (own.report.velocities) {
      put("PERFORM_PART_Others_VelLimitLo", own.report.velocities[0]);
      put("PERFORM_PART_Others_VelLimitHi", own.report.velocities[1]);
    }
    if (own.downDb > 0) put("GLOBAL_Volume", volumeUnder(performance[performanceField("GLOBAL_Volume", part).offset]!, own.downDb));
    // Tied keys go on from each other in FM8 too, without a new start of the envelopes.
    if (preset.globals.unisonMono !== 0) put("PERFORM_PART_Others_Mono_Poly", 0);
    if (glide) {
      put("PERFORM_PART_Pitch_Porta", glide.switch);
      put("PERFORM_PART_Pitch_PortaTime", glide.time);
    }
    const bend = preset.operators.Pitch.parameters;
    put("PERFORM_PART_Pitch_PBRange", 64 + clamp(Math.round(bend.modulationPitchbendUp), -24, 24));
    put("PERFORM_PART_Pitch_PBRangeLo", 64 + clamp(Math.round(bend.modulationPitchbendDown), -24, 24));
    put("GLOBAL_BankNumber", BANK_INTERNAL);
    put("GLOBAL_DryLvl", fx.dryLevel);
    put("GLOBAL_RevSend", fx.reverbSend);
    put("GLOBAL_VarSend", fx.variationSend);
    // With an effect on the insertion every played part goes through it, and on by the insertion's own levels.
    put("GLOBAL_InsEfSw", fx.insertion ? 1 : 0);
    put("GLOBAL_RecvChanMax", 0);
    put("GLOBAL_RcvCh", 0);
  }
  const { sets, notes: unheld } = controlSetsFor(played.map((own) => own.wishes));
  notes.push(...unheld);
  sets.forEach((set, at) => {
    const put = (id: string, value: number): void => writePerformanceField(performance, performanceField(`PERFORM_COMMON_${id}${at + 1}`), value);
    // The sources' switches are fourteen bits in two bytes, the upper seven first, sixteen bytes before the destinations.
    const sources = performanceField("PERFORM_COMMON_CtrlDst_ContrDest1").offset - 16 + 2 * at;
    performance[sources] = set.sources >> 7;
    performance[sources + 1] = set.sources & 0x7f;
    put("CtrlDst_ContrDest", set.to);
    put("CtrlDst_ContrDepth", 64 + set.depth);
    put("CtrlDst_ContrPartSw", set.parts);
  });
  for (const { at, value } of sequence?.common(sequencedAt[0]! + 1) ?? []) performance[at] = value;
  return {
    ok: true,
    fs1: assembleRomPerformance({ performance, voices: Array.from({ length: PART_COUNT }, (_, part) => played[part]?.voice ?? null), ...(sequence ? { fseq: sequence.fseq } : {}) }),
    report: {
      name,
      grade: notes.some((said) => said.weight === "major") ? "approximate" : "close",
      structure: structure.rung,
      levelDb,
      parts,
      controls: sets,
      ...(FM8_OPERATORS.some((operator) => !fm8LoopIsFlat(fm8EnvelopeShape(preset.operators[operator].envelope, preset.operators[operator].parameters))) ? { repeats: true as const } : {}),
      ...(levelsBehind ? { levelsBehind: true as const } : {}),
      ...(opens && JSON.stringify(placesOf(openWays!, open!)) !== JSON.stringify(placesOf(restingWays!, resting)) ? { placesToOpen: true as const } : {}),
      ...(sequence ? { sequence: { part: sequencedAt[0]! + 1, operators: sequenced.map(({ at }) => at + 1), seconds: rhythm!.turn } } : {}),
      dropped: structure.dropped.map((link) => ({ from: letter(link.from), to: letter(link.to), amount: link.amount, db: link.db })),
      effects: fx.places,
      notes,
    },
  };
}

/**
 * The effect section into a performance: the blocks' types with the firmware's values for them, the slots the plan
 * sets over those, the returns, and the variation's send into the reverb. A block the plan leaves out is off: its type 0.
 * The insertion's own Dry Level and sends carry the parts that go through it, so they are its levels where it is used
 * and nothing where it is not.
 */
export function writeEffects(performance: Uint8Array, fx: ReturnType<typeof fm8EffectSection>): void {
  for (const block of ["reverb", "variation", "insertion"] as const) {
    const own = fx.blocks.find((set) => set.block === block);
    setEffectType(performance, block, own?.type ?? 0);
    for (const [slot, value] of Object.entries(own?.slots ?? {})) {
      const { at, width } = slotAt(block, Number(slot) - 1);
      if (width === 1) performance[at] = value & 0x7f;
      else {
        performance[at] = (value >> 7) & 0x7f;
        performance[at + 1] = value & 0x7f;
      }
    }
  }
  writePerformanceField(performance, performanceField("EFFECT_Rev_RevReturn"), fx.reverbReturn);
  writePerformanceField(performance, performanceField("EFFECT_Var_VarReturn"), fx.variationReturn);
  writePerformanceField(performance, performanceField("EFFECT_Var_SendVar->Rev"), fx.variationToReverb);
  writePerformanceField(performance, performanceField("EFFECT_Ins_InsDryLevel"), fx.insertion?.dryLevel ?? 127);
  writePerformanceField(performance, performanceField("EFFECT_Ins_SendIns->Rev"), fx.insertion?.reverbSend ?? 0);
  writePerformanceField(performance, performanceField("EFFECT_Ins_SendIns->Var"), fx.insertion?.variationSend ?? 0);
  for (const [name, band] of [["Low", fx.eq?.low], ["Mid", fx.eq?.mid], ["High", fx.eq?.high]] as const) {
    const put = (id: string, value: number): void => writePerformanceField(performance, performanceField(`EFFECT_EQ_${name}${id}`), value);
    put("Gain", band?.gain ?? 64);
    if (!band) continue;
    put("Freq", band.freq);
    put("Q", band.q);
    if (name !== "Mid") put("Shape", band.shape === "shelf" ? 0 : 1);
  }
  // The performance's Volume is a square law after every block and the EQ (`CODE:EffectHost::mixerParam`).
  if (fx.volumeDownDb > 0) writePerformanceField(performance, performanceField("GLOBAL_PfmVol"), Math.max(1, Math.round(127 * 10 ** (-fx.volumeDownDb / 40))));
}

/** Where an FM8 preset glides: the parts' Portamento switch and Time. */
function glideOf(preset: Fm8Preset, notes: Fm8ConversionNote[]): { switch: number; time: number } | null {
  const { portamentoOn, portamentoTime, portamentoAuto, unisonMono } = preset.globals;
  if (portamentoOn === 0) return null;
  const { time, off } = fitGlide(portamentoTime);
  const seconds = fm8GlideSeconds(portamentoTime);
  if (seconds > GLIDE_HEARD_SECONDS) {
    notes.push({ item: "portamento", outcome: "approximated", weight: "minor", text: `FM8's glide slows down towards the key, with a time constant of ${seconds < 0.1 ? `${(1000 * seconds).toFixed(0)} ms` : `${seconds.toFixed(2)} s`}; the FS1R's goes straight to it, ${(100 * off).toFixed(0)}% of the way off it rms` });
    if (unisonMono === 0) notes.push({ item: "portamento", outcome: "approximated", weight: "minor", text: "with a voice a key FM8 glides from a key that is still down alone, and the FS1R from the last one played" });
  }
  // One voice and Auto off: from the last pitch, whatever is down. With Auto on from a key that is still down, which is
  // Fingered. With a voice a key Fingered never glides.
  return { switch: unisonMono !== 0 && portamentoAuto !== 0 ? 1 : 3, time };
}

/**
 * The loop an algorithm holds: the Feedback level whose index at the operator it is taken from is nearest FM8's,
 * and how many dB FM8's is over it.
 * @param amplitudeOf an operator's amplitude as the model counts, 1 at no attenuation
 */
function loopFeedback(plan: PartPlan, amplitudeOf: (at: number) => number): { feedback: number; off: number; amount: number; source: Slot | null } | null {
  if (plan.feedback !== undefined) return { feedback: plan.feedback, off: 0, amount: 0, source: null };
  if (!(plan.fit.fit.loopHolds >= 0) || !plan.algorithm.loop) return null;
  const [from, to] = plan.algorithm.loop;
  const p = plan.fit.fit.plays[from]!;
  const q = plan.fit.fit.plays[to]!;
  const amount = plan.fit.graph.amounts[p]![q]!;
  const source = plan.slots.find((slot) => slot.at === from);
  const sourceAmplitude = amplitudeOf(from);
  if (!(amount > 0) || !source || !(sourceAmplitude > 0)) return null;
  // FM8's index where the FS1R operator stands at no velocity sensitivity and on its break point's key: the level's
  // two shifts are in it.
  const index = (from === to ? fm8SelfIndex(amount) : fm8Index(amount)) * source.controlled * 10 ** ((source.sound.envelope!.gainDb + source.velocity.shiftDb + source.key.shiftDb) / 20);
  const exact = 6 + Math.log2(index / (FEEDBACK_INDEX_AT_6 * sourceAmplitude));
  const feedback = clamp(Math.round(exact), 0, 7);
  return { feedback, off: 6.0206 * (exact - feedback), amount, source };
}

const ALL_VELOCITIES = [1, 127] as const;
/** dB an FS1R operator stands above its level at no sensitivity at the velocity of those its part plays that has it loudest: the hardest, or the softest where the sensitivity is negative. */
const loudestByVelocityDb = (fit: Fm8VelocityFit, [low, high]: readonly [number, number] = ALL_VELOCITIES): number => Math.max(high === 127 ? fit.topDb : fs1rVelocityDb(fit.ampVelSens - 7, high), fs1rVelocityDb(fit.ampVelSens - 7, low));

/** The velocities a part's notes are looked at between, for what its filter lifts. */
const LIFT_VELOCITIES = [32, 64, 96];

/**
 * How far the part's filter lifts the part's notes over the carriers' sum on its loudest note, as a ratio, with
 * the carriers at the levels a reference gives them (`fs1rFilterPeak`). A stretch of velocities is one sound: its
 * operators as loud as either end has them, and the cutoff wherever the envelope takes it at either end, and LFO2
 * from there.
 * @param loudest the carriers' sum on the loudest note, as `wanted` counts
 */
function filterLiftOf(plan: PartPlan, filter: FilterPlan, reference: number, loudest: number, middleC: number, [low, high]: readonly [number, number] = ALL_VELOCITIES): number {
  const full = (CARRIER_AT_99 * loudest) / reference;
  if (!(full > 0)) return 1;
  const { motion } = filter;
  // An operator's amplitude as its level sets it, but for the whole steps of an Output Level: 1 a carrier at 99.
  const still = (slot: Slot): number => (slot.carrier ? slot.wanted / reference : Math.min(1, slot.wanted / INDEX_AT_99) * 10 ** (-MODULATOR_COMP_DB / 20));
  // The Feedback level is one byte of the voice, chosen where no velocity moves the operator it is taken from.
  const feedback = loopFeedback(plan, (at) => CARRIER_AT_99 * (plan.slots.filter((slot) => slot.at === at).map(still)[0] ?? 0))?.feedback ?? 0;
  const byVelocity = motion.egDepthVelSens !== 0 || plan.slots.some((slot) => slot.velocity.ampVelSens !== 7);
  const places = [low, ...LIFT_VELOCITIES.filter((velocity) => velocity > low && velocity < high), high];
  const stretches = byVelocity ? places.slice(1).map((hard, i): [number, number] => [places[i]!, hard]) : [[high, high] as [number, number]];
  let most = 0;
  for (const stretch of stretches) {
    const operators: Fs1rLiftOperator[] = plan.slots.map((slot) => {
      const ratio = effectiveRatio(slot.sound, middleC);
      const slow = ratio > 0 && ratio < SLOW_RATIO;
      const byVelocityDb = Math.max(...stretch.map((velocity) => fs1rVelocityDb(slot.velocity.ampVelSens - 7, velocity)));
      const level = CARRIER_AT_99 * still(slot);
      return {
        at: slot.at,
        // A formant as the sine at its centre.
        form: slot.form.form === FORM.formant ? FORM.sine : slot.form.form,
        skirt: slot.form.form === FORM.formant ? 0 : slot.form.skirt,
        resonance: slot.form.form === FORM.res1 || slot.form.form === FORM.res2 ? slot.form.resonance : 0,
        ratio: slow ? 0 : ratio,
        fixedHz: slow ? ratio * middleC : slot.sound.offset,
        amplitude: (key) => Math.min(1, level * 10 ** ((byVelocityDb + fs1rLevelScalingDb(slot.key.scaling, key)) / 20)),
      };
    });
    // The places the envelope takes the cutoff to.
    let egLow = 0;
    let egHigh = 0;
    if (motion.egDepth !== 0) {
      egLow = Infinity;
      egHigh = -Infinity;
      for (const velocity of stretch) {
        for (const level of motion.egLevels) {
          const eg = EG_SEMITONES * fs1rFilterEgDepth(motion.egDepth, motion.egDepthVelSens, velocity) * (level - 50);
          egLow = Math.min(egLow, eg);
          egHigh = Math.max(egHigh, eg);
        }
      }
    }
    const lifted = { type: filter.fit.type, resonance: filter.fit.resonance, cutoff: motion.cutoff + fs1rFilterKeyCutoff(filter.keyDepth, 60 - filter.keyPoint), keyDepth: filter.keyDepth, egLow, egHigh, swing: lfo2CutoffBytes(filter.lfo2?.depth ?? 0) };
    // The keys are the notes after the Transpose, which Z's key scaling and the FS1R's key follow both go by.
    most = Math.max(most, fs1rFilterPeak(plan.fit.fit.algorithm - 1, feedback, operators, lifted, fm8NoteHz));
  }
  return most / full;
}

/**
 * Cents an offset may be off an octave from middle C before the operator leaves the ratio. A small offset is a slow
 * beat against another operator, which the ratio's Detune holds to a cent and a fixed frequency's steps of 9.4 do not.
 */
const OFFSET_NEAR_CENTS = 50;
/** The share of the key a Freq Scaling follows (`keytrack` of the engine's fs1r.h). */
const scalingSlope = (scaling: number): number => (scaling === 0 ? 0 : (((2 * scaling * 0xa5) >> 8) + 1) / 128);

/** A straight line in octaves over the keys: how much of the key it goes with, and where it stands over FM8's frequency at middle C. */
interface KeyLine {
  scaling: number;
  slope: number;
  centre: number;
  /** The most it is off over the octaves it was taken for. */
  cents: number;
}
/** The key two zones meet at where the filter does not say. */
const ZONES_AT = 54;
/** Cents off, by the share of what is heard, from which a part is worth another for its low keys, and dB of its filter. */
const ZONED_FROM_CENTS = 10;
/** The same, from which that part is kept where soft and hard notes have parts of their own. */
const LOW_KEYS_KEPT_CENTS = 100;
const ZONED_FROM_DB = 1;

/** Where the ratio of an operator that goes ahead of the key is right in a part for the low keys, in octaves from middle C. */
const ZONE_OCTAVE = -1;
/** An offset that is off by more than this an octave down is a thing to say. */
const OFFSET_FAR_CENTS = 200;
/** The lowest a ratio is taken to for an operator that all but stands on the low keys. */
const LOWEST_AHEAD = -4;

/**
 * An operator with an offset under zero goes ahead of the key, by more than an octave an octave: a ratio that is
 * right at one octave from middle C, as the line that goes with the key through FM8's frequency there.
 */
function aheadLine(sound: OperatorSound, middleC: number, octave: number): KeyLine {
  const hz = sound.ratio * middleC + sound.offset;
  const there = (sound.ratio * middleC * 2 ** octave + sound.offset) / hz;
  return { scaling: 0, slope: 1, centre: Math.max(LOWEST_AHEAD, there > 0 ? Math.log2(there) - octave : LOWEST_AHEAD), cents: 0 };
}

/** The line nearest an operator's frequency over some octaves from middle C, and right there where they have it. */
function keyLine(sound: OperatorSound, middleC: number, octaves: readonly number[]): KeyLine {
  const hz = sound.ratio * middleC + sound.offset;
  const curve = octaves.map((octave) => Math.log2((sound.ratio * middleC * 2 ** octave + sound.offset) / hz));
  const lineOf = (scaling: number): KeyLine => {
    const slope = scalingSlope(scaling);
    const apart = curve.map((at, k) => at - slope * octaves[k]!);
    const centre = octaves.includes(0) ? 0 : (Math.min(...apart) + Math.max(...apart)) / 2;
    return { scaling, slope, centre, cents: 1200 * Math.max(...apart.map((off) => Math.abs(off - centre))) };
  };
  return Array.from({ length: 99 }, (_, s) => lineOf(s + 1)).reduce((best, line) => (line.cents < best.cents ? line : best), lineOf(0));
}

/**
 * A ratio with an offset in hertz as a fixed frequency that goes with the key by the ratio's share of it: null where
 * a ratio with the offset counted in at middle C is as near over the octaves to either side.
 */
function followsKey(sound: OperatorSound, middleC: number): (KeyLine & { ratioCents: number }) | null {
  const hz = sound.ratio * middleC + sound.offset;
  if (sound.ratio <= 0 || sound.offset <= 0) return null;
  const off = (slope: number): number => Math.max(...[-1, 1].map((octave) => 1200 * Math.abs(slope * octave - Math.log2((sound.ratio * middleC * 2 ** octave + sound.offset) / hz))));
  const ratioCents = off(1);
  if (ratioCents <= OFFSET_NEAR_CENTS) return null;
  let scaling = 0;
  for (let s = 1; s <= 99; s++) if (off(scalingSlope(s)) < off(scalingSlope(scaling))) scaling = s;
  const cents = off(scalingSlope(scaling));
  return cents < ratioCents ? { scaling, slope: scalingSlope(scaling), centre: 0, cents, ratioCents } : null;
}

/** An operator's ratio with its offset in hertz counted in at middle C; 0 for a fixed frequency, and for one that comes under zero, which stands still. */
function effectiveRatio(sound: OperatorSound, middleC: number): number {
  if (sound.ratio <= 0) return 0;
  return Math.max(0, sound.ratio + sound.offset / middleC);
}

/** What the controllers do to the operators' levels, which the performance has at one place of them. */
function controllerNotes(stored: Fm8Preset, { at, opened }: ReturnType<typeof fm8ControllersToHear>, moves: (operator: number) => boolean): Fm8ConversionNote[] {
  const names = (controllers: readonly (keyof Fm8Controllers)[]): string => controllers.map((name) => FM8_CONTROLLER_NAMES[name]).join(" and ");
  const saved = fm8SavedMatrix(stored);
  const gains = fm8ControllerGains(stored, at);
  const held = gains.flatMap((gain, row) => (!moves(row) && gain < 10 ** (-CONTROLLER_COUNTS_DB / 20) && (row === X || saved.on[row]) && saved.amounts[row]!.some((amount) => amount > 0) ? [row] : []));
  const notes: Fm8ConversionNote[] = [];
  if (opened.length > 0) {
    notes.push({ item: "controllers", outcome: "approximated", weight: "major", text: `nothing is heard in FM8 until ${names(opened)} opens it; the performance sounds as with ${opened.length > 1 ? "them" : "it"} at the top, whatever is played` });
  }
  if (held.length > 0) {
    const least = Math.min(...held.map((row) => gains[row]!));
    notes.push({
      item: "controllers",
      outcome: "approximated",
      weight: "minor",
      text: `operator ${held.map(letter).join(", ")} is held down, by up to ${(-db(least)).toFixed(0)} dB, until a controller opens it; it has the level it rests at, and no controller opens it`,
    });
  }
  return notes;
}

/** What the preset uses that the conversion does not carry yet. */
function notCarried(preset: Fm8Preset, saved: Fm8SavedMatrix, graph: Fm8FmGraph, saturator: SaturatorPlan | null, main: number): Fm8ConversionNote[] {
  const notes: Fm8ConversionNote[] = [];
  const dropped = (item: string, text: string, weight: "major" | "minor" = "major"): void => {
    notes.push({ item, outcome: "dropped", weight, text });
  };
  const g = preset.globals;
  const corner = preset.corners[main]!;
  const weights = fm8MorphWeights(preset);
  if (weights.filter((weight) => weight > 0).length > 1) {
    notes.push({ item: "morph", outcome: "approximated", weight: "minor", text: "the morph square is read at its saved position, between corners" });
  }
  const amount = (from: number, to: number): boolean => saved.amounts[from]![to]! > 0;
  const intoZ = graph.toZ.some((sent) => sent > 0);
  const intoX = graph.toX.some((sent) => sent > 0);
  // X and Z count where what is heard passes them: to Out, into each other, or into an operator that is heard.
  const onward = (node: number): boolean => amount(node, OUT) || graph.operators.some((operator) => amount(node, operator));
  const xOnward = onward(X) || (amount(X, Z) && onward(Z));
  // What Z sends on to Out is the parts' filter. What it sends into an operator is a link at the level Z leaves.
  const zIntoOperators = graph.operators.some((operator) => amount(Z, operator)) || (amount(Z, X) && graph.operators.some((operator) => amount(X, operator)));
  if ((intoZ || (intoX && amount(X, Z))) && zIntoOperators && g.filterBypass === 0) {
    notes.push({ item: "filter into operators", outcome: "approximated", weight: "minor", text: "what Z sends into an operator has the level Z leaves of the whole sender at note 60; nothing filters a modulator on the FS1R" });
  }
  if ((intoX || (intoZ && amount(Z, X))) && xOnward && saturator) {
    // The level is carried, and how the saturator holds a falling level up. Not carried: what it adds.
    const signed = (value: number): string => `${value < 0 ? "" : "+"}${value.toFixed(1)}`;
    const holds = saturator.holdsDb >= HOLD_COUNTS_DB ? `; a level that falls passes it up to ${saturator.holdsDb.toFixed(1)} dB louder, which is on the operators' envelopes, velocity and key scaling with all of them taken to fall together` : "";
    notes.push({
      item: "saturator",
      outcome: "approximated",
      weight: saturator.addedDb > SATURATOR_ADDS_COUNTS_DB ? "major" : "minor",
      text: `operators pass X's saturator at the level it leaves their own partials with at their loudest, ${signed(saturator.leastDb)}${saturator.mostDb - saturator.leastDb > 0.05 ? ` to ${signed(saturator.mostDb)}` : ""} dB against what went in${holds}; what it adds beside them, ${saturator.addedDb.toFixed(0)} dB against them, is left out`,
      db: saturator.addedDb,
    });
  }
  if (saved.on[IN] && saved.amounts[IN]!.some((amount) => amount > 0)) dropped("input", "the audio input is not converted", "minor");

  const letters: Record<string, string[]> = {};
  const say = (what: string, operator: string): void => void (letters[what] ??= []).push(operator);
  for (const operator of graph.operators) {
    const name = FM8_OPERATORS[operator]!;
    const { parameters } = preset.operators[name];
    if (parameters.waveInvert !== 0) say("inverted waveform", name);
  }
  const minor = new Set(["inverted waveform"]);
  for (const [what, operators] of Object.entries(letters)) dropped(what, `${what} of ${operators.join(", ")} is not converted`, minor.has(what) ? "minor" : "major");

  if (Math.abs(g.pitchTranspose) > 24) dropped("transpose", `a transpose of ${g.pitchTranspose} semitones is past the FS1R's two octaves`);
  if (preset.arpeggiator.parameters.on !== 0) dropped("arpeggiator", "the arpeggiator is on, and the FS1R has none");
  const cents = Math.max(...preset.microtuning.map(Math.abs));
  if (cents > 0) dropped("microtuning", `notes are retuned by up to ${cents.toFixed(0)} cents, which is not converted`, cents > 10 ? "major" : "minor");
  if (g.stretchOctaves !== 0) dropped("stretched octaves", `octaves stretched by ${g.stretchOctaves} are not converted`, "minor");
  // Analog moves a note by a few cents.
  const analog = fm8GlobalsAt(preset).analogQuality;
  if (analog !== 0 && g.unisonVoices <= 1) notes.push({ item: "analog", outcome: "approximated", weight: "minor", text: `Analog at ${analog.toFixed(0)} leaves a note by itself in tune and moves the others of a chord by up to ${(92 * (analog / 100) ** 4).toFixed(1)} cents; here they are all in tune` });
  if (corner.globals.digitalQuality !== 0) notes.push({ item: "digital", outcome: "approximated", weight: "minor", text: `Digital at ${corner.globals.digitalQuality.toFixed(0)} is an unvoiced operator beside a part's operators, as loud and as bright as FM8's roughness and no part of the tone` });
  return notes;
}
