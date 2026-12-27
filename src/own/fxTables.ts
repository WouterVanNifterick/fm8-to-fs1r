// FM8 to FS1R, by Wouter van Nifterick
/** The scales of the FS1R's effect parameters a conversion writes to: what a stored step means. */

/** The LFO frequency in hertz, step 0 to 127, as the display prints it; it prints 1.598 for step 38, where the effect runs at 1.740. */
export const FS1R_LFO_HZ: readonly number[] = [
  0, 0.046, 0.091, 0.137, 0.183, 0.229, 0.275, 0.32, 0.366, 0.412, 0.458, 0.504, 0.549, 0.595, 0.641, 0.687,
  0.732, 0.778, 0.824, 0.87, 0.916, 0.961, 1.007, 1.053, 1.099, 1.144, 1.19, 1.236, 1.282, 1.328, 1.373, 1.419,
  1.465, 1.511, 1.556, 1.602, 1.648, 1.694, 1.74, 1.785, 1.831, 1.877, 1.923, 1.968, 2.014, 2.06, 2.106, 2.151,
  2.197, 2.243, 2.289, 2.335, 2.38, 2.426, 2.472, 2.518, 2.563, 2.609, 2.655, 2.701, 2.747, 2.792, 2.838, 2.884,
  2.93, 3.021, 3.113, 3.204, 3.296, 3.387, 3.479, 3.571, 3.662, 3.754, 3.845, 3.937, 4.028, 4.211, 4.395, 4.578,
  4.761, 4.944, 5.127, 5.31, 5.493, 5.676, 5.859, 6.042, 6.226, 6.592, 6.958, 7.324, 7.69, 8.057, 8.423, 8.789,
  9.155, 9.522, 9.888, 10.25, 10.62, 10.99, 11.72, 12.45, 13.18, 13.92, 14.65, 15.38, 16.11, 16.85, 17.58, 18.31,
  19.04, 19.78, 21.24, 22.71, 24.17, 25.63, 27.1, 28.56, 30.03, 31.49, 32.96, 34.42, 35.89, 37.35, 40.28, 43.21,
];

/** The delay offset of the chorus, the flanger and their kin, in milliseconds: tenths up to 10, then coarser up to 50. */
export const FS1R_DELAY_OFFSET_MS: readonly number[] = Array.from({ length: 128 }, (_, step) =>
  Math.round(10 * (step <= 100 ? step / 10 : step <= 105 ? 10 + 1.1 * (step - 100) : 15.5 + (34.5 / 22) * (step - 105))) / 10,
);

/** The step whose value is nearest, by ratio where all the values are positive. */
export const nearestIndex = (values: readonly number[], x: number, from = 0, to = values.length - 1): number => {
  const byRatio = x > 0 && values.slice(from, to + 1).every((value) => value > 0);
  let [best, least] = [from, Infinity];
  for (let i = from; i <= to && i < values.length; i++) {
    const off = byRatio ? Math.abs(Math.log(values[i]! / x)) : Math.abs(values[i]! - x);
    if (off < least) [best, least] = [i, off];
  }
  return best;
};
