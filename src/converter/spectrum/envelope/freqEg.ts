// FM8 to FS1R, by Wouter van Nifterick
/**
 * An operator's own frequency envelope: what its four bytes play, and the bytes for a frequency that moves.
 *
 * The law is the code's (`FreqEG`; `fegSemis`,
). The frequency starts the initial level's number of semitones off, three samples later
 * goes in a straight line of semitones to the attack level, and from there in another to the operator's own frequency. A line goes at 24
 * semitones in the time the amplitude envelope crosses its 96 dB at that rate, whatever way it has to go: a level twice as far
 * off takes twice as long. Four octaves either way at the most. The chip's frequency envelope plays rates 57 and 58, and 61 and 62, the
 * other way round from the amplitude one's.
 *
 * Both a voiced operator and an unvoiced one have it, and it moves whatever frequency the operator is at: a ratio, a fixed frequency, a
 * formant's centre, the centre of a band of noise.
 */

// The package's own path once the table is in it: while a record runs on the other checkout its packages are what resolves.
import { FS1R_FEGLVL } from "../../fs1r/data/egTables.generated";

import { HW_RATE, egRate, rateSeconds } from "./eg";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Semitones at the full swing of the level table, what a line covers in its rate's time, and the samples it waits before it moves. */
const FEG_SEMIS = 48;
const FEG_TRAVERSE = 24;
const FEG_LATCH = 3;

export interface FreqEgBytes {
  /** 0..100, 50 none. */
  fegInit: number;
  fegAttack: number;
  /** 0..99. */
  fegAttackTime: number;
  fegDecayTime: number;
}

/** Semitones a level byte 0 to 100 is off the operator's own frequency. */
export const fegSemitones = (level: number): number => ((FS1R_FEGLVL[clamp(Math.round(level), 0, 100)]! - 128) * FEG_SEMIS) / 128;

/** The level byte nearest a number of semitones. */
export function fegLevelFor(semitones: number): number {
  let best = 50;
  for (let level = 0; level <= 100; level++) if (Math.abs(fegSemitones(level) - semitones) < Math.abs(fegSemitones(best) - semitones)) best = level;
  return best;
}

const fegRate = (time: number): number => {
  const q = egRate(time);
  return q === 57 ? 58 : q === 58 ? 57 : q === 61 ? 62 : q === 62 ? 61 : q;
};

/** Semitones a second a time byte 0 to 99 goes at. */
export const fegSemitonesPerSecond = (time: number): number => SPEEDS[time] ?? FEG_TRAVERSE / rateSeconds(fegRate(time));
/** The speeds of the bytes, worked out once: a search asks for them by the million. */
const SPEEDS: readonly number[] = Array.from({ length: 100 }, (_, time) => FEG_TRAVERSE / rateSeconds(fegRate(time)));
const LOG_SPEEDS: readonly number[] = SPEEDS.map(Math.log);

/** The time byte that goes nearest a number of semitones a second. */
export function fegTimeFor(semitonesPerSecond: number): number {
  let best = 0;
  let nearest = Infinity;
  const wanted = Math.log(Math.max(1e-9, semitonesPerSecond));
  for (let time = 0; time <= 99; time++) {
    const off = Math.abs(LOG_SPEEDS[time]! - wanted);
    if (off < nearest) {
      nearest = off;
      best = time;
    }
  }
  return best;
}

/** Whether the bytes move anything. */
export const fegMoves = (b: FreqEgBytes): boolean => fegSemitones(b.fegInit) !== 0 || fegSemitones(b.fegAttack) !== 0;

/** Semitones off the operator's own frequency, `seconds` after the key. */
export function fegSemitonesAt(b: FreqEgBytes, seconds: number): number {
  if (!fegMoves(b)) return 0;
  const init = fegSemitones(b.fegInit);
  const attack = fegSemitones(b.fegAttack);
  const t = seconds - FEG_LATCH / HW_RATE;
  if (t <= 0) return init;
  const there = Math.abs(attack - init) / fegSemitonesPerSecond(b.fegAttackTime);
  if (t < there) return init + Math.sign(attack - init) * fegSemitonesPerSecond(b.fegAttackTime) * t;
  const gone = fegSemitonesPerSecond(b.fegDecayTime) * (t - there);
  return gone >= Math.abs(attack) ? 0 : attack - Math.sign(attack) * gone;
}
