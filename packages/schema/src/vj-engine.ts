import { z } from 'zod';
import { linkFilePathSchema } from './link-ipc';
import { phosphorTargetSchema, vjDeckSchema, vjMeshSchema, vjMixSchema, vjRegionSchema, vjRegionsSchema, vjScreensSchema, vjSliceSchema, vjSourceLookSchema } from './vj-configuration';
import { obsProjectorSelectionSchema } from './obs-source';

const windowCoordinate = z.number().int().min(0).max(32768);
export const vjEditorBoundsSchema = z.object({
  x: windowCoordinate, y: windowCoordinate, width: windowCoordinate.positive(), height: windowCoordinate.positive()
}).strict();
export type VjEditorBounds = z.infer<typeof vjEditorBoundsSchema>;

const screenRef = z.strictObject({ key: z.string().min(1), token: z.string().min(1) });
const outputId = z.string().regex(/^\d+$/);
const dimension = z.number().int().min(0).max(8192);
const splitCount = z.number().int().min(1).max(3);
export const phosphorScreenRequestSchema = z.strictObject({
  sessionId: z.string().uuid(),
  action: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('read') }),
    z.strictObject({ kind: z.literal('apply'), output: outputId, target: screenRef.nullable(), width: dimension, height: dimension })
      .refine(value => (value.width === 0) === (value.height === 0), '宽度和高度要同时填写。'),
    z.strictObject({ kind: z.literal('open'), output: outputId, target: screenRef, mainConfirmed: z.boolean() }),
    z.strictObject({ kind: z.literal('close'), output: outputId }),
    z.strictObject({ kind: z.literal('identify'), output: outputId }),
    z.strictObject({ kind: z.literal('split'), cols: splitCount, rows: splitCount }).refine(value => value.cols * value.rows > 1)
  ])
});
export type PhosphorScreenRequest = z.infer<typeof phosphorScreenRequestSchema>;
const pixels = z.number().int().positive();
export const phosphorScreensSchema = z.strictObject({
  canvasWidth: pixels, canvasHeight: pixels, first: outputId.nullable(),
  screens: z.array(screenRef.extend({ width: pixels, height: pixels, main: z.boolean(), x: z.number().int(), y: z.number().int() })),
  outputs: z.array(z.strictObject({ id: outputId, name: z.string(), screen: z.string(), enabled: z.boolean(),
    width: dimension, height: dimension, open: z.boolean(), fullscreen: z.boolean() })).min(1)
});
export type PhosphorScreens = z.infer<typeof phosphorScreensSchema>;

export const vjLaunchSchema = z.object({
  deck: vjDeckSchema, projectPath: linkFilePathSchema, relativePath: z.string().min(1),
  label: z.string().min(1), kind: z.enum(['image', 'video']), loop: z.boolean(), take: z.boolean().optional(),
  canvasMix: vjMixSchema.optional(),
  offsetMs: z.number().int().nonnegative().optional(),
  speed: z.number().int().min(1).max(200).optional()
}).strict();
export const phosphorMediaSchema = vjLaunchSchema.pick({ projectPath: true, relativePath: true, label: true })
  .extend({ sessionId: z.string().uuid() }).strict();
