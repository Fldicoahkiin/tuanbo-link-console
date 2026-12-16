import { compileDisplayMacro, compileVectorMacro } from './pixel-display-macro';
import { z } from 'zod';
import { audioEnvelopeSchema, audioWaveLineSchema } from './playback-engine';

export const pixelVideoSchema = z.object({
  name: z.string().trim().min(1).max(512), sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().int().min(1).max(512), height: z.number().int().min(1).max(512),
  frames: z.number().int().min(1).max(2592000)
}).strict();
export type PixelVideo = z.infer<typeof pixelVideoSchema>;
export const pixelVideoImportSchema = pixelVideoSchema.pick({ width: true, height: true }).extend({
  path: z.string().min(1).max(32768)
}).strict();
export const pixelVideoReadSchema = z.object({ video: pixelVideoSchema, frame: z.number().int().nonnegative() }).strict();

export const pixelCanvasRectLimit = 32768;
const canvasCoordinate = z.number().min(-pixelCanvasRectLimit).max(pixelCanvasRectLimit);
const canvasExtent = z.number().positive().max(pixelCanvasRectLimit);
export const pixelCanvasRectSchema = z.object({
  x: canvasCoordinate, y: canvasCoordinate, width: canvasExtent, height: canvasExtent
}).strict();
export type PixelCanvasRect = z.infer<typeof pixelCanvasRectSchema>;

const matrixEffects = ['spiral', 'diamonds', 'sparkle', 'rain', 'curtain', 'radar', 'stripes', 'waves2d'] as const;
export const triggeredEffects = ['triggerFlash','triggerColor','triggerDrop','triggerBlast','triggerFluid','triggerShape','triggerSplit','triggerTube','triggerWater'] as const;
const positionPoint = z.tuple([z.number().finite(), z.number().finite()]);
const positionPath = z.object({
  anchor: positionPoint,
  cycles: z.array(z.object({
    repeatFrom: z.number().int().nonnegative(), points: z.array(positionPoint).min(1).max(4096)
  }).strict().refine(cycle => cycle.repeatFrom < cycle.points.length)).min(1).max(4)
}).strict();
const triggerProgram = z.object({ lengthMs: z.number().int().min(100).max(600000),
  hits: z.array(z.object({ atMs: z.number().int().nonnegative(), pad: z.number().int().min(0).max(9) }).strict()).max(4096)
}).strict().refine(value => value.hits.every((hit,i) => hit.atMs < value.lengthMs && (!i || hit.atMs >= value.hits[i-1]!.atMs)), '触发时刻须在循环内按顺序排列');
export const audioPixelEffects = ['audioEQ','levelMeter','levelColor','levelShape','toneColor','toneSpectrum','audioTubes','toneTubes','audioDrops','audioShapes','toneShapes','toneScroll','waveGraph','waveForm','frequencyFlash','noteFlash','audioColorScroll','noteDrops'] as const;
export const pixelMusicFrameSchema = z.object({ stereo: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(), envelope: audioEnvelopeSchema.optional(), waveLine: audioWaveLineSchema.optional(), bars: z.array(z.number().int().min(0).max(255)).length(32), note: z.number().int().min(0).max(11), peak: z.number().min(0).max(1) }).strict();
export type PixelMusicFrame = z.infer<typeof pixelMusicFrameSchema>;
export const proceduralEffects = ['colorCycle', 'flames', 'clouds', 'cells', 'noise', 'water', 'metaballs', 'drops', 'starfield', 'bounce', 'bars', 'snakeFill', 'randomFill', 'tubes', 'fluid', 'explosions', 'swarm', 'simpleShape', 'shapeField', 'fillDrops', 'levelSimulator', 'splitShapes', 'rotateShape', 'graph'] as const;
export type ProceduralEffect = typeof proceduralEffects[number];
export const pixelPaletteSchema = z.array(z.object({
  color: z.string().regex(/^#[0-9a-f]{6}$/i), position: z.number().min(0).max(1), coverage: z.number().min(0).max(1).optional(), fade: z.boolean()
}).strict()).min(2).max(256).refine(stops => stops.every((stop, i) => !i || stop.position >= stops[i - 1]!.position), '色标位置必须递增');
export const pixelPaintSchema = z.object({
  effect: z.enum(['solid', 'gradient', 'chase', 'vertical', 'pulse', 'checker', 'rings', 'wave', 'plasma', 'wipe', 'diagonal', 'depthChase', 'slideX', 'splitY', 'fillUp', 'splitX', 'alternate', 'beatPulse', 'scanY', 'morse', ...triggeredEffects, ...matrixEffects, ...proceduralEffects, ...audioPixelEffects]),
  triggers: triggerProgram.optional(),
  entryHitMs: z.number().int().min(0).max(86400000).optional(),
  positionPath: positionPath.optional(),
  flashBand: z.number().int().min(0).max(31).optional(), flashNote: z.number().int().min(0).max(11).optional(),
  centerMotion: z.enum(['horizontal','vertical','clockwise','counterclockwise']).optional(),
  signal: z.object({ text: z.string().max(256).regex(/^[a-z0-9 ]*$/i), fadeIn: z.number().min(0).max(1),
    fadeOut: z.number().min(0).max(1), loop: z.boolean() }).strict().optional(),
  palette: pixelPaletteSchema.optional(),
  coverage: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(),
  figure: z.object({ shape: z.enum(['rectangle','ellipse','diamond','triangle']), cx: z.number().min(-4).max(4),
    cy: z.number().min(-4).max(4), width: z.number().min(0.001).max(8), height: z.number().min(0.001).max(8), outline: z.boolean() }).strict().optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i), secondColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  reverse: z.boolean().optional(), repeat: z.number().int().min(1).max(32).optional(),
  periodMs: z.number().int().min(100).max(600_000), paintRect: pixelCanvasRectSchema.optional()
}).strict();
export type PixelPaint = z.infer<typeof pixelPaintSchema>;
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

