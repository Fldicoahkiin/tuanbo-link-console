import { useEffect, useState } from 'react';
import type { PixelTrack } from '@tb/schema';
import { Button, Select, TextArea, TextInput } from '../ui';

type Patch = Pick<PixelTrack, 'depth' | 'points' | 'sliceOrder'>;
type Props = { track: PixelTrack; disabled: boolean; apply: (width: number, height: number, patch: Patch) => boolean };
export function PixelPatchFields({ track, disabled, apply }: Props): JSX.Element {
  const [open, setOpen] = useState(false);
  return <details onToggle={e => setOpen(e.currentTarget.open)}><summary>灯箱尺寸与三维配灯 · {track.width} × {track.height} × {track.depth ?? 1}</summary>
    {open && <PatchForm key={[track.width, track.height, track.depth, track.sliceOrder?.join(','), track.points?.length].join(':')} track={track} disabled={disabled} apply={apply} />}
  </details>;
}
function PatchForm({ track, disabled, apply }: Props): JSX.Element {
  const [mode, setMode] = useState(track.points ? 'points' : 'planes');
  const [notice, setNotice] = useState('');
  const [coordinates, setCoordinates] = useState('');
  useEffect(() => {
    setMode(track.points ? 'points' : 'planes');
    setCoordinates(track.points?.map(point => point.map(v => v + 1).join(',')).join('\n') ?? '');
  }, [track.points]);
  return <form onSubmit={e => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const width = Number(data.get('width')), height = Number(data.get('height')), depth = Number(data.get('depth'));
    const patch: Patch = { depth: depth > 1 ? depth : undefined, points: undefined, sliceOrder: undefined };
    if (mode === 'points') {
      const text = data.get('points');
      if (typeof text !== 'string') return;
      const lines = text.trim().split(/\r?\n/);
      const points: NonNullable<Patch['points']> = [];
      for (const [i, line] of lines.entries()) {
        const parts = line.trim().split(/[\s,，]+/);
        if (parts.length !== 3 || parts.some(part => !/^[1-9]\d*$/.test(part))) {
          setNotice('第 ' + (i + 1) + ' 行需要填写 X、Y、Z 三个从 1 开始的整数'); return;
        }
        points.push([Number(parts[0]) - 1, Number(parts[1]) - 1, Number(parts[2]) - 1]);
      }
      patch.points = points;
    } else {
      const text = data.get('order');
      const order = typeof text === 'string' ? text.trim() : '';
      if (order) patch.sliceOrder = order.split(/[\s,，]+/).map(Number);
    }
    setNotice(apply(width, height, patch) ? '配灯已应用到本节目' : '请检查坐标是否重复、超出尺寸，或接线层号是否完整');
  }}>
    <label>宽（像素）<TextInput name="width" required type="number" min={1} max={512} defaultValue={track.width} /></label>
    <label>高（像素）<TextInput name="height" required type="number" min={1} max={512} defaultValue={track.height} /></label>
    <label>深（层）<TextInput name="depth" required type="number" min={1} max={64} defaultValue={track.depth ?? 1} /></label>
    <label>像素排列<Select value={mode} onChange={e => setMode(e.currentTarget.value)}>
      <option value="planes">整层矩阵</option><option value="points">逐点配灯</option>
    </Select></label>
    {mode === 'planes' ? <label>接线层序<TextInput name="order" placeholder="留空按前到后接线" defaultValue={track.sliceOrder?.join(', ')} /></label>
      : <><label>接线坐标<TextArea name="points" rows={5} required placeholder={'1,1,1\n1,1,2'} value={coordinates} onChange={e => setCoordinates(e.currentTarget.value)} /></label>
        <p>按实际接线顺序每行填写 X、Y、Z，从 1 开始。只向列出的像素分配 DMX 地址。</p></>}
    <Button type="submit" variant="secondary" size="sm" disabled={disabled}>应用尺寸与配灯</Button>
    {notice && <p role="status">{notice}</p>}
  </form>;
}
