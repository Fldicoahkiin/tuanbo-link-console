import { songBeats, songDurationMs } from '@tb/core/link';
import { type RundownItem, pixelMaterialSchema, maxPixelMaterialFileBytes, pixelMaterialFileSchema, type PixelCue, type PixelMaterial, type PixelPaint, type PixelImage } from '@tb/schema';

export const pixelAuditionLevelPercent = 70;

export const pixelEffects: Record<PixelPaint['effect'], string> = {
  solid: '纯色', slideX: '左右滑动', splitY: '上下对开', fillUp: '从下填满',
  splitX: '左右对开', alternate: '分区交替', beatPulse: '按拍脉冲', scanY: '上下扫光',
  gradient: '双色渐变', chase: '横向追光', vertical: '纵向追光', pulse: '呼吸', checker: '棋盘', rings: '扩散光环',
  wave: '波浪', plasma: '流光', wipe: '扫光', diagonal: '斜向追光', depthChase: '前后追光', spiral: '旋涡', diamonds: '菱形扩散', sparkle: '星光', rain: '流星雨', curtain: '光幕', radar: '雷达扫描', stripes: '移动条纹', waves2d: '交叉波纹',
  frequencyFlash:'频段闪光', noteFlash:'指定音级闪光', audioColorScroll:'声控颜色滚动', noteDrops:'音高涟漪', fillDrops:'水滴填充', levelSimulator:'模拟电平换色',
  triggerColor:'触发换色', triggerFlash:'触发闪光', triggerDrop:'触发涟漪', triggerBlast:'触发爆发', triggerFluid:'触发流体', triggerShape:'触发图形', triggerSplit:'触发分裂', triggerTube:'触发光管', triggerWater:'触发水波',
  waveForm:'音量波形', waveGraph:'实时波形线', morse: '摩尔斯灯语', audioTubes: '声控光管', toneTubes: '音高光管', audioDrops: '声控涟漪', audioShapes: '声控图形', toneShapes: '音高图形', toneScroll: '音高滚色',
  simpleShape: '单个图形', shapeField: '图形阵列', audioEQ: '声控频谱', levelMeter: '音量电平表', levelColor: '声控亮度', levelShape: '声控光圈', toneColor: '音高换色', toneSpectrum: '音级频谱', colorCycle: '色表轮换', flames: '火焰', clouds: '云雾', cells: '细胞', noise: '动态噪点', water: '水波', metaballs: '融合光球',
  drops: '落水涟漪', starfield: '星空穿梭', bounce: '弹跳光球', bars: '弹跳光柱', snakeFill: '蛇形填充', randomFill: '随机填充',
  tubes: '光管', fluid: '流体', explosions: '光点爆发', swarm: '粒子群', splitShapes: '图形分裂', rotateShape: '旋转图形', graph: '曲线'
};

type PresetUse = '铺底' | '节奏' | '转场' | '开场';
const factoryUses = new WeakMap<PixelMaterial, readonly PresetUse[]>();

function preset(effect: PixelPaint['effect'], uses: PresetUse[], look: Partial<PixelMaterial> = {}): PixelMaterial {
  const material: PixelMaterial = { name: pixelEffects[effect], effect, color: '#ffffff', secondColor: '#000000', periodMs: 2000, durationMs: 4000, ...look };
  factoryUses.set(material, uses);
  return material;
}

export const plainPixelMaterial = preset('solid', ['铺底']);
// The original 0–15 keys also identify user-saved local overrides. New shapes get fresh keys.
export const pixelPresetCatalog: ReadonlyMap<string, PixelMaterial> = new Map([
  ['preset:0', plainPixelMaterial],
  ['preset:16', preset('slideX', ['节奏'])],
  ['preset:17', preset('splitY', ['转场'])],
  ['preset:18', preset('fillUp', ['开场', '转场'])],
  ['preset:19', preset('gradient', ['铺底'], { color: '#452067', secondColor: '#118fb3' })],
  ['preset:20', preset('chase', ['节奏'], { name: '单向追逐', color: '#3acfee', secondColor: '#101936' })],
  ['preset:21', preset('splitX', ['转场'], { color: '#eb8341' })],
  ['preset:22', preset('splitX', ['转场'], { name: '中心汇聚', color: '#5fb6ff', reverse: true })],
  ['preset:23', preset('scanY', ['开场'], { color: '#a678ff' })],
  ['preset:24', preset('alternate', ['节奏'], { color: '#24cdb5', secondColor: '#ad427d' })],
  ['preset:25', preset('pulse', ['铺底'], { color: '#5da9e8', secondColor: '#081a33' })],
  ['preset:26', preset('beatPulse', ['节奏'], { color: '#ffba62', periodMs: 500 })],
  ['preset:27', preset('solid', ['节奏'], { name: '低频光柱', color: '#77eac3', sound: { band: 'bass', mode: 'bar', sensitivity: 1.4, floor: 0.08 } })]
]);

export function pixelSongExample(item: RundownItem): PixelCue[] {
  const duration = item.referenceAudio && songDurationMs(item.referenceAudio);
  if (!duration || duration < 1000) throw new Error('请先添加至少一秒的节目音乐');
  const beats = songBeats(item);
  const periodMs = beats.state === 'ready' && beats.bpm ? Math.max(100, Math.min(150000, Math.round(60000 / beats.bpm))) : 500;
  const marks = [0, 0.125, 0.5, 0.875, 1].map(fraction => Math.round(fraction * duration));
  const looks = ['preset:25', 'preset:20', 'preset:21', 'preset:19'];
  return looks.map((key, i) => {
    const startMs = marks[i]!, durationMs = marks[i + 1]! - startMs;
    const base = pixelPresetCatalog.get(key)!;
    return { ...base, name: ['前奏 · 呼吸', '主歌 · 追逐', '副歌 · 两翼与脉冲', '尾奏 · 渐隐'][i]!,
      id: crypto.randomUUID(), startMs, durationMs, periodMs: periodMs * (i === 0 ? 4 : 2),
      ...(i === 2 ? { layers: [{ effect: 'beatPulse' as const, color: '#ffe5b8', secondColor: '#000000', periodMs, blend: 'add' as const, opacity: 0.45 }] } : {}),
      ...(i === 3 ? { fadeOutMs: durationMs } : {}) };
  });
}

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