export const pixelCaptionSchema = z.object({
  text: z.string().min(1).max(256), color: z.string().regex(/^#[0-9a-f]{6}$/i),
  width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(512),
  alpha: z.string().max(699052).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  speed: z.number().int().min(0).max(1024), backwards: z.boolean(),
  rect: pixelCanvasRectSchema.optional(), fontFamily: z.string().trim().min(1).max(128).optional(),
  fontWeight: z.enum(['normal', 'bold']).optional(), fontStyle: z.enum(['normal', 'italic']).optional()
}).strict().refine(value => {
  const size = value.width * value.height, padding = (3 - size % 3) % 3;
  return size <= 524288 && value.alpha.length === Math.ceil(size / 3) * 4 && value.alpha.indexOf('=') === (padding ? value.alpha.length - padding : -1);
}, '文字尺寸与内容不符');
export type PixelCaption = z.infer<typeof pixelCaptionSchema>;

const pixelMediaSettings = {
  mediaMirrorX: z.boolean().optional(), mediaMirrorY: z.boolean().optional(),
  mediaRotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  mediaGray: z.boolean().optional(), mediaTint: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  mediaOpacity: z.number().min(0).max(1).optional()
};
const pixelVideoSettings = {
  videoSpeed: z.number().min(0.1).max(4).optional(),
  videoReverse: z.boolean().optional(), videoLoop: z.boolean().optional()
};
const pixelLayerContentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), caption: pixelCaptionSchema }).strict(),
  z.object({ kind: z.literal('image'), image: pixelImageSchema, ...pixelMediaSettings }).strict(),
  z.object({ kind: z.literal('video'), video: pixelVideoSchema, ...pixelMediaSettings, ...pixelVideoSettings }).strict()
]);
export type PixelLayerContent = z.infer<typeof pixelLayerContentSchema>;

