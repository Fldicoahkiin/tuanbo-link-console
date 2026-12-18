import { frameRatios, type FrameRatio, canvasTransformHasLookParts, isShutterEffect, type shutterEffectKinds, DEFAULT_REFERENCE_CANVAS_TRANSFORM, type ClipFrameTransform, type ReferenceCanvasCrop, type ReferenceCanvasTransform, type ReferenceMediaClip } from '@tb/schema';

/*
 * How a clip looks in OBS, and the only place that works it out (0.5.9 E16). The material's own scene item gets it
 * when the material is prepared (main process obs-media-scenes.ts), and the editor's stage draws its preview from the
 * same numbers (ReferenceStage.tsx), so what the editor shows is what goes on air.
 *
 * - `canvasTransform`: the centre of the picture as a share of the canvas (x, y), its size against the source's own
 *   pixels (scale times scaleX or scaleY: 1 is the source's size) and its rotation in degrees.
 * - OBS: the scene item's centre (alignment 0) at x times the canvas width, y times its height, scaled by
 *   scale times scaleX and scaleY, rotated, with no bounding box (a box would rescale it to the box). The same mapping
 *   the old managed output sent before 8c409fe1, plus the bounding box set off: material scene items are created
 *   fitted to the canvas with one.
 * - A clip leaves OBS's look alone until it is edited in the editor (`obsTransform`, problem 1 decided A on
 *   2026-11-11): older projects never sent their transform, so sending it now would change the picture on air.
 * - Mirror, crop and opacity (0.5.9 E17): a mirror is the sign of the scene item's scale (OBS flips about the centre,
 *   alignment 0); a crop is the scene item's crop in the source's own pixels, worked out from the source's size, and the
 *   centre stays the centre of what is left (as OBS places a cropped item); opacity is the setting of one filter of
 *   ours on the decoder's own input (main process obs-media-scenes.ts), absent when the picture is fully opaque. OBS
 *   scales and mirrors first, then rotates, so the stage does the same.
 */

export type ObsCanvasSize = { width: number; height: number };

/** The scene item transform OBS gets for a clip whose look the project decides. The crop only when the clip has one:
 * otherwise the scene item keeps the crop the material has in OBS. */
export type ObsMaterialSceneItemTransform = {
  positionX: number; positionY: number; scaleX: number; scaleY: number; rotation: number;
  alignment: 0; boundsType: 'OBS_BOUNDS_NONE';
  cropTop?: number; cropRight?: number; cropBottom?: number; cropLeft?: number;
};

/** The material decoder's own OBS color correction filter. */
export const OBS_PICTURE_FILTER_KIND = 'color_filter_v2';
export type PictureAdjustment = NonNullable<ReferenceCanvasTransform['adjustment']>;
export const NEUTRAL_ADJUSTMENT: PictureAdjustment = {
  temperature: 0, tint: 0, saturation: 0, hue: 0, brightness: 0, contrast: 0, gamma: 0, strength: 100
};
export type ObsMaterialFilterSettings = {
  opacity: number; brightness?: number; contrast?: number; saturation?: number;
  hue_shift?: number; gamma?: number; color_multiply?: number;
};

/** OBS color_filter_v2 uses 0x00BBGGRR. White is neutral. Keep unity gain on the strongest channel. */
function colorCorrection(value: PictureAdjustment): Omit<ObsMaterialFilterSettings, 'opacity'> {
  const weight = value.strength / 100;
  const warmth = value.temperature * weight / 100, tint = value.tint * weight / 100;
  const channel = (balance: number) => Math.round(255 * Math.max(0, 1 + Math.min(0, balance) * 0.32));
  const red = channel(Math.min(warmth, 0) + Math.min(tint, 0));
  const green = channel(-tint), blue = channel(Math.min(-warmth, 0) + Math.min(tint, 0));
  return {
    color_multiply: red + green * 256 + blue * 65536,
    saturation: value.saturation * weight / 100, hue_shift: value.hue * weight,
    brightness: value.brightness * weight / 100, contrast: value.contrast * weight / 100, gamma: value.gamma * weight / 100
  };
}

