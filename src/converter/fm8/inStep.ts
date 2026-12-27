// FM8 to FS1R, by Wouter van Nifterick
/**
 * Which of FM8's operators turn in step.
 *
 * A voice's operators run free in FM8, but from one start and at whole ratios to each other, so two that lie an octave
 * or a fifth apart are always at the same place of each other's turn: FM8 plays a sine bent by another at its own
 * pitch with the same partials on every note. An FS1R operator without Key Sync starts at a place
 * of its own, and where side bands fall on each other their sum goes by that place.
 */

/** The largest whole numbers whose ratio still counts as in step, and how near it the two have to be. */
const MOST = 16;
const NEAR = 1e-5;

export interface Turning {
  ratio: number;
  offset: number;
}

/** Whether two operators' frequencies are at one small whole-number ratio on every key. */
export function turnInStep(a: Turning, b: Turning): boolean {
  if (!(a.ratio > 0) || !(b.ratio > 0)) return false;
  const ratio = a.ratio / b.ratio;
  if (Math.abs(a.offset - ratio * b.offset) > 1e-4) return false;
  for (let under = 1; under <= MOST; under++) {
    const over = Math.round(ratio * under);
    if (over >= 1 && over <= MOST && Math.abs(over / under / ratio - 1) < NEAR) return true;
  }
  return false;
}

/** By operator, the lowest index of those it turns in step with, itself among them. */
export function stepGroups(operators: readonly Turning[]): number[] {
  const group = operators.map((_, i) => i);
  for (let i = 0; i < operators.length; i++) {
    for (let j = 0; j < i; j++) {
      if (group[i] === group[j] || !turnInStep(operators[i]!, operators[j]!)) continue;
      const [low, high] = [Math.min(group[i]!, group[j]!), Math.max(group[i]!, group[j]!)];
      group.forEach((of, k) => {
        if (of === high) group[k] = low;
      });
    }
  }
  return group;
}
