// FM8 to FS1R, by Wouter van Nifterick
/** FM8's 32 operator waveforms by number, as its own list names them. */
export const FM8_WAVEFORMS = [
  "Sine",
  "Parabol",
  "Triangle",
  "Square",
  "Sawtooth",
  "Soft Square",
  "Soft Tristate",
  "Short Tristate",
  "PWM Ramp Mod",
  "Add 1+3+5 Sq",
  "Add 1+2+3 Sw",
  "Add 1+2",
  "Add 1+3",
  "Add 1+4",
  "Add 1+5",
  "Add 1+6",
  "Add 1+7",
  "Add 1+8",
  "2nd Formant",
  "3rd Formant",
  "4th Formant",
  "5th Formant",
  "6th Formant",
  "8th Formant",
  "10th Formant",
  "TX Wave 2",
  "TX Wave 3",
  "TX Wave 4",
  "TX Wave 5",
  "TX Wave 6",
  "TX Wave 7",
  "TX Wave 8",
] as const;

/**
 * The twelve effects by the global that switches each on, and the group each falls in when the groups are put on
 * the FS1R's blocks: its reverb, its EQ, and two more (variation and insertion).
 */
export const FM8_EFFECTS = [
  { on: "overdriveOn", name: "Overdrive", group: "drive" },
  { on: "tubeAmpOn", name: "Tube Amp", group: "drive" },
  { on: "cabinetOn", name: "Cabinet", group: "drive" },
  { on: "shelfEqOn", name: "Shelf EQ", group: "EQ" },
  { on: "peakEqOn", name: "Peak EQ", group: "EQ" },
  { on: "talkWahOn", name: "Talk Wah", group: "wah" },
  { on: "phaserOn", name: "Phaser", group: "modulation" },
  { on: "flangerOn", name: "Flanger", group: "modulation" },
  { on: "tremoloOn", name: "Tremolo", group: "modulation" },
  { on: "reverbOn", name: "Reverb", group: "reverb" },
  { on: "psycheDelayOn", name: "Psyche Delay", group: "delay" },
  { on: "delayOn", name: "Chorus/Delay", group: "delay" },
] as const;