const layouts = {
  tripleRows: [1, 3], tripleColumns: [3, 1], doubleRows: [1, 2], doubleColumns: [2, 1], quad: [2, 2], nine: [3, 3]
} as const satisfies Record<NonNullable<ClipFrameTransform['split']>, [number, number]>;

// One source, one tile. The repeat filter restores the original dimensions before scene crop and rotation.
function splitFrame(layout: NonNullable<ClipFrameTransform['split']>, source?: ObsCanvasSize, focus = 50) {
  if (!source || !(source.width > 0 && source.height > 0)) throw new Error('缺少素材尺寸，无法分屏，请重新导入图片或视频');
  const [columns, rows] = layouts[layout];
  const { width, height } = source;
  const cx = Math.max(1, Math.round(width / columns)), cy = Math.max(1, Math.round(height / rows));
  const grid = rows === columns;
  const left = grid ? 0 : Math.floor((width - cx) * focus / 100), top = grid ? 0 : Math.floor((height - cy) * focus / 100);
  return {
    grid, tileWidth: cx / width, tileHeight: cy / height, x: left / width, y: top / height,
    tile: grid ? { resolution: cx + 'x' + cy, sampling: 'bicubic' } : { relative: false, left, top, cx, cy },
    repeat: { limit_cx: true, limit_cy: true, cx: width, cy: height, speed_x: 0, speed_y: 0, loop: true }
  };
}
export type PictureSplit = ReturnType<typeof splitFrame>;

// One exposure per output step. The OBS filter gathers video frames, independently of song tempo.
const shutters = {
  slowShutter: { exposures_per_second: 8, rear_sync: false, light_paint: false },
  stepShutter: { exposures_per_second: 4, rear_sync: false, light_paint: false },
  rearSync: { exposures_per_second: 6, rear_sync: true, light_paint: false },
  lightPaint: { exposures_per_second: 5, rear_sync: false, light_paint: true }
} satisfies Record<typeof shutterEffectKinds[number], { exposures_per_second: number; rear_sync: boolean; light_paint: boolean }>;

export function shutterExposureRate(kind: typeof shutterEffectKinds[number]): number {
  return shutters[kind].exposures_per_second;
}

// A two-pass scale keeps the scene item dimensions, position and crop intact. Choose the
// short-edge sample count so portrait footage and landscape footage get the same block size.
function pictureDetail(kind: NonNullable<ClipFrameTransform['detail']>, source?: ObsCanvasSize, exposures?: number) {
  if (isShutterEffect(kind)) return { kind, shutter: { ...shutters[kind], exposures_per_second: exposures ?? shutterExposureRate(kind) } } as const;
  if (kind === 'echo' || kind === 'trail') return { kind, trails: { long_trail: kind === 'trail' } } as const;
  if (!source || !(source.width > 0 && source.height > 0)) throw new Error('缺少素材尺寸，请重新导入图片或视频');
  const { width, height } = source;
  const pixel = kind === 'pixelate' || kind === 'mosaic';
  const samples = { softBlur: 86, defocus: 30, streakX: 24, streakY: 24, pixelate: 56, mosaic: 20 }[kind];
  const step = Math.max(1, Math.min(width, height) / samples);
  const x = kind === 'streakY' ? width : Math.max(1, Math.round(width / step));
  const y = kind === 'streakX' ? height : Math.max(1, Math.round(height / step));
  return { kind, pixel, x, y,
    down: { resolution: x + 'x' + y, sampling: 'area' },
    up: { resolution: width + 'x' + height, sampling: pixel ? 'point' : 'bilinear' }
  } as const;
}
export type PictureDetail = ReturnType<typeof pictureDetail>;

