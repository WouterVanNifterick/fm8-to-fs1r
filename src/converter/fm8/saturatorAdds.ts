// FM8 to FS1R, by Wouter van Nifterick
/**
 * The tones X's saturator makes that no operator of FM8's has, for operators of their own on the FS1R: harmonics, and
 * sums and differences of the operators in it. With a slow operator in it as well, a hertz or so, the saturator is
 * pushed to one side and back: the tones come and go, and the operators' own partials dip in turn. Neither is in an
 * operator's level at its loudest.
 *
 * Both are read off the note as the laws have it (`fm8Sound`): with the saturator and with a wire in its place.
 */
import { spectra } from "../spectrum/score/frames";
import { FM8_SOUND_RATE, fm8Sound, type Fm8SoundOptions } from "./fm8Sound";
import { FM8_OPERATORS, type Fm8Preset } from "./model";
import { fs1rVelocityDb } from "./velocity";

const VELOCITY = 100;
/** The softer note the swing is read off as well: it is deeper the less the saturator is full. */
const SOFT = 64;
/** The notes the velocity of a tone is read off, beside `VELOCITY`; one no sensitivity follows within so many dB is left out. */
const VELOCITIES = [32, 64, 127];
const FOLLOWS_DB = 6;
const KEY_OFF = 2;
export const ADDED_KEY_OFF_SECONDS = KEY_OFF;
const SECONDS = 2.9;
/** The window a partial's level is read through, and from one reading to the next. */
const WINDOW = 4096;
const HOP = 1323;
export const ADDED_FRAME_SECONDS = HOP / FM8_SOUND_RATE;
/** The middle of the first reading. */
export const ADDED_FROM_SECONDS = WINDOW / 2 / FM8_SOUND_RATE;
/** The spectrum the partials are found in. */
const FINE = 16384;
/** A tone counts as added where it is this much over what a straight wire would leave of it, and within this of the strongest partial. */
const OVER_WIRE_DB = 7;
const HEARD_DB = 24;
/** As many tones at the most: the operators of a part. */
const TONES_MOST = 8;
const LOWEST_HZ = 40;
const HIGHEST_HZ = 9000;
/** A swing under this, in dB from its top to its bottom, is none. */
const SWING_LEAST_DB = 2.5;
/** What an operator that pushes the saturator about turns at, in hertz. */
const SLOW_HZ = [0.15, 8] as const;
/** Places a turn of the swing is given at: `fitTurn` has as many. */
const PLACES = 128;
const FLOOR_DB = -100;

const db = (ratio: number): number => 20 * Math.log10(Math.max(ratio, 1e-5));

export interface Fm8AddedTone {
  hz: number;
  /** Its level at velocity 100 in dB against an operator at an amount of 100 to Out, a frame each `ADDED_FRAME_SECONDS`; what swings is at the top of its swing. */
  levels: number[];
  /** Amp Velocity Sens -7 to 7, and the dB that takes off the level at velocity 100 for the operator's own. */
  velocitySens: number;
  velocityDb: number;
  /** dB it falls by at the bottom of the swing. */
  downDb: number;
}

export interface Fm8SaturatorAdds {
  tones: Fm8AddedTone[];
  keyOffSeconds: number;
  /** The swing the slow operator makes: its rate and one turn of it from the key on, 1 the top and -1 the bottom. */
  swing: { hz: number; turn: Float64Array } | null;
  /** By operator A to F: the dB its own partial falls by at the bottom of the swing, and how far its top is over its mean. */
  downDb: number[];
  riseDb: number[];
}

/** The level of a partial over a sound, a frame each hop, in dB. */
function trackOf(sound: Float64Array, hz: number): Float64Array {
  const frames = Math.floor((sound.length - WINDOW) / HOP) + 1;
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  let sum = 0;
  for (let n = 0; n < WINDOW; n++) {
    const turn = (2 * Math.PI * n) / WINDOW;
    const w = 0.42 - 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn);
    sum += w;
    re[n] = w * Math.cos((2 * Math.PI * hz * n) / FM8_SOUND_RATE);
    im[n] = w * Math.sin((2 * Math.PI * hz * n) / FM8_SOUND_RATE);
  }
  return Float64Array.from({ length: Math.max(0, frames) }, (_, frame) => {
    let [a, b] = [0, 0];
    for (let n = 0, at = frame * HOP; n < WINDOW; n++, at++) {
      a += sound[at]! * re[n]!;
      b += sound[at]! * im[n]!;
    }
    return Math.max(FLOOR_DB, db((2 * Math.hypot(a, b)) / sum));
  });
}

