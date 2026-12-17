import { z } from 'zod';

// An opaque native scene preserves integer IDs and effect parameters exactly.
// Validate the envelope here. Phosphor parses and normalizes its own format on restore.
export const phosphorSceneSchema = z.string().min(2).max(8 * 1024 * 1024, 'VJ 画面超过 8 MB，请精简后再保存。').refine(raw => {
  if (raw.length > 8 * 1024 * 1024) return false;
  try {
    const scene: unknown = JSON.parse(raw);
    return !!scene && typeof scene === 'object' && 'layers' in scene && Array.isArray(scene.layers)
      && 'version' in scene && scene.version === 1;
  } catch { return false; }
}, 'VJ 画面无法读取，请检查工程备份。');

export const phosphorLayerSchema = z.string().regex(/^[1-9][0-9]{0,19}$/);
export const phosphorPanelSchema = z.enum(['Presets', 'Media', 'Inputs', 'Online', 'Effects', 'LFOs & Modulators', 'Designer', 'Shader Editor', 'Preview', 'Stack', 'Layers', 'Clips', 'Inspector', 'Mixer', 'Layer Windows', 'Scopes', 'Timeline', 'Cues', 'Set List', 'Audio', 'MIDI / OSC', 'Control Surface', 'Notes', 'Mapping', 'Mapping Studio', 'Stage', 'Devices', 'Lasers', 'Output & Stats', 'Session', 'Stream & Record']);
export type PhosphorPanel = z.infer<typeof phosphorPanelSchema>;
export const phosphorPlayheadSchema = z.strictObject({ placement: z.literal('playhead') });
export const phosphorDropOfferSchema = z.union([
  z.strictObject({ id: z.string().uuid(), x: z.number().finite(), y: z.number().finite() }),
  phosphorPlayheadSchema.extend({ id: z.string().uuid() })
]);
export type PhosphorDropOffer = z.infer<typeof phosphorDropOfferSchema>;
export const phosphorColumnSchema = z.number().int().min(1).max(65535);
export const phosphorTargetSchema = z.object({ column: phosphorColumnSchema, layer: phosphorLayerSchema.optional() });
export const phosphorDropResultSchema = z.union([
  phosphorTargetSchema.extend({ label: z.string().min(1).max(512) }).strict(),
  z.strictObject({ mediaPath: z.string().min(1).max(32767).regex(/^[A-Za-z]:[\\/]/) })
]);
export type PhosphorDropResult = z.infer<typeof phosphorDropResultSchema>;

export const VJ_DECKS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
export const vjDeckSchema = z.enum(VJ_DECKS);
const label = z.string().trim().min(1).max(120);
export const vjSoundSchema = z.object({
  band: z.enum(['level', 'bass', 'mid', 'treble']), parameter: z.enum(['brightness', 'hue', 'level']),
  amount: z.number().min(0).max(1)
}).strict();
const colorControls = {
  brightness: z.number().min(-1).max(1), contrast: z.number().min(-1).max(1),
  saturation: z.number().min(-1).max(1), hue: z.number().min(-180).max(180)
};
const effectBase = z.object({ id: z.string().uuid(), enabled: z.boolean() });
const ratio = z.number().min(0).max(1);
const keyAmount = z.number().int().min(1).max(1000);
export const vjKeyColorSchema = z.enum(['green', 'blue', 'magenta']);
export const vjChainEffectSchema = z.discriminatedUnion('kind', [
  effectBase.extend({ kind: z.literal('color'), ...colorControls }).strict(),
  effectBase.extend({ kind: z.literal('sharpen'), amount: ratio }).strict(),
  effectBase.extend({ kind: z.literal('chroma'), color: vjKeyColorSchema, similarity: keyAmount, smoothness: keyAmount, spill: keyAmount }).strict(),
  effectBase.extend({ kind: z.literal('luma'), min: ratio, max: ratio, minSmooth: ratio, maxSmooth: ratio }).strict()
]);
export const VJ_MAX_EFFECTS = 8;
const vjEffectChainSchema = z.array(vjChainEffectSchema).max(VJ_MAX_EFFECTS)
  .refine(effects => new Set(effects.map(effect => effect.id)).size === effects.length)
  .refine(effects => effects.every(effect => effect.kind !== 'luma' || effect.min <= effect.max), '亮度范围的下限不能高于上限');