function pictureTexture(kind: NonNullable<ClipFrameTransform['texture']>, strength = 100) {
  const multiply = kind === 'spotlight' || kind === 'grain' || kind === 'scanlines';
  return { file: kind + '.png', multiply, opacity: strength / 100 };
}
export type PictureTexture = ReturnType<typeof pictureTexture>;

// Shape numbers are the OBS particle shader's stable IDs. Motion is in thousandths
// of the short side per second, so portrait and landscape footage use the same scale.
const particlePresets = {
  snow:       { shape: 0, drift: 24, fall: 79, density: 100 },
  windSnow:   { shape: 1, drift: 168, fall: 120, density: 96 },
  blizzard:   { shape: 1, drift: -325, fall: 245, density: 152 },
  goldFlakes: { shape: 2, drift: 95, fall: 114, density: 93 },
  petals:     { shape: 3, drift: 70, fall: 75, density: 62 },
  confetti:   { shape: 4, drift: -50, fall: 170, density: 97 },
  rain:       { shape: 5, drift: -200, fall: 890, density: 138 },
  embers:     { shape: 6, drift: 41, fall: -153, density: 99 },
  fireflies:  { shape: 7, drift: -11, fall: -20, density: 71 },
  starDust:   { shape: 8, drift: 12, fall: -16, density: 95 },
  bubbles:    { shape: 9, drift: 18, fall: -68, density: 50 },
  fallLeaves: { shape: 10, drift: -88, fall: 98, density: 59 }
} satisfies Record<NonNullable<ClipFrameTransform['particles']>, Record<string, number>>;

function pictureParticles(kind: NonNullable<ClipFrameTransform['particles']>, strength = 100, speed = 100) {
  return { ...particlePresets[kind], strength, speed };
}
export type PictureParticles = ReturnType<typeof pictureParticles>;

export function needsSourceSize(look: ClipFrameTransform | undefined): boolean {
  return Boolean(look?.crop || look?.frameCrop || look?.detail || look?.split);
}

function frameAspect(kind: FrameRatio): number {
  const [width, height] = frameRatios[kind].split(':');
  return Number(width) / Number(height);
}

// Work in visible source pixels after the manual crop. Preserve the scene item's
// centre and scale, taking at most one canvas of an oversized source. Rotate the
// viewing direction with quarter turns so "top" remains the top of a portrait.
function applyFrameCrop(item: ObsMaterialSceneItemTransform, frame: NonNullable<ClipFrameTransform['frameCrop']>,
  canvas: ObsCanvasSize, source: ObsCanvasSize): void {
  const turn = (Math.round(item.rotation / 90) + 4) % 4;
  const sideways = turn % 2 !== 0;
  const sx = Math.abs(item.scaleX), sy = Math.abs(item.scaleY);
  const left = item.cropLeft ?? 0, top = item.cropTop ?? 0;
  const width = Math.max(1, source.width - left - (item.cropRight ?? 0));
  const height = Math.max(1, source.height - top - (item.cropBottom ?? 0));
  // Custom edges are relative to the uncropped portion of this source, never to the entire file.
  if (frame.manualCrop) {
    const edges = frame.manualCrop;
    const crop = (size: number, edge: number) => Math.min(size - 1, Math.round(size * edge * frame.amount));
    const x = crop(width, edges.left), y = crop(height, edges.top);
    item.cropLeft = left + x;
    item.cropTop = top + y;
    item.cropRight = (item.cropRight ?? 0) + Math.min(width - x - 1, crop(width, edges.right));
    item.cropBottom = (item.cropBottom ?? 0) + Math.min(height - y - 1, crop(height, edges.bottom));
    return;
  }
  const aspect = frame.dimensions ? frame.dimensions.width / frame.dimensions.height : frameAspect(frame.kind);
  const ratio = sideways ? 1 / aspect : aspect;
  const w = Math.min(width * sx, sideways ? canvas.height : canvas.width);
  const h = Math.min(height * sy, sideways ? canvas.width : canvas.height);
  const keepX = Math.max(1, Math.round(Math.min(w, h * ratio) / sx));
  const keepY = Math.max(1, Math.round(Math.min(h, w / ratio) / sy));
  const dx = Math.round((width - keepX) * frame.amount);
  const dy = Math.round((height - keepY) * frame.amount);
  const focus = frame.focus / 100;
  const fx = (turn >= 2) !== (item.scaleX < 0) ? 1 - focus : focus;
  const fy = (turn === 1 || turn === 2) !== (item.scaleY < 0) ? 1 - focus : focus;
  item.cropLeft = Math.min(source.width - 1, left + Math.round(dx * fx));
  item.cropTop = Math.min(source.height - 1, top + Math.round(dy * fy));
  item.cropRight = source.width - item.cropLeft - width + dx;
  item.cropBottom = source.height - item.cropTop - height + dy;
}

