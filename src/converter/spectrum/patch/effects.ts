// FM8 to FS1R, by Wouter van Nifterick
/**
 * The effect section of a patch the analysers write, set up so that turning a send up sounds right.
 *
 * The bench renders a patch dry (`RenderJob.fx` false): the parts at their volume and pan, the effect section
 * out of the render. So nothing here changes a render or a score; it is what a player hears with the
 * patch loaded on the instrument or in FSVR. The performance the analysers start from
 * (`romVoicePerformance`) has the effect types and sends of the Data List's initial values
 * and every one of a block's sixteen parameters at 0, a
 * reverb with no time and its filters shut. Here each block gets the sixteen values the firmware loads when its
 * type is chosen and writes back into the performance (`EffectHost::reverbTypeChanged` and the two after it,
; the values,
).
 *
 * The bridge's named fields leave the parameters out, a two-byte one being two bytes of seven bits, so they are
 * written where the firmware keeps them:
 * the reverb's first eight from 0x50 two bytes each and its last eight from 0x60 one byte each, the variation's
 * from 0x68 and the insertion's from 136, two bytes each, the high seven bits first.
 */

import { PART_COUNT } from "../../fs1r/fs1v/address";
import type { Fs1Patch } from "../../fs1r/fs1v/fs1";
import { performanceField, readPerformanceField, writePerformanceField } from "../../fs1r/fs1v/performance";
import { FS1R_FX_ROM } from "../../fs1r/fx/fs1rFxRom.generated";

export type FxBlock = 'reverb' | 'variation' | 'insertion';

const REVERB_PARAM_BYTES = 0x50;
const REVERB_PARAM_BYTES_9 = 0x60;
const VARIATION_PARAM_BYTES = 0x68;
const INSERTION_PARAM_BYTES = 136;
/** The slot of a type's Dry/Wet, where it has one, counted from 0 (`effect_host.h:28`). */
const DRY_WET = 9;

/** Where parameter `slot` (0 to 15) of a block starts in the performance, and how many bytes it is. */
export function slotAt(block: FxBlock, slot: number): { at: number; width: 1 | 2 } {
  if (block === 'reverb') return slot < 8 ? { at: REVERB_PARAM_BYTES + 2 * slot, width: 2 } : { at: REVERB_PARAM_BYTES_9 + slot - 8, width: 1 };
  return { at: (block === 'variation' ? VARIATION_PARAM_BYTES : INSERTION_PARAM_BYTES) + 2 * slot, width: 2 };
}

const TYPE_FIELD: Record<FxBlock, string> = { reverb: 'EFFECT_Rev_Type', variation: 'EFFECT_Var_Type', insertion: 'EFFECT_Ins_Type' };

/** The type each block is given: the Data List's initial ones. */
export const EFFECT_TYPES: Readonly<Record<FxBlock, number>> = {
  // Hall1: 2.0 s, its filters at 315 Hz and 5.6 kHz.
  reverb: 1,
  // Delay LCR: 278, 139 and 417 ms, fed back a little.
  variation: 20,
  // HM Enhancer. No part has its insertion switched on: it is there to be switched in.
  insertion: 22,
};

/** A part's send to the reverb and to the variation, and the two returns. */
export const EFFECT_SENDS = { reverb: 40, variation: 0, reverbReturn: 64, variationReturn: 64 } as const;

/** The sixteen values the firmware loads for `type` of `block`. */
export function typeDefaults(block: FxBlock, type: number): readonly number[] {
  const rom = FS1R_FX_ROM[block].find((t) => t.id === type);
  if (!rom) throw new Error(`no ${block} type ${type}`);
  return rom.defaults;
}

/** A reverb type that runs in the delay's window: the firmware writes its Dry/Wet byte as 0 (`fx_perf.cpp:325-328`). */
const reverbIsDelay = (type: number) => (FS1R_FX_ROM.reverb.find((t) => t.id === type)?.code[0] ?? 0) !== 0;

/** Writes `type` into `block` of a 400-byte performance with its sixteen parameters, as the firmware does on a type change. */
export function setEffectType(performance: Uint8Array, block: FxBlock, type: number): void {
  writePerformanceField(performance, performanceField(TYPE_FIELD[block]), type);
  typeDefaults(block, type).forEach((value, slot) => {
    const { at, width } = slotAt(block, slot);
    if (width === 1) performance[at] = value & 0x7f;
    else {
      performance[at] = (value & 0x3f80) >> 7;
      performance[at + 1] = value & 0x7f;
    }
  });
  if (block === 'reverb' && reverbIsDelay(type)) performance[slotAt('reverb', DRY_WET).at] = 0;
  // The variation's Dry/Wet: its high byte written as 0 (`fx_perf.cpp:340`).
  if (block === 'variation') performance[slotAt('variation', DRY_WET).at] = 0;
}

/** Writes the effect types, their parameters, the returns and every part's sends into a 400-byte performance. */
export function setEffects(performance: Uint8Array): void {
  for (const block of ['reverb', 'variation', 'insertion'] as const) setEffectType(performance, block, EFFECT_TYPES[block]);
  writePerformanceField(performance, performanceField('EFFECT_Rev_RevReturn'), EFFECT_SENDS.reverbReturn);
  writePerformanceField(performance, performanceField('EFFECT_Var_VarReturn'), EFFECT_SENDS.variationReturn);
  writePerformanceField(performance, performanceField('EFFECT_Var_SendVar->Rev'), 0);
  for (let part = 0; part < PART_COUNT; part++) {
    writePerformanceField(performance, performanceField('GLOBAL_RevSend', part), EFFECT_SENDS.reverb);
    writePerformanceField(performance, performanceField('GLOBAL_VarSend', part), EFFECT_SENDS.variation);
  }
}

/** The patch with its effect section set as `setEffects` sets it. */
export function withEffects(patch: Fs1Patch): Fs1Patch {
  const performance = patch.performance.slice();
  setEffects(performance);
  return { ...patch, performance };
}

/** The effect section of a performance as it reads: a block's type and its sixteen parameters. */
export function effectsOf(performance: Uint8Array): Record<FxBlock, { type: number; params: number[] }> {
  const read = (block: FxBlock) => ({
    type: readPerformanceField(performance, performanceField(TYPE_FIELD[block])),
    params: Array.from({ length: 16 }, (_, slot) => {
      const { at, width } = slotAt(block, slot);
      return width === 1 ? performance[at]! : (performance[at]! << 7) | performance[at + 1]!;
    }),
  });
  return { reverb: read('reverb'), variation: read('variation'), insertion: read('insertion') };
}
