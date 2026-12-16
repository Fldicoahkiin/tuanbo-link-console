import { useEffect, useState } from 'react';
import type { PixelMaterial } from '@tb/schema';
import { pixelMaterialLibrary, type MaterialEntry } from '../stores/pixel-material-library';
import { dragPixelMaterial } from './pixel-timeline-actions';
import { Button, TextInput } from '../ui';

export function PixelMixScenes({ material, recall, onSave }: { material: PixelMaterial; onSave: (name: string) => void; recall: (value: PixelMaterial) => void }) {
  const [entries, setEntries] = useState<MaterialEntry[]>([]);
  const [name, setName] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void pixelMaterialLibrary.list().then(list => { if (active) setEntries(list.filter(row => row.id.startsWith('mix:'))); },
      reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, []);
  async function save() {
    setBusy(true); setError('');
    const title = name.trim() || material.name;
    try {
      const id = await pixelMaterialLibrary.save({ ...material, name: title }, 'mix:' + crypto.randomUUID());
      setEntries(list => [...list, { id, name: title }]); setName(''); onSave(title);
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }
  async function load(id: string) {
    setBusy(true); setError('');
    try { recall(await pixelMaterialLibrary.load(id)); }
    catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }
  return <section className="lamp-mix-scenes" aria-label="混合场景库"><h3>混合场景</h3>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <TextInput aria-label="场景名称" placeholder={material.name} maxLength={100} value={name} onChange={e => setName(e.target.value)} />
      <Button size="sm" variant="secondary" type="submit" disabled={busy}>保存为新场景</Button>
    </form>
    {entries.map(entry => <Button size="sm" variant="ghost" key={entry.id} disabled={busy} draggable={!busy} title="拖到下方灯箱轨道，在目标时间松开" onDragStart={event => dragPixelMaterial(event, entry.id)} onClick={() => void load(entry.id)}>{entry.name}</Button>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