export function obsMaterialPresentation(transform: ClipFrameTransform, canvas: ObsCanvasSize, sourceSize?: ObsCanvasSize): {
  sceneItemTransform: ObsMaterialSceneItemTransform; filterSettings?: ObsMaterialFilterSettings; split?: PictureSplit; texture?: PictureTexture; choreography?: ClipFrameTransform['choreography']; particles?: PictureParticles; detail?: PictureDetail;
} {
  if (!(canvas.width > 0) || !(canvas.height > 0)) throw new Error('OBS 画布尺寸无效，没法摆放素材');
  const crop = transform.crop;
  if ((crop || transform.frameCrop) && !(sourceSize && sourceSize.width > 0 && sourceSize.height > 0)) throw new Error('不知道素材原来有多大，没法裁剪');
  const sceneItemTransform: ObsMaterialSceneItemTransform = {
    positionX: transform.x * canvas.width,
    positionY: transform.y * canvas.height,
    scaleX: transform.scale * transform.scaleX * (transform.flipX === true ? -1 : 1),
    scaleY: transform.scale * transform.scaleY * (transform.flipY === true ? -1 : 1),
    rotation: transform.rotation,
    alignment: 0,
    boundsType: 'OBS_BOUNDS_NONE'
  };
  if (crop && sourceSize) Object.assign(sceneItemTransform, {
    cropTop: Math.round(crop.top * sourceSize.height), cropRight: Math.round(crop.right * sourceSize.width),
    cropBottom: Math.round(crop.bottom * sourceSize.height), cropLeft: Math.round(crop.left * sourceSize.width)
  });
  if (transform.frameCrop && sourceSize) applyFrameCrop(sceneItemTransform, transform.frameCrop, canvas, sourceSize);
  const picture = { sceneItemTransform, ...(transform.detail && { detail: pictureDetail(transform.detail, sourceSize, transform.exposures) }),
    ...(transform.choreography && { choreography: transform.choreography }),
    ...(transform.particles && { particles: pictureParticles(transform.particles, transform.particleStrength, transform.particleSpeed) }),
    ...(transform.texture && { texture: pictureTexture(transform.texture, transform.textureStrength) }), ...(transform.split && { split: splitFrame(transform.split, sourceSize, transform.splitFocus) }) };
  const opacity = transform.opacity;
  if (transform.adjustment?.strength) return { ...picture, filterSettings: {
    opacity: opacity ?? 1, ...colorCorrection(transform.adjustment)
  } };
  return opacity !== undefined && opacity < 1 ? { ...picture, filterSettings: { opacity } } : picture;
}

/** Rotation turned a quarter to the right (1, clockwise as on screen) or to the left (-1), kept within -180 to 180. */
export function quarterTurn(transform: ReferenceCanvasTransform, direction: 1 | -1): ReferenceCanvasTransform {
  return { ...transform, rotation: wrapRotation(transform.rotation + 90 * direction) };
}

/** The look with mirror, crop and opacity changed; a part set back to its plain value is left out, as a clip that never
 * had it. Position, size and rotation stay. */
