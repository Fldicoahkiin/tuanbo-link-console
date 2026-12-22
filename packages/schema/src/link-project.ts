import { dmxTrackSchema, lightingDeskSchema } from './desk';
import { pixelStageSchema } from './pixel-stage';
import { usesPixelCoverage, usesImportedPaint, usesDeskComposition, usesStageEffects, pixelTrackSchema, usesExtendedPixelMaterial, usesPixelCanvasLayout, usesPixelLayerComposition } from './pixel-track';
import { z } from 'zod';
import { audioSegmentSchema, audioBeatMapSchema } from './audio-edit';
import { lightingDocumentSchema, type LightingDocument } from './lighting';
import { MA2_GZIP_PREFIX } from './ma2-song-binding';
import { songMusicSchema } from './song-music';
import { ma2ReadStateSchema } from './ma2-catalog';
import { ma2EffectLibrarySchema } from './ma2-effect-library';
import { lightingUserLibrarySchema } from './lighting-library';
import { phosphorSceneSchema, phosphorLayerSchema, phosphorColumnSchema, vjConfigurationSchema, vjDeckSchema, type VjScreen } from './vj-configuration';

export const LINK_PROJECT_SCHEMA_VERSION = 1 as const;

export const mtcFrameRateSchema = z.enum(['24', '25', '29.97df', '30']);

export const outputCanvasSchema = z.object({
  width: z.number().int().min(320).max(7680),
  height: z.number().int().min(320).max(7680)
});

export const smpteTimecodeSchema = z.object({
  hours: z.number().int().min(0).max(23),
  minutes: z.number().int().min(0).max(59),
  seconds: z.number().int().min(0).max(59),
  frames: z.number().int().min(0).max(29)
});

const actionBase = z.object({
  id: z.string().min(1),
  label: z.string().min(1)
});

const sceneItemTransformSchema = z.object({
  positionX: z.number(),
  positionY: z.number(),
  scaleX: z.number(),
  scaleY: z.number(),
  rotation: z.number(),
  cropTop: z.number().int().min(0),
  cropRight: z.number().int().min(0),
  cropBottom: z.number().int().min(0),
  cropLeft: z.number().int().min(0),
  alignment: z.number().int().min(0).max(15).optional()
});

export const linkActionSchema = z.discriminatedUnion('kind', [
  actionBase.extend({
    kind: z.literal('vj.launch'),
    assetId: z.string().min(1),
    deck: vjDeckSchema,
    loop: z.boolean(),
    take: z.boolean().optional()
  }),
  actionBase.extend({ kind: z.literal('vj.phosphorColumn'), column: phosphorColumnSchema, layer: phosphorLayerSchema.optional() }),
  actionBase.extend({ kind: z.literal('vj.group'), groupId: z.string().uuid() }),
  actionBase.extend({
    kind: z.literal('obs.setProgramScene'),
    sceneName: z.string().min(1),
    cameraLook: z.object({ updateOnly: z.boolean().optional(), sceneName: z.string().min(1), transform: z.lazy(() => clipFrameTransformSchema) }).strict().optional(),
    sceneLayers: z.array(z.string().min(1)).min(1).max(128).optional(),
    updateLayersOnly: z.literal(true).optional(),
    transition: z.object({
      disabled: z.boolean().optional(),
      name: z.string().min(1),
      durationMs: z.number().int().min(50).max(20_000)
    }).optional()
  }),
  actionBase.extend({
    kind: z.literal('obs.setSceneItemEnabled'),
    sceneName: z.string().min(1),
    sourceName: z.string().min(1),
    enabled: z.boolean()
  }),
  actionBase.extend({
    kind: z.literal('obs.setSceneItemTransform'),
    sceneName: z.string().min(1),
    sourceName: z.string().min(1),
    transform: sceneItemTransformSchema
  }),
  actionBase.extend({
    kind: z.literal('obs.setSceneItemIndex'),
    sceneName: z.string().min(1),
    sourceName: z.string().min(1),
    sceneItemIndex: z.number().int().nonnegative()
  }),
  actionBase.extend({
    kind: z.literal('obs.setSourceFilterEnabled'),
    sourceName: z.string().min(1),
    filterName: z.string().min(1),
    enabled: z.boolean()
  }),
  actionBase.extend({
    kind: z.literal('obs.setInputMute'),
    inputName: z.string().min(1),
    muted: z.boolean()
  }),
  actionBase.extend({
    kind: z.literal('obs.setInputVolume'),
    inputName: z.string().min(1),
    volumeDb: z.number().min(-100).max(26)
  }),
  actionBase.extend({
    kind: z.literal('obs.mediaAction'),
    inputName: z.string().min(1),
    action: z.enum(['restart', 'start', 'stop', 'pause', 'next', 'previous'])
  }),
  actionBase.extend({
    kind: z.literal('obs.setTransition'),
    transitionName: z.string().min(1),
    durationMs: z.number().int().min(0).max(20_000).refine((value) => value === 0 || value >= 50, {
      message: 'OBS 转场时长必须是 0 或 50–20000 ms'
    })
  }),
  actionBase.extend({
    kind: z.literal('obs.saveSourceScreenshot'),
    sourceName: z.string().min(1),
    fileName: z.string().min(1)
  }),
  actionBase.extend({
    kind: z.literal('midi.noteOn'),
    durationMs: z.number().int().min(20).max(2000).optional(),
    portProfileId: z.string().min(1),
    channel: z.number().int().min(1).max(16),
    note: z.number().int().min(0).max(127),
    velocity: z.number().int().min(1).max(127)
  }),
  actionBase.extend({
    kind: z.literal('midi.noteOff'),
    portProfileId: z.string().min(1),
    channel: z.number().int().min(1).max(16),
    note: z.number().int().min(0).max(127),
    velocity: z.number().int().min(0).max(127)
  }),
  actionBase.extend({
    kind: z.literal('midi.controlChange'),
    portProfileId: z.string().min(1),
    channel: z.number().int().min(1).max(16),
    controller: z.number().int().min(0).max(127),
    value: z.number().int().min(0).max(127)
  }),
  actionBase.extend({
    kind: z.literal('midi.programChange'),
    portProfileId: z.string().min(1),
    channel: z.number().int().min(1).max(16),
    program: z.number().int().min(0).max(127)
  }),
  actionBase.extend({
    kind: z.literal('midi.showControl'),
    portProfileId: z.string().min(1),
    deviceId: z.number().int().min(0).max(127),
    commandFormat: z.number().int().min(0).max(127),
    command: z.enum(['go', 'stop', 'resume', 'load']),
    cueNumber: z.string().min(1).optional(),
    cueList: z.string().min(1).optional(),
    cuePath: z.string().min(1).optional()
  })
]);

export const p1StartTriggerSchema = z.discriminatedUnion('kind', [
  actionBase.extend({
    kind: z.literal('p1.midiNotePulse'),
    portProfileId: z.string().min(1),
    channel: z.number().int().min(1).max(16),
    note: z.number().int().min(0).max(127),
    velocity: z.number().int().min(1).max(127),
    durationMs: z.number().int().min(20).max(2_000)
  }),
  actionBase.extend({
    kind: z.literal('midi.controlChange'),
    portProfileId: z.string().min(1),
    channel: z.number().int().min(1).max(16),
    controller: z.number().int().min(0).max(127),
    value: z.number().int().min(0).max(127)
  }),
  actionBase.extend({
    kind: z.literal('midi.programChange'),
    portProfileId: z.string().min(1),
    channel: z.number().int().min(1).max(16),
    program: z.number().int().min(0).max(127)
  }),
  actionBase.extend({
    kind: z.literal('midi.showControl'),
    portProfileId: z.string().min(1),
    deviceId: z.number().int().min(0).max(127),
    commandFormat: z.number().int().min(0).max(127),
    command: z.enum(['go', 'load']),
    cueNumber: z.string().min(1).optional(),
    cueList: z.string().min(1).optional(),
    cuePath: z.string().min(1).optional()
  })
]);

export const linkCueSchema = z.object({
  effects: z.array(z.lazy(() => pictureEffectSchema)).optional(),
  id: z.string().min(1),
  name: z.string().min(1),
  timecode: smpteTimecodeSchema,
  durationMs: z.number().int().positive().max(86_400_000).optional(),
  enabled: z.boolean().default(true),
  notes: z.string().default(''),
  actions: z.array(linkActionSchema).default([]),
  layerId: z.string().min(1).optional()
});

export const referenceAudioSourceSchema = z.object({
  sourceMediaAssetId: z.string().min(1).optional(),
  assetId: z.string().min(1),
  relativePath: z.string().min(1).refine(isSafeProjectPath, '参考音频必须使用工程内相对路径'),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  durationMs: z.number().int().positive()
});

