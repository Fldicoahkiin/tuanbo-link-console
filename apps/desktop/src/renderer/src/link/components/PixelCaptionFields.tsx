import { useEffect, useState } from 'react';
import type { PixelCaption } from '@tb/schema';
import { encodePixelBytes } from '../view-models/pixel-materials';
import { Button, Select, TextInput } from '../ui';

function rasterize(text: string, height: number): Pick<PixelCaption, 'width' | 'height' | 'alpha'> {
  const canvas = new OffscreenCanvas(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成灯箱文字');
  const font = Math.max(1, Math.floor(height * 0.85)) + 'px "Microsoft YaHei", sans-serif';
  ctx.font = font;
  const width = Math.max(1, Math.ceil(ctx.measureText(text).width) + 1);
  if (width > 8192) throw new Error('文字过宽，请缩小字号或分成两段');
  canvas.width = width; ctx.font = font; ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, height / 2);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!;
  return { width, height, alpha: encodePixelBytes(alpha) };
}

export function PixelCaptionFields({ caption, matrixHeight, change }: {
  caption: PixelCaption | undefined; matrixHeight: number; change: (value: PixelCaption | undefined) => void;
}): JSX.Element {
  const [text, setText] = useState(caption?.text ?? ''), [height, setHeight] = useState(caption?.height ?? Math.min(matrixHeight, 32));
  const [error, setError] = useState('');
  useEffect(() => {
    setText(caption?.text ?? ''); setHeight(caption?.height ?? Math.min(matrixHeight, 32)); setError('');
  }, [caption?.text, caption?.height, matrixHeight]);
  return <details><summary>{caption ? '文字字幕 · ' + caption.text : '文字字幕'}</summary>
    <label>字幕文字<TextInput maxLength={256} value={text} onChange={e => setText(e.currentTarget.value)} /></label>
    <label>字高（像素）<TextInput type="number" min={1} max={64} value={height || ''} onChange={e => setHeight(e.currentTarget.valueAsNumber)} /></label>
    <Button size="sm" variant="secondary" disabled={!text.trim() || !Number.isInteger(height) || height < 1 || height > 64} onClick={() => {
      try { change({ color: '#ffffff', speed: 8, backwards: false, ...caption, text, ...rasterize(text, height) }); setError(''); }
      catch (reason) { setError(String(reason)); }
    }}>{caption ? '更新文字' : '添加文字'}</Button>
    {caption && <>
      <label>文字颜色<TextInput type="color" value={caption.color} onChange={e => change({ ...caption, color: e.currentTarget.value })} /></label>
      <label>每秒移动像素<TextInput type="number" min={0} max={1024} value={caption.speed} onChange={e => {
        if (e.currentTarget.validity.valid) change({ ...caption, speed: Number(e.currentTarget.value) });
      }} /></label>
      <label>滚动方向<Select aria-label="滚动方向" value={caption.backwards ? 'right' : 'left'} onChange={e => change({ ...caption, backwards: e.currentTarget.value === 'right' })}>
        <option value="left">向左</option><option value="right">向右</option></Select></label>
      <Button size="sm" variant="ghost" onClick={() => change(undefined)}>移除字幕</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
