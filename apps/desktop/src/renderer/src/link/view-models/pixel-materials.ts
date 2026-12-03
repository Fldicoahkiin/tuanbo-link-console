import { pixelMaterialSchema, pixelMaterialFileSchema, type PixelCue, type PixelLayer, type PixelMaterial, type PixelPaint, type PixelImage } from '@tb/schema';

export const pixelAuditionLevelPercent = 70;

export const pixelEffects: Record<PixelPaint['effect'], string> = {
  solid: '固定颜色', gradient: '双色渐变', chase: '横向追光', vertical: '纵向追光', pulse: '呼吸', checker: '棋盘', rings: '扩散光环', wave: '波浪', plasma: '流光', wipe: '扫光', diagonal: '斜向追光', depthChase: '前后追光'
};
type PresetUse = '铺底' | '节奏' | '转场' | '开场' | '副歌' | '收尾' | '舞段' | '间奏' | '过门';
const factoryUses = new WeakMap<PixelMaterial, readonly PresetUse[]>();

function preset(name: string, uses: [PresetUse, ...PresetUse[]], effect: PixelPaint['effect'], color: string,
  secondColor: string, periodMs = 4000, options: Partial<PixelMaterial> = {}): PixelMaterial {
  const material = { name, effect, color, secondColor, periodMs, durationMs: 4000, ...options };
  factoryUses.set(material, uses);
  return material;
}

function layer(effect: PixelPaint['effect'], color: string, secondColor: string, periodMs: number, options: Partial<PixelLayer> = {}): PixelLayer {
  return { effect, color, secondColor, periodMs, blend: 'normal', opacity: 1, ...options };
}

function area(x: number, y: number, width: number, height: number): NonNullable<PixelLayer['area']> {
  return { x, y, width, height };
}

// The slot is part of the local library key. Keep the two washes first and preserve
// the slot order when editing a look so saved overrides stay in their original slots.
export const pixelPresets: PixelMaterial[] = [
  preset('靛蓝底光', ['铺底', '开场'], 'solid', '#263c7b', '#000000'),
  preset('钨丝暖白', ['铺底', '收尾'], 'solid', '#f4cf98', '#000000'),
  preset('暮色天际', ['铺底', '开场'], 'gradient', '#172044', '#9f658d', 8000, {
    durationMs: 8000, layers: [
      layer('gradient', '#453850', '#f5ab8b', 8000, { area: area(0, 68, 100, 12), blend: 'screen', opacity: 0.8 })
    ]
  }),
  preset('琥珀余晖', ['铺底', '收尾'], 'gradient', '#160e20', '#bf5531', 8000, {
    durationMs: 8000, layers: [layer('pulse', '#351827', '#f8a25a', 8000, { blend: 'screen', opacity: 0.44 })]
  }),
  preset('冰蓝对开', ['副歌', '节奏'], 'solid', '#091626', '#000000', 2000, {
    layers: [
      layer('chase', '#061321', '#9be8ff', 2000, { reverse: true, area: area(0, 0, 50, 100) }),
      layer('chase', '#9be8ff', '#061321', 2000, { area: area(50, 0, 50, 100) }),
      layer('chase', '#233d59', '#ffffff', 2000, { reverse: true, area: area(0, 0, 50, 100), blend: 'multiply' }),
      layer('chase', '#ffffff', '#233d59', 2000, { area: area(50, 0, 50, 100), blend: 'multiply' })
    ]
  }),
  preset('夕照升幕', ['开场', '转场'], 'vertical', '#442135', '#f8a464', 4000, {
    reverse: true, durationMs: 8000, layers: [layer('gradient', '#593347', '#fff0c7', 4000, { blend: 'multiply' })]
  }),
  preset('余烬呼吸', ['铺底', '收尾'], 'pulse', '#421c26', '#eea463', 4000, {
    durationMs: 8000, layers: [layer('gradient', '#56314a', '#fff0c2', 4000, { blend: 'multiply' })]
  }),
  preset('交替灯窗', ['节奏', '舞段'], 'solid', '#090e23', '#000000', 2000, {
    layers: [0, 1, 2, 3].map((index) => layer('pulse',
      index % 2 ? '#161632' : '#9089ea', index % 2 ? '#c5b5fb' : '#131b3b', 2000,
      { area: area(3 + 25 * index, 13, 19, 74) }))
  }),
  preset('月白回声', ['间奏', '转场'], 'rings', '#bce6dd', '#071f30', 4000, {
    repeat: 3, layers: [layer('rings', '#f8ffed', '#062c42', 4000, { repeat: 3, blend: 'multiply' })]
  }),
  preset('潮汐交错', ['铺底', '间奏'], 'wave', '#061c32', '#257e88', 4000, {
    durationMs: 8000, layers: [layer('wave', '#030a1b', '#77dbbb', 8000, { reverse: true, repeat: 2, blend: 'screen', opacity: 0.68 })]
  }),
  preset('紫雾漂移', ['铺底', '间奏'], 'plasma', '#181125', '#a85c98', 8000, {
    durationMs: 8000, layers: [layer('plasma', '#05081c', '#b5acf3', 4000, { reverse: true, repeat: 2, blend: 'screen', opacity: 0.48 })]
  }),
  preset('金线掠影', ['过门', '转场'], 'solid', '#180f16', '#000000', 2000, {
    layers: [
      layer('chase', '#ffe5ae', '#2d1420', 2000, { repeat: 2, area: area(0, 17, 100, 13) }),
      layer('chase', '#301421', '#f2a44e', 2000, { reverse: true, area: area(0, 64, 100, 21) })
    ]
  }),
  preset('朱砂斜切', ['副歌', '节奏'], 'diagonal', '#ff7956', '#200c21', 2000, {
    repeat: 2, layers: [layer('diagonal', '#fff5ca', '#270c2b', 2000, { repeat: 2, blend: 'multiply' })]
  }),
  preset('纵深光幕', ['开场', '转场'], 'depthChase', '#b2efd8', '#092b48', 4000, {
    layers: [layer('wave', '#284957', '#fff7dd', 4000, { reverse: true, blend: 'multiply' })]
  }),
  preset('低音阶梯', ['节奏', '舞段'], 'solid', '#000000', '#000000', 2000, {
    sound: { band: 'bass', mode: 'bar', sensitivity: 1.25, floor: 0 },
    layers: [50, 38, 25, 0, 0, 25, 38, 50].map((top, index) =>
      layer('gradient', '#a65637', '#ffdc90', 2000, { reverse: index >= 4, area: area(1 + index * 12.5, top, 9, 100 - top) }))
  }),
  preset('三色慢转', ['转场', '收尾'], 'gradient', '#fff1d6', '#55485c', 4000, {
    durationMs: 8000, macro: { loop: true, steps: [
      { color: '#ffaf69', gain: 0.9, durationMs: 2000, fade: true },
      { color: '#ce7fa2', gain: 0.8, durationMs: 2000, fade: true },
      { color: '#829dee', gain: 0.9, durationMs: 4000, fade: true }
    ] }
  })
];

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
