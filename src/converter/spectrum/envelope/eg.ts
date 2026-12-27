// FM8 to FS1R, by Wouter van Nifterick
/**
 * The FS1R operator's amplitude envelope, without audio: what its bytes do over time.
 *
 * A port of the envelope the engine's FS1R kind runs (`EG::start`, `next`,
 * `tick`, `EG`), stepped a sample at a time as it is there, so that the analysis
 * can ask what a set of bytes would do without rendering a note. `test/eg.test.ts` holds it to envelopes measured
 * on the engine.
 *
 * The envelope, in dB under the operator's level:
 * - it starts at L4, and after the hold goes to L1, to L2, to L3 and stays; key off takes it to L4 from wherever it
 *   is, at T4's rate;
 * - a level is a register 0 to 63, 1.5 dB a step, 63 silent; a time is a rate 0 to 63, and a segment at rate q
 *   crosses 96 dB in `rateSecs(q)`;
 * - a fall is a straight line in dB; a rise first jumps to -54.5 dB if it starts under it, then closes on a point
 *   3.9 dB above full scale with a time constant of a sixteenth of `rateSecs`, and stops at its target.
 *
 * Its shape is FSVR's inference and its timing FSVR's measurement on a unit (the comments there); what is held
 * here is that this file equals the engine.
 */

import { FS1R_EG_KEYOFF, FS1R_LEVTAB, FS1R_NOTETAB } from "../../fs1r/data/egTables.generated";

/** The hardware's rate: the time laws are in its seconds whatever rate the machine runs at. */
export const HW_RATE = 48000;
const EG_LEVEL_DB = 1.5;
const EG_ATTACK_K = 0.0625;
const EG_OVERSHOOT = 3.9;
const EG_ATTACK_FLOOR = -54.5;
const EG_HOLD_FRAC = 0.5;
const EG_HOLD_LAG = 0.0081;
/** What the envelope reads once it is off. */
export const EG_SILENT_DB = -200;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A time byte 0 to 99 as the chip's rate 0 to 63 (`egrate`). */
export const egRate = (time: number): number => ((99 - clamp(Math.round(time), 0, 99)) * 0xa4) >> 8;

/** Seconds a segment at rate `q` takes to cross 96 dB (`rateSecs`). */
export const rateSeconds = (q: number): number => {
  const c = clamp(Math.round(q), 0, 63);
  return 2 ** (26 - (c >> 2)) / (4 + (c & 3)) / HW_RATE;
};

/** Seconds the envelope waits at L4 before its first segment, for a hold byte 0 to 99: none at 0, 11.7 ms at the least. */
export function egHoldSeconds(hold: number): number {
  let hr = egRate(hold);
  if (hr >= 0x3f) return 0;
  hr = Math.min(hr + 4, 0x3e);
  return rateSeconds(hr) * EG_HOLD_FRAC + EG_HOLD_LAG;
}

/** A level byte 0 to 99 as the envelope's register 0 to 63 (`LEVTAB[L] >> 1`). */
export const egLevelRegister = (level: number): number => FS1R_LEVTAB[clamp(Math.round(level), 0, 99)]! >> 1;

/** A level register in dB under full: 1.5 dB a step, 63 off. */
export const registerDb = (register: number): number => (register >= 63 ? EG_SILENT_DB : -EG_LEVEL_DB * register);

/** The channel's key code for a note with no shift, detune or tuning on it (`refreshRegs`: the note table's word over 256, plus 10). */
export const egKeyCode = (note: number): number => (FS1R_NOTETAB[clamp(Math.round(note), 0, 127)]! >> 8) + 10;

/** The rate steps Time Scaling adds at a key: `egRatescale(tscale, c0)`, `c0` the channel's key code. */
export function egRateScale(timeScaling: number, keyCode: number): number {
  const x = (timeScaling & 7) * FS1R_EG_KEYOFF[clamp(keyCode - 77, 0, 36)]!;
  return x < 0 ? -(-x >> 3) : x >> 3;
}

export interface EgRegisters {
  /** L1 to L4 as registers 0 to 63. */
  levels: readonly [number, number, number, number];
  /** T1 to T4 as rates 0 to 63, before the rate scale. */
  rates: readonly [number, number, number, number];
  /** The hold byte 0 to 99. */
  hold: number;
  /** Rate steps added to every segment (Time Scaling at the key played). */
  rateScale: number;
}

export interface EgBytes {
  egLevels: readonly [number, number, number, number];
  egTimes: readonly [number, number, number, number];
  hold: number;
}

/** A voice's envelope bytes as the registers the chip gets, with no part offset on the times. */
export function egRegistersOf(bytes: EgBytes, rateScale = 0): EgRegisters {
  return {
    levels: bytes.egLevels.map(egLevelRegister) as unknown as [number, number, number, number],
    rates: bytes.egTimes.map(egRate) as unknown as [number, number, number, number],
    hold: bytes.hold,
    rateScale,
  };
}

