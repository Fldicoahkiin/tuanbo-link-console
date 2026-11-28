import { z } from 'zod';

const percent = z.number().min(0).max(100);
const value = z.number().min(-10000).max(10000);
const phase = z.number().min(-3600).max(3600);
const count = z.number().int().min(0).max(999);
export const effectLineSchema = z.object({
  attribute: z.string().regex(/^[A-Z][A-Z0-9_]{0,47}$/),
  form: z.string().min(1).max(80).regex(/^[\p{L}\p{N}_ .-]+$/u),
  graph: z.number().int().min(0).max(31).default(0),
  mode: z.enum(['absolute','relative','focus']).default('absolute'),
  low: value, high: value, lowEnd: value.optional(), highEnd: value.optional(),
  rate: z.number().min(0.001).max(32).default(1),
  phase: phase.default(0), span: phase.default(-360),
  // Start positions within one span, in selection order. Scale lanes to the selected group.
  phaseMap: z.array(z.number().min(0).lt(1)).min(2).max(32).optional(),
  order: z.enum(['straight','outside-in','inside-out','odd-return']).optional(),
  width: percent.default(100), widthEnd: percent.optional(),
  attack: percent.default(0), decay: percent.default(0),
  groups: count.default(0), blocks: count.default(0), wings: count.default(0),
  mirrorAxis: z.boolean().default(false), reverse: z.boolean().default(false), autoWidth: z.boolean().default(false),
}).strict();
export type EffectLine = z.infer<typeof effectLineSchema>;
export const effectLinesSchema = z.array(effectLineSchema).min(1).max(48).refine(
  lines => new Set(lines.map(line => line.attribute)).size === lines.length,
  '每个属性只能添加一行，请在原有行调整。'
);
export const effectRecipeSchema = z.object({
  key: z.string().regex(/^[A-Za-z_0-9]+$/).max(40), name: z.string().min(1).max(100),
  section: z.string().min(1).max(40), description: z.string().max(180),
  cardHint: z.string().min(1).max(32).optional(),
  beats: z.number().positive().max(1024), lines: effectLinesSchema,
  performance: z.object({ use: z.enum(['副歌','炸点']), pattern: z.string().min(1).max(32),
    interleavedCrossing: z.literal(true).optional() }).strict().optional(),
}).strict();
export const effectLibrarySchema = z.array(effectRecipeSchema).max(1024);
export type EffectRecipe = z.infer<typeof effectRecipeSchema>;
export const effectRequirementsSchema = z.array(z.array(effectLineSchema.shape.attribute).min(1).max(48)).min(1).max(128);
export const effectCoverageSchema = z.object({
  total: z.number().int().nonnegative(), counts: z.array(z.number().int().nonnegative()).max(128),
}).strict();
export type EffectCoverage = z.infer<typeof effectCoverageSchema>;
export const effectFormationSchema = z.enum(['original','together','pairs','oddEven','mirror','fourWings']);
export type EffectFormation = z.infer<typeof effectFormationSchema>;
