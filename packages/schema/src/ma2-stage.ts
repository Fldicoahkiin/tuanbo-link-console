import { effectLinesSchema, effectFormationSchema } from './ma2-effect-lines';
import { ma2NetworkTargetSchema } from './ma2-bridge';
import { z } from 'zod';
import { ma2ExecutorObserveRequestSchema } from './ma2-live-playback';
import { lightingFamilySchema, lightingScoreSchema } from './lighting-score';

const number = z.number().finite().min(-100000).max(100000);
const id = z.number().int().positive().max(999999);
export const stagePointSchema = z.object({ x: number, y: number, z: number }).strict();
const ids = z
  .array(id)
  .max(10000)
  .refine((values) => new Set(values).size === values.length, '一台灯在排里只能出现一次');
const positionAxis = z.object({ attribute: z.enum(['PAN', 'TILT']), instance: id.optional() }).strict();
const fixture = z
  .object({
    id,
    name: z.string(),
    type: z.string(),
    typeNumber: id.optional(),
    mode: z.string().optional(),
    moduleClasses: z.array(z.string().min(1)).nonempty().optional(),
    patches: z.array(z.string()),
    instances: z.number().int().positive(),
    dimmerInstances: z.array(id).optional(),
    openShutters: z.array(z.object({ attribute: z.enum(['SHUTTER', 'SHUTTER1', 'SHUTTER2', 'STROBE']), value: z.number().min(0).max(100) }).strict()).optional(),
    stripPixels: ids.optional(),
    optics: z.array(z.object({ instance: id, angle: z.number().positive().max(180) }).strict()).optional(),
    rgbInstances: z.array(z.object({ instance: id, white: z.boolean() }).strict()).optional(),
    positionAxes: z.array(positionAxis).optional(),
    motionAxes: z.array(positionAxis.extend({ low: number, high: number, unitsPerDegree: number })).optional(),
    position: stagePointSchema.nullable(),
    rotation: stagePointSchema.nullable(),
  })
  .strict();
const candidate = z
  .object({
    sketch: z.array(z.object({ id, x: number, y: number })).optional(),
    layout: z.number().int().optional(),
    group: id.optional(),
    name: z.string(),
    ids,
    source: z.enum(['group', 'layout', 'patch', 'stage', 'name']),
  })
  .strict();
const positionChannel = positionAxis.extend({ id, value: number }).strict();
export type StagePositionChannel = z.infer<typeof positionChannel>;
export const stageInventorySchema = z
  .object({
    frontCamera: stagePointSchema.optional(),
    fixtures: z.array(fixture).min(1).max(10000),
    candidates: z.array(candidate),
    presets: z.array(z.object({ number: id, name: z.string(), channels: z.array(positionChannel).optional() })),
    warnings: z.array(z.string()),
  })
  .strict();
const placement = z
  .object({
    id,
    position: stagePointSchema,
    rotation: stagePointSchema.nullable(),
    rotationSource: z.enum(['show', 'manual', 'calibrated']).optional(),
    source: z.enum(['show', 'layout', 'row', 'manual', 'calibrated']),
  })
  .strict();
export const stageRowSchema = z
  .object({
    name: z.string().trim().min(1).max(128),
    family: lightingFamilySchema.optional(),
    mount: z.enum(['flown', 'floor']).optional(),
    unit: z.enum(['relative', 'm']),
    layoutView: id.optional(),
    checked: z.boolean(),
    siteChecked: z.boolean().optional(),
    focusPreset: id.optional(),
    fixtures: z.array(placement).min(1).max(10000),
  })
  .strict();
const floorPoint = z.object({ x: number, y: number }).strict();
export const stageAreaSchema = z
  .object({
    unit: z.enum(['relative', 'm']),
    layoutView: id.optional(),
    frontLeft: floorPoint,
    frontRight: floorPoint,
    backPoint: floorPoint,
  })
  .strict()
  .refine(
    ({ frontLeft: a, frontRight: b, backPoint: c }) =>
      Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) > 0.000001,
    '台口两端与后边界需要围出面积',
  );
export type StageArea = z.infer<typeof stageAreaSchema>;
/** Each console Layout has its own origin and scale. */
export function stageFrameKey(frame: Pick<StageArea, 'unit' | 'layoutView'>): string {
  return frame.unit === 'm' ? 'm' : frame.layoutView ? 'layout-' + frame.layoutView : 'relative';
}
export const stagePlanSchema = z
  .object({
    version: z.literal(1),
    area: stageAreaSchema.optional(),
    otherAreas: z.array(stageAreaSchema).max(10000).optional(),
    audience: z.enum(['bottom', 'top', 'left', 'right']).nullable(),
    rows: z.array(stageRowSchema).max(10000),
  })
  .strict()
  .superRefine((plan, ctx) => {
    if (plan.otherAreas?.length) {
      const frames = [plan.area, ...plan.otherAreas].flatMap(area => area ? [stageFrameKey(area)] : []);
      if (!plan.area || new Set(frames).size !== frames.length)
        ctx.addIssue({ code: 'custom', message: '每张参照图只能保存一个表演区' });
    }
    const all = plan.rows.flatMap((row) => row.fixtures.map((f) => f.id));
    if (all.length > 10000 || new Set(all).size !== all.length)
      ctx.addIssue({ code: 'custom', message: '每台灯只能属于一排' });
  });
