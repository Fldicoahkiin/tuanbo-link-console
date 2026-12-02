import { z } from 'zod';
import { rundownItemSchema } from './link-project';

import { stageInventorySchema } from './ma2-stage';

export const songStageSourceSchema = z.enum(['console', 'local']);
export const songStageSnapshotSchema = z.object({
  show: z.string().min(1), stageShow: z.string().min(1), key: z.string().length(64), inventory: stageInventorySchema,
}).strict();
export type SongStageSnapshot = z.infer<typeof songStageSnapshotSchema>;
export const songLightChoiceSchema = z.object({
  atMs: z.number().int().nonnegative(), scene: z.enum(['open','call','reply','bridge','cross','peak','close']),
  palette: z.enum(['red','amber','blue']), intensity: z.number().int().min(0).max(100), texture: z.number().int().min(0).max(100),
  option: z.union([z.literal(0), z.literal(1), z.literal(2)]),
}).strict();
export type SongLightChoice = z.infer<typeof songLightChoiceSchema>;
export const lightingSongSourceSchema = rundownItemSchema.pick({ title: true, referenceAudio: true, music: true }).extend({ stageSource: songStageSourceSchema, stageKey: z.string().length(64), choices: z.array(songLightChoiceSchema).min(1).max(10000) });
export type LightingSongSource = z.infer<typeof lightingSongSourceSchema>;
export const songLightMaterialSchema = z.object({
  show: z.string().min(1), stageShow: z.string().min(1).optional(), sequence: z.number().int().positive(), lampCount: z.number().int().positive(),
  cues: z.array(z.object({ atMs: z.number().int().nonnegative(), name: z.string().min(1), cue: z.string().regex(/^\d+$/) })).min(1),
}).strict();
export type SongLightMaterial = z.infer<typeof songLightMaterialSchema>;
