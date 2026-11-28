import { useState } from 'react';
import { Save } from 'lucide-react';
import { selectedCueDestinationSchema, selectedCueReceiptSchema, type SelectedCueDestination } from '@tb/schema';
import { z } from 'zod';
import { Button, Dialog, Notice, Select, TextInput } from '../ui';

const recordSchema = selectedCueReceiptSchema.extend({ show: z.string(), name: z.string() });
type SavedCue = z.infer<typeof recordSchema>;
const recordKey = 'tblink.selected-light.last-saved-cue';

export function cueLocation({page, slot}: SelectedCueDestination) {
  return `${slot < 101 ? 'Fader' : 'Button'} 第 ${page} 页 · ${slot} 号`;
}

export function useSavedEffectCue() {
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<SavedCue | null>(() => {
    try {
      const raw = localStorage.getItem(recordKey);
      return raw ? recordSchema.parse(JSON.parse(raw)) : null;
    } catch (error) { console.warn('上次保存 Cue 的位置无法读取', error); return null; }
  });
  function remember(value: SavedCue) {
    setLast(value);
    try { localStorage.setItem(recordKey, JSON.stringify(value)); }
    catch (cause) { throw new Error('Cue 已存入控台，本机未能记住位置 · ' + cueLocation(value), { cause }); }
  }
  async function save(target: SelectedCueDestination, preview: { id: string; show: string; name: string }, confirmed: (sequence: number) => void) {
    setSaving(true);
    try {
      const receipt = await window.tbLink.saveSelectedLightCue({ id: preview.id, ...target });
      confirmed(receipt.sequence);
      remember({ ...receipt, show: preview.show, name: preview.name });
    } finally { setSaving(false); }
  }
  return { last, saving, save };
}

export function EffectCueDestination({open, initial, busy, wait, error, onClose, onSave}: {
  open: boolean; initial: SelectedCueDestination | null; busy: boolean; wait: string; error: string;
  onClose: () => void; onSave: (target: SelectedCueDestination) => void;
}) {
  const [button, setButton] = useState((initial?.slot ?? 1) >= 101);
  const [page, setPage] = useState(String(initial?.page ?? 1));
  const [slot, setSlot] = useState(String(initial?.slot ?? 1));
  if (!open) return null;
  const min = button ? 101 : 1, max = button ? 190 : 90;
  const target = selectedCueDestinationSchema.safeParse({ page: Number(page), slot: Number(slot) });
  const valid = target.success && target.data.slot >= min && target.data.slot <= max;
  return <Dialog title="保存 Cue 到执行器" size="sm" onClose={() => { if (!busy) onClose(); }}
    description="选择空位，将联动台发出的效果存为独立 Sequence 的 Cue 1。在控台上微调后的效果，请用 MA2 的 Store 保存。"
    actions={<><Button disabled={busy} onClick={onClose}>取消</Button>
      <Button variant="primary" icon={Save} disabled={busy || Boolean(wait) || !valid}
        onClick={() => { if (valid) onSave(target.data); }}>{busy ? '正在核对并保存…' : '确认保存'}</Button></>}>
    <fieldset className="fx-fields" disabled={busy}>
      <label>执行器区域<Select value={button ? 'button' : 'fader'} onChange={e => {
        const next = e.target.value === 'button'; setButton(next); setSlot(String(next ? 101 : 1));
      }}><option value="fader">Fader 推杆</option><option value="button">Button 按键</option></Select></label>
      <label>页码<TextInput type="number" min={1} max={9999} value={page} onChange={e => setPage(e.target.value)}/></label>
      <label>编号（{min}–{max}）<TextInput type="number" min={min} max={max} value={slot} onChange={e => setSlot(e.target.value)}/></label>
    </fieldset>
    <p>{valid ? cueLocation(target.data) : `页码可填 1–9999，编号可填 ${min}–${max}。`}</p>
    {wait && !busy && <Notice>{wait}</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
  </Dialog>;
}
