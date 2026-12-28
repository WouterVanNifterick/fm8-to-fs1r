// FM8 to FS1R, by Wouter van Nifterick

/** The FS1R's four knobs: what a part has for each, 64 in the middle. */
export const KNOBS = { Attack: 0x1a, Release: 0x1c, Formant: 0x1d, FM: 0x1e } as const;
export type Knob = keyof typeof KNOBS;
/** A knob's turn as the FS1R takes it, for all four parts. */
export const turned = (knob: Knob, value: number, device = 0): number[][] => [0, 1, 2, 3].map((part) => [0xf0, 0x43, 0x10 | device, 0x5e, 0x30 | part, 0, KNOBS[knob], 0, value, 0xf7]);
