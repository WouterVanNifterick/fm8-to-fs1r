// FM8 to FS1R, by Wouter van Nifterick
/**
 * LFO1's speed and delay in hertz and seconds, by the firmware's arithmetic.
 *
 * The LFO steps on the control tick (`kTickHz`: 28 MHz over 16 over 9099,
 * 192.3 Hz) and its phase is 16 bits (`lfoTick`). The numbers here are
 * that code's; `scripts/facts.ts` (`lfo`) measures both on the engine.
 */

/** The control tick: LFOs, pitch EG and portamento step at this rate. */
export const TICK_HZ = 28000000 / 16 / 9099;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A byte 0 to 99 on the firmware's 0 to 255 scale (`eb86`). */
const eb86 = (v: number): number => Math.min(255, (((v & 0xff) << 1) * 0xa5) >> 7);

/** LFO1's phase step a tick, of 65536 a cycle, for a speed byte 0 to 99. */
export function lfo1Step(speed: number): number {
  const sp = clamp(eb86(clamp(Math.round(speed), 0, 99)), 0, 255);
  const inc = sp === 0 ? 0xb : sp * (sp < 0xa0 ? 0xb : 0xb + ((sp - 0xa0) >> 2));
  return (inc & 0xffff) << 1;
}

/** LFO1's rate in hertz for a speed byte 0 to 99. */
export const lfo1Hz = (speed: number): number => (lfo1Step(speed) / 65536) * TICK_HZ;

/** The speed byte whose rate is nearest `hz`. */
export function lfo1SpeedFor(hz: number): number {
  let best = 0;
  for (let speed = 0; speed <= 99; speed++) if (Math.abs(lfo1Hz(speed) - hz) < Math.abs(lfo1Hz(best) - hz)) best = speed;
  return best;
}

/**
 * Ticks LFO1 waits before its depth starts to rise, for a delay byte 0 to 99; the rise to full depth takes as
 * many again. Both counters run to 0xFFFF on one step.
 */
export function lfo1DelayTicks(delay: number): number {
  const q = 99 - clamp(Math.round(delay), 0, 99);
  const step = ((16 + (q & 15)) << 10) >> (7 - (q >> 4));
  return Math.ceil(0xffff / step);
}

/** Seconds from key on until LFO1's depth starts to rise; it is full after twice this. */
export const lfo1DelaySeconds = (delay: number): number => lfo1DelayTicks(delay) / TICK_HZ;
