import { readPositionPath } from './madrix-position';
import { rasterize, makePixelGlyphs, makePixelReadout } from './pixel-lettering';
import { SetupRouteReader, type ImportedNetworkRoute } from './madrix-setup-route';
import { SetupPatchReader } from './madrix-setup-patch';
import { pixelEffects } from './pixel-materials';

import { SaxesParser } from 'saxes';
import { compilePixelMotion, compilePixelScript } from '@tb/core/link';
import { compileDisplayMacro, type PixelStage, pixelScriptSchema, pixelFilterSchema, pixelEffectLayerSchema, triggeredEffects, type DeskScene, type PixelLayer, type PixelPaint } from '@tb/schema';
import { z } from 'zod';

export type SetupSlot = { bank: number; slot: number; name: string; effects: string[]; issues: string[]; needsTriggers?: boolean; partial?: DeskScene; scene?: DeskScene };
type SetupCue = { bank: number; slot: number; start: number; duration: number; name: string };
export type SetupImport = { stage?: PixelStage; route?: ImportedNetworkRoute; cues: SetupCue[]; matrix?: { width: number; height: number; depth: number }; slots: SetupSlot[]; sections: string[]; globalScript?: DeskScene['script'] };

const types = new Map<string, PixelPaint['effect']>([
  ['SCE Fill Drops','fillDrops'], ['SCE Level Color Simulator','levelSimulator'], ['M2L Drops','noteDrops'],
  ['M2L Note Flash','noteFlash'], ['S2L Frequency Flash','frequencyFlash'], ['S2L Level Color Scroll','audioColorScroll'],
  ['MAS Script','solid'], ['TRI Color Change','triggerColor'], ['TRI Flash','triggerFlash'], ['TRI Drops','triggerDrop'], ['TRI Explosions','triggerBlast'],
  ['TRI Fluid','triggerFluid'], ['TRI Shapes','triggerShape'], ['TRI Split Shapes','triggerSplit'], ['TRI Tubes','triggerTube'], ['TRI Water','triggerWater'],
  ['S2L Wavegraph','waveGraph'], ['S2L Waveform','waveForm'], ['S2L Tubes','audioTubes'], ['M2L Tubes','toneTubes'], ['S2L Drops','audioDrops'], ['S2L Shapes','audioShapes'],
  ['M2L Shapes','toneShapes'], ['M2L Color Scroll','toneScroll'], ['SCE Morse Code','morse'], ['SCE Checkerboard','checker'], ['SCE Fill Solid','wipe'], ['SCE Credits','solid'], ['SCE Counter','solid'], ['SCE Ticker / Scrolling Text','solid'], ['SCE Simple Shape','simpleShape'], ['SCE Shapes','shapeField'], ['S2L EQ / Spectrum','audioEQ'], ['S2L Level Meter','levelMeter'], ['S2L Level Color','levelColor'], ['S2L Level Shape','levelShape'],
  ['M2L Color Change','toneColor'], ['M2L Single Tone Spectrum','toneSpectrum'], ['SCE Color','solid'], ['SCE Color Change','colorCycle'], ['SCE Color Scroll','chase'], ['SCE Gradient','gradient'],
  ['SCE Plasma','plasma'], ['SCE Wave / Radial','rings'], ['SCE Water','water'], ['SCE Flames','flames'],
  ['SCE Fire','flames'], ['SCE Clouds','clouds'], ['SCE Cells','cells'], ['SCE Noise','noise'], ['SCE Drops','drops'],
  ['SCE Metaballs','metaballs'], ['SCE Starfield','starfield'], ['SCE Bounce','bounce'], ['SCE Bar Bounce','bars'],
  ['SCE Fill Snake','snakeFill'], ['SCE Fill Random','randomFill'], ['SCE Tubes','tubes'], ['SCE Fluid','fluid'],
  ['SCE Explosions','explosions'], ['SCE Swarm','swarm'], ['SCE Split Shapes','splitShapes'], ['SCE Rotating Shapes','rotateShape'],
  ['SCE Graph','graph'], ['SCE Pulse / Stroboscope','pulse']
]);
function effectTitle(name: string) {
  if (name === 'MAS Script') return '脚本绘图';
  if (name === 'SCE Credits') return '翻字字幕';
  if (name === 'SCE Counter') return '计数文字';
  if (name === 'SCE Ticker / Scrolling Text') return '滚动文字';
  const effect = types.get(name);
  return effect ? pixelEffects[effect] : name;
}
const blends = new Map<string, PixelLayer['blend']>([['Mask','mask'],['Maskieren','mask'],['Negative Mask','negativeMask'],['Normal','normal'],['Lighten (HTP)','lighten'],['Lighten','lighten'],
  ['Darken','darken'],['Multiply','multiply'],['Multiplizieren','multiply'],['Linear Dodge','add'],['Screen','screen'],['Difference','difference'], ['Color Burn','burn'], ['Farbig nachbelichten','burn'], ['Linear Burn','linearBurn'], ['Color Dodge','dodge'],
  ['Overlay','overlay'], ['Ineinanderkopieren','overlay'], ['Soft Light','softLight'], ['Hard Light','hardLight'], ['Vivid Light','vivid'],
  ['Linear Light','linearLight'], ['Pin Light','pin'], ['Hard Mix','hardMix'], ['Hart mischen','hardMix'], ['Exclusion','exclusion'],
  ['Subtract','subtract'], ['Divide','divide'], ['AND','bitAnd'], ['OR','bitOr'], ['XOR','bitXor'], ['NOR','bitNor']]);