export const vjEffectSchema = z.object({
  placement: z.object({ x: z.number().min(-100).max(100), y: z.number().min(-100).max(100), scale: z.number().min(5).max(400) }).strict().optional(),
  level: z.number().min(0).max(1),
  ...colorControls,
  blend: z.enum(['normal', 'additive', 'screen', 'multiply']),
  effects: vjEffectChainSchema.optional(),
  sound: vjSoundSchema.optional()
}).strict();
export const vjMixSchema = z.object({
  layered: z.literal(true).optional(),
  crossfade: z.number().min(0).max(1),
  blackout: z.boolean(),
  A: vjEffectSchema,
  B: vjEffectSchema,
  extra: z.array(z.object({ deck: z.enum(['C', 'D', 'E', 'F', 'G', 'H']), name: label, settings: vjEffectSchema }).strict()).max(6).optional(),
  order: z.array(vjDeckSchema).min(2).max(8).optional()
}).strict().superRefine((mix, ctx) => {
  const decks = ['A', 'B', ...(mix.extra ?? []).map(layer => layer.deck)];
  if (new Set(decks).size !== decks.length) ctx.addIssue({ code: 'custom', message: 'VJ 图层重复', path: ['extra'] });
  if (mix.order && (mix.order.length !== decks.length || new Set(mix.order).size !== decks.length || mix.order.some(deck => !decks.includes(deck)))) {
    ctx.addIssue({ code: 'custom', message: 'VJ 图层顺序和图层不匹配', path: ['order'] });
  }
});
const percent = z.number().min(0).max(100);
const rectangle = { left: percent, top: percent, right: percent, bottom: percent };
const hasArea = ({ left, top, right, bottom }: { left: number; top: number; right: number; bottom: number }): boolean => left < right && top < bottom;
export const vjSliceSchema = z.object({
  ...rectangle,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
}).strict().refine(hasArea, '取景范围的宽和高必须大于零');
const vjMeshPointSchema = z.object({ x: percent, y: percent }).strict();
export const VJ_MESH_TRIANGLES = [[0, 1, 4], [0, 4, 3], [1, 2, 5], [1, 5, 4], [3, 4, 7], [3, 7, 6], [4, 5, 8], [4, 8, 7]] as const;
const boundary = [0, 1, 2, 5, 8, 7, 6, 3] as const;
const turn = (a: VjMeshPoint, b: VjMeshPoint, c: VjMeshPoint): number => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
function meshIsValid(points: VjMeshPoint[]): boolean {
  if (points.length !== 9 || !VJ_MESH_TRIANGLES.every(([a, b, c]) => turn(points[a]!, points[b]!, points[c]!) > 1)) return false;
  const edges = boundary.map((point, index) => [points[point]!, points[boundary[(index + 1) % boundary.length]!]!] as const);
  return edges.every(([a, b], index) => edges.slice(index + 2).every(([c, d], offset) => {
    if (index === 0 && offset === edges.length - 3) return true;
    return Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x)
      || Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)
      || turn(a, b, c) * turn(a, b, d) > 0 || turn(c, d, a) * turn(c, d, b) > 0;
  }));
}
export const vjMeshSchema = z.array(vjMeshPointSchema).length(9).refine(meshIsValid, '校正网格不能折叠或交叉');
const vjMaskSchema = z.array(vjMeshPointSchema).min(3).max(8).refine(points =>
  Math.abs(points.reduce((area, point, i) => {
    const next = points[(i + 1) % points.length]!;
    return area + point.x * next.y - point.y * next.x;
  }, 0)) > 1, '遮罩需要围成有面积的区域');