export function withLookParts(transform: ReferenceCanvasTransform, parts: { flipX?: boolean; flipY?: boolean; crop?: ReferenceCanvasCrop | null; opacity?: number }): ReferenceCanvasTransform {
  const next: ReferenceCanvasTransform = { ...transform };
  if (parts.flipX !== undefined) { if (parts.flipX) next.flipX = true; else delete next.flipX; }
  if (parts.flipY !== undefined) { if (parts.flipY) next.flipY = true; else delete next.flipY; }
  if (parts.crop !== undefined) {
    const crop = parts.crop;
    if (crop && (crop.top > 0 || crop.right > 0 || crop.bottom > 0 || crop.left > 0)) next.crop = { ...crop }; else delete next.crop;
  }
  if (parts.opacity !== undefined) { if (parts.opacity < 1) next.opacity = Math.max(0, parts.opacity); else delete next.opacity; }
  return next;
}

/** The mirror, crop and opacity of a look, to carry over a preset that only places the picture. */
export function lookPartsOf(transform: ReferenceCanvasTransform): Pick<ReferenceCanvasTransform, 'flipX' | 'flipY' | 'crop' | 'opacity' | 'adjustment'> {
  const { flipX, flipY, crop, opacity, adjustment } = transform;
  return { ...(adjustment ? { adjustment } : {}), ...(flipX !== undefined ? { flipX } : {}), ...(flipY !== undefined ? { flipY } : {}), ...(crop !== undefined ? { crop } : {}), ...(opacity !== undefined ? { opacity } : {}) };
}