export const pixelFilterSchema = z.enum(['kaleido1','kaleido3','kaleido4','kaleido6','kaleido8','kaleido12','blur','gaussian','sharpen','edges','edgeGlow','emboss','embossLight','brighten']);
export const pixelScriptSchema = z.array(z.discriminatedUnion('op', [
    z.object({ op:z.literal('vectors'), source:z.string().min(1).max(8192).refine(source => {
      try { compileVectorMacro(source); return true; } catch { return false; }
    },'不支持这个绘图宏') }).strict(),
    z.object({ op: z.literal('squareTranspose'), copies: z.array(z.enum(['diagonal','opposite','antiDiagonal','source'])).min(1).max(4) }).strict(),
    z.object({ op:z.literal('vertexReveal'), points:z.array(z.tuple([z.number().int(),z.number().int(),z.number().int()])).min(1).max(4096),
      stepMs:z.number().int().min(1).max(60000), color:z.number().int().min(0).max(0xffffff) }).strict(),
    z.object({ op: z.literal('filter'), kind: pixelFilterSchema }).strict(),
    z.object({ op: z.literal('clear'), color: z.number().int().min(0).max(0xffffff) }).strict(),
    z.object({ op: z.literal('grayscale') }).strict(),
    z.object({ op: z.literal('brightness'), color: z.number().int().min(0).max(0xffffff) }).strict(),
    z.object({ op: z.literal('dim'), gain: z.number().min(0).max(1) }).strict(),
    z.object({ op: z.literal('grayPattern'), parity: z.union([z.literal(0), z.literal(1)]) }).strict(),
    z.object({ op: z.literal('replace'), from: z.number().int().min(0).max(0xffffff), to: z.number().int().min(0).max(0xffffff) }).strict(),
    z.object({ op: z.literal('pixel'), color: z.number().int().min(0).max(0xffffff), x: z.number().int().min(0).max(511),
      y: z.number().int().min(0).max(511), z: z.number().int().min(0).max(63).optional() }).strict()
  ])).min(1).max(256).refine(ops => ops.filter(step => step.op !== 'pixel').length <= 8, '每个素材最多使用八次整屏处理');
const extendedBlends = ['burn','linearBurn','dodge','overlay','softLight','hardLight','vivid','linearLight','pin','hardMix','exclusion','divide','bitAnd','bitOr','bitXor','bitNor'] as const;
const importedBlends: ReadonlySet<string> = new Set(extendedBlends);
export const pixelEffectLayerSchema = pixelPaintSchema.extend({
  credits: z.object({ pages: z.array(z.array(z.string().max(256)).min(1).max(64)).min(1).max(64),
    glyphs:z.array(pixelCaptionSchema).min(1).max(128), loop:z.boolean() }).strict().optional(),
  displayMacro: z.object({ source: z.string().min(1).max(8192).refine(source => {
    try { compileDisplayMacro(source); return true; } catch { return false; }
  }, '文字宏包含不支持的指令'), glyphs: z.array(pixelCaptionSchema).min(1).max(96) }).strict().optional(),
  textFrames: z.array(pixelCaptionSchema).min(1).max(64).optional(), lettering: pixelCaptionSchema.optional(), postScript: pixelScriptSchema.optional(),
  blend: z.enum(['mask', 'negativeMask', 'normal', 'add', 'multiply', 'screen', 'difference', 'subtract', 'lighten', 'darken', ...extendedBlends]),
  area: z.object({
    x: z.number().min(0).max(99), y: z.number().min(0).max(99),
    width: z.number().min(1).max(100), height: z.number().min(1).max(100)
  }).strict().optional(),
  opacity: z.number().min(0).max(1),
  hidden: z.boolean().optional(),
  label: z.string().trim().min(1).max(128).optional(),
  shape: z.enum(['ellipse', 'triangle']).optional()
}).strict();
export const deskSceneSchema = pixelPaintSchema.extend({ sceneName: z.string().trim().max(100).optional(),
  layers: z.array(pixelEffectLayerSchema).optional(), script: pixelScriptSchema.optional() });
export type DeskScene = z.infer<typeof deskSceneSchema>;

