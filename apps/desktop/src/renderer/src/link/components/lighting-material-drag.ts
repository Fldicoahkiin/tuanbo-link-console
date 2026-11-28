import { ma2CueValueEditsSchema, cueAttributeNamesSchema } from '@tb/schema';
import { z } from 'zod';
import type { DragEvent } from 'react';

import { PRESET_DRAG, takePresetDrag, type PresetDrag } from './preset-material-drag';

export const EFFECT_DRAG = 'application/x-tblink-lighting-effect';
export const CONSOLE_CUE_DRAG = 'application/x-tblink-console-cue';
export const consoleCueDragSchema = z.object({
  valueEdits: ma2CueValueEditsSchema.optional(), attributes: cueAttributeNamesSchema.optional(),
  includeTracking: z.boolean().optional(),
  wholeSequence: z.boolean().optional(),
  sequence: z.number().int().min(1).max(99999),
  cue: z.string().regex(/^\d{1,4}(?:\.\d{1,3})?$/),
  name: z.string().min(1).max(1024),
  executor: z.string().regex(/^(?:[1-9]\d*\.[1-9]\d*)?$/)
}).strict();
export type ConsoleCueDrag = z.infer<typeof consoleCueDragSchema>;

export function lightingMaterialDropHandlers(options: {
  timeAtClientX: (x: number) => number;
  onConsoleCueDrop?: ((reference: ConsoleCueDrag, ms: number) => void) | undefined;
  onPresetDrop?: ((draft: PresetDrag, ms: number) => void) | undefined;
  onEffectDrop?: ((effectId: string, ms: number) => void) | undefined;
  onError: (message: string) => void;
}) {
  return {
    onDragOver(event: DragEvent<HTMLDivElement>): void {
      if (options.onPresetDrop && event.dataTransfer.types.includes(PRESET_DRAG) || options.onEffectDrop && event.dataTransfer.types.includes(EFFECT_DRAG) || options.onConsoleCueDrop && event.dataTransfer.types.includes(CONSOLE_CUE_DRAG)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }
    },
    onDrop(event: DragEvent<HTMLDivElement>): void {
      const consoleCue = event.dataTransfer.getData(CONSOLE_CUE_DRAG), id = event.dataTransfer.getData(EFFECT_DRAG);
      const preset = options.onPresetDrop && event.dataTransfer.types.includes(PRESET_DRAG);
      if (!(preset || consoleCue && options.onConsoleCueDrop || id && options.onEffectDrop)) return;
      event.preventDefault(); event.stopPropagation();
      try {
        const ms = options.timeAtClientX(event.clientX);
        if (preset) options.onPresetDrop?.(takePresetDrag(event.dataTransfer), ms);
        else if (consoleCue && options.onConsoleCueDrop) options.onConsoleCueDrop(consoleCueDragSchema.parse(JSON.parse(consoleCue)), ms);
        else if (id) options.onEffectDrop?.(id, ms);
      } catch (error) { options.onError(error instanceof Error ? error.message : String(error)); }
    }
  };
}
