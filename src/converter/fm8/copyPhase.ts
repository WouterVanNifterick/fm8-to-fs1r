// FM8 to FS1R, by Wouter van Nifterick
/**
 * Where the copies of a Unison start their cycles.
 *
 * An FS1R operator on a form of two phases needs Key Sync, so every copy of its part starts it at
 * phase zero. Copies that lie a little apart in pitch then go out of step together, which is heard as a flanger. FM8
 * starts them anywhere. The operator's own frequency envelope can do that too: a short way back from a pitch a little
 * off moves the operator on by a part of a cycle, both phases of its form alike.
 */
import { fegSemitones, fegSemitonesAt, type FreqEgBytes } from "../spectrum/envelope/freqEg";

/** The longest the way back may take, in seconds, and the furthest off it may start, in semitones. */
const LONGEST = 0.03;
const FURTHEST = 3;
const STEP = 0.0001;

interface Moved {
  bytes: FreqEgBytes;
  /** What an operator of 1 Hz is moved on by, in cycles. */
  cycles: number;
  cost: number;
}
let ways: readonly Moved[] | null = null;

function allWays(): readonly Moved[] {
  if (ways) return ways;
  const found: Moved[] = [];
  for (let fegInit = 0; fegInit <= 100; fegInit++) {
    const from = fegSemitones(fegInit);
    if (from === 0 || Math.abs(from) > FURTHEST) continue;
    let last = -1;
    for (let time = 0; time <= 99; time++) {
      const bytes: FreqEgBytes = { fegInit, fegAttack: 50, fegAttackTime: time, fegDecayTime: 0 };
      let [cycles, seconds] = [0, 0];
      for (; seconds <= LONGEST; seconds += STEP) {
        const off = fegSemitonesAt(bytes, seconds + STEP / 2);
        if (off === 0) break;
        cycles += (2 ** (off / 12) - 1) * STEP;
      }
      if (seconds > LONGEST) break;
      if (cycles === last) continue;
      last = cycles;
      found.push({ bytes, cycles, cost: Math.abs(from) / FURTHEST + seconds / LONGEST });
    }
  }
  return (ways = found);
}

/** The frequency envelope that moves an operator of `hz` on by `cycles`, or by as much less a whole one, or null where it has none to go. */
export function startAt(cycles: number, hz: number): FreqEgBytes | null {
  const wanted = cycles - Math.round(cycles);
  const cost = (way: Moved | null): number => Math.abs((way ? way.cycles * hz : 0) - wanted) * 10 + (way ? 0.2 * way.cost : 0);
  let best: Moved | null = null;
  for (const way of allWays()) if (cost(way) < cost(best)) best = way;
  return best?.bytes ?? null;
}

/**
 * Where copy `copy` of `copies` starts operator `operator`, in cycles. The square keeps copies that lie evenly apart
 * from ever meeting in step; the other term has each operator's copies come together at another time.
 */
export function copyStart(copy: number, copies: number, operator: number): number {
  return (copy * copy) / (2 * copies) + copy * ((0.618034 * (operator + 1)) % 1);
}