export const audioTrackSchema = z.object({
  muted: z.boolean().optional(), solo: z.boolean().optional(),
  id: z.string().min(1), title: z.string().min(1), source: referenceAudioSourceSchema,
  segments: z.array(audioSegmentSchema).min(1).max(10_000)
}).strict().superRefine((track, ctx) => {
  const sorted = [...track.segments].sort((a, b) => a.startMs - b.startMs);
  if (new Set(sorted.map(segment => segment.id)).size !== sorted.length) ctx.addIssue({ code: 'custom', message: '音频片段 ID 不能重复' });
  for (const [index, segment] of sorted.entries()) {
    if (segment.sourceOffsetMs + segment.durationMs > track.source.durationMs) ctx.addIssue({ code: 'custom', message: '音频片段超出源文件范围' });
    if (index && segment.startMs < sorted[index - 1]!.startMs + sorted[index - 1]!.durationMs) ctx.addIssue({ code: 'custom', message: '同一音轨的片段不能重叠，请使用不同音轨' });
  }
});
export type AudioTrack = z.infer<typeof audioTrackSchema>;
export const audioTracksSchema = z.array(audioTrackSchema).min(1).max(64).superRefine((tracks, ctx) => {
  if (new Set(tracks.map(track => track.id)).size !== tracks.length) ctx.addIssue({ code: 'custom', message: '音轨 ID 不能重复' });
});

export const referenceAudioSchema = referenceAudioSourceSchema.extend({
  // Keep multitrack metadata inside the strict timeline object: old versions
  // reject the project instead of silently discarding independently edited tracks.
  // `durationMs`: the song's length when it ends in silence after its last segment (0.5.9 E13, schema 3). Without it
  // the song ends where its last segment ends, as before.
  timeline: z.object({
    source: referenceAudioSourceSchema, segments: z.array(audioSegmentSchema).min(1).max(10_000), tracks: audioTracksSchema.optional(),
    durationMs: z.number().int().positive().max(86_400_000).optional()
  }).strict().optional(),
  /** Read-only format: beats saved before 0.5.9. Opening moves them to `rundownItem.music` (core song-music-migration);
   * a schema 3 file may not hold them. Kept here so they are not stripped before that move. */
  beats: audioBeatMapSchema.optional()
}).superRefine((audio, ctx) => {
  const segments = audio.timeline?.segments;
  if (audio.timeline?.tracks?.some(track => track.segments.some(segment => segment.startMs + segment.durationMs > audio.durationMs))) ctx.addIssue({ code: 'custom', message: '音轨超出混合音频时长' });
  if (segments && audio.timeline) {
    const sorted = [...segments].sort((a, b) => a.startMs - b.startMs);
    for (const [index, segment] of sorted.entries()) {
      if (segment.sourceOffsetMs + segment.durationMs > audio.timeline.source.durationMs || segment.startMs + segment.durationMs > audio.durationMs) ctx.addIssue({ code: 'custom', message: '音频片段超出素材或时间线范围' });
      if (index && segment.startMs < sorted[index - 1]!.startMs + sorted[index - 1]!.durationMs) ctx.addIssue({ code: 'custom', message: '歌曲音频片段不能重叠' });
    }
    if (new Set(segments.map((segment) => segment.id)).size !== segments.length) ctx.addIssue({ code: 'custom', message: '音频片段 ID 不能重复' });
  }
  const songMs = audio.timeline?.durationMs;
  if (songMs !== undefined && audio.timeline) {
    const lastEndMs = Math.max(...(audio.timeline.tracks?.flatMap((track) => track.segments) ?? audio.timeline.segments).map((segment) => segment.startMs + segment.durationMs));
    if (songMs < lastEndMs) ctx.addIssue({ code: 'custom', message: '歌曲总长比最后一段音频还短', path: ['timeline', 'durationMs'] });
    if (songMs !== audio.durationMs) ctx.addIssue({ code: 'custom', message: '歌曲总长和渲染出的音频长度不一致', path: ['timeline', 'durationMs'] });
  }
  if (audio.beats && (audio.beats.sourceSha256 !== audio.sha256 || audio.beats.pointsMs.some((time) => time >= audio.durationMs))) ctx.addIssue({ code: 'custom', message: '节拍标记与当前音频不匹配' });
});

export const p1PlayEndActionSchema = z.enum(['playNext', 'loop', 'stop']);

export const p1PlaylistBindingSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sourceIndex: z.number().int().min(0)
});

export const p1MediaBindingSchema = z.object({
  importedFullSource: z.boolean().optional(),
  sourceTrim: z.object({ startMs: z.number().nonnegative(), endMs: z.number().positive(), applied: z.boolean() }).optional(),
  sourceKey: z.string().regex(/^[a-f0-9]{64}$/),
  playlistId: z.string().min(1),
  sourceFileName: z.string().min(1),
  playEndAction: p1PlayEndActionSchema,
  volume: z.number().int().min(0).max(100),
  muted: z.boolean(),
  shortcut: z.string(),
  midiStartTime: z.string().regex(/^\d+(?::\d{1,2}){0,3}(?:\.\d+)?$/, 'P1 MTC 起始时间格式无效')
});

export const p1ImportIssueSchema = z.object({ sourceKey: z.string().min(1), previousSourceKey: z.string().optional(), title: z.string(), playlistName: z.string(), playlistId: z.string().optional(), reason: z.string() });
export type P1ImportIssue = z.infer<typeof p1ImportIssueSchema>;
export const p1ProjectSyncSchema = z.object({
  skippedItems: z.array(p1ImportIssueSchema).optional(),
  format: z.literal('hirender-p1-audio-project'),
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  importedAt: z.string().datetime({ offset: true }),
  playlists: z.array(p1PlaylistBindingSchema).min(1)
});

export const linkMediaKindSchema = z.enum(['audio', 'video', 'image']);

export const linkMediaFolderSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  parentId: z.string().min(1).nullable().default(null)
});

export const linkMediaAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: linkMediaKindSchema,
  folderId: z.string().min(1).nullable().default(null),
  relativePath: z.string().min(1).refine(isSafeProjectPath, '媒体素材必须使用工程内相对路径'),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  byteLength: z.number().int().positive(),
  durationMs: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional()
}).superRefine((asset, ctx) => {
  if ((asset.kind === 'audio' || asset.kind === 'video') && asset.durationMs === undefined) {
    ctx.addIssue({ code: 'custom', message: '音频和视频素材必须包含时长', path: ['durationMs'] });
  }
  if ((asset.kind === 'video' || asset.kind === 'image') && (asset.width === undefined || asset.height === undefined)) {
    ctx.addIssue({ code: 'custom', message: '视频和图片素材必须包含尺寸', path: ['width'] });
  }
});

export const DEFAULT_REFERENCE_CANVAS_TRANSFORM = {
  x: 0.5,
  y: 0.5,
  scale: 1,
  scaleX: 1,
  scaleY: 1,
  rotation: 0
} as const;

const cropShare = z.number().finite().min(0).lt(1);
/** How much of the source is cut off on each side, as a share of the source's own width or height (0.5.9 E17). The
 * two opposite sides together leave some picture. */
export const referenceCanvasCropSchema = z.object({ top: cropShare, right: cropShare, bottom: cropShare, left: cropShare }).strict()
  .refine(crop => crop.left + crop.right < 1 && crop.top + crop.bottom < 1, { message: '裁剪掉的部分不能比整个画面还多' });

const adjustment = z.number().finite().min(-100).max(100);
const pictureAdjustmentSchema = z.object({
  temperature: adjustment, tint: adjustment, saturation: adjustment,
  hue: z.number().finite().min(-180).max(180), brightness: adjustment, contrast: adjustment, gamma: adjustment,
  strength: z.number().finite().min(0).max(100)
}).strict();

export const referenceCanvasTransformSchema = z.object({
  x: z.number().finite().min(-1).max(2),
  y: z.number().finite().min(-1).max(2),
  scale: z.number().finite().min(0.05).max(8),
  scaleX: z.number().finite().min(0.05).max(8).default(1),
  scaleY: z.number().finite().min(0.05).max(8).default(1),
  rotation: z.number().finite().min(-180).max(180),
  /** Mirrored left to right, top to bottom (0.5.9 E17). Absent: not mirrored. */
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
  /** Absent: not cropped. */
  crop: referenceCanvasCropSchema.optional(),
  /** 0 (not seen) to 1. Absent: fully opaque. */
  opacity: z.number().finite().min(0).max(1).optional(),
  adjustment: pictureAdjustmentSchema.optional()
});

/** Whether a clip's look carries any part only releases after 0.5.8 keep (0.5.9 E17): mirror, crop or opacity. */
export function canvasTransformHasLookParts(transform: Pick<z.infer<typeof referenceCanvasTransformSchema>, 'flipX' | 'flipY' | 'crop' | 'opacity' | 'adjustment'>): boolean {
  return transform.flipX !== undefined || transform.flipY !== undefined || transform.crop !== undefined || transform.opacity !== undefined || transform.adjustment !== undefined;
}

export const visualLayerSchema = z.object({
  muted: z.boolean().optional(), solo: z.boolean().optional(),
  id: z.string().min(1),
  name: z.string().trim().min(1),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false)
});