export const previousStageScoreSchema = z.object({
  score: lightingScoreSchema,
  members: z.array(ids).min(1).max(128),
}).strict().refine(({ score, members }) => {
  const fixtures = members.flat();
  return members.length === score.rows.length && members.every((row, i) => row[0] === score.rows[i]) &&
    fixtures.length <= 10000 && new Set(fixtures).size === fixtures.length;
}, '上次编排的灯排与灯号不一致');
const inputNumber = z.string().max(128);
const inputAxes = z.object({ x: inputNumber, y: inputNumber, z: inputNumber }).strict();
const fixtureInput = inputAxes.extend({
  unit: z.enum(['m', 'relative']), layoutView: id.optional(), rotation: inputAxes.optional(),
});
export const unfinishedStageSchema = z.object({
  chosen: id,
  selection: ids,
  view: z.enum(['top', 'front', 'iso']),
  fixtures: z.array(z.object({ id, fields: fixtureInput }).strict()).min(1).max(10000),
}).strict().refine(s => new Set(s.fixtures.map(f => f.id)).size === s.fixtures.length, '灯位输入包含重复灯号');
export type StageFixtureInput = z.infer<typeof fixtureInput>;
export type UnfinishedStage = z.infer<typeof unfinishedStageSchema>;
export const stageSessionSchema = z
  .object({
    token: z.string().uuid(),
    name: z.string(),
    workingShow: z.string(),
    recoveryShow: z.string(),
    inventory: stageInventorySchema,
    plan: stagePlanSchema,
    previousScore: previousStageScoreSchema.optional(),
    unfinished: unfinishedStageSchema.optional(),
  })
  .strict();
export const stageSaveSchema = z
  .object({
    token: z.string().uuid(),
    plan: stagePlanSchema,
    write: z.boolean(),
    live: z.literal(true).optional(),
    score: lightingScoreSchema.optional(),
    unfinished: unfinishedStageSchema.optional(),
  })
  .strict()
  .refine((value) => !value.live || (!value.write && !value.score), '实时灯位只更新工作副本')
  .refine(value => !value.unfinished || (!value.live && !value.write && !value.score), '未完成的灯位只能暂存在本机');