export const vjRegionSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mix') }).strict(),
  z.object({ kind: z.literal('layer'), deck: vjDeckSchema }).strict(),
  z.object({ kind: z.literal('asset'), assetId: z.string().min(1), loop: z.boolean() }).strict()
]);
export const vjSourceLookSchema = z.object({
  x: z.number().min(-100).max(100), y: z.number().min(-100).max(100),
  scaleX: z.number().min(5).max(400), scaleY: z.number().min(5).max(400),
  rotation: z.number().min(-180).max(180), flipX: z.boolean(), flipY: z.boolean(), opacity: ratio
}).strict();
export const vjRegionSchema = z.object({
  id: z.string().uuid(), name: label, slice: vjSliceSchema, mesh: vjMeshSchema.optional(),
  destination: z.object(rectangle).strict().refine(hasArea, '输出区域的宽和高必须大于零'),
  mask: vjMaskSchema.optional(),
  source: vjRegionSourceSchema.optional(), look: vjSourceLookSchema.optional()
}).strict();
function unique<T>(entries: readonly T[], key: (entry: T) => string | number): boolean {
  return new Set(entries.map(key)).size === entries.length;
}
export const vjRegionsSchema = z.array(vjRegionSchema).min(1).max(12).refine(regions => unique(regions, region => region.id));
export const vjScreenSchema = z.object({
  index: z.number().int().nonnegative(), regions: vjRegionsSchema,
  display: z.object({ name: z.string().min(1), width: z.number().int().positive(), height: z.number().int().positive() }).strict().optional()
}).strict();
export const vjScreensSchema = z.array(vjScreenSchema).max(16).refine(screens => unique(screens, screen => screen.index));
export const vjGroupSchema = z.object({
  column: z.number().int().nonnegative().max(65535).optional(),
  id: z.string().uuid(), name: label, mix: vjMixSchema.optional(),
  slots: z.array(z.object({ deck: vjDeckSchema, assetId: z.string().min(1), loop: z.boolean() }).strict())
    .max(8).refine(slots => unique(slots, slot => slot.deck)),
  screens: vjScreensSchema.optional()
}).strict().refine(group => group.slots.length > 0 || Boolean(group.screens?.length), '请给换场选择素材或屏幕布局');
export const vjClipBeatSchema = z.object({
  assetId: z.string().min(1), sourceBpm: z.number().min(30).max(300),
  start: z.enum(['immediate', 'beat', 'bar'])
}).strict();
export const vjConfigurationSchema = z.object({
  mix: vjMixSchema,
  tempo: z.number().min(30).max(300),
  groups: z.array(vjGroupSchema).max(64).refine(groups => unique(groups, group => group.id) && unique(groups.filter(group => group.column !== undefined), group => String(group.column))),
  clips: z.array(vjClipBeatSchema).max(4096).refine(clips => unique(clips, clip => clip.assetId)),
  screens: vjScreensSchema
}).strict();
export type VjSound = z.infer<typeof vjSoundSchema>;
export type VjEffect = z.infer<typeof vjEffectSchema>;
export type VjRegion = z.infer<typeof vjRegionSchema>;
export type VjRegionSource = z.infer<typeof vjRegionSourceSchema>;
export type VjSourceLook = z.infer<typeof vjSourceLookSchema>;
export type VjGroup = z.infer<typeof vjGroupSchema>;
export type VjConfiguration = z.infer<typeof vjConfigurationSchema>;
export type VjScreen = z.infer<typeof vjScreenSchema>;
export type VjClipBeat = z.infer<typeof vjClipBeatSchema>;
export type VjDeck = z.infer<typeof vjDeckSchema>;
export type VjChainEffect = z.infer<typeof vjChainEffectSchema>;
export type VjMix = z.infer<typeof vjMixSchema>;
export type VjSlice = z.infer<typeof vjSliceSchema>;
export type VjMeshPoint = z.infer<typeof vjMeshPointSchema>;
export type VjMesh = z.infer<typeof vjMeshSchema>;

const flat = { level: 1, brightness: 0, contrast: 0, saturation: 0, hue: 0, blend: 'normal' } as const;
export const DEFAULT_VJ_MIX: VjMix = { crossfade: 0.5, blackout: false, A: flat, B: flat };
export const DEFAULT_VJ_CONFIGURATION: VjConfiguration = { mix: DEFAULT_VJ_MIX, tempo: 120, groups: [], clips: [], screens: [] };
export const FULL_VJ_SLICE: VjSlice = { left: 0, top: 0, right: 100, bottom: 100, rotation: 0 };
export const FULL_VJ_MESH: VjMesh = Array.from({ length: 9 }, (_, index) => ({ x: (index % 3) * 50, y: Math.floor(index / 3) * 50 }));
export const DEFAULT_VJ_SOURCE_LOOK: VjSourceLook = { x: 0, y: 0, scaleX: 100, scaleY: 100, rotation: 0, flipX: false, flipY: false, opacity: 1 };