// Names used by the effect picker, the evaluator and the document format.
export const frameRatios = {
  frame1x1: '1:1', frame4x5: '4:5', frame3x4: '3:4', frame2x3: '2:3', frame9x16: '9:16', frame9x21: '9:21',
  frame4x3: '4:3', frame3x2: '3:2', frame16x9: '16:9', frame2x1: '2:1', frame21x9: '21:9', frame235: '2.35:1'
} as const;
export type FrameRatio = keyof typeof frameRatios;
export const frameRatioKinds = Object.keys(frameRatios) as FrameRatio[];
export function isFrameRatio(kind: string): kind is FrameRatio { return Object.hasOwn(frameRatios, kind); }
const percent = z.number().int().min(0).max(100);
const exposureRate = z.number().int().min(1).max(60);
const particleSpeed = z.number().int().min(25).max(200);
const frameDimensions = z.object({
  width: z.number().int().min(1).max(16384), height: z.number().int().min(1).max(16384)
}).strict();
const framingFields = { dimensions: frameDimensions.optional(), manualCrop: referenceCanvasCropSchema.optional() };
export const cardEffectKinds = ['floatingCards', 'flipCards', 'beatCards', 'risingCards'] as const;
export type CardEffect = typeof cardEffectKinds[number];
const cardEffectSet = new Set<string>(cardEffectKinds);
export function isCardEffect(kind: string): kind is CardEffect { return cardEffectSet.has(kind); }

// Stable order. OBS receives these indices as shader modes.
export const choreographyKinds = [
  'ghostStep', 'posePrint', 'soulSplit', 'outlineGlow', 'wristTrail', 'keepColor', 'silhouette', 'dissolveEdge',
  'sparkJets', 'goldCurtain', 'smokeJets', 'flameJets', 'laserFan', 'paperBurst', 'groundCloud', 'crowdFlash',
  'rackFocus', 'lensPulse', 'bloomLights', 'diamondStars', 'anamorphic', 'zoomBlur', 'backGlow', 'speedPush',
  'shockRing', 'shatter', 'freezeTime', 'colorFringe', 'infinityZoom',
  'kaleido', 'speedInk', 'ripple', 'digitalDust', 'beatSlices', ...cardEffectKinds
] as const;
export const choreographyRecipes = ['queenEntrance', 'drumDrop', 'fairyDance', 'machineWake'] as const;
export const choreographyEffects = [...choreographyKinds, ...choreographyRecipes] as const;
export type ChoreographyKind = typeof choreographyKinds[number];
export type ChoreographyEffect = typeof choreographyEffects[number];
const choreographySet = new Set<string>(choreographyEffects);
export function isChoreography(kind: string): kind is ChoreographyEffect { return choreographySet.has(kind); }
export const choreographyPoint = z.object({
  x: percent, y: percent, power: percent, size: z.number().int().min(5).max(200),
  speed: particleSpeed, angle: z.number().int().min(-180).max(180),
  hue: z.number().int().min(0).max(360), protect: percent, count: z.number().int().min(1).max(6)
}).strict();
export type ChoreographyPoint = z.infer<typeof choreographyPoint>;
const cardPosition = z.object({ x: percent, y: percent }).strict();
const cardOffset = z.number().int().min(-1000).max(1000).optional();
export const choreographyLayer = choreographyPoint.extend({
  corners: z.array(cardPosition).length(4).optional(),
  kind: z.enum(choreographyKinds), start: percent, end: percent,
  keys: z.array(choreographyPoint.extend({ at: percent })).max(32)
    .refine(keys => keys.every((k,i) => !i || keys[i-1]!.at < k.at), '关键帧位置必须递增')
}).strict().refine(layer => layer.start < layer.end, '结束位置要在开始位置之后');
export type ChoreographyLayer = z.infer<typeof choreographyLayer>;
export const choreographyFrame = choreographyPoint.extend({
  cornerX0: cardOffset, cornerY0: cardOffset, cornerX1: cardOffset, cornerY1: cardOffset,
  cornerX2: cardOffset, cornerY2: cardOffset, cornerX3: cardOffset, cornerY3: cardOffset,
  mode: z.number().int().min(0).max(choreographyKinds.length - 1),
  phase: z.number().int().min(0).max(10000), elapsed: z.number().int().nonnegative(),
  token: z.number().int().nonnegative()
}).strict();
export type ChoreographyFrame = z.infer<typeof choreographyFrame>;

export const pictureTuningSchema = z.object({
  layers: z.array(choreographyLayer).min(1).max(4).optional(),
  rhythm: z.array(z.object({ at: z.number().min(0).max(1), progress: z.number().min(0).max(1) }).strict()).min(2).max(18)
    .refine(steps => steps[0]?.at === 0 && steps[0]?.progress === 0 && steps.at(-1)?.at === 1 && steps.at(-1)?.progress === 1 &&
      steps.every((s,i) => !i || (steps[i-1]!.at < s.at && steps[i-1]!.progress < s.progress))).optional(),
  strength: percent.optional(),
  particleSpeed: particleSpeed.optional(),
  curve: z.enum(['normal', 'easeIn', 'easeOut', 'smooth']).optional(),
  ...framingFields,
  framing: z.enum(['hold', 'narrow', 'open', 'both']).optional(),
  focus: percent.optional(),
  zoom: z.number().int().min(100).max(200).optional(),
  exposures: exposureRate.optional()
}).strict();
export type PictureTuning = z.infer<typeof pictureTuningSchema>;

export const splitEffectKinds = ['tripleRows', 'tripleColumns', 'doubleRows', 'doubleColumns', 'quad', 'nine'] as const;
export const shutterEffectKinds = ['slowShutter', 'stepShutter', 'rearSync', 'lightPaint'] as const;
export function isShutterEffect(kind: string): kind is typeof shutterEffectKinds[number] {
  return shutterEffectKinds.some(value => value === kind);
}
export const detailEffectKinds = ['softBlur', 'defocus', 'streakX', 'streakY', 'pixelate', 'mosaic', 'echo', 'trail', ...shutterEffectKinds] as const;
export const textureEffectKinds = ['spotlight', 'grain', 'scanlines', 'amberLeak', 'rimLight', 'blueStreak', 'sunShaft', 'mist'] as const;
export const particleEffectKinds = [
  'snow', 'windSnow', 'blizzard', 'goldFlakes', 'petals', 'confetti',
  'rain', 'embers', 'fireflies', 'starDust', 'bubbles', 'fallLeaves'
] as const;
export function isParticleEffect(kind: string): kind is typeof particleEffectKinds[number] {
  return particleEffectKinds.some(value => value === kind);
}
const stageGrades = ['indigo', 'mint', 'midnight'] as const;
export const gradeEffectKinds = ['mono', 'noir', 'sepia', 'ice', 'rose', 'sunset', 'faded', ...stageGrades] as const;
const stageMotions = [
  'punchHold', 'pullReveal', 'whipPan', 'glide', 'stageBreath', 'silentFilm', 'crt', 'cinema',
  'triplePunch', 'monoBeat', 'cameraFlash', 'elasticBeat', 'sideBeat',
  'splitBurst', 'triplePulse', 'gridCascade', 'splitSwing',
  'fadeIn', 'fadeOut', 'slideIn', 'slideOut', 'spinOut', 'popIn', 'shrinkOut', 'tvOff',
  'handheld', 'crane', 'pan', 'dutchPush'
] as const;
export const stageEffectKinds = [...shutterEffectKinds, ...frameRatioKinds, ...particleEffectKinds, ...textureEffectKinds, ...stageGrades, ...stageMotions] as const;
export const addedMotionKinds = ['irisClose', 'curtainOpen', 'curtainClose', 'boxOpen', 'boxClose',
  'toMono', 'toColor', 'warmFlash', 'coldFlash', 'push', 'pull', 'orbit', 'stomp', 'tilt', 'snap', ...stageMotions] as const;
const addedTransitions = ['cutFade', 'cutMono', 'cutWarm', 'cutCold', 'cutNeon', 'cutPunch', 'cutWhip', 'cutLift',
  'cutRoll', 'cutBounce', 'cutTall', 'cutFoldX', 'cutFoldY', 'cutBox', 'cutTV', 'cutSplit'] as const;
const extendedLooks = new Set<string>([...frameRatioKinds, ...splitEffectKinds, ...detailEffectKinds, ...textureEffectKinds, ...gradeEffectKinds, ...addedMotionKinds, ...addedTransitions]);

// Only the evaluated frame carries a layout. Project clips store the timed effect, never a baked split.
export const clipFrameTransformSchema = referenceCanvasTransformSchema.extend({
  frameCrop: z.object({ ...framingFields, kind: z.enum(frameRatioKinds), amount: z.number().min(0).max(1), focus: percent }).strict().optional(),
  splitFocus: percent.optional(),
  textureStrength: percent.optional(),
  choreography: z.array(choreographyFrame).optional(),
  particles: z.enum(particleEffectKinds).optional(),
  particleStrength: percent.optional(),
  particleSpeed: particleSpeed.optional(),
  exposures: exposureRate.optional(),
  detail: z.enum(detailEffectKinds).optional(), split: z.enum(splitEffectKinds).optional(), texture: z.enum(textureEffectKinds).optional()
});
export type ClipFrameTransform = z.infer<typeof clipFrameTransformSchema>;

