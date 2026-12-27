// FM8 to FS1R, by Wouter van Nifterick
import type { ConvertedPreset } from "../core/convertPreset";
import type { View } from "../core/view";

import data from "./examples.json";
import type { Item } from "./useConversion";

const all = data as unknown as { made: Omit<ConvertedPreset, "fs1"> & { fs1: string }; view: View }[];
all.sort((a, b) => a.made.info.name.localeCompare(b.made.info.name));

/** Sounds of our own to look at and listen to before anything is dropped (`tools/examples.ts` makes them). */
export const EXAMPLES: Item[] = all.map(({ made }, i) => ({
  id: -1 - i,
  path: made.info.name,
  name: made.info.name,
  bytes: new Uint8Array(),
  quick: false,
  info: made.info,
  state: "done",
  made: { ...made, fs1: Uint8Array.from(atob(made.fs1), (letter) => letter.charCodeAt(0)) },
}));
export const exampleView = (id: number): View => all[-1 - id]!.view;