export const stageCalibrationSchema = z.object({ token: z.string().uuid(), ids, plan: stagePlanSchema }).strict();
export type StageCalibration = z.infer<typeof stageCalibrationSchema>;
export const stageStopResultSchema = z.enum(['released', 'showChanged', 'idle']);
export const stageStopRequestSchema = z.union([
  z.string().uuid(), z.object({ stopEffect: z.string().uuid() }).strict(),
]).optional();
export type StageStopRequest = z.infer<typeof stageStopRequestSchema>;
export type StageStopResult = z.infer<typeof stageStopResultSchema>;
export const stageIdentifyReceiptSchema = z.object({ id: z.string().uuid(), checkAfterMs: z.number().int().positive() }).strict();
export type StageIdentifyReceipt = z.infer<typeof stageIdentifyReceiptSchema>;
export const stageIdentifyStateSchema = z.enum(['active', 'finished', 'released', 'showChanged', 'superseded']);
export type StageIdentifyState = z.infer<typeof stageIdentifyStateSchema>;
export const deskStageRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('connected') }).strict(),
  z.object({ kind: z.literal('matched') }).strict(),
  z.object({ kind: z.literal('files'), xml: z.array(z.string().min(1).max(32 * 1024 * 1024)).min(1).max(2) }).strict(),
]);
export type DeskStageRequest = z.infer<typeof deskStageRequestSchema>;
export const deskStageSnapshotSchema = z.object({
  show: z.string().trim().min(1).max(512), inventory: stageInventorySchema,
  model: z.object({ show: z.string().trim().min(1).max(512), fixtures: stageInventorySchema.shape.fixtures }).strict().optional(),
  station: z.object({ host: z.string().min(1), connection: z.number().int().nonnegative() }).strict().optional(),
}).strict();
export type DeskStageSnapshot = z.infer<typeof deskStageSnapshotSchema>;
export const liveRigSchema = z.object({
  token: z.string().uuid(), show: z.string().min(1), inventory: stageInventorySchema,
}).strict();
export const rigMovementSchema = z.enum(['inward', 'outward', 'sweepRight', 'sweepLeft', 'alternateRows', 'matrix', 'oddEven', 'pairedChase', 'pulse']);
export const rigOrderSchema = z.enum(['model', 'group', 'reverse', 'manual']);
export const rigPreviewSchema = z.object({
  token: z.string().uuid(),
  groups: z.array(z.object({ key: z.string().min(1), order: rigOrderSchema, columns: z.string().max(80000).optional() }).strict()).min(1).max(128),
  audience: z.enum(['bottom', 'top', 'left', 'right']),
  movement: rigMovementSchema, bpm: z.number().int().min(30).max(240),
  beats: z.union([z.literal(0.5), z.literal(1), z.literal(2)]),
  level: z.number().int().min(1).max(100), preset: id.optional(),
}).strict();
export const musicLookSchema = z.enum(['平行光幕', '扇面开合', '剪刀交叉', '菱形框架', '纵深光廊', '圆环绕行', '双轴八字', '成排光浪']);
export type MusicLook = z.infer<typeof musicLookSchema>;
export const musicBpmSchema = z.number().min(1).max(999);
export const selectedLightRequestSchema = z.object({ effect: z.string().regex(/^[A-Za-z_0-9]+$/).max(40), bpm: musicBpmSchema,
  lines: effectLinesSchema.optional(), beats: z.number().positive().max(1024).optional(),
  size: z.number().min(0).max(200).optional(), reverse: z.boolean().optional(), formation: effectFormationSchema.optional(),
  destination: z.enum(['preview', 'programmer']).optional(),
  keepDimmer: z.boolean().optional(),
  once: z.boolean().optional(),
}).strict();
export const presetMaterialRequestSchema = z.object({
  input: selectedLightRequestSchema, show: z.string().min(1), network: ma2NetworkTargetSchema, requestId: z.string().uuid(),
}).strict();
export const presetMaterialReceiptSchema = z.object({ sequence: z.number().int().min(1).max(9999), label: z.string().min(1) }).strict();
export type PresetMaterialRequest = z.infer<typeof presetMaterialRequestSchema>;
export type PresetMaterialReceipt = z.infer<typeof presetMaterialReceiptSchema>;
export const selectedLightPreviewSchema = stageIdentifyReceiptSchema.extend({ count: z.number().int().positive(), skipped: z.number().int().nonnegative(), show: z.string().min(1) });
export type SelectedLightRequest = z.infer<typeof selectedLightRequestSchema>;
export type SelectedLightPreview = z.infer<typeof selectedLightPreviewSchema>;
export const selectedCueDestinationSchema = ma2ExecutorObserveRequestSchema.pick({ page: true, slot: true });
export const selectedCueSaveSchema = selectedCueDestinationSchema.extend({ id: z.string().uuid() });
export const selectedCueReceiptSchema = selectedCueDestinationSchema.extend({ sequence: z.number().int().min(1).max(9999) });
export type SelectedCueDestination = z.infer<typeof selectedCueDestinationSchema>;
export type SelectedCueSave = z.infer<typeof selectedCueSaveSchema>;
export type SelectedCueReceipt = z.infer<typeof selectedCueReceiptSchema>;
export const musicTempoSchema = z.object({ id: z.string().uuid(), bpm: musicBpmSchema }).strict();
export const musicPreviewSchema = z.object({ token: z.string().uuid(), look: musicLookSchema, cue: z.number().int().min(1).max(100), bpm: musicBpmSchema }).strict();
export type MusicPreview = z.infer<typeof musicPreviewSchema>;
const stageCuePreview = z.object({ token: z.string().uuid(), stageCue: z.number().int().min(1).max(21), bpm: musicBpmSchema }).strict();
export const rigEffectRequestSchema = z.union([stageCuePreview, musicPreviewSchema, rigPreviewSchema]);
export type RigEffectRequest = z.infer<typeof rigEffectRequestSchema>;
export type LiveRig = z.infer<typeof liveRigSchema>;
export type RigPreview = z.infer<typeof rigPreviewSchema>;

export const stageIdentifySchema = z
  .object({
    token: z.string().uuid(),
    ids,
    level: z.number().int().min(1).max(100),
    walk: z.boolean(),
    stepMs: z.union([z.literal(500), z.literal(800), z.literal(1200)]).optional(),
    preset: id.optional(),
  })
  .strict();
export type StagePoint = z.infer<typeof stagePointSchema>;
export type StageFixture = z.infer<typeof fixture>;
export type StageCandidate = z.infer<typeof candidate>;
export type StageInventory = z.infer<typeof stageInventorySchema>;
export type StageRow = z.infer<typeof stageRowSchema>;
export type StagePlan = z.infer<typeof stagePlanSchema>;
export type StageSession = z.infer<typeof stageSessionSchema>;
export type StageSave = z.infer<typeof stageSaveSchema>;
export type StageIdentify = z.infer<typeof stageIdentifySchema>;