export const clipTransitionKinds = ['cutZoom', 'cutPull', 'cutWhite', 'cutBlack', 'cutGlitch', 'cutShake',
  'cutLeft', 'cutRight', 'cutUp', 'cutDown', 'cutCurtain', 'cutShutter', 'cutSpin', 'cutStretch', ...addedTransitions] as const;
export type ClipTransition = typeof clipTransitionKinds[number];
export function isClipTransition(kind: string): kind is ClipTransition {
  return clipTransitionKinds.some(value => value === kind);
}

const pictureEffectSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['close', 'inset', 'mirror', 'flip', 'wide', 'haze', 'turn', 'reset',
    'impact', 'shake', 'heartbeat', 'glitch', 'breathe', 'sway', 'spin', 'bounce',
    'flash', 'blackout', 'neon', 'iris', ...addedMotionKinds, ...frameRatioKinds, ...gradeEffectKinds, ...detailEffectKinds, ...textureEffectKinds, ...particleEffectKinds, ...choreographyEffects, ...splitEffectKinds, ...clipTransitionKinds]),
  tuning: pictureTuningSchema.optional(),
  motionSource: z.object({ offsetMs: z.number().int().nonnegative(), durationMs: z.number().int().positive() }).optional(),
  offsetMs: z.number().int().nonnegative(),
  durationMs: z.number().int().positive(),
  disabled: z.boolean().optional(),
  trackHidden: z.boolean().optional()
});

export const referenceMediaClipSchema = z.object({
  effects: z.array(pictureEffectSchema).optional(),
  id: z.string().min(1),
  assetId: z.string().min(1),
  startTimecode: smpteTimecodeSchema,
  sourceOffsetMs: z.number().int().nonnegative().optional(),
  durationMs: z.number().int().positive(),
  label: z.string().min(1),
  layerId: z.string().min(1).optional(),
  embeddedAudioEnabled: z.boolean().optional(),
  canvasTransform: referenceCanvasTransformSchema.default(DEFAULT_REFERENCE_CANVAS_TRANSFORM),
  /** Who decides how the clip looks in OBS (0.5.9 E16). 'project': `canvasTransform`, set on the clip's own scene
   * item when the material is prepared (core `media-obs-transform.ts`). Absent: OBS keeps the look its scene item has,
   * as every release before 0.5.9 did, and `canvasTransform` is only the editor's preview. Set by an edit in the
   * editor, never by opening a file (schema 3). */
  obsTransform: z.literal('project').optional()
});

const trackKeys = z.array(z.string().min(1)).refine(keys => new Set(keys).size === keys.length, '轨道编号重复');
const editorTracksSchema = z.object({
  order: trackKeys, locked: trackKeys,
  groups: z.array(z.object({ id: z.string().min(1), blocks: trackKeys }).strict())
}).strict().refine(value => {
  const ids = value.groups.map(group => group.id);
  const blocks = value.groups.flatMap(group => group.blocks);
  return new Set(ids).size === ids.length && new Set(blocks).size === blocks.length;
}, '同一特效或转场不能同时属于两条轨道');

export const rundownItemSchema = z.object({
  pixelTrack: pixelTrackSchema.optional(),
  editorTracks: editorTracksSchema.optional(),
  p1UnavailableSourceKey: z.string().optional(),
  lighting: lightingDocumentSchema.optional(),
  /** The song's beats and sections, the only copy (schema 3). Read through core `songBeats(item)`. */
  music: songMusicSchema.optional(),
  deskTrack: dmxTrackSchema.optional(),
  playback: z.object({
    volume: z.number().min(0).max(100),
    // Absent: the song follows the player's own end action.
    endAction: z.enum(['next', 'loop', 'stop', 'pause']).optional(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative(),
    mtcOffsetMs: z.number().int().min(0).max(86_399_000),
    shortcut: z.string().max(80)
  }).optional(),
  playlistId: z.string().min(1).nullable().optional(),
  id: z.string().min(1),
  title: z.string().min(1),
  enabled: z.boolean().default(true),
  notes: z.string().default(''),
  p1Media: p1MediaBindingSchema.optional(),
  p1StartTrigger: p1StartTriggerSchema.optional(),
  referenceAudio: referenceAudioSchema.optional(),
  visualLayers: z.array(visualLayerSchema).default([]),
  referenceMediaClips: z.array(referenceMediaClipSchema).default([]),
  cues: z.array(linkCueSchema).default([])
});

/** What the content editor changes in a song: its tracks, clips and cues. A song's content command parses only this. */
export const rundownItemContentSchema = rundownItemSchema.pick({ editorTracks: true, visualLayers: true, referenceMediaClips: true, cues: true });

export const linkProjectSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7), z.literal(8), z.literal(9), z.literal(10), z.literal(11), z.literal(12), z.literal(13), z.literal(14), z.literal(15), z.literal(16), z.literal(17), z.literal(18), z.literal(19), z.literal(20), z.literal(21), z.literal(22), z.literal(23), z.literal(24), z.literal(25), z.literal(26)], { error: issue => newerProjectMessage(issue.input) }),
  projectId: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  timebase: z.object({
    frameRate: mtcFrameRateSchema,
    mode: z.literal('per-item-reset')
  }),
  outputCanvas: outputCanvasSchema.default({ width: 1080, height: 1920 }),
  playbackSource: z.enum(['p1', 'internal']).optional(),
  /** Only scenes play. 'managed' marks a file from before the scene-only workflow and opens as scenes. */
  obsOutputMode: z.enum(['managed', 'scenes']).optional(),
  internalVideoAudio: z.boolean().optional(),
  playlists: z.array(z.object({ id: z.string().min(1), name: z.string().trim().min(1) })).optional(),
  allProgramsIndex: z.number().int().nonnegative().optional(),
  p1Sync: p1ProjectSyncSchema.optional(),
  ma2ReadState: ma2ReadStateSchema.optional(),
  pixelStage: pixelStageSchema.optional(),
  desk: lightingDeskSchema.optional(),
  vj: vjConfigurationSchema.optional(),
  phosphorScene: phosphorSceneSchema.optional(),
  ma2MaterialLibrary: z.object({ version: z.union([z.literal(1), z.literal(2)]), source: z.string().min(1), library: ma2EffectLibrarySchema.optional(), userLibrary: lightingUserLibrarySchema.optional() }).strict().superRefine((value, context) => {
    if (value.version === 1 && (!value.library || value.userLibrary)) context.addIssue({ code: 'custom', message: '旧素材目录必须包含控台数据且不能包含新版分类' });
    if (value.version === 2 && !value.userLibrary) context.addIssue({ code: 'custom', message: '新版素材目录缺少分类库' });
  }).optional(),
  p1AutoFollow: z.object({
    enabled: z.boolean(),
    ranges: z.array(z.object({
      itemId: z.string().min(1),
      startSeconds: z.number().int().min(60).max(53_999),
      durationMs: z.number().int().positive()
    })).min(1)
  }).optional(),
  mediaFolders: z.array(linkMediaFolderSchema).default([]),
  mediaAssets: z.array(linkMediaAssetSchema).default([]),
  rundown: z.array(rundownItemSchema).default([])
}).superRefine(validateProjectInvariants);

export type MtcFrameRate = z.infer<typeof mtcFrameRateSchema>;
export type OutputCanvas = z.infer<typeof outputCanvasSchema>;
export type SmpteTimecode = z.infer<typeof smpteTimecodeSchema>;
export type LinkAction = z.infer<typeof linkActionSchema>;
export type SceneItemTransform = z.infer<typeof sceneItemTransformSchema>;
export type P1StartTrigger = z.infer<typeof p1StartTriggerSchema>;
export type LinkCue = z.infer<typeof linkCueSchema>;
export type VisualLayer = z.infer<typeof visualLayerSchema>;
export type ReferenceAudio = z.infer<typeof referenceAudioSchema>;
export type ReferenceAudioSource = z.infer<typeof referenceAudioSourceSchema>;
export type P1PlayEndAction = z.infer<typeof p1PlayEndActionSchema>;
export type P1PlaylistBinding = z.infer<typeof p1PlaylistBindingSchema>;
export type P1MediaBinding = z.infer<typeof p1MediaBindingSchema>;
export type P1ProjectSync = z.infer<typeof p1ProjectSyncSchema>;
export type LinkMediaKind = z.infer<typeof linkMediaKindSchema>;
export type LinkMediaFolder = z.infer<typeof linkMediaFolderSchema>;
export type LinkMediaAsset = z.infer<typeof linkMediaAssetSchema>;
export type ReferenceMediaClip = z.infer<typeof referenceMediaClipSchema>;
export type ReferenceCanvasTransform = z.infer<typeof referenceCanvasTransformSchema>;
export type ReferenceCanvasCrop = z.infer<typeof referenceCanvasCropSchema>;
export type RundownItem = z.infer<typeof rundownItemSchema>;
export type RundownItemContent = z.infer<typeof rundownItemContentSchema>;
export type LinkProject = z.infer<typeof linkProjectSchema>;