const base: PixelPaint = { color: '#000000', secondColor: '#000000', effect: 'solid', periodMs: 2000 };
type Layer = z.infer<typeof pixelEffectLayerSchema>;
type ColorStop = NonNullable<PixelPaint['palette']>[number];
type ParsedLayer = { name: string; paint: Layer; colors: ColorStop[]; colorLists: number; initialIssues: number; filter?: z.infer<typeof pixelFilterSchema>; displaySource?: string; generator?: string; stopped?: boolean; text?: string; strings?: string[]; pages?: string[][]; loop?: boolean; font?: string; fontHeight?: number; feature?: string; width?: number; height?: number; direction?: string };
const limit = 128 * 1024 * 1024;
function integer(value: string | undefined, max: number, what: string): number {
  if (!value || !/^\d+$/.test(value) || Number(value) > max) throw new Error(what + '超出范围');
  return Number(value);
}

const filters = new Map<string,z.infer<typeof pixelFilterSchema>>([
  ['1x','kaleido1'],['3x','kaleido3'],['4x','kaleido4'],['6x','kaleido6'],['8x','kaleido8'],['12x','kaleido12'],
  ['Blur','blur'],['Blur Gauss','gaussian'],['Sharpen','sharpen'],['Edges','edges'],['Edges Popup','edgeGlow'],
  ['Emboss','emboss'],['Prägen','emboss'],['Emboss Popup','embossLight'],['Prägen, erhöht','embossLight'],['Brighten','brighten']
]);
function readSignal(layer: ParsedLayer, name: string, parent: string | undefined, a: Record<string,string>, slot: SetupSlot) {
  const signal = layer.paint.signal ??= { text:'MADRIX', fadeIn:0.5, fadeOut:0.5, loop:true };
  if (parent === 'facade' && name === 'renderer') layer.paint.periodMs = 500;
  if (name.startsWith('effect_feature_')) layer.feature = a.info || '';
  if (parent === 'renderer_derived' && name === 'text') signal.text = a.value ?? '';
  if (name !== 'user_value') return;
  switch (layer.feature) {
    case 'Fade In': signal.fadeIn = Number(a.value) / 100; break;
    case 'Fade Out': signal.fadeOut = Number(a.value) / 100; break;
    case 'Loop': signal.loop = a.value !== '0'; break;
    case 'Message': signal.text = a.value ?? ''; break;
    case 'Autostart': if (a.value === '0') slot.issues.push('灯语需要外部启动'); break;
  }
}

