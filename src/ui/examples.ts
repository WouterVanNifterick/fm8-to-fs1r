// FM8 to FS1R, by Wouter van Nifterick
import type { View } from "../core/view";

import data from "./examples.json";

export interface Example {
  name: string;
  category: string | null;
  fs1: Uint8Array;
  view: View;
}

/** Sounds of our own to look at and listen to before anything is dropped (`tools/examples.ts` makes them). */
export const EXAMPLES: readonly Example[] = (data as unknown as (Omit<Example, "fs1"> & { fs1: string })[]).map((one) => ({ ...one, fs1: Uint8Array.from(atob(one.fs1), (letter) => letter.charCodeAt(0)) }));