export function parseLinkProject(value: unknown): LinkProject {
  if (value !== null && typeof value === 'object' && 'schemaVersion' in value) assertReadableProjectVersion(value.schemaVersion);
  if (value && typeof value === 'object' && 'schemaVersion' in value && value.schemaVersion === 20 &&
      ('desk' in value || ('rundown' in value && Array.isArray(value.rundown) && value.rundown.some((item: unknown) =>
        item && typeof item === 'object' && 'deskTrack' in item)))) return linkProjectSchema.parse({ ...value, schemaVersion: 23 });
  return linkProjectSchema.parse(value);
}

/** Domain-only validation for immutable updates to already parsed projects.
 * Callers must parse each changed item/field with its schema first. External
 * input and saved files must still go through parseLinkProject. */
const projectRelationsSchema = z.custom<LinkProject>().superRefine(validateProjectInvariants);
export function validateLinkProjectRelations(project: LinkProject): void {
  projectRelationsSchema.parse(project);
}

/** The checks validateLinkProjectRelations makes on one song, for a project where only this song changed: its
 * playlist and playback range, its shortcut against the other songs, its P1 binding, its ids against every other id in
 * the project, and its tracks, clips and cues against the project's media assets and frame rate. The same code as the
 * whole-project check, which runs it for each song. Callers parse the song's changed fields with their schema first. */
const itemRelationsSchema = z.custom<{ project: LinkProject; item: RundownItem }>().superRefine(({ project, item }, ctx) => {
  const itemIndex = project.rundown.indexOf(item);
  if (itemIndex < 0) {
    ctx.addIssue({ code: 'custom', message: `节目不在工程里：${item.id}` });
    return;
  }
  const relations = projectItemRelations(project);
  validateItemSettings(relations.playlistIds, item, itemIndex,
    (shortcut) => project.rundown.some((other) => other !== item && other.playback?.shortcut.toLowerCase() === shortcut), ctx);
  const own = new Set<string>();
  const others = project.rundown.filter((other) => other !== item).map(itemIds);
  const claim: IdClaim = (id, path) => {
    if (own.has(id) || relations.ids.has(id) || others.some((ids) => ids.has(id))) {
      ctx.addIssue({ code: 'custom', message: `ID 重复：${id}`, path });
      return;
    }
    own.add(id);
  };
  validateItemContent(project.timebase.frameRate, relations.assetById, relations.p1PlaylistIds, item, itemIndex, claim, ctx);
});
export function validateItemRelations(project: LinkProject, item: RundownItem): void {
  itemRelationsSchema.parse({ project, item });
}

export function serializeLinkProject(project: LinkProject): string {
  return `${JSON.stringify(parseLinkProject(project), null, 2)}\n`;
}

export function createEmptyLinkProject(name: string, now = new Date()): LinkProject {
  const timestamp = now.toISOString();
  return parseLinkProject({
    schemaVersion: LINK_PROJECT_SCHEMA_VERSION,
    projectId: crypto.randomUUID(),
    name,
    createdAt: timestamp,
    updatedAt: timestamp,
    timebase: { frameRate: '30', mode: 'per-item-reset' },
    outputCanvas: { width: 1080, height: 1920 },
    mediaFolders: [],
    mediaAssets: [],
    rundown: []
  });
}

function isSafeProjectPath(value: string): boolean {
  if (/^[a-zA-Z]:[\\/]/.test(value) || /^[\\/]/.test(value)) return false;
  return !value.split(/[\\/]/).some((segment) => segment === '..');
}

export type LinkProjectSchemaVersion = z.infer<typeof linkProjectSchema>['schemaVersion'];
/** The newest file version this release opens and saves. A newer file is refused: unknown fields are stripped on parse,
 * so opening it would drop them on the next save without a word. 3 since the shared song beats (0.5.9 E9). */
export const latestSchemaVersion: LinkProjectSchemaVersion = 26;
function newerProjectMessage(version: unknown): string | undefined {
  if (typeof version === 'number' && version > latestSchemaVersion) return '这个工程是用更新版本的联动台保存的。请用创建它的版本打开，原工程仍在。要另存当前工程，请选择其他文件名。';
  return undefined;
}

export function assertReadableProjectVersion(version: unknown): void {
  const message = newerProjectMessage(version);
  if (message) throw new Error(message);
}
/** The newest file version 0.5.8 and earlier open. Overwriting such a file with a newer version is asked first and
 * keeps the file as it was beside it (main process link-project-service), because going back to 0.5.8 is the rollback. */
export const legacyReadableSchemaVersion: LinkProjectSchemaVersion = 2;

function* documentSequenceSnapshots(lighting: LightingDocument | undefined): Generator<string> {
  if (lighting?.consoleSong) yield lighting.consoleSong.baselineXml;
  for (const binding of lighting?.ma2Bindings ?? []) if (binding.emptyCueSequence) yield binding.emptyCueSequence.baselineXml;
}

/** Includes saved switch-back bindings and previews, which also survive a move to another computer. */
export function* packedProjectSequences(project: Pick<LinkProject, 'rundown' | 'ma2ReadState'>): Generator<string> {
  function* all(): Generator<string> {
    for (const item of project.rundown) yield* documentSequenceSnapshots(item.lighting);
    for (const entry of project.ma2ReadState?.detachedBindings ?? []) {
      if (entry.binding.emptyCueSequence) yield entry.binding.emptyCueSequence.baselineXml;
    }
    for (const entry of project.ma2ReadState?.catalog.entries ?? []) yield* documentSequenceSnapshots(entry.preview?.document);
  }
  for (const snapshot of all()) if (snapshot.startsWith(MA2_GZIP_PREFIX)) yield snapshot;
}

/** What in a project only releases after 0.5.8 keep: a song's shared beats (`rundownItem.music`, 0.5.9 E9), a song
 * that lasts past its music (`referenceAudio.timeline.durationMs`, 0.5.9 E13), a clip whose look the project sends to
 * OBS (`referenceMediaClip.obsTransform`, 0.5.9 E16) or that is mirrored, cropped or not fully opaque (0.5.9 E17). */
export type SchemaVersion3Reason = 'beats' | 'blank' | 'look';
export const schemaVersion3ReasonSchema = z.enum(['beats', 'blank', 'look']);

/** Why this project needs schema 3, in a fixed order; empty when it does not. Read by `requiredSchemaVersion` and by
 * the question before a save, so both name the same things. */
export function schemaVersion3Reasons(project: Pick<LinkProject, 'rundown'>): SchemaVersion3Reason[] {
  const reasons: SchemaVersion3Reason[] = [];
  if (project.rundown.some((item) => item.music !== undefined)) reasons.push('beats');
  if (project.rundown.some((item) => item.referenceAudio?.timeline?.durationMs !== undefined)) reasons.push('blank');
  if (project.rundown.some((item) => item.referenceMediaClips.some((clip) => clip.obsTransform !== undefined || canvasTransformHasLookParts(clip.canvasTransform)))) reasons.push('look');
  return reasons;
}

/** The lowest file version that keeps everything in this project, and the only place that decides it.
 * 3: anything in `schemaVersion3Reasons`, which only releases after 0.5.8 understand.
 * 2: lighting, a console read state or a console material library, which releases before lighting would drop.
 * 1: everything else. Pure, so a save can compare it with the version the file has now. */
function pictureSchemaVersion(project: Pick<LinkProject, 'ma2ReadState' | 'ma2MaterialLibrary' | 'rundown'>): LinkProjectSchemaVersion | undefined {
  if (project.rundown.some(item => item.cues.some(cue => cue.effects?.length) ||
    item.referenceMediaClips.some(clip => clip.effects?.some(effect => isParticleEffect(effect.kind) || effect.tuning?.particleSpeed !== undefined ||
      effect.tuning?.dimensions || effect.tuning?.manualCrop)))) return 22;
  if (project.rundown.some(item => item.referenceMediaClips.some(clip =>
    clip.effects?.some(effect => effect.tuning !== undefined || extendedLooks.has(effect.kind))))) return 21;
  if (project.rundown.some(item => item.editorTracks || item.visualLayers.some(layer => layer.muted || layer.solo) ||
    item.referenceAudio?.timeline?.tracks?.some(track => track.muted || track.solo) ||
    item.referenceMediaClips.some(clip => clip.effects?.length || clip.canvasTransform.adjustment !== undefined) ||
    item.cues.some(cue => cue.actions.some(action => action.kind === 'obs.setProgramScene' && action.transition?.disabled)))) return 20;
  return undefined;
}

