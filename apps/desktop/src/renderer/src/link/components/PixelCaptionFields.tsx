import { useEffect, useState } from 'react';
import { Bold, Italic, Trash2 } from 'lucide-react';
import { pixelCaptionRect } from '@tb/core/link';
import { pixelCanvasRectLimit, type PixelCaption, type PixelTrack } from '@tb/schema';
import { encodePixelBytes } from '../view-models/pixel-materials';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { Button, IconButton, Select, TextInput } from '../ui';

type CanvasSize = Pick<PixelTrack, 'width' | 'height'>;
type Lettering = Pick<PixelCaption, 'text' | 'fontFamily' | 'fontWeight' | 'fontStyle'>;
const commonFonts = ['Microsoft YaHei', 'SimHei', 'SimSun', 'KaiTi', 'Arial', 'Arial Black', 'Impact', 'Times New Roman'];
const fontNames: Record<string, string> = { 'Microsoft YaHei': '微软雅黑', SimHei: '黑体', SimSun: '宋体', KaiTi: '楷体' };

function rasterize(style: Lettering, matrixHeight: number): Pick<PixelCaption, 'width' | 'height' | 'alpha'> {
  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成灯箱文字');
  const font = (style.fontStyle ?? 'normal') + ' ' + (style.fontWeight ?? 'normal') + ' ' + Math.min(512, Math.max(64, matrixHeight * 2)) + 'px ' + JSON.stringify(style.fontFamily ?? commonFonts[0]) + ', sans-serif';
  ctx.font = font;
  const metrics = ctx.measureText(style.text);
  const left = Math.max(0, Math.ceil(metrics.actualBoundingBoxLeft));
  const ascent = Math.max(1, Math.ceil(metrics.actualBoundingBoxAscent));
  const glyphWidth = left + Math.max(1, Math.ceil(Math.max(metrics.width, metrics.actualBoundingBoxRight)));
  const glyphHeight = ascent + Math.max(0, Math.ceil(metrics.actualBoundingBoxDescent));
  const scale = Math.min(1, 8192 / glyphWidth, 512 / glyphHeight, Math.sqrt(500000 / (glyphWidth * glyphHeight)));
  const width = Math.max(1, Math.ceil(glyphWidth * scale)), height = Math.max(1, Math.ceil(glyphHeight * scale));
  canvas.width = width; canvas.height = height;
  ctx.scale(scale, scale); ctx.font = font;
  ctx.fillText(style.text, left, ascent);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!;
  return { width, height, alpha: encodePixelBytes(alpha) };
}

export function createPixelCaption(track: CanvasSize): PixelCaption {
  const style = { text: '文字', fontFamily: 'Microsoft YaHei', fontWeight: 'bold' as const };
  const mask = rasterize(style, track.height);
  const scale = Math.min(track.width * 0.8 / mask.width, track.height * 0.75 / mask.height);
  const width = mask.width * scale, height = mask.height * scale;
  return { ...style, ...mask, color: '#ffffff', speed: 0, backwards: false,
    rect: { x: (track.width - width) / 2, y: (track.height - height) / 2, width, height } };
}

export function PixelCaptionFields({ caption, track, change, showRemove = true }: {
  caption: PixelCaption; track: CanvasSize; showRemove?: boolean; change: (value: PixelCaption | undefined) => void;
}): JSX.Element {
  const [fonts, setFonts] = useState(commonFonts);
  const [text, setText] = useState(caption.text);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => { setText(caption.text); }, [caption.text]);
  function apply(style: Partial<Lettering>): void {
    try {
      const next = { ...caption, ...style };
      if (!next.text.trim()) return;
      const mask = rasterize(next, track.height);
      const rect = pixelCaptionRect(track, caption);
      const width = rect.width * (mask.width / mask.height) / (caption.width / caption.height);
      change({ ...next, ...mask, rect: { ...rect, width } }); setError('');
    } catch (reason) { setError(String(reason)); }
  }
  const box = pixelCaptionRect(track, caption);
  const currentHeight = Math.round(box.height * 100) / 100;
  const sizes = [...new Set([currentHeight, 2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512])].sort((a, b) => a - b);
  const family = caption.fontFamily ?? 'Microsoft YaHei';
  return <div className="pixel-type-tools" role="group" aria-label="文字样式">
    <TextInput id="pixel-caption-content" aria-label="文字内容" value={text} maxLength={256} onChange={event => {
      const value = event.currentTarget.value; setText(value);
      if (!('isComposing' in event.nativeEvent && event.nativeEvent.isComposing)) apply({ text: value });
    }} onCompositionEnd={event => apply({ text: event.currentTarget.value })} onBlur={() => { if (!text.trim()) setText(caption.text); }} />
    <Select width="auto" aria-label="字体" value={family} onChange={e => apply({ fontFamily: e.currentTarget.value })}>
      {[...new Set([family, ...fonts])].map(name => <option key={name} value={name} style={{ fontFamily: name }}>{fontNames[name] ?? name}</option>)}
    </Select>
    <Button size="sm" variant="ghost" disabled={loading} onClick={() => {
      setLoading(true);
      void linkDesktopViewModel.listPixelFonts().then(value => { setFonts(value); setError(''); })
        .catch((reason: unknown) => setError('读取本机字体失败：' + String(reason))).finally(() => setLoading(false));
    }}>{loading ? '读取中…' : '本机字体'}</Button>
    <Select aria-label="文字字高" width="auto" value={currentHeight} onChange={e => {
      const height = Number(e.currentTarget.value), width = box.width * height / box.height;
      change({ ...caption, rect: { ...box, height, width } });
    }}>{sizes.filter(height => box.width * height / box.height <= pixelCanvasRectLimit).map(height => <option key={height} value={height}>{height} px</option>)}</Select>
    <IconButton label="粗体" icon={Bold} size="sm" aria-pressed={caption.fontWeight === 'bold'} onClick={() => apply({ fontWeight: caption.fontWeight === 'bold' ? 'normal' : 'bold' })} />
    <IconButton label="斜体" icon={Italic} size="sm" aria-pressed={caption.fontStyle === 'italic'} onClick={() => apply({ fontStyle: caption.fontStyle === 'italic' ? 'normal' : 'italic' })} />
    <TextInput type="color" aria-label="文字颜色" value={caption.color} onChange={e => change({ ...caption, color: e.currentTarget.value })} />
    <Select width="auto" aria-label="文字滚动" value={!caption.speed ? 'still' : caption.backwards ? 'right' : 'left'} onChange={e => {
      const direction = e.currentTarget.value;
      change({ ...caption, speed: direction === 'still' ? 0 : caption.speed || 8, backwards: direction === 'right' });
    }}><option value="still">静止文字</option><option value="left">向左滚动</option><option value="right">向右滚动</option></Select>
    {!!caption.speed && <input aria-label="文字滚动速度" title={caption.speed + ' 像素/秒'} type="range" min={1} max={Math.max(64, caption.speed)} value={caption.speed} onChange={e => change({ ...caption, speed: e.currentTarget.valueAsNumber })} />}
    {showRemove && <IconButton label="移除文字" icon={Trash2} size="sm" onClick={() => change(undefined)} />}
    {error && <p role="alert">{error}</p>}
  </div>;
}
