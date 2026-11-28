import { z } from 'zod';

export const lightingFamilySchema = z.enum(['rattlesnake', 'beam']);
export const lightingFamilyNames = { rattlesnake: '响尾蛇', beam: '光束' } as const;

/** The planner describes musical actions. Only the compiler resolves them into actual fixture numbers. */
export const lightingMovementSchema = z.enum([
  'sweepRight',
  'sweepLeft',
  'rowOrder',
  'reverseRowOrder',
  'inward',
  'outward',
  'alternateRows',
  'together',
  'dark',
]);
export function allowsInstantBlackout(movement: z.infer<typeof lightingMovementSchema>, repeat: number, last: boolean) {
  return last && movement === 'dark' && repeat === 1;
}
export const lightingPhraseSchema = z
  .object({
    movement: lightingMovementSchema,
    row: z.union([z.number().int().min(1).max(128), z.literal('used')]).optional(),
    rowCriteria: z.object({
      count: z.number().int().min(1).max(10000).optional(),
      family: lightingFamilySchema.optional(),
      mount: z.enum(['floor', 'flown']).optional(),
      depth: z.enum(['nearest', 'farthest']).optional(),
    }).strict().optional(),
    beats: z.union([z.literal(0), z.literal(0.25), z.literal(0.5), z.literal(1), z.literal(2), z.literal(4)]),
    repeat: z.number().int().min(1).max(4),
  })
  .strict().refine((p) => p.row !== 'used' || p.movement === 'dark', '仅收黑动作可以沿用本次编排的灯排');
// Fixture-level decisions belong to the operator's score. A planner response cannot confirm a tie.
const confirmedPhrase = lightingPhraseSchema.safeExtend({
  orderedTies: z.array(z.array(z.number().int().positive()).min(2).max(10000)).min(1).max(512)
    .refine(groups => new Set(groups.flat()).size === groups.reduce((n, group) => n + group.length, 0)).optional(),
});
function validEndpoints(phrases: z.infer<typeof lightingPhraseSchema>[]) {
  return phrases.every((p, i) => p.beats > 0 || allowsInstantBlackout(p.movement, p.repeat, i === phrases.length - 1));
}
const endpointMessage = '收黑后立即结束只能作为最后一个动作，且只能执行一次';
export const lightingPhrasesSchema = z.array(lightingPhraseSchema).min(1).max(12).refine(validEndpoints, endpointMessage);
export const lightingBriefSchema = z
  .object({
    text: z.string().trim().min(1).max(1200),
    rows: z.array(z.object({
      name: z.string().trim().min(1).max(128),
      count: z.number().int().min(1).max(10000),
      family: lightingFamilySchema.optional(),
      mount: z.enum(['flown', 'floor']).optional(),
      undirectedFrame: z.string().min(1).max(32).optional(),
      depth: z.object({
        frame: z.string().min(1).max(32),
        min: z.number().finite(),
        max: z.number().finite(),
      }).strict().optional(),
    }).strict()).min(1).max(128),
    focusPresets: z.array(z.string().trim().min(1).max(240)).min(1).max(128).optional(),
  })
  .strict();
const arrangement = z.object({
  kind: z.literal('arrangement'),
  phrases: lightingPhrasesSchema,
  bpm: z.number().int().min(30).max(240).nullable(),
  level: z.number().int().min(1).max(100).nullable(),
}).strict();
const rowChoices = arrangement.extend({
  kind: z.literal('chooseRows'),
  choices: z.array(z.object({
    phraseIndex: z.number().int().min(0).max(11),
    rows: z.array(z.number().int().min(1).max(128)).min(1).max(128),
  }).strict()).min(1).max(12),
}).refine(({ phrases, choices }) => {
  const positions = choices.map(c => c.phraseIndex);
  return new Set(positions).size === positions.length && choices.every(c => {
    const phrase = phrases[c.phraseIndex];
    return phrase && phrase.row === undefined && new Set(c.rows).size === c.rows.length &&
      (phrase.rowCriteria?.depth || (c.rows.length > 1 &&
        (phrase.rowCriteria?.count || phrase.rowCriteria?.family || phrase.rowCriteria?.mount)));
  });
}, '候选灯排需要对应尚未选排的动作');
export const lightingDecisionSchema = z.discriminatedUnion('kind', [
  arrangement, rowChoices,
  z.object({ kind: z.literal('unsupported'), reason: z.string().trim().min(1).max(180) }).strict(),
]);
export const lightingScoreSchema = z
  .object({
    brief: z.string().trim().max(1200),
    useFocusPresets: z.literal(true).optional(),
    proposal: z.discriminatedUnion('kind', [arrangement, rowChoices]).optional(),
    rows: z.array(z.number().int().positive()).min(1).max(128),
    bpm: z.number().int().min(30).max(240),
    level: z.number().int().min(1).max(100),
    phrases: z.array(confirmedPhrase).min(1).max(12).refine(validEndpoints, endpointMessage),
  })
  .strict();
const material = z.object({ number: z.number().int().positive(), label: z.string().min(1) }).strict();
export const stageSaveResultSchema = z
  .object({
    path: z.string().min(1),
    liveReadback: z.object({ show: z.string().min(1), fixtures: z.number().int().nonnegative() }).strict().optional(),
    material: material
      .extend({
        token: z.string().uuid(),
        show: z.string().min(1),
        steps: z.number().int().positive().max(512),
        durationMs: z.number().int().nonnegative(),
      })
      .optional(),
  })
  .strict();
export const stageMaterialPlaybackSchema = material.extend({
  show: z.string().min(1),
  steps: z
    .array(z.object({ cue: z.number().int().positive(), atMs: z.number().int().nonnegative() }).strict())
    .min(1)
    .max(512),
});
export type StageMaterialPlayback = z.infer<typeof stageMaterialPlaybackSchema>;
export type StageSaveResult = z.infer<typeof stageSaveResultSchema>;
export type LightingPhrase = z.infer<typeof confirmedPhrase>;
export type LightingBrief = z.infer<typeof lightingBriefSchema>;
export type LightingDecision = z.infer<typeof lightingDecisionSchema>;
export type LightingScore = z.infer<typeof lightingScoreSchema>;

export const lightingModelStatusSchema = z
  .object({
    state: z.enum(['missing', 'preparing', 'ready']),
    name: z.string(),
    totalBytes: z.number().int().positive(),
    receivedBytes: z.number().int().nonnegative(),
  })
  .strict();
export type LightingModelStatus = z.infer<typeof lightingModelStatusSchema>;