export function requiredSchemaVersion(project: Pick<LinkProject, 'ma2ReadState' | 'ma2MaterialLibrary' | 'rundown' | 'vj' | 'pixelStage' | 'desk' | 'phosphorScene'>): LinkProjectSchemaVersion {
  let choreography = false;
  for (const item of project.rundown) {
    for (const clips of [item.cues, item.referenceMediaClips]) {
      for (const clip of clips) {
        for (const effect of clip.effects ?? []) {
          if (isCardEffect(effect.kind) || effect.tuning?.layers?.some(layer => isCardEffect(layer.kind))) return 26;
          if (isChoreography(effect.kind) || effect.tuning?.layers || effect.tuning?.rhythm) choreography = true;
        }
      }
    }
  }
  if (choreography) return 25;
  if (project.phosphorScene || project.rundown.some(item => item.cues.some(cue => cue.durationMs !== undefined &&
    cue.actions.length > 0 && cue.actions.every(action => action.kind.startsWith('vj.'))))) return 24;
  const effects = pictureSchemaVersion(project);
  if (project.desk || project.rundown.some(item => item.deskTrack)) return 23;
  if (effects && (project.vj || project.pixelStage || project.rundown.some(item => item.pixelTrack || item.cues.some(cue => cue.actions.some(action => action.kind.startsWith("vj.")))))) return 23;
  if (effects) return effects;
  if (project.rundown.some(item => item.pixelTrack?.cues.some(usesPixelCoverage))) return 19;
  if (project.rundown.some(item => item.cues.some(cue => cue.actions.some(action => action.kind === 'vj.phosphorColumn' && action.layer !== undefined)))) return 18;
  if (project.rundown.some(item => item.pixelTrack?.cues.some(usesImportedPaint))) return 17;
  if (project.rundown.some(item => item.pixelTrack?.cues.some(usesDeskComposition))) return 16;
  if (project.rundown.some(item => item.cues.some(cue => cue.actions.some(action => action.kind === 'vj.phosphorColumn')))) return 15;
  if (project.vj && [project.vj.mix, ...project.vj.groups.flatMap(group => group.mix ? [group.mix] : [])]
    .some(mix => mix.layered || mix.A.placement || mix.B.placement || mix.extra?.some(layer => layer.settings.placement))) return 14;
  if (project.vj?.groups.some(group => group.column !== undefined)) return 13;
  if (project.pixelStage || project.rundown.some(item => item.pixelTrack?.useStage || item.pixelTrack?.cues.some(usesStageEffects))) return 12;
  if (project.vj?.screens.some(screen => screen.regions.some(region => region.source !== undefined || region.look !== undefined))
    || project.vj?.groups.some(group => group.screens !== undefined)) return 11;
  if (project.vj) return 10;
  if (project.rundown.some(item => item.pixelTrack?.cues.some(usesPixelLayerComposition))) return 9;
  if (project.rundown.some(item => item.pixelTrack?.cues.some(usesPixelCanvasLayout))) return 8;
  if (project.rundown.some(({ pixelTrack: track }) => track && (track.depth !== undefined || track.sliceOrder || track.points || track.cues.some(cue =>
    cue.sound || cue.macro || cue.script || cue.effect === 'depthChase' || cue.layers?.some(layer => layer.effect === 'depthChase'))))) return 7;
  if (project.rundown.some(item => item.pixelTrack?.cues.some(usesExtendedPixelMaterial))) return 6;
  if (project.rundown.some(item => item.pixelTrack !== undefined)) return 5;
  if (!packedProjectSequences(project).next().done) return 4;
  if (schemaVersion3Reasons(project).length) return 3;
  if (project.ma2ReadState || project.ma2MaterialLibrary || project.rundown.some((item) => item.lighting !== undefined)) return 2;
  return 1;
}

function validateProjectInvariants(project: z.infer<typeof linkProjectSchema>, ctx: z.RefinementCtx): void {
  const newer = newerProjectMessage(project.schemaVersion);
  if (newer) ctx.addIssue({ code: 'custom', message: newer, path: ['schemaVersion'] });
  const slots = new Set(project.desk?.scenes.map(scene => scene.slot));
  for (const item of project.rundown) if (item.deskTrack?.cues.some(cue => !slots.has(cue.slot))) ctx.addIssue({ code: 'custom', message: item.title + ' 引用了不存在的软件控台场景' });
  if (!project.pixelStage && project.rundown.some(item => item.pixelTrack?.useStage)) ctx.addIssue({ code: 'custom', message: '节目使用的灯箱舞台不存在' });
  const groups = new Set(project.pixelStage?.groups.map(group => group.id));
  for (const item of project.rundown) {
    if (item.pixelTrack?.cues.some(cue => cue.targetGroup && (!item.pixelTrack?.useStage || !groups.has(cue.targetGroup)))) {
      ctx.addIssue({ code: 'custom', message: '「' + item.title + '」有灯效正在使用这个灯组，请先更换作用灯组' });
    }
  }
  const required = requiredSchemaVersion(project);
  if (project.schemaVersion < required) {
    ctx.addIssue({ code: 'custom', message: required === 2 ? '含灯光编排的工程必须使用 schema 2，防止旧版本丢失数据' : `工程用到了新版本的内容，必须使用 schema ${required}，防止旧版本丢失数据`, path: ['schemaVersion'] });
  }
  // Beats live in one place from schema 3 on: the older beat fields are only read from older files, and moved on open.
  if (project.schemaVersion >= 3) for (const [index, item] of project.rundown.entries()) {
    if (item.referenceAudio?.beats || item.lighting?.musicAnalysis) ctx.addIssue({ code: 'custom', message: '这首歌的节拍存了两份（新旧格式各一份），工程没有打开，免得用错。请导出诊断包发给售后', path: ['rundown', index] });
  }
  const relations = projectItemRelations(project, ctx);
  validateVjRelations(project, relations.assetById, ctx);
  const shortcuts = new Set<string>();
  for (const [index, item] of project.rundown.entries()) {
    validateItemSettings(relations.playlistIds, item, index, shortcut => shortcuts.has(shortcut), ctx);
    if (item.playback?.shortcut) shortcuts.add(item.playback.shortcut.toLowerCase());
  }
  const ids = relations.ids;
  const claim: IdClaim = (id, path) => addUniqueId(ids, id, path, ctx);
  for (const [itemIndex, item] of project.rundown.entries()) {
    validateItemContent(project.timebase.frameRate, relations.assetById, relations.p1PlaylistIds, item, itemIndex, claim, ctx);
  }
}

function validateVjRelations(project: LinkProject, assets: MediaAssetsById, ctx: z.RefinementCtx): void {
  const config = project.vj;
  const deckIds = new Set(['A', 'B', ...(config?.mix.extra ?? []).map(layer => layer.deck)]);
  const groupIds = new Set(config?.groups.map(group => group.id));
  const signal = (message: string): void => ctx.addIssue({ code: 'custom', message, path: ['vj'] });
  for (const clip of config?.clips ?? []) {
    if (assets.get(clip.assetId)?.kind !== 'video') signal('设置了 VJ 跟拍的视频素材已移除');
  }
  for (const group of config?.groups ?? []) for (const slot of group.slots) {
    const asset = assets.get(slot.assetId);
    const contained = slot.deck === 'A' || slot.deck === 'B' || !group.mix || group.mix.extra?.some(layer => layer.deck === slot.deck);
    if (!asset || asset.kind === 'audio' || !deckIds.has(slot.deck) || !contained) signal(`VJ 换场「${group.name}」的素材或图层已移除`);
  }
  for (const screen of config?.screens ?? []) validateVjScreenSources(screen, deckIds, assets, signal);
  for (const group of config?.groups ?? []) {
    const groupDecks = new Set(['A', 'B', ...((group.mix ?? config?.mix)?.extra ?? []).map(layer => layer.deck)]);
    for (const screen of group.screens ?? []) validateVjScreenSources(screen, groupDecks, assets, signal);
  }
  for (const item of project.rundown) for (const cue of item.cues) for (const action of cue.actions) {
    if (action.kind === 'vj.group' && !groupIds.has(action.groupId)) signal(`VJ 换场「${action.label}」仍在节目时间线使用`);
    if (action.kind === 'vj.launch' && !deckIds.has(action.deck)) signal(`VJ 图层 ${action.deck} 仍在节目时间线使用`);
  }
}

function validateVjScreenSources(screen: VjScreen, decks: ReadonlySet<string>, assets: MediaAssetsById, signal: (message: string) => void): void {
  for (const { name, source } of screen.regions) {
    if (source?.kind === 'asset') {
      const asset = assets.get(source.assetId);
      if (!asset || asset.kind === 'audio') signal(`大屏区域「${name}」的素材已移除`);
    }
    if (source?.kind === 'layer' && !decks.has(source.deck)) signal(`大屏区域「${name}」仍在使用图层 ${source.deck}`);
  }
}

type IdClaim = (id: string, path: PropertyKey[]) => void;
type MediaAssetsById = Map<string, z.infer<typeof linkMediaAssetSchema>>;
type ProjectItemRelations = {
  playlistIds: Set<string>;
  /** The ids of the P1 playlists, media folders and media assets. */
  ids: Set<string>;
  assetById: MediaAssetsById;
  p1PlaylistIds: Set<string> | null;
};

