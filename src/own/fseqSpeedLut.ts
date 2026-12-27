// FM8 to FS1R, by Wouter van Nifterick
/** How fast a formant sequence goes: the FS1R's table by Speed Adjust, and the frame period it makes of it. */

export const FSEQ_SPEED_LUT: readonly number[] = [
  255, 192, 184, 176, 168, 162, 158, 153, 149, 145, 141, 137, 134, 131, 128, 125,
  123, 120, 117, 115, 112, 110, 107, 105, 103, 101,  99,  97,  95,  93,  92,  90,
   88,  86,  85,  83,  82,  81,  80,  78,  77,  75,  74,  73,  71,  70,  69,  67,
   66,  65,  64,  63,  61,  60,  59,  58,  57,  56,  55,  54,  53,  51,  50,  49,
   48,  47,  46,  45,  44,  42,  41,  40,  39,  38,  37,  36,  35,  34,  33,  32,
   31,  31,  30,  29,  28,  27,  26,  25,  25,  24,  23,  22,  22,  21,  20,  19,
   18,  18,  17,  16,  15,  15,  14,  13,  13,  12,  12,  11,  11,  10,   9,   9,
    8,   8,   7,   7,   6,   6,   5,   4,   4,   3,   3,   2,   2,   1,   1,   0,
];

/** The period of a sequence that follows MIDI clock: a speed ratio under 100 is a division of it. */
export const FSEQ_MIDI_CLOCK_PERIOD = 7000;

/** The timer counts of a frame, for a Speed Adjust and a speed ratio in tenths of a percent. */
export function fseqSpeedFromLut(speedAdjust: number, speedRatio: number): number {
  if (speedRatio < 100) return FSEQ_MIDI_CLOCK_PERIOD;
  const ratio = Math.min(5000, speedRatio);
  return Math.min(0xffff, Math.floor((FSEQ_SPEED_LUT[speedAdjust & 0x7f]! * 84 * 1000) / ratio) + 2884);
}
