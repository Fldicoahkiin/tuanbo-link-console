import { pixelMaterialSchema, maxPixelMaterialFileBytes, pixelMaterialFileSchema, type PixelCue, type PixelMaterial, type PixelPaint, type PixelImage } from '@tb/schema';

export const pixelAuditionLevelPercent = 70;

export const pixelEffects: Record<PixelPaint['effect'], string> = {
  solid: '纯色', slideX: '左右滑动', splitY: '上下对开', fillUp: '从下填满',
  gradient: '双色渐变', chase: '横向追光', vertical: '纵向追光', pulse: '呼吸', checker: '棋盘', rings: '扩散光环',
  wave: '波浪', plasma: '流光', wipe: '扫光', diagonal: '斜向追光', depthChase: '前后追光'
};

type PresetUse = '铺底' | '节奏' | '转场' | '开场';
const factoryUses = new WeakMap<PixelMaterial, readonly PresetUse[]>();

function preset(effect: 'solid' | 'slideX' | 'splitY' | 'fillUp', uses: PresetUse[]): PixelMaterial {
  const material: PixelMaterial = { name: pixelEffects[effect], effect, color: '#ffffff', secondColor: '#000000', periodMs: 2000, durationMs: 4000 };
  factoryUses.set(material, uses);
  return material;
}

export const plainPixelMaterial = preset('solid', ['铺底']);
// The original 0–15 keys also identify user-saved local overrides. New shapes get fresh keys.
export const pixelPresetCatalog: ReadonlyMap<string, PixelMaterial> = new Map([
  ['preset:0', plainPixelMaterial],
  ['preset:16', preset('slideX', ['节奏'])],
  ['preset:17', preset('splitY', ['转场'])],
  ['preset:18', preset('fillUp', ['开场', '转场'])]
]);

export function pixelPresetTiles(overrides: ReadonlyMap<string, PixelMaterial>): { key: string; material: PixelMaterial }[] {
  return Array.from(new Map([...pixelPresetCatalog, ...overrides]), ([key, material]) => ({ key, material }));
}

/** Uses describe the factory look. Copies and local overrides have their own names and layers. */
export function pixelPresetUses(material: PixelMaterial): readonly PresetUse[] {
  return factoryUses.get(material) ?? [];
}

export function matchesPixelPreset(material: PixelMaterial, term: string): boolean {
  const names = [material.name, ...pixelPresetUses(material), pixelEffects[material.effect], ...(material.layers ?? []).map(layer => pixelEffects[layer.effect])];
  if (material.sound) names.push('声控', { level: '节目音量', bass: '低频', mid: '中频', treble: '高频' }[material.sound.band]);
  return names.some(name => name.toLocaleLowerCase().includes(term));
}

export function encodePixelBytes(data: Uint8Array | Uint8ClampedArray): string {
  const chunks: string[] = [];
  for (let at = 0; at < data.length; at += 8192) chunks.push(String.fromCharCode(...data.subarray(at, at + 8192)));
  return btoa(chunks.join(''));
}

export async function loadPixelImage(file: File): Promise<PixelImage> {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法读取图片颜色');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return { name: file.name, width, height, rgba: encodePixelBytes(data) };
  } finally { image.close(); }
}

export async function importPixelMaterial(file: File): Promise<PixelMaterial> {
  if (file.size > maxPixelMaterialFileBytes) throw new Error('灯箱素材文件超过 64 MB');
  const result = pixelMaterialFileSchema.safeParse(JSON.parse(await file.text()));
  if (!result.success) throw new Error('灯箱素材格式或参数无效，请选择联动台导出的 .tblamp 文件');
  return result.data.material;
}

export function exportPixelMaterial(material: PixelMaterial): void {
  const file = pixelMaterialFileSchema.parse({ version: 1, material });
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
  if (blob.size > maxPixelMaterialFileBytes) throw new Error('灯箱素材超过 64 MB。请减少图片或文字图层后再导出');
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url; link.download = material.name + '.tblamp'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function materialFromCue(cue: PixelCue): PixelMaterial {
  return pixelMaterialSchema.strip().parse(cue);
}