/** What songs refer to outside themselves. With `ctx` this also reports the project's own problems (playlists, P1
 * sources, folders, assets); without it, for checking one song of a project that passed, it only collects. */
function projectItemRelations(project: z.infer<typeof linkProjectSchema>, ctx?: z.RefinementCtx): ProjectItemRelations {
  const report = (message: string, path: PropertyKey[]): void => { ctx?.addIssue({ code: 'custom', message, path }); };
  const playlistIds = new Set<string>();
  if (project.playlists === undefined) for (const list of project.p1Sync?.playlists ?? []) playlistIds.add(`p1:${list.id}`);
  for (const [index, list] of (project.playlists ?? []).entries()) {
    if (playlistIds.has(list.id) || ['all', 'unassigned'].includes(list.id)) report('播放列表标识重复或保留', ['playlists', index, 'id']);
    playlistIds.add(list.id);
  }
  const ids = new Set<string>();
  const claim = (id: string, path: PropertyKey[]): void => {
    if (ids.has(id)) report(`ID 重复：${id}`, path);
    else ids.add(id);
  };
  const folderIds = new Set<string>();
  const assetById: MediaAssetsById = new Map();

  if (project.p1Sync) {
    const sourceIndexes = new Set<number>();
    for (const [playlistIndex, playlist] of project.p1Sync.playlists.entries()) {
      claim(`p1-playlist:${playlist.id}`, ['p1Sync', 'playlists', playlistIndex, 'id']);
      if (sourceIndexes.has(playlist.sourceIndex)) report(`P1 播放列表来源位置重复：${playlist.sourceIndex}`, ['p1Sync', 'playlists', playlistIndex, 'sourceIndex']);
      sourceIndexes.add(playlist.sourceIndex);
    }
  }

  for (const [folderIndex, folder] of project.mediaFolders.entries()) {
    claim(folder.id, ['mediaFolders', folderIndex, 'id']);
    folderIds.add(folder.id);
  }
  if (ctx) validateMediaFolders(project.mediaFolders, folderIds, ctx);

  for (const [assetIndex, asset] of project.mediaAssets.entries()) {
    claim(asset.id, ['mediaAssets', assetIndex, 'id']);
    assetById.set(asset.id, asset);
    if (asset.folderId !== null && !folderIds.has(asset.folderId)) report(`媒体素材引用不存在的文件夹：${asset.folderId}`, ['mediaAssets', assetIndex, 'folderId']);
  }
  return { playlistIds, ids, assetById, p1PlaylistIds: project.p1Sync ? new Set(project.p1Sync.playlists.map((playlist) => playlist.id)) : null };
}

/** A song's playlist and playback range. `shortcutTaken(lowercase)`: whether a song it is compared with has that shortcut. */
function validateItemSettings(playlistIds: Set<string>, item: RundownItem, index: number,
  shortcutTaken: (shortcut: string) => boolean, ctx: z.RefinementCtx): void {
  if (item.playlistId && !playlistIds.has(item.playlistId)) ctx.addIssue({ code: 'custom', message: '节目引用不存在的播放列表', path: ['rundown', index, 'playlistId'] });
  if (item.playback) {
    const end = item.playback.endMs || item.referenceAudio?.durationMs;
    if (end !== undefined && (item.playback.startMs >= end || (item.referenceAudio && end > item.referenceAudio.durationMs))) {
      ctx.addIssue({ code: 'custom', message: '歌曲裁剪范围无效', path: ['rundown', index, 'playback'] });
    }
    if (item.referenceAudio && item.playback.mtcOffsetMs + item.referenceAudio.durationMs >= 86_400_000) {
      ctx.addIssue({ code: 'custom', message: '歌曲时间码超出 24 小时', path: ['rundown', index, 'playback', 'mtcOffsetMs'] });
    }
    if (item.playback.shortcut && shortcutTaken(item.playback.shortcut.toLowerCase())) {
      ctx.addIssue({ code: 'custom', message: '歌曲快捷键重复', path: ['rundown', index, 'playback', 'shortcut'] });
    }
  }
}

/** Every id in a song that must be unique in the project, named in this one place: the whole-project check, the
 * one-song check and the per-song cache below all go through it, so they cannot come to disagree about which ids count. */
function claimItemIds(item: RundownItem, itemIndex: number, claim: IdClaim): void {
  claim(item.id, ['rundown', itemIndex, 'id']);
  if (item.p1Media) claim(`p1:${item.p1Media.sourceKey}`, ['rundown', itemIndex, 'p1Media', 'sourceKey']);
  for (const [layerIndex, layer] of item.visualLayers.entries()) claim(layer.id, ['rundown', itemIndex, 'visualLayers', layerIndex, 'id']);
  for (const [clipIndex, clip] of item.referenceMediaClips.entries()) claim(clip.id, ['rundown', itemIndex, 'referenceMediaClips', clipIndex, 'id']);
  for (const [cueIndex, cue] of item.cues.entries()) {
    claim(cue.id, ['rundown', itemIndex, 'cues', cueIndex, 'id']);
    for (const [actionIndex, action] of cue.actions.entries()) claim(action.id, ['rundown', itemIndex, 'cues', cueIndex, 'actions', actionIndex, 'id']);
  }
}

/** A song's ids (claimItemIds). Songs are never changed in place (every change is a LinkCommand), so a song object's
 * ids are worked out once. */
const itemIdCache = new WeakMap<RundownItem, ReadonlySet<string>>();
function itemIds(item: RundownItem): ReadonlySet<string> {
  const cached = itemIdCache.get(item);
  if (cached) return cached;
  const ids = new Set<string>();
  claimItemIds(item, 0, (id) => { ids.add(id); });
  itemIdCache.set(item, ids);
  return ids;
}

