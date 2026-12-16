import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Button, TextInput } from '../ui';
import { MadrixStorageFile, type LampColor } from './madrix-storage-file';

function colorHex(color: LampColor): string {
  return '#' + [color.r, color.g, color.b].map(value => value.toString(16).padStart(2, '0')).join('');
}

export function MaterialFileTools({ disabled, favorite, onCopy, onExport, onColor, onCueList }: {
  disabled: boolean; favorite: boolean; onCopy: () => void; onExport: () => void; onColor: (color: string) => void; onCueList: () => void;
}) {
  return <><details className="pixel-file-tools"><summary>素材文件</summary>
    <Button size="sm" variant="secondary" icon={Download} disabled={disabled} onClick={onExport}>导出素材</Button>
    {favorite && <Button size="sm" variant="ghost" disabled={disabled} onClick={onCopy}>另存收藏</Button>}
  </details><details><summary>MADRIX 文件</summary><StorageColors onColor={onColor} />
    <Button variant="secondary" onClick={onCueList}>编辑 Cue List CSV</Button></details></>;
}

function StorageColors({ onColor }: { onColor: (color: string) => void }): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [asset, setAsset] = useState<MadrixStorageFile | null>(null);
  const [name, setName] = useState(''), [index, setIndex] = useState(0), [, setRevision] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const thumb = asset?.thumbnail;
    if (thumb) canvas.current?.getContext('2d')?.putImageData(new ImageData(thumb.rgba, thumb.width, thumb.height), 0, 0);
  }, [asset]);
  const entry = asset?.count ? asset.color(index) : null;
  async function openFile(file: File): Promise<void> {
    setBusy(true); setError('');
    try {
      const next = await MadrixStorageFile.open(file, /\.mspz$/i.test(file.name));
      setAsset(next); setIndex(0); setName(file.name);
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }
  async function exportFile(): Promise<void> {
    if (!asset) return;
    setBusy(true); setError('');
    try {
      const url = URL.createObjectURL(await asset.export());
      const link = document.createElement('a');
      link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }
  return <div><label>灯效素材<input aria-label="打开灯效素材" type="file" disabled={busy} accept=".mspx,.mspz" onChange={e => {
    const file = e.currentTarget.files?.[0]; e.currentTarget.value = '';
    if (file) void openFile(file);
  }} /></label>
     {asset && <>
      <span>{name} · {asset.effects.length} 层 · {asset.count} 个可编辑灯色</span>
      {asset.thumbnail && <figure className="madrix-file-thumb"><canvas ref={canvas} width={asset.thumbnail.width} height={asset.thumbnail.height} /><figcaption>文件内置缩略图</figcaption></figure>}
      <p>{asset.effects.join(' · ')}</p>
      <p>可取用灯色制作本机素材，原文件的效果和宏保留在导出副本中。</p>
    </>}
    {entry && asset ? <div>
      <div>{entry.effect} · {index + 1} / {asset.count}</div>
      <Button variant="secondary" size="sm" disabled={!index} onClick={() => setIndex(index - 1)}>上一灯色</Button>
      <Button variant="secondary" size="sm" disabled={index + 1 >= asset.count} onClick={() => setIndex(index + 1)}>下一灯色</Button>
      <label>灯色<TextInput type="color" value={colorHex(entry.color)} onChange={e => {
        const rgb = parseInt(e.currentTarget.value.slice(1), 16);
        asset.change(index, { ...entry.color, r: rgb >>> 16, g: rgb >>> 8 & 255, b: rgb & 255 });
        setRevision(n => n + 1);
      }} /></label>
      <Button variant="secondary" onClick={() => onColor(colorHex(entry.color))}>用于素材主色</Button>
      <Button variant="secondary" disabled={busy} onClick={() => void exportFile()}>导出灯效副本</Button>
    </div> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}