export type PhosphorMedia = z.infer<typeof phosphorMediaSchema>;
export const vjRegionMediaSchema = vjLaunchSchema.omit({ deck: true, take: true, loop: true, canvasMix: true }).extend({ assetId: z.string().min(1) }).strict();
const vjRegionAssetsSchema = z.array(vjRegionMediaSchema).max(192).refine(assets => new Set(assets.map(asset => asset.assetId)).size === assets.length);
const regionOffsetsSchema = z.array(z.object({ screen: z.number().int().nonnegative(), region: z.string().uuid(), offsetMs: z.number().int().nonnegative() }).strict()).max(192);
export const vjGroupLaunchSchema = z.object({
  regionOffsets: regionOffsetsSchema.optional(), mix: vjMixSchema, clips: z.array(vjLaunchSchema).max(8),
  screens: vjScreensSchema.optional(), assets: vjRegionAssetsSchema.optional()
}).strict().refine(group => new Set(group.clips.map(clip => clip.deck)).size === group.clips.length && Boolean(group.clips.length || group.screens?.length));
export const vjLocateSchema = z.strictObject({
  sessionId: z.string().uuid(), projectId: z.string().min(1),
  itemId: z.string().min(1), positionMs: z.number().finite().nonnegative(), scrubbing: z.union([z.boolean(), z.literal('finish')]),
  targets: z.array(phosphorTargetSchema.extend({ offsetMs: z.number().finite().nonnegative().optional() })).max(65535), scope: z.array(phosphorTargetSchema).max(65535),
  picture: z.union([vjGroupLaunchSchema, z.strictObject({ clips: z.tuple([]), mix: vjMixSchema })]).nullable()
});
export type VjLocate = z.infer<typeof vjLocateSchema>;
export const vjMapOutputSchema = obsProjectorSelectionSchema.omit({ sceneName: true }).extend({
  slice: vjSliceSchema,
  mesh: vjMeshSchema.nullable().optional(),
  regions: vjRegionsSchema.optional(),
  assets: vjRegionAssetsSchema.optional(),
  regionOffsets: regionOffsetsSchema.optional(), open: z.boolean()
}).strict();
export const vjSavedMappingSchema = vjMapOutputSchema.pick({ monitor: true, slice: true, mesh: true, regions: true }).extend({ bank: z.union([z.literal(0), z.literal(1)]).optional() });
export const vjScreenConfirmationSchema = obsProjectorSelectionSchema.pick({ monitor: true }).extend({ logicalIndex: z.number().int().nonnegative() });
export const vjTestPatternSchema = vjMapOutputSchema.pick({ monitor: true, connection: true }).extend({ enabled: z.boolean(), logicalIndex: z.number().int().nonnegative().optional(), identify: z.enum(['show', 'confirm', 'cancel']).optional() });
const vjGeometrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('look'), value: vjSourceLookSchema.pick({ x: true, y: true, scaleX: true, scaleY: true, rotation: true }) }).strict(),
  z.object({ kind: z.literal('slice'), value: vjRegionSchema.shape.destination }).strict(),
  z.object({ kind: z.literal('destination'), value: vjRegionSchema.shape.destination }).strict()
]);
const dragId = z.string().uuid();
export const vjGeometryDragSchema = z.discriminatedUnion('phase', [
  vjMapOutputSchema.pick({ monitor: true, connection: true }).extend({
    phase: z.literal('begin'), id: dragId, regionId: z.string().uuid(), geometry: vjGeometrySchema
  }).strict(),
  z.object({ phase: z.literal('move'), id: dragId, geometry: vjGeometrySchema }).strict(),
  z.object({ phase: z.literal('finish'), id: dragId, geometry: vjGeometrySchema }).strict(),
  z.object({ phase: z.literal('cancel'), id: dragId }).strict()
]);
export const vjGeometryDragResultSchema = vjRegionsSchema.nullable();
export const vjDeckStateSchema = z.object({
  A: z.string().nullable(), B: z.string().nullable(), mix: vjMixSchema,
  song: z.object({ itemId: z.string(), title: z.string(), second: z.number().int().nonnegative(), current: z.string().nullable(), next: z.object({ label: z.string(), at: z.number() }).nullable() }).optional(),
  manual: z.boolean().optional(),
  canvasPlaying: z.boolean().optional(),
  cueFault: z.string().min(1).optional(),
  loaded: z.array(z.object({ deck: vjDeckSchema, label: z.string() })).optional(),
  outputs: z.array(z.object({ index: z.number().int().nonnegative(), label: z.string().min(1), slice: vjSliceSchema.optional(), mesh: vjMeshSchema.optional(),
    regions: vjRegionsSchema.optional(), test: z.boolean().optional(), identifying: z.boolean().optional(), confirmed: z.boolean().optional(), logicalIndex: z.number().int().nonnegative().optional(), monitor: obsProjectorSelectionSchema.shape.monitor.optional() }))
}).strict();
const monitorIndex = z.number().int().nonnegative();
export const vjFrameTargetSchema = z.union([
  monitorIndex, z.object({ monitorIndex, regionId: z.string().uuid() }).strict(), z.object({ deck: vjDeckSchema }).strict()
]).nullable();

export type VjLaunch = z.infer<typeof vjLaunchSchema>;
export type VjGroupLaunch = z.infer<typeof vjGroupLaunchSchema>;
export type VjTestPattern = z.infer<typeof vjTestPatternSchema>;
export type VjMapOutput = z.infer<typeof vjMapOutputSchema>;
export type VjGeometry = z.infer<typeof vjGeometrySchema>;
export type VjGeometryDrag = z.infer<typeof vjGeometryDragSchema>;
export type VjRegionMedia = z.infer<typeof vjRegionMediaSchema>;
export type VjFrameTarget = z.infer<typeof vjFrameTargetSchema>;
export type VjDeckState = z.infer<typeof vjDeckStateSchema>;