/** What a track does about its own mean over a turn of the swing, and that mean. */
function swingOf(track: Float64Array, hz: number, frames: number): { mean: Float64Array; about: Float64Array } {
  const half = Math.max(1, Math.round(0.5 / hz / ADDED_FRAME_SECONDS));
  // A track that falls away is straight in dB: the mean of a turn about each frame, narrower at the ends, both sides alike.
  const mean = Float64Array.from({ length: frames }, (_, i) => {
    const reach = Math.min(half, i, frames - 1 - i);
    let sum = 0;
    for (let j = i - reach; j <= i + reach; j++) sum += track[j]!;
    return sum / (2 * reach + 1);
  });
  return { mean, about: Float64Array.from(mean, (value, i) => track[i]! - value) };
}

/** One turn of what tracks do, folded over the note. */
function folded(about: Float64Array, hz: number, counts: (frame: number) => number): Float64Array {
  const sums = new Float64Array(PLACES);
  const weights = new Float64Array(PLACES);
  about.forEach((value, i) => {
    const place = ((((i * HOP + WINDOW / 2) / FM8_SOUND_RATE) * hz) % 1) * PLACES;
    for (let p = 0; p < PLACES; p++) {
      const apart = Math.abs(((p + 0.5 - place + 1.5 * PLACES) % PLACES) - PLACES / 2);
      const w = counts(i) * Math.exp(-((apart / 5) ** 2));
      sums[p]! += w * value;
      weights[p]! += w;
    }
  });
  return sums.map((sum, p) => (weights[p]! > 1e-9 ? sum / weights[p]! : 0));
}

/**
 * What X's saturator adds to a preset's note.
 * @param senders by operator A to F: its frequency where it sends into the saturator, by itself or through Z, else 0
 * @returns null where nothing it adds is heard
 */