function wrapRotation(degrees: number): number {
  const wrapped = ((degrees % 360) + 540) % 360 - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/** The look the project sends to OBS for this clip; undefined when OBS keeps its own. */
export function clipObsTransform(clip: Pick<ReferenceMediaClip, 'canvasTransform' | 'obsTransform'>): ReferenceCanvasTransform | undefined {
  return clip.obsTransform === 'project' ? clip.canvasTransform : undefined;
}

/** A clip adjusted in the editor before 0.5.9, whose adjustment never reached OBS: it is only the editor's preview.
 * Told by the transform differing from the one every new clip gets while the clip leaves OBS's look alone. The editor
 * says so on the clip and lets the operator pick: send it to OBS, or keep OBS's look. */
export function clipLookOnlyInPreview(clip: Pick<ReferenceMediaClip, 'canvasTransform' | 'obsTransform'>): boolean {
  if (clip.obsTransform !== undefined) return false;
  const value = clip.canvasTransform, plain = DEFAULT_REFERENCE_CANVAS_TRANSFORM;
  return value.x !== plain.x || value.y !== plain.y || value.scale !== plain.scale || value.scaleX !== plain.scaleX
    || value.scaleY !== plain.scaleY || value.rotation !== plain.rotation || canvasTransformHasLookParts(value);
}

/** Where the stage draws a clip, from what OBS gets: the centre and size of the picture left after the crop, as shares
 * of the canvas, its rotation, its mirror, the crop as shares of the source (to place the source inside the picture) and
 * its opacity. `sourceSize` is the material's own pixels. */
export type StagePlacement = {
  left: number; top: number; width: number; height: number; rotation: number;
  flipX: boolean; flipY: boolean; crop: ReferenceCanvasCrop; opacity: number; color?: ObsMaterialFilterSettings; split?: PictureSplit; texture?: PictureTexture; choreography?: ClipFrameTransform['choreography']; particles?: PictureParticles; detail?: PictureDetail;
};
export function stagePlacement(transform: ClipFrameTransform, sourceSize: ObsCanvasSize, canvas: ObsCanvasSize): StagePlacement {
  const { sceneItemTransform: obs, filterSettings, split, texture, choreography, particles, detail } = obsMaterialPresentation(transform, canvas, sourceSize);
  const crop = { top: (obs.cropTop ?? 0) / sourceSize.height, right: (obs.cropRight ?? 0) / sourceSize.width,
    bottom: (obs.cropBottom ?? 0) / sourceSize.height, left: (obs.cropLeft ?? 0) / sourceSize.width };
  return { ...(choreography && { choreography }), ...(particles && { particles }), ...(detail && { detail }), ...(texture && { texture }), ...(split && { split }), left: obs.positionX / canvas.width, top: obs.positionY / canvas.height,
    width: sourceSize.width * (1 - crop.left - crop.right) * Math.abs(obs.scaleX) / canvas.width,
    height: sourceSize.height * (1 - crop.top - crop.bottom) * Math.abs(obs.scaleY) / canvas.height,
    ...(filterSettings?.color_multiply !== undefined ? { color: filterSettings } : {}), rotation: obs.rotation, flipX: obs.scaleX < 0, flipY: obs.scaleY < 0, crop, opacity: filterSettings?.opacity ?? 1 };
}

const clamp = (value: number, minimum: number, maximum: number): number => Math.min(maximum, Math.max(minimum, value));

/** The clip transform that puts the picture where it is in OBS now: its centre and its size on the canvas in pixels
 * (of the picture left after the crop), its rotation, whether OBS mirrors it (a negative scale) and its crop in source
 * pixels. For an edit of the material's own scene item on the live canvas, which then goes into the project as any
 * other edit; the clip's opacity is not in a scene item and is carried over by the caller. Kept inside what the project
 * can hold. */
export function canvasTransformFromObs(placed: { centerX: number; centerY: number; width: number; height: number; rotation: number;
  flipX?: boolean; flipY?: boolean; cropPixels?: { top: number; right: number; bottom: number; left: number } },
  sourceSize: ObsCanvasSize, canvas: ObsCanvasSize): ReferenceCanvasTransform {
  if (!(sourceSize.width > 0) || !(sourceSize.height > 0) || !(canvas.width > 0) || !(canvas.height > 0)) throw new Error('素材或 OBS 画布尺寸无效，没法记下这个位置');
  const pixels = placed.cropPixels;
  const share = (value: number, size: number): number => clamp(value / size, 0, 0.95);
  let crop: ReferenceCanvasCrop | null = null;
  if (pixels && (pixels.top > 0 || pixels.right > 0 || pixels.bottom > 0 || pixels.left > 0)) {
    const left = share(pixels.left, sourceSize.width), top = share(pixels.top, sourceSize.height);
    crop = { top, left, right: Math.min(share(pixels.right, sourceSize.width), 0.95 - left), bottom: Math.min(share(pixels.bottom, sourceSize.height), 0.95 - top) };
  }
  const shownWidth = sourceSize.width * (1 - (crop?.left ?? 0) - (crop?.right ?? 0)), shownHeight = sourceSize.height * (1 - (crop?.top ?? 0) - (crop?.bottom ?? 0));
  const placedLook: ReferenceCanvasTransform = { x: clamp(placed.centerX / canvas.width, -1, 2), y: clamp(placed.centerY / canvas.height, -1, 2), scale: 1,
    scaleX: clamp(Math.abs(placed.width) / shownWidth, 0.05, 8), scaleY: clamp(Math.abs(placed.height) / shownHeight, 0.05, 8),
    rotation: wrapRotation(placed.rotation) };
  return withLookParts(placedLook, { flipX: placed.flipX === true, flipY: placed.flipY === true, crop });
}

/** The OBS selection handles edit only position and size. The scene item can still show
 * the previous effect frame while seeking. Never bake its crop, colour or motion into the clip. */
export function applyMaterialGesture(base: ReferenceCanvasTransform, before: ReferenceCanvasTransform,
  after: ReferenceCanvasTransform): ReferenceCanvasTransform {
  return { ...base, x: clamp(base.x + (after.x - before.x), -1, 2), y: clamp(base.y + (after.y - before.y), -1, 2),
    scaleX: clamp(base.scaleX * (after.scaleX / before.scaleX), 0.05, 8),
    scaleY: clamp(base.scaleY * (after.scaleY / before.scaleY), 0.05, 8) };
}