/** The highest level byte that gives level register `register`, and the time byte in the middle of those that give rate `q`. */
export function egBytesOf(registers: EgRegisters): EgBytes {
  const levelByte = (register: number) => {
    for (let level = 99; level >= 0; level--) if (egLevelRegister(level) === register) return level;
    // Registers the table skips: the nearest one it has.
    let best = 0;
    for (let level = 0; level <= 99; level++) if (Math.abs(egLevelRegister(level) - register) < Math.abs(egLevelRegister(best) - register)) best = level;
    return best;
  };
  const timeByte = (q: number) => {
    const hits: number[] = [];
    for (let time = 0; time <= 99; time++) if (egRate(time) === q) hits.push(time);
    if (hits.length) return hits[hits.length >> 1]!;
    let best = 0;
    for (let time = 0; time <= 99; time++) if (Math.abs(egRate(time) - q) < Math.abs(egRate(best) - q)) best = time;
    return best;
  };
  return {
    egLevels: registers.levels.map(levelByte) as unknown as [number, number, number, number],
    egTimes: registers.rates.map(timeByte) as unknown as [number, number, number, number],
    hold: registers.hold,
  };
}

/** The engine's `EG`, a sample a tick. */
export class Eg {
  /** 0 hold, 1 to 3 the segments, 4 the release, 5 over. */
  stage = 5;
  cur = EG_SILENT_DB;
  private target = EG_SILENT_DB;
  private rate = 0;
  private holdLeft = 0;
  private rising = false;
  private L: readonly number[] = [0, 0, 0, 0];
  private R: readonly number[] = [0, 0, 0, 0];
  private rs = 0;

  constructor(private readonly sampleRate = HW_RATE) {}

  start(registers: EgRegisters): void {
    this.L = registers.levels;
    this.R = registers.rates;
    this.rs = registers.rateScale;
    this.cur = registerDb(this.L[3]!);
    this.stage = 0;
    let hr = egRate(registers.hold);
    if (hr < 0x3f) hr = Math.min(hr + 4, 0x3e);
    this.holdLeft = hr < 0x3f ? (rateSeconds(hr) * EG_HOLD_FRAC + EG_HOLD_LAG) * this.sampleRate : 0;
    if (this.holdLeft < 1) this.next(1);
  }

  private next(stage: number): void {
    this.stage = stage;
    if (stage > 4) {
      this.target = EG_SILENT_DB;
      return;
    }
    this.target = registerDb(this.L[stage - 1]!);
    const seconds = rateSeconds(this.R[stage - 1]! + this.rs);
    this.rising = this.target > this.cur;
    if (this.rising && this.cur < EG_ATTACK_FLOOR) this.cur = Math.min(this.target, EG_ATTACK_FLOOR);
    this.rate = this.rising ? 1 - Math.exp(-1 / (seconds * EG_ATTACK_K * this.sampleRate + 1)) : 96 / (seconds * this.sampleRate + 1);
  }

  release(): void {
    if (this.stage < 4) this.next(4);
  }

  /** Over: the release has reached L4, or has fallen under -120 dB (`EG::done`). */
  get done(): boolean {
    return this.stage === 5 || (this.stage === 4 && this.cur <= -120);
  }

  /** One sample on; the level in dB after it. */
  tick(): number {
    if (this.stage === 0) {
      if (--this.holdLeft <= 0) this.next(1);
      return this.cur;
    }
    if (this.stage > 4) return this.cur;
    if (this.rising) {
      this.cur += (EG_OVERSHOOT - this.cur) * this.rate;
      if (this.cur >= this.target) {
        this.cur = this.target;
        if (this.stage < 3) this.next(this.stage + 1);
        else if (this.stage === 4) this.stage = 5;
      }
    } else {
      this.cur -= this.rate;
      if (this.cur <= this.target) {
        this.cur = this.target;
        if (this.stage < 3) this.next(this.stage + 1);
        else if (this.stage === 4) this.stage = 5;
      }
    }
    return this.cur;
  }
}

export interface EgTrackOptions {
  /** Samples to run, at the envelope's rate. */
  samples: number;
  /** The sample the key comes up at; none keeps it down. */
  keyOffSample?: number;
  /** One value every this many samples: the level after the last sample of each step. */
  step: number;
  sampleRate?: number;
  /**
   * The sample that ends the last of the voice's other envelopes (-1: none to wait for). Given, the track is the
   * operator's level in a note and not the envelope alone: silent from the sample after the later of that and
   * this envelope's own end, where the channel stops.
   */
  othersEndSample?: number;
}

/**
 * The sample whose tick finishes the envelope after a key off at `keyOffSample`, or -1 when it is not over
 * within `limit` samples. A channel stops sounding once all sixteen envelopes of its voice are over
 * (`controlSample`: `alive`), whatever level L4 left them at.
 */
export function egEndSample(registers: EgRegisters, keyOffSample: number, limit: number, sampleRate = HW_RATE): number {
  const eg = new Eg(sampleRate);
  eg.start(registers);
  for (let n = 0; n < limit; n++) {
    if (n === keyOffSample) eg.release();
    eg.tick();
    if (eg.done) return n;
  }
  return -1;
}

/** The envelope of `registers` over time, in dB under the operator's level. */
export function egTrack(registers: EgRegisters, options: EgTrackOptions): Float64Array {
  const eg = new Eg(options.sampleRate ?? HW_RATE);
  eg.start(registers);
  const out = new Float64Array(Math.floor(options.samples / options.step));
  let n = 0;
  let over = false;
  for (let i = 0; i < out.length; i++) {
    let db = eg.cur;
    for (let k = 0; k < options.step; k++, n++) {
      if (n === options.keyOffSample) eg.release();
      db = eg.tick();
      if (over) db = EG_SILENT_DB;
      else if (options.othersEndSample !== undefined && eg.done && n >= options.othersEndSample) over = true;
    }
    out[i] = db;
  }
  return out;
}