export function fm8SaturatorAdds(preset: Fm8Preset, pitch: number, senders: readonly number[], held: boolean): Fm8SaturatorAdds | null {
  const options: Fm8SoundOptions = { pitch, velocity: VELOCITY, seconds: SECONDS, keyOffSeconds: KEY_OFF, held };
  const { out, gainOfX } = fm8Sound(preset, options);
  if (!(gainOfX > 0)) return null;
  // The same note with a wire in the saturator's place: what it has too is the operators' own.
  const wired = fm8Sound(preset, { ...options, wire: gainOfX }).out;
  const power = (sound: Float64Array): Float64Array => {
    const frames = spectra(sound.subarray(0, Math.round(KEY_OFF * FM8_SOUND_RATE)), FINE, FINE / 2);
    return Float64Array.from({ length: FINE / 2 }, (_, bin) => frames.reduce((sum, frame) => sum + frame[bin]! ** 2, 0) / frames.length);
  };
  const [after, before] = [power(out), power(wired)];
  const width = FM8_SOUND_RATE / FINE;
  const about = (of: Float64Array, bin: number): number => 10 * Math.log10(of.subarray(bin - 3, bin + 4).reduce((sum, p) => sum + p, 1e-20));
  const from = Math.ceil(LOWEST_HZ / width);
  const to = Math.floor(HIGHEST_HZ / width);
  let strongest = -Infinity;
  const peaks: { hz: number; bin: number; level: number }[] = [];
  for (let bin = from; bin < to; bin++) {
    const p = after[bin]!;
    let top = true;
    for (let k = bin - 4; k <= bin + 4; k++) if (after[k]! > p) top = false;
    if (!top) continue;
    const [a, b, c] = [bin - 1, bin, bin + 1].map((k) => Math.log(after[k]! + 1e-30)) as [number, number, number];
    const level = about(after, bin);
    strongest = Math.max(strongest, level);
    peaks.push({ hz: (bin + (0.5 * (a - c)) / (a - 2 * b + c)) * width, bin, level });
  }
  const added = peaks
    .filter(({ bin, level }) => level > strongest - HEARD_DB && level > about(before, bin) + OVER_WIRE_DB)
    .sort((a, b) => b.level - a.level)
    .slice(0, TONES_MOST);

  // The slow operator, and which of its turns or half turns the levels go by.
  const slow = senders.filter((hz) => hz >= SLOW_HZ[0] && hz <= SLOW_HZ[1]);
  const heldFrames = Math.max(1, Math.floor((KEY_OFF * FM8_SOUND_RATE - WINDOW) / HOP) + 1);
  const partials = senders.map((hz) => (hz >= LOWEST_HZ && hz <= HIGHEST_HZ ? trackOf(out, hz) : null));
  const tracks = added.map(({ hz }) => trackOf(out, hz));
  const loudest = Math.max(...[...partials, ...tracks].flatMap((track) => (track ? Array.from(track) : [])));
  const heard = (track: Float64Array) => (frame: number): number => 10 ** (Math.max(-50, track[frame]! - loudest) / 25);
  let swing: Fm8SaturatorAdds["swing"] = null;
  if (slow.length > 0) {
    let most = 0;
    for (const hz of slow.flatMap((one) => [one, 2 * one]).filter((one) => one >= 1 / KEY_OFF && one <= SLOW_HZ[1])) {
      const turns = [...partials, ...tracks].flatMap((track) => {
        if (!track) return [];
        // By the mean of a turn: the bottom of a dip counts as much as what is about it.
        const { about: moves, mean } = swingOf(track, hz, heldFrames);
        const counts = heard(mean);
        const weight = Array.from(moves, (_, i) => counts(i)).reduce((sum, w) => sum + w, 0) / heldFrames;
        return [folded(moves, hz, counts).map((value) => value * weight)];
      });
      // What they do together, the loud ones first; the turn is the strongest one's.
      const sizes = turns.map((turn) => Math.max(...turn) - Math.min(...turn));
      const size = Math.hypot(...sizes);
      if (size <= most * 1.15) continue;
      most = size;
      const turn = turns[sizes.indexOf(Math.max(...sizes))]!;
      const [top, bottom] = [Math.max(...turn), Math.min(...turn)];
      swing = { hz, turn: top > bottom ? turn.map((value) => (2 * (value - bottom)) / (top - bottom) - 1) : turn };
    }
  }
  const soft = swing ? fm8Sound(preset, { ...options, velocity: SOFT, seconds: SECONDS, keyOffSeconds: KEY_OFF }).out : null;
  /** How far a track falls along the swing and how far its top is over its mean, both 0 where it goes against it. */
  const alongOne = (track: Float64Array): number => {
    if (!swing) return 0;
    const { about: moves, mean } = swingOf(track, swing.hz, heldFrames);
    const turn = folded(moves, swing.hz, heard(mean));
    const middle = swing.turn.reduce((sum, value) => sum + value, 0) / PLACES;
    const size = swing.turn.reduce((sum, value) => sum + (value - middle) ** 2, 0);
    const slope = turn.reduce((sum, value, i) => sum + value * (swing!.turn[i]! - middle), 0) / size;
    // As deep as the dips are, which are sharper than the wave.
    return slope > 0 ? Math.max(...turn) - Math.min(...turn) : 0;
  };
  /** The mean of the two notes'. */
  const along = (track: Float64Array, hz: number): { down: number; rise: number } => {
    if (!swing) return { down: 0, rise: 0 };
    const down = (alongOne(track) + alongOne(trackOf(soft!, hz))) / 2;
    const middle = swing.turn.reduce((sum, value) => sum + value, 0) / PLACES;
    return down < SWING_LEAST_DB ? { down: 0, rise: 0 } : { down, rise: (down / 2) * (1 - middle) };
  };
  const moved = partials.map((track, i) => (track ? along(track, senders[i]!) : { down: 0, rise: 0 }));
  if (moved.every(({ down }) => down === 0)) swing = null;
  if (added.length === 0 && !swing) return null;

  // What the velocity does to them over the first half second, softest to hardest.
  const byVelocity = added.length > 0 && FM8_OPERATORS.slice(0, 8).some((name) => preset.operators[name]!.parameters.velocitySensitivity !== 0);
  const notes = byVelocity ? VELOCITIES.map((velocity) => ({ velocity, sound: fm8Sound(preset, { ...options, velocity, seconds: 0.6, keyOffSeconds: undefined }).out })) : [];
  const tones = added.flatMap(({ hz }, k): Fm8AddedTone[] => {
    const track = tracks[k]!;
    const { down, rise } = along(track, hz);
    const rises = notes.map(({ velocity, sound }) => {
      let [rise, count] = [0, 0];
      trackOf(sound, hz).forEach((level, i) => {
        const w = heard(track)(i);
        rise += w * (level - track[i]!);
        count += w;
      });
      return { velocity, rise: rise / (count || 1) };
    });
    // A tone that is too loud is heard, and one that is missing is less so.
    const offBy = (sens: number): number =>
      Math.sqrt(rises.reduce((sum, { velocity, rise }) => {
        const off = fs1rVelocityDb(sens, velocity) - fs1rVelocityDb(sens, VELOCITY) - Math.max(rise, -40);
        return sum + (off > 0 ? off * off : (off * off) / 4);
      }, 0) / Math.max(1, rises.length));
    let velocitySens = 0;
    for (let sens = -7; sens <= 7; sens++) if (offBy(sens) < offBy(velocitySens)) velocitySens = sens;
    if (offBy(velocitySens) > FOLLOWS_DB) return [];
    // The swing is the LFO's: the level is the mean of a turn, up to the swing's top.
    const smooth = swing ? swingOf(track, swing.hz, heldFrames).mean : null;
    return [{ hz, levels: Array.from(track, (level, i) => (smooth && i < heldFrames ? smooth[i]! + rise : level)), velocitySens, velocityDb: fs1rVelocityDb(velocitySens, VELOCITY), downDb: down}];
  });
  return { tones, keyOffSeconds: KEY_OFF, swing, downDb: moved.map(({ down }) => down), riseDb: moved.map(({ rise }) => rise) };
}