export const pixelLayerSchema = pixelEffectLayerSchema.extend({
  // A deck is composited on its own before its crossfader opacity is applied.
  mixLayers: z.array(pixelEffectLayerSchema).optional(),
  timing: z.object({ startMs: z.number().int().min(0).max(86399999), durationMs: z.number().int().positive().max(86400000) }).strict().optional(),
  content: pixelLayerContentSchema.optional()
}).strict();
export type PixelLayer = z.infer<typeof pixelLayerSchema>;
export const pixelCueSchema = pixelPaintSchema.extend({
  id: z.string().min(1), name: z.string().trim().min(1),
  startMs: z.number().int().min(0).max(86_399_999),
  durationMs: z.number().int().positive().max(86_400_000),
  targetGroup: z.string().min(1).max(128).optional(),
  sound: z.object({
    band: z.enum(['level', 'bass', 'mid', 'treble']), mode: z.enum(['brightness', 'bar']),
    sensitivity: z.number().min(0.1).max(8), floor: z.number().min(0).max(1)
  }).strict().optional(),
  script: pixelScriptSchema.optional(),
  macro: z.object({
    loop: z.boolean(),
    steps: z.array(z.object({
      durationMs: z.number().int().min(1).max(86400000), color: z.string().regex(/^#[0-9a-f]{6}$/i),
      gain: z.number().min(0).max(1), fade: z.boolean()
    }).strict()).min(1).max(128)
  }).strict().optional(),
  image: pixelImageSchema.optional(),
  video: pixelVideoSchema.optional(), caption: pixelCaptionSchema.optional(), mediaRect: pixelCanvasRectSchema.optional(),
  ...pixelMediaSettings,
  ...pixelVideoSettings, brightness: z.number().min(0).max(1).optional(),
  sourceOffsetMs: z.number().int().nonnegative().optional(),
  sourceDurationMs: z.number().int().positive().optional(),
  layers: z.array(pixelLayerSchema).optional(),
  fadeInMs: z.number().int().nonnegative().max(86_400_000).optional(),
  fadeOutMs: z.number().int().nonnegative().max(86_400_000).optional()
}).strict();
export const pixelMaterialSchema = pixelCueSchema.omit({ id: true, startMs: true });
export type PixelMaterial = z.infer<typeof pixelMaterialSchema>;
export const maxPixelMaterialFileBytes = 64 * 1024 * 1024;
export const pixelMaterialFileSchema = z.object({ version: z.literal(1), material: pixelMaterialSchema }).strict();

export const pixelTrackSchema = z.object({
  useStage: z.literal(true).optional(),
  width: z.number().int().min(1).max(512), height: z.number().int().min(1).max(512), depth: z.number().int().min(1).max(64).optional(),
  points: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), z.number().int().nonnegative()])).min(1).max(262144).optional(),
  sliceOrder: z.array(z.number().int().min(1).max(64)).max(64).optional(), cues: z.array(pixelCueSchema)
}).strict().superRefine((track, ctx) => {
  const depth = track.depth ?? 1;
  if (track.width * track.height * depth > 262144) ctx.addIssue({ code: 'custom', message: '灯箱最多支持 262144 个像素' });
  if (track.sliceOrder && (track.sliceOrder.length !== depth || new Set(track.sliceOrder).size !== depth || track.sliceOrder.some(z => z > depth))) {
    ctx.addIssue({ code: 'custom', message: '接线顺序需要包含每一层，且每层只出现一次' });
  }
  if (track.points) {
    const used = new Set<number>();
    if (track.sliceOrder) ctx.addIssue({ code: 'custom', message: '逐点配灯已指定接线顺序，请清除分层接线顺序' });
    for (const [x, y, z] of track.points) {
      const id = (z * track.height + y) * track.width + x;
      if (x >= track.width || y >= track.height || z >= depth || used.has(id)) {
        ctx.addIssue({ code: 'custom', message: '像素坐标超出灯箱尺寸或重复' }); break;
      }
      used.add(id);
    }
  }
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
const groupedDeskEffects: ReadonlySet<PixelPaint['effect']> = new Set(matrixEffects);
const procedural: ReadonlySet<string> = new Set([...proceduralEffects,...audioPixelEffects,...triggeredEffects]);
export function usesPixelCoverage(cue: PixelCue): boolean {
  const covered = (paint: PixelPaint) => paint.entryHitMs !== undefined || !!paint.positionPath || !!paint.coverage || !!paint.palette?.some(stop => stop.coverage !== undefined);
  const extended = (script: PixelCue['script']) => script?.some(op => op.op === 'vertexReveal' || op.op === 'squareTranspose' || op.op === 'vectors');
  const layerUsesMask = (layer: PixelLayer) => extended(layer.postScript) || !!layer.timing || !!layer.credits || !!layer.displayMacro || layer.blend === 'mask' || layer.blend === 'negativeMask' || covered(layer);
  return !!extended(cue.script) || covered(cue) || !!cue.layers?.some(layer => layerUsesMask(layer) || layer.mixLayers?.some(layerUsesMask));
}
export function usesImportedPaint(cue: PixelCue): boolean {
  const changed = (paint: PixelPaint) => procedural.has(paint.effect) || paint.effect === 'morse' || !!paint.signal || !!paint.centerMotion || paint.flashNote !== undefined || paint.flashBand !== undefined || !!paint.triggers || !!paint.palette || !!paint.figure;
  return changed(cue) || !!cue.script?.some(op => ['grayPattern','brightness','dim','filter'].includes(op.op)) || !!cue.layers?.some(layer => changed(layer) || !!layer.lettering || !!layer.textFrames || importedBlends.has(layer.blend) || !!layer.postScript || layer.mixLayers?.some(child => changed(child) || !!child.lettering || !!child.textFrames || importedBlends.has(child.blend) || !!child.postScript));
}
export function usesDeskComposition(cue: PixelCue): boolean {
  return groupedDeskEffects.has(cue.effect) || !!cue.layers?.some(layer => layer.mixLayers !== undefined || groupedDeskEffects.has(layer.effect));
}
export function usesStageEffects(cue: PixelCue): boolean {
  const effects = ['splitX', 'alternate', 'beatPulse', 'scanY'];
  return !!cue.targetGroup || effects.includes(cue.effect) || !!cue.layers?.some(layer => effects.includes(layer.effect));
}
const originalEffects = new Set(['solid', 'gradient', 'chase', 'vertical', 'pulse', 'checker', 'rings']);
const originalBlends = new Set(['mask', 'negativeMask', 'normal', 'add', 'multiply', 'screen']);
export function usesPixelCanvasLayout(cue: PixelCue): boolean {
  const geometry = (paint: PixelPaint) => paint.paintRect || paint.effect === 'slideX' || paint.effect === 'splitY' || paint.effect === 'fillUp';
  return !!(cue.mediaRect || cue.caption?.rect || cue.caption?.fontFamily || cue.caption?.fontWeight || cue.caption?.fontStyle
    || (cue.caption?.height ?? 0) > 64 || geometry(cue) || cue.layers?.some(geometry));
}

export function usesExtendedPixelMaterial(cue: PixelCue): boolean {
  const newPaint = (paint: PixelPaint) => !originalEffects.has(paint.effect) || paint.repeat !== undefined || paint.reverse !== undefined;
  return !!cue.caption || !!cue.video || cue.mediaOpacity !== undefined || cue.mediaGray !== undefined || cue.mediaRotation !== undefined
    || cue.mediaMirrorX !== undefined || cue.mediaMirrorY !== undefined || cue.mediaTint !== undefined || cue.brightness !== undefined
    || cue.videoSpeed !== undefined || cue.videoLoop !== undefined || cue.videoReverse !== undefined || newPaint(cue)
    || !!cue.layers?.some(layer => newPaint(layer) || !!layer.area || !originalBlends.has(layer.blend));
}

export function usesPixelLayerComposition(cue: PixelCue): boolean {
  return !!cue.layers?.some(layer => layer.content || layer.hidden !== undefined || layer.shape || layer.label);
}