function readFigure(layer: ParsedLayer, n: string, parent: string | undefined, a: Record<string,string>, sections: Set<string>) {
  const f = layer.paint.figure ??= { shape:'rectangle', cx:0.5,cy:0.5,width:0.6,height:0.6,outline:false };
  if (n === 'position' && parent === 'effect_feature_position') { f.cx = Number(a.x) / 100; f.cy = Number(a.y) / 100; }
  if (n === 'size' && parent === 'effect_feature_size') { f.width = Number(a.x) / 100; f.height = Number(a.y) / 100; }
  if (n === 'shape_type' && parent === 'effect_feature_shape_type') {
    const kind = a.info || '';
    f.outline = /outline|kontur/i.test(kind);
    if (/circle|ellips|kreis/i.test(kind)) f.shape = 'ellipse';
    else if (/diamond|raute/i.test(kind)) f.shape = 'diamond';
    else if (/triang|dreieck/i.test(kind)) f.shape = 'triangle';
    else if (!/rect|quadrat|square|rechteck/i.test(kind)) sections.add('特殊图形以矩形表示');
  }
}

function finishLayer(layer: ParsedLayer, slot: SetupSlot, sections: Set<string>): Layer | undefined {
  if (layer.name === 'MAS Script') {
    layer.paint.color = '#000000';
    if (!layer.stopped) {
      try { layer.paint.postScript = [...compilePixelScript(layer.generator || ''), ...(layer.paint.postScript ?? [])]; }
      catch (e) { slot.issues.push('绘图脚本：' + (e instanceof Error ? e.message : String(e))); }
    }
  }
  const colors = layer.colors;
  if (colors.length <= 1 && (colors[0]?.coverage !== undefined || !['solid','colorCycle','gradient'].includes(layer.paint.effect)))
    layer.paint.coverage = [colors[0]?.coverage ?? 1, 0];
  if (colors.length) layer.paint.color = colors[0]!.color;
  if (colors.length > 1) {
    layer.paint.secondColor = colors[colors.length - 1]!.color;
    layer.paint.palette = colors.map((c,i) => ({ ...c, position: c.position === -1 ? i / (colors.length - 1) : c.position })).sort((a,b) => a.position - b.position);
    layer.paint.color = layer.paint.palette[0]!.color; layer.paint.secondColor = layer.paint.palette.at(-1)!.color;
  }
  if (layer.name === 'SCE Credits') {
    const pages = layer.pages ?? [];
    try {
      const chars = [...new Set(pages.flat().join('') + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ')];
      if (!pages.length || chars.length > 128) throw new Error('字幕页为空或字符种类过多');
      layer.paint.credits = {pages,loop:layer.loop ?? true,glyphs:makePixelGlyphs(chars,layer.fontHeight || 16,layer.font,layer.paint.color)};
      sections.add('翻字字幕按节目时钟重建');
    } catch (e) { slot.issues.push('翻字字幕：' + (e instanceof Error ? e.message : String(e))); }
  }
  if (layer.displaySource) {
    try { layer.paint.displayMacro = makePixelReadout(layer.displaySource, layer.fontHeight || layer.height || 16, layer.font, layer.paint.color); }
    catch (reason) { slot.issues.push('实时文字宏：' + (reason instanceof Error ? reason.message : String(reason))); }
  } else if (layer.name === 'SCE Counter') {
    const strings = layer.strings ?? [];
    if (!strings.length || strings.length > 64 || strings.some(line => line.length > 256)) slot.issues.push('计数字符表为空或超出范围');
    else {
      try {
        const stamps = new Map<string,NonNullable<Layer['lettering']>>();
        layer.paint.textFrames = strings.map(text => {
          const known = stamps.get(text); if (known) return known;
          const height = Math.min(128,Math.max(1,layer.height || 16)), style = {text,fontFamily:layer.font || 'Microsoft YaHei'};
          // Empty entries occupy a full step in the original sequence.
          if (!text.trim()) {
            const blank = { text: ' ', width: 1, height: 1, alpha: 'AA==', color: layer.paint.color, speed: 0, backwards: false };
            stamps.set(text, blank); return blank;
          }
          const mask = rasterize(style,height,true), width = height * mask.width / mask.height;
          const caption = { ...style,...mask,color:layer.paint.color,speed:0,backwards:false,rect:{x:((layer.width || 32)-width)/2,y:0,width,height} };
          stamps.set(text,caption); return caption;
        });
        sections.add('计数文字使用原字表顺序，按周期切换');
      } catch { slot.issues.push('本机无法生成计数文字'); }
    }
  }
  if (!layer.displaySource && layer.name === 'SCE Ticker / Scrolling Text') {
    const text = layer.text ?? 'MADRIX 5';
    if (!text.trim() || text.length > 256) slot.issues.push('滚动文字为空、由宏生成或超过 256 字');
    else {
      const height = Math.max(1, Math.min(512, layer.fontHeight || layer.height || 16));
      try {
        const style = { text, fontFamily: layer.font || 'Microsoft YaHei' };
        const mask = rasterize(style, height, true);
        layer.paint.lettering = { ...style, ...mask, color:layer.paint.color, speed:/^(None|Aus|Off)$/i.test(layer.direction || '') ? 0 : 20,
          backwards:/right|rechts/i.test(layer.direction || ''), rect:{x:0,y:0,width:Math.max(1,height * mask.width / mask.height),height} };
        sections.add('原厂文字排版按本机字体重排');
      } catch { slot.issues.push('本机无法生成文字图层'); }
    }
  }
  if (layer.filter) layer.paint.postScript = [{op:'filter',kind:layer.filter}, ...(layer.paint.postScript ?? [])];
  const parsed = pixelEffectLayerSchema.safeParse(layer.paint);
  if (!parsed.success) { slot.issues.push('图层参数超出范围：' + parsed.error.issues.map(issue => issue.path.join('.')).join('、')); return undefined; }
  return parsed.data;
}

function readTextFeatures(layer: ParsedLayer, n: string, parent: string | undefined, a: Record<string,string>) {
  if (layer.name === 'SCE Credits' || layer.name === 'SCE Ticker / Scrolling Text' || layer.name === 'SCE Counter') {
    if (layer.name === 'SCE Credits') {
      if (n === 'renderer' && parent === 'facade') layer.paint.periodMs = 100;
      if (n === 'string_list_page') (layer.pages ??= []).push([]);
      if (n === 'string_content') layer.pages?.at(-1)?.push(a.value ?? '');
      if (n === 'loop' && parent === 'effect_feature_string_list') layer.loop = a.value !== '0';
    }
    if (n === 'string_content' && parent === 'string_list_entry') (layer.strings ??= []).push(a.value || '');
    if (parent === 'facade' && n === 'renderer') { layer.width = Number(a.x); layer.height = Number(a.y); }
    if (parent === 'renderer_derived' && n === 'text') layer.text = a.value || '';
    if ((n === 'lf_face_name' || n === 'lf_font_face_name') && a.value) layer.font = a.value;
    if (n === 'lf_height') layer.fontHeight = Math.abs(Number(a.value));
    if (parent === 'effect_feature_direction' && n === 'direction') layer.direction = a.info || '';
  }
}

function readColor(layer: ParsedLayer, a: Record<string,string>, sections: Set<string>) {
  const hex = '#' + ['r','g','b'].map(key => integer(a[key],255,'颜色').toString(16).padStart(2,'0')).join('');
  if (Number(a.w) > 0) sections.add('原厂独立白光输出需核对，灯箱按 RGB 配色');
  layer.colors.push({ color: hex, ...(Number(a.a) > 0 ? {coverage: 1 - integer(a.a,255,'颜色透明度') / 255} : {}), position: a.pos === undefined ? -1 : Number(a.pos), fade: a.fade !== '0' });
}

function matrixSize(attributes: Record<string, string>): SetupImport['matrix'] {
  const width = Number(attributes.x), height = Number(attributes.y), depth = Number(attributes.z ?? 1);
  if ([width, height, depth].every(value => Number.isInteger(value) && value >= 1) &&
      width <= 512 && height <= 512 && depth <= 64 && width * height * depth <= 262144) return { width, height, depth };
}

async function xmlStream(file: Blob) {
  if (file.size > limit) throw new Error('工程超过 128 MB');
  const magic = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return magic[0] === 31 && magic[1] === 139 ? file.stream().pipeThrough(new DecompressionStream('gzip')) : file.stream();
}

export async function readMadrixSetup(file: Blob): Promise<SetupImport> {
  const stream = await xmlStream(file);
  const decoder = new TextDecoder('utf-8', { fatal: true }), parser = new SaxesParser();
  const path: string[] = [], slots: SetupSlot[] = [], sections = new Set<string>(), addresses = new Set<number>();
  const cues: SetupCue[] = []; let cursor = 0, sequenceValid = true;
  const routes = new SetupRouteReader(sections);
  const patch = new SetupPatchReader();
  let sceneFilter: ParsedLayer['filter'];
  let matrix: SetupImport['matrix'];
  let slot: SetupSlot | undefined, layer: ParsedLayer | undefined, layers: Layer[] = [];
  let bank = 0, place = 0, sceneScript: DeskScene['script'], globalScript: DeskScene['script'];
  let macro: { scope: string; active: boolean; source?: string } | undefined;
  parser.on('doctype', () => { throw new Error('工程包含不支持的 XML 文档类型'); });
  parser.on('opentag', tag => {
    const parent = path.at(-1), n = tag.name, a = tag.attributes;
    path.push(n);
    patch.open(n,parent,a);
    if (path.length > 128) throw new Error('工程嵌套超过 128 层');
    if (path.length === 1 && !['madrix_setup','madrix_storage_place'].includes(n)) throw new Error('请选择 MADRIX 5 的 Setup 或单个场景');
    if (path.includes('chaser')) {
      if (n === 'chaser_step_base') sections.add('效果参数步序未导入');
      return;
    }
    if (parent === 'renderer' && n === 'mapping') sections.add('原厂图层映射未导入');
    if (parent === 'facade' && n === 'link') sections.add('图层链接未导入');
    if (n === 'storage_place' && parent === 'storage_place_pool') {
      bank = integer(a.storage_id, 255, '场景库号'); place = integer(a.place_id, 255, '场景格号');
    }
    if (n === 'place' && (parent === 'storage_place' || parent === 'madrix_storage_place')) {
      if (addresses.has(bank * 256 + place)) throw new Error('工程含有重复场景地址');
      addresses.add(bank * 256 + place);
      slot = { bank, slot: place, name: '', effects: [], issues: [] }; layers = []; sceneScript = undefined; sceneFilter = undefined;
    }
    if (parent === 'place' && n === 'description' && slot) slot.name = a.value || '';
    if (n === 'effect' && parent === 'place' && slot) {
      const name = a.info || '未知效果', effect = types.get(name), initialIssues = slot.issues.length;
      slot.effects.push(name);
      if (effect === 'noteFlash' || effect === 'frequencyFlash') sections.add('需要在灯效参数中核对监听频率或音级');
      if (triggeredEffects.some(value => value === effect)) { slot.needsTriggers = true; sections.add('触发层需在灯箱触发板录入，外部触发端口未迁移'); }
      if (!effect) slot.issues.push('效果：' + name);
      layer = { name, initialIssues, colors: [], colorLists: 0, paint: { ...base, color: '#ffffff', effect: effect ?? 'solid', label: effectTitle(name), blend: 'normal', opacity: 1 } };
    }
    if (layer && slot) {
      if (layer.name === 'MAS Script' && path.includes('renderer_derived')) {
        if (n === 'script_text' && parent === 'script_wrapper') layer.generator = a.value || '';
        if (n === 'script_effect_running') layer.stopped = a.value === '0';
      }
      if (layer.paint.effect === 'morse') readSignal(layer, n, parent, a, slot);

      readTextFeatures(layer,n,parent,a);
      if (layer.paint.effect === 'simpleShape' || layer.paint.effect === 'shapeField') readFigure(layer,n,parent,a,sections);
      if (parent === 'facade' && n === 'mix_mode') {
        const mix = blends.get(a.info || '');
        if (slot.effects.length === 1) layer.paint.blend = 'normal'; else if (mix) layer.paint.blend = mix; else slot.issues.push('混合方式：' + (a.info || a.value));
      }
      if (parent === 'facade' && n === 'opacity') layer.paint.opacity = integer(a.value, 255, '图层亮度') / 255;
      if (parent === 'facade' && n === 'blind') layer.paint.hidden = a.value === '1';
      if (parent === 'facade' && n === 'user_name' && a.value) layer.paint.label = a.value.slice(0,128);
      if (parent === 'effect_feature_bpm_speed' && n === 'bpm_speed' && Number(a.value) > 0)
        layer.paint.periodMs = Math.max(100, Math.min(600000, Math.round(6000000 / Number(a.value))));
      if (n === 'color_list' && path.includes('renderer')) {
        layer.colorLists++;
        if (layer.colorLists > 1) sections.add('附加色表未导入');
      }
      if (n === 'color' && layer.colorLists <= 1 && path.includes('renderer') && (parent === 'effect_feature_base_color' || parent === 'color_list')) readColor(layer,a,sections);
    }
    if (['macro_effect','macro_storage_place','macro_main_output'].includes(n)) macro = { scope: n, active: a.info === 'macro running' };
    if (macro && n === macro.scope + '_running') macro.active = a.value === '1';
    if (macro && parent === 'script_wrapper' && n === 'script_text') macro.source = a.value || '';
    routes.open(n,parent,a);
    if (n === 'matrix_size' && parent === 'virtual_matrix_preferences' && matrix) matrix = matrixSize(a) ?? matrix;
    if (n === 'fixture_count' && parent === 'matrix_preferences') {
      matrix = matrixSize(a);
      if (!matrix) sections.add('超出灯箱范围的画布尺寸');
    }
    if (n === 'cuelist_entry' && parent === 'cuelist') {
      const duration = Number(a.ce_runtime);
      if (!Number.isInteger(duration) || duration <= 0 || cursor + duration > 86400000 ||
          Object.keys(a).some(k => k.startsWith('ce_') && !['ce_runtime','ce_storage','ce_place','ce_description','ce_fade','ce_fadetime'].includes(k))) {
        sequenceValid = false; sections.add('含外部触发、跳转或无固定时长的 Cue 列表');
      } else if (sequenceValid) {
        cues.push({ bank: integer(a.ce_storage ?? '0',255,'Cue 库号'), slot: integer(a.ce_place ?? '0',255,'Cue 格号'),
          start: cursor, duration, name: a.ce_description || '' });
        cursor += duration;
      }
    }
    if (n === 'timeline' || n === 'timeline_pool') sections.add('原厂多轨时间线未导入');
    if (n === 'filter' && (parent === 'place' || parent === 'renderer') && slot) {
      const filter = filters.get(a.info || '');
      if (!filter) slot.issues.push('滤镜：' + (a.info || a.value));
      else if (parent === 'place') sceneFilter = filter;
      else if (layer) layer.filter = filter;
    }
  });
  parser.on('closetag', tag => {
    const n = tag.name;
    patch.close(n);
    if (path.includes('chaser')) { path.pop(); return; }
    routes.close(n);
    if (macro && macro.scope === n) {
      if (macro.active) {
        try {
          const source = macro.source || '';
          const motion = compilePixelMotion(source);
          if (n === 'macro_effect' && layer && ['SCE Counter','SCE Ticker / Scrolling Text'].includes(layer.name) && /\b(?:SetText|StringTableSetString)\s*\(/.test(source)) {
            compileDisplayMacro(source); layer.displaySource = source;
          } else if (n === 'macro_effect' && layer && ['simpleShape','shapeField'].includes(layer.paint.effect) && /\bSetPosition\s*\(/.test(source)) {
            layer.paint.positionPath = readPositionPath(source);
          } else if (motion) {
            if (n !== 'macro_effect' || layer?.paint.effect !== 'rings') throw new Error('此位置宏需要波浪光环图层');
            layer.paint.centerMotion = motion;
          } else {
            const ops = compilePixelScript(source);
            if (n === 'macro_effect' && layer) layer.paint.postScript = ops;
            else if (n === 'macro_storage_place') sceneScript = ops;
            else if (n === 'macro_main_output') globalScript = ops;
          }
        } catch (error) {
          const message = '宏：' + (error instanceof Error ? error.message : String(error));
          if (slot) slot.issues.push(message); else sections.add('总输出' + message);
        }
      } else if (macro.source && macro.source.replace(/@\w+\s*=\s*"[^"]*"\s*;/g,'').replace(/void\s+\w+\s*\(\s*\)\s*\{\s*\}/g,'').trim()) sections.add('已停用宏的源文本未导入');
      macro = undefined;
    }
    if (n === 'effect' && layer && slot && path.at(-2) === 'place') {
      const parsed = finishLayer(layer, slot, sections);
      if (parsed && slot.issues.length === layer.initialIssues) layers.push(parsed);
      layer = undefined;
    }
    if (n === 'place' && slot && ['storage_place','madrix_storage_place'].includes(path.at(-2) || '')) {
      slot.name = (slot.name || slot.effects.map(effectTitle).join(' + ') || '空场景').slice(0,100);
      slot.issues = [...new Set(slot.issues)];
      if (sceneFilter) {
        sceneScript = [{op:'filter',kind:sceneFilter}, ...(sceneScript ?? [])];
        if (!pixelScriptSchema.safeParse(sceneScript).success) slot.issues.push('场景的整屏处理次数过多');
      }
      if (layers.length) {
        const converted = { ...base, ...(layers.some(l => l.blend === 'mask' || l.blend === 'negativeMask') ? {coverage: [0,0] as [number,number]} : {}), sceneName: slot.name, layers, script: pixelScriptSchema.safeParse(sceneScript).success ? sceneScript : undefined };
        if (slot.issues.length) slot.partial = converted; else slot.scene = converted;
      }
      if (slot.effects.length) slots.push(slot);
      slot = undefined;
    }
    path.pop();
  });
  const reader = stream.getReader(); let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read(); if (chunk.done) break;
      bytes += chunk.value.byteLength; if (bytes > limit) throw new Error('解压后的工程超过 128 MB');
      parser.write(decoder.decode(chunk.value, { stream: true }));
    }
    parser.write(decoder.decode()).close();
  } finally { await reader.cancel(); reader.releaseLock(); }
  const {stage,route} = routes.finish(patch.finish(sections));
  return { slots, ...(stage ? {stage} : {}), ...(route ? {route} : {}), cues: sequenceValid ? cues : [], ...(matrix ? { matrix } : {}), sections: [...sections], globalScript };
}