/** A song's ids and P1 binding, and its tracks, clips and cues against the project's media assets and frame rate. */
function validateItemContent(frameRate: MtcFrameRate, assetById: MediaAssetsById, p1PlaylistIds: Set<string> | null,
  item: RundownItem, itemIndex: number, claim: IdClaim, ctx: z.RefinementCtx): void {
  claimItemIds(item, itemIndex, claim);
  if (item.p1Media) {
    if (!p1PlaylistIds) {
      ctx.addIssue({
        code: 'custom',
        message: '节目包含 P1 媒体绑定，但工程缺少 P1 同步来源',
        path: ['rundown', itemIndex, 'p1Media']
      });
    } else if (!p1PlaylistIds.has(item.p1Media.playlistId)) {
      ctx.addIssue({
        code: 'custom',
        message: `P1 媒体绑定引用不存在的播放列表：${item.p1Media.playlistId}`,
        path: ['rundown', itemIndex, 'p1Media', 'playlistId']
      });
    }
  }
  const visualLayerIds = new Set(item.visualLayers.map((layer) => layer.id));
  const visualIntervalsByLayer = new Map<string, TimelineValidationInterval[]>();
  const obsIntervalsBySource = new Map<string, TimelineValidationInterval[]>();
  for (const [clipIndex, clip] of item.referenceMediaClips.entries()) {
    if (clip.effects?.length && (new Set(clip.effects.map(effect => effect.id)).size !== clip.effects.length ||
        clip.effects.filter(effect => isClipTransition(effect.kind)).length > 1 ||
        clip.effects.some(effect => (isClipTransition(effect.kind) && (effect.offsetMs !== 0 || effect.durationMs > 20000)) ||
          effect.offsetMs + effect.durationMs > clip.durationMs ||
          (effect.motionSource && effect.motionSource.offsetMs + effect.durationMs > effect.motionSource.durationMs)))) {
      ctx.addIssue({ code: 'custom', message: '特效重复或超出所属片段', path: ['rundown', itemIndex, 'referenceMediaClips', clipIndex, 'effects'] });
    }
    if (!assetById.has(clip.assetId)) {
      ctx.addIssue({
        code: 'custom',
        message: `参考素材片段引用不存在的素材：${clip.assetId}`,
        path: ['rundown', itemIndex, 'referenceMediaClips', clipIndex, 'assetId']
      });
    }
    if (clip.layerId && !visualLayerIds.has(clip.layerId)) {
      ctx.addIssue({ code: 'custom', message: `参考素材片段引用不存在的图层：${clip.layerId}`, path: ['rundown', itemIndex, 'referenceMediaClips', clipIndex, 'layerId'] });
    }
    const asset = assetById.get(clip.assetId);
    if (asset && asset.kind !== 'audio' && visualLayerIds.size > 0 && !clip.layerId) {
      ctx.addIssue({ code: 'custom', message: `视觉素材片段“${clip.label}”还没分配视觉图层`, path: ['rundown', itemIndex, 'referenceMediaClips', clipIndex, 'layerId'] });
    }
    if (asset?.durationMs !== undefined && (clip.sourceOffsetMs ?? 0) + clip.durationMs > asset.durationMs) {
      ctx.addIssue({
        code: 'custom',
        message: `素材片段“${clip.label}”超出原素材可用时长`,
        path: ['rundown', itemIndex, 'referenceMediaClips', clipIndex, 'durationMs']
      });
    }
    validateFrameNumber(clip.startTimecode.frames, frameRate, [
      'rundown', itemIndex, 'referenceMediaClips', clipIndex, 'startTimecode', 'frames'
    ], ctx);
    validateDropFrameBoundary(clip.startTimecode, frameRate, [
      'rundown', itemIndex, 'referenceMediaClips', clipIndex, 'startTimecode', 'frames'
    ], ctx);
    if (clip.layerId && asset && asset.kind !== 'audio') {
      addTimelineValidationInterval(visualIntervalsByLayer, clip.layerId, {
        label: clip.label,
        path: ['rundown', itemIndex, 'referenceMediaClips', clipIndex, 'durationMs'],
        startFrame: validationTimecodeToFrameNumber(clip.startTimecode, frameRate),
        endFrame: validationTimecodeToFrameNumber(clip.startTimecode, frameRate)
          + validationDurationFrames(clip.durationMs, frameRate)
      });
    }
  }
  for (const [cueIndex, cue] of item.cues.entries()) {
    if (cue.layerId && !visualLayerIds.has(cue.layerId)) {
      ctx.addIssue({ code: 'custom', message: `Cue 引用不存在的图层：${cue.layerId}`, path: ['rundown', itemIndex, 'cues', cueIndex, 'layerId'] });
    }
    validateFrameNumber(cue.timecode.frames, frameRate, [
      'rundown', itemIndex, 'cues', cueIndex, 'timecode', 'frames'
    ], ctx);
    validateDropFrameBoundary(cue.timecode, frameRate, [
      'rundown', itemIndex, 'cues', cueIndex, 'timecode', 'frames'
    ], ctx);
    if (cue.effects?.length) {
      const duration = cue.durationMs;
      if (!duration || !cue.actions.some(action => action.kind === 'obs.setProgramScene') ||
        new Set(cue.effects.map(effect => effect.id)).size !== cue.effects.length ||
        cue.effects.some(effect => isClipTransition(effect.kind) || effect.offsetMs + effect.durationMs > duration ||
          (effect.motionSource && effect.motionSource.offsetMs + effect.durationMs > effect.motionSource.durationMs))) {
        ctx.addIssue({ code: 'custom', message: '机位特效重复、超出片段或缺少机位', path: ['rundown', itemIndex, 'cues', cueIndex, 'effects'] });
      }
    }
    const visualShowActions = cue.actions.filter((action) => action.kind === 'obs.setSceneItemEnabled' && action.enabled);
    const visualShow = visualShowActions.length > 0;
    if (visualShow && visualLayerIds.size > 0 && !cue.layerId) {
      ctx.addIssue({ code: 'custom', message: `OBS 显示 Cue“${cue.name}”还没分配视觉图层`, path: ['rundown', itemIndex, 'cues', cueIndex, 'layerId'] });
    }
    if (visualShowActions.length > 1) {
      ctx.addIssue({
        code: 'custom',
        message: `OBS 显示 Cue“${cue.name}”只能包含一个启用的显示来源动作`,
        path: ['rundown', itemIndex, 'cues', cueIndex, 'actions']
      });
    }
    if (visualShow && cue.durationMs === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: `OBS 显示 Cue“${cue.name}”缺少 durationMs，无法确定结束隐藏时间`,
        path: ['rundown', itemIndex, 'cues', cueIndex, 'durationMs']
      });
    }
    if (visualShow && cue.layerId && cue.durationMs !== undefined && cue.enabled) {
      const startFrame = validationTimecodeToFrameNumber(cue.timecode, frameRate);
      const interval = {
        label: cue.name,
        path: ['rundown', itemIndex, 'cues', cueIndex, 'durationMs'],
        startFrame,
        endFrame: startFrame + validationDurationFrames(cue.durationMs, frameRate)
      };
      addTimelineValidationInterval(visualIntervalsByLayer, cue.layerId, interval);
      const visualShowAction = visualShowActions[0];
      if (visualShowAction?.kind === 'obs.setSceneItemEnabled') {
        addTimelineValidationInterval(obsIntervalsBySource, visualShowAction.sourceName, interval);
      }
    }
  }
  validateTimelineIntervals(visualIntervalsByLayer, ctx);
  validateObsSourceIntervals(obsIntervalsBySource, ctx);
}

type TimelineValidationInterval = {
  label: string;
  path: PropertyKey[];
  startFrame: number;
  endFrame: number;
};

function addTimelineValidationInterval(
  intervalsByLayer: Map<string, TimelineValidationInterval[]>,
  layerId: string,
  interval: TimelineValidationInterval
): void {
  const intervals = intervalsByLayer.get(layerId) ?? [];
  intervals.push(interval);
  intervalsByLayer.set(layerId, intervals);
}

function validateTimelineIntervals(
  intervalsByLayer: Map<string, TimelineValidationInterval[]>,
  ctx: z.RefinementCtx
): void {
  for (const intervals of intervalsByLayer.values()) {
    const ordered = [...intervals].sort((left, right) => left.startFrame - right.startFrame || left.endFrame - right.endFrame);
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      if (previous && current && current.startFrame < previous.endFrame) {
        ctx.addIssue({
          code: 'custom',
          message: `同一视觉图层的时间片段不能重叠：“${previous.label}”与“${current.label}”`,
          path: current.path
        });
      }
    }
  }
}

function validateObsSourceIntervals(
  intervalsBySource: Map<string, TimelineValidationInterval[]>,
  ctx: z.RefinementCtx
): void {
  for (const [sourceName, intervals] of intervalsBySource) {
    const ordered = [...intervals].sort((left, right) => left.startFrame - right.startFrame || left.endFrame - right.endFrame);
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      if (previous && current && current.startFrame < previous.endFrame) {
        ctx.addIssue({
          code: 'custom',
          message: `同一 OBS 来源不能在多个时间片段同时显示：${sourceName}（“${previous.label}”与“${current.label}”）`,
          path: current.path
        });
      }
    }
  }
}

function validationDurationFrames(durationMs: number, frameRate: z.infer<typeof mtcFrameRateSchema>): number {
  const playbackFps = frameRate === '29.97df' ? 30_000 / 1_001 : Number(frameRate);
  return Math.max(1, Math.round(durationMs / 1_000 * playbackFps));
}

function validationTimecodeToFrameNumber(
  timecode: z.infer<typeof smpteTimecodeSchema>,
  frameRate: z.infer<typeof mtcFrameRateSchema>
): number {
  const nominalFps = frameRate === '24' ? 24 : frameRate === '25' ? 25 : 30;
  const nominalFrames = (((timecode.hours * 60 + timecode.minutes) * 60 + timecode.seconds) * nominalFps) + timecode.frames;
  if (frameRate !== '29.97df') return nominalFrames;
  const totalMinutes = timecode.hours * 60 + timecode.minutes;
  return nominalFrames - 2 * (totalMinutes - Math.floor(totalMinutes / 10));
}

function validateMediaFolders(
  folders: z.infer<typeof linkMediaFolderSchema>[],
  folderIds: Set<string>,
  ctx: z.RefinementCtx
): void {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  for (const [folderIndex, folder] of folders.entries()) {
    if (folder.parentId !== null && !folderIds.has(folder.parentId)) {
      ctx.addIssue({
        code: 'custom',
        message: `资源文件夹引用不存在的父文件夹：${folder.parentId}`,
        path: ['mediaFolders', folderIndex, 'parentId']
      });
      continue;
    }
    const visited = new Set<string>([folder.id]);
    let parentId = folder.parentId;
    while (parentId !== null) {
      if (visited.has(parentId)) {
        ctx.addIssue({
          code: 'custom',
          message: `资源文件夹层级存在循环：${folder.name}`,
          path: ['mediaFolders', folderIndex, 'parentId']
        });
        break;
      }
      visited.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
  }
}

function validateDropFrameBoundary(
  timecode: { minutes: number; seconds: number; frames: number },
  frameRate: z.infer<typeof mtcFrameRateSchema>,
  path: PropertyKey[],
  ctx: z.RefinementCtx
): void {
  if (frameRate === '29.97df' && timecode.seconds === 0 && timecode.minutes % 10 !== 0 && timecode.frames < 2) {
    ctx.addIssue({
      code: 'custom',
      message: '29.97 drop-frame 在非整十分钟的整分钟处必须从 02 帧开始',
      path
    });
  }
}

function validateFrameNumber(
  frames: number,
  frameRate: z.infer<typeof mtcFrameRateSchema>,
  path: PropertyKey[],
  ctx: z.RefinementCtx
): void {
  const maxFrame = frameRate === '24' ? 23 : frameRate === '25' ? 24 : 29;
  if (frames > maxFrame) {
    ctx.addIssue({ code: 'custom', message: `帧号超出 ${frameRate} fps 范围`, path });
  }
}

function addUniqueId(ids: Set<string>, id: string, path: PropertyKey[], ctx: z.RefinementCtx): void {
  if (ids.has(id)) {
    ctx.addIssue({ code: 'custom', message: `ID 重复：${id}`, path });
    return;
  }
  ids.add(id);
}
