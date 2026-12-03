import { z } from 'zod';

export const pixelPaintSchema = z.object({
  effect: z.enum(['solid', 'gradient', 'chase', 'vertical', 'pulse', 'checker', 'rings']),
  color: z.string().regex(/^#[0-9a-f]{6}$/i), secondColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  periodMs: z.number().int().min(100).max(600_000)
}).strict();
export const pixelLayerSchema = pixelPaintSchema.extend({
  blend: z.enum(['normal', 'add', 'multiply', 'screen']),
  opacity: z.number().min(0).max(1)
}).strict();
export type PixelPaint = z.infer<typeof pixelPaintSchema>;
export type PixelLayer = z.infer<typeof pixelLayerSchema>;
const pixelImageSchema = z.object({
  name: z.string().trim().min(1),
  width: z.number().int().min(1).max(512),
  height: z.number().int().min(1).max(512),
  rgba: z.string().max(1_398_104).regex(/^[A-Za-z0-9+/]+={0,2}$/)
}).strict().refine(image => {
  const size = image.width * image.height * 4;
  const padding = (3 - size % 3) % 3;
  return image.rgba.length === Math.ceil(size / 3) * 4 && image.rgba.indexOf('=') === (padding ? image.rgba.length - padding : -1);
}, '图片内容与灯箱尺寸不符');
export type PixelImage = z.infer<typeof pixelImageSchema>;

export const pixelCueSchema = pixelPaintSchema.extend({
  id: z.string().min(1), name: z.string().trim().min(1),
  startMs: z.number().int().min(0).max(86_399_999),
  durationMs: z.number().int().positive().max(86_400_000),
  image: pixelImageSchema.optional(),
  sourceOffsetMs: z.number().int().nonnegative().optional(),
  sourceDurationMs: z.number().int().positive().optional(),
  layers: z.array(pixelLayerSchema).optional(),
  fadeInMs: z.number().int().nonnegative().max(86_400_000).optional(),
  fadeOutMs: z.number().int().nonnegative().max(86_400_000).optional()
}).strict();
export const pixelMaterialSchema = pixelCueSchema.omit({ id: true, startMs: true });
export type PixelMaterial = z.infer<typeof pixelMaterialSchema>;
export const pixelMaterialFileSchema = z.object({ version: z.literal(1), material: pixelMaterialSchema }).strict();

export const pixelTrackSchema = z.object({
  width: z.number().int().min(1).max(512), height: z.number().int().min(1).max(512), cues: z.array(pixelCueSchema)
}).strict().superRefine((track, ctx) => {
  let end = 0;
  const ids = new Set<string>();
  for (const [index, cue] of track.cues.entries()) {
    if (cue.startMs < end || cue.startMs + cue.durationMs > 86_400_000 || ids.has(cue.id)) {
      ctx.addIssue({ code: 'custom', message: '灯箱片段重叠、编号重复或超出一天', path: ['cues', index] });
    }
    end = cue.startMs + cue.durationMs; ids.add(cue.id);
  }
});
export type PixelCue = z.infer<typeof pixelCueSchema>;
export type PixelTrack = z.infer<typeof pixelTrackSchema>;
