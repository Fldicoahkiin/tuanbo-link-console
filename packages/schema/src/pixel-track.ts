import { z } from 'zod';

export const pixelCueSchema = z.object({
  id: z.string().min(1), name: z.string().trim().min(1),
  startMs: z.number().int().min(0).max(86_399_999),
  durationMs: z.number().int().positive().max(86_400_000),
  effect: z.enum(['solid', 'gradient', 'chase']),
  color: z.string().regex(/^#[0-9a-f]{6}$/i), secondColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  periodMs: z.number().int().min(100).max(600_000)
}).strict();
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
