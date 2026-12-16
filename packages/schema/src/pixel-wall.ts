import { z } from 'zod';
import { pixelMusicFrameSchema, pixelCanvasRectSchema, pixelCueSchema, pixelTrackSchema } from './pixel-track';

import { pixelGroupSchema } from './pixel-stage';
import type { PixelTrack } from './pixel-track';
import type { PixelGroup } from './pixel-stage';
export type PixelOutputTrack = PixelTrack & { groups?: PixelGroup[] | undefined };
export const pixelOutputTrackSchema = pixelTrackSchema.safeExtend({ groups: z.array(pixelGroupSchema).min(1).max(512).optional() });

const lease = z.uuid();
export const pixelCueGeometrySchema = z.union([
  z.object({ target: z.enum(['media', 'caption', 'base']), rect: pixelCanvasRectSchema.nullable() }).strict(),
  z.object({ target: z.literal('layer'), index: z.number().int().nonnegative(), rect: pixelCanvasRectSchema.nullable() }).strict()
]);
export type PixelCueGeometry = z.infer<typeof pixelCueGeometrySchema>;
export const pixelWallControlSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), lease }).strict(),
  z.object({ action: z.literal('stop'), lease }).strict(),
  z.object({
    action: z.literal('frame'), lease, ms: z.number().int().min(0).max(86_400_000),
    music: pixelMusicFrameSchema.optional(), level: z.number().min(0).max(1),
    layout: pixelOutputTrackSchema.refine(value => value.cues.length === 0).optional(),
    cue: pixelCueSchema.nullable().optional(), geometry: pixelCueGeometrySchema.optional()
  }).strict()
]);
export type PixelWallControl = z.infer<typeof pixelWallControlSchema>;
export const pixelWallEndedSchema = z.object({ lease, message: z.string(), failed: z.boolean() }).strict();
export type PixelWallEnded = z.infer<typeof pixelWallEndedSchema>;

export const pixelOutputSliceSchema = z.number().int().min(0).max(63);
export const pixelSentFrameSchema = z.object({
  width: z.number().int().positive().max(512), height: z.number().int().positive().max(512),
  depth: z.number().int().positive().max(64), slice: pixelOutputSliceSchema,
  position: z.number().nonnegative(), sequence: z.number().int().min(0).max(255),
  name: z.string().nullable(), viaRelay: z.boolean(), rgba: z.instanceof(Uint8Array)
}).strict().refine(frame => frame.rgba.length === frame.width * frame.height * 4);
export type PixelSentFrame = z.infer<typeof pixelSentFrameSchema>;
export const pixelCurrentOutputSchema = z.object({
  source: z.enum(['program', 'audition']), frame: pixelSentFrameSchema
}).strict().nullable();
export type PixelCurrentOutput = z.infer<typeof pixelCurrentOutputSchema>;
