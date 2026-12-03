import { z } from 'zod';
import { pixelCanvasRectSchema, pixelCueSchema, pixelTrackSchema } from './pixel-track';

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
    level: z.number().min(0).max(1),
    layout: pixelTrackSchema.refine(value => value.cues.length === 0).optional(),
    cue: pixelCueSchema.nullable().optional(), geometry: pixelCueGeometrySchema.optional()
  }).strict()
]);
export type PixelWallControl = z.infer<typeof pixelWallControlSchema>;
export const pixelWallEndedSchema = z.object({ lease, message: z.string(), failed: z.boolean() }).strict();
export type PixelWallEnded = z.infer<typeof pixelWallEndedSchema>;
