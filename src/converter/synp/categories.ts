// FM8 to FS1R, by Wouter van Nifterick
/**
 * The shared categories of a patch (spec/format.md, section 6): MIDI 2.0's suggested program categories
 * (M2-107-UM, ProgramList, Appendix A), and how the FS1R's categories map onto them.
 * A patch keeps its synth's own category beside these, in `categoryNative`.
 *
 * The FS1R's codes are the LCD's.
 */

/** MIDI 2.0's suggested program categories, in the specification's order. */
export const SYNP_CATEGORIES = [
  "Piano",
  "Keys",
  "Organ",
  "Guitar",
  "Bass",
  "Drums",
  "Percussion",
  "Vocal",
  "Strings",
  "Brass",
  "Winds",
  "Ensemble",
  "SynBass",
  "SynLead",
  "SynComp",
  "SynPad",
  "MFX",
  "SFX",
  "Other",
] as const;

export type SynpCategory = (typeof SYNP_CATEGORIES)[number];

export const isSynpCategory = (value: unknown): value is SynpCategory => typeof value === "string" && (SYNP_CATEGORIES as readonly string[]).includes(value);

/** The FS1R's category codes (`Catgry` 1..22) onto the shared categories. */
export const FS1R_CATEGORY_TO_SYNP: Readonly<Record<string, SynpCategory>> = {
  Pf: "Piano",
  Cp: "Percussion",
  Or: "Organ",
  Gt: "Guitar",
  Ba: "Bass",
  St: "Strings",
  En: "Ensemble",
  Br: "Brass",
  Rd: "Winds",
  Pi: "Winds",
  Ld: "SynLead",
  Pd: "SynPad",
  Fx: "MFX",
  Et: "Other",
  Pc: "Drums",
  Se: "SFX",
  Dr: "Drums",
  Sc: "SynComp",
  Vo: "Vocal",
  Co: "Ensemble",
  Wv: "Other",
  Sq: "Other",
};

