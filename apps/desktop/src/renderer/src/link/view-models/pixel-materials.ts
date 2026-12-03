import { pixelMaterialSchema, pixelMaterialFileSchema, type PixelCue, type PixelMaterial, type PixelPaint, type PixelImage } from '@tb/schema';

export const pixelEffects: Record<PixelPaint['effect'], string> = {
  solid: '固定颜色', gradient: '双色渐变', chase: '横向追光', vertical: '纵向追光', pulse: '呼吸', checker: '棋盘', rings: '扩散光环', wave: '波浪', plasma: '流光', wipe: '扫光', diagonal: '斜向追光', depthChase: '前后追光'
};
function preset(name: string, effect: PixelPaint['effect'], color: string, secondColor: string, periodMs = 1800): PixelMaterial {
  return { name, effect, color, secondColor, periodMs, durationMs: 4000 };
}
export const pixelPresets = [
  preset('静蓝', 'solid', '#3377ff', '#000000'), preset('暖白', 'solid', '#ffd7a6', '#000000'),
  preset('蓝紫渐变', 'gradient', '#367dff', '#ab57ec'), preset('琥珀渐变', 'gradient', '#ffb84f', '#a52c50'),
  preset('青蓝追光', 'chase', '#52e4d5', '#183e88'), preset('落日光幕', 'vertical', '#ff8f56', '#552964'),
  preset('暖色呼吸', 'pulse', '#ffd197', '#412523', 3600), preset('蓝紫棋盘', 'checker', '#6268cb', '#33275c', 3200),
  preset('涟漪', 'rings', '#53cfd4', '#142c55', 2600),
  preset('海浪', 'wave', '#00518a', '#62f5ff'), preset('紫色流光', 'plasma', '#251558', '#ff67cb'),
  preset('金色扫光', 'wipe', '#191206', '#ffd262'), preset('斜向灯带', 'diagonal', '#51dba5', '#151a56'),
  preset('纵深光幕', 'depthChase', '#135888', '#74ffe2'),
  { ...preset('低音光柱', 'gradient', '#1ac4aa', '#69dcff'), sound: { band: 'bass', mode: 'bar', sensitivity: 1, floor: 0 } } satisfies PixelMaterial,
  { ...preset('三色轮换', 'solid', '#ffffff', '#000000'), macro: { loop: true,
    steps: ['#ff6859', '#5eead4', '#7979ff'].map(color => ({ color, gain: 1, durationMs: 900, fade: true })) } }
];

export function encodePixelBytes(data: Uint8Array | Uint8ClampedArray): string {
  const chunks: string[] = [];
  for (let at = 0; at < data.length; at += 8192) chunks.push(String.fromCharCode(...data.subarray(at, at + 8192)));
  return btoa(chunks.join(''));
}

export async function loadPixelImage(file: File, width: number, height: number): Promise<PixelImage> {
  const image = await createImageBitmap(file, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法读取图片颜色');
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    return { name: file.name, width, height, rgba: encodePixelBytes(data) };
  } finally { image.close(); }
}

export async function importPixelMaterial(file: File): Promise<PixelMaterial> {
  if (file.size > 8 * 1024 * 1024) throw new Error('灯箱素材文件超过 8 MB');
  const result = pixelMaterialFileSchema.safeParse(JSON.parse(await file.text()));
  if (!result.success) throw new Error('灯箱素材格式或参数无效，请选择联动台导出的 .tblamp 文件');
  return result.data.material;
}

export function exportPixelMaterial(material: PixelMaterial): void {
  const file = pixelMaterialFileSchema.parse({ version: 1, material });
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url; link.download = material.name + '.tblamp'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function materialFromCue(cue: PixelCue): PixelMaterial {
  return pixelMaterialSchema.strip().parse(cue);
}
