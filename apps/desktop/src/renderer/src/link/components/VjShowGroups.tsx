import { useState } from 'react';
import type { LinkMediaAsset, VjConfiguration, VjDeck, VjGroup } from '@tb/schema';
import { vjGroupMedia, vjLayerLabel, vjLayerOrder, vjLayerSettings, type VjTimelineAction } from '@tb/core/link';
import { Button, Disclosure, Field, Select, Switch, TextInput } from '../ui';
import type { useVjMixer } from './VjMixer';
import { VjRegionControls } from './VjRegionControls';
import type { VjCanvasPreview } from './VjSourceLook';

export function VjShowGroups({ configuration, assets, projectPath, mixer, save, schedule, preview }: {
  configuration: VjConfiguration; assets: readonly LinkMediaAsset[]; projectPath: string | null;
  mixer: ReturnType<typeof useVjMixer>; save: (value: VjConfiguration) => boolean;
  schedule: ((action: VjTimelineAction) => boolean) | undefined;
  preview: VjCanvasPreview;
}): JSX.Element {
  const [editing, setEditing] = useState<VjGroup | null>(null);
  const [tempo, setTempo] = useState(String(configuration.tempo));
  const configureTempo = (): void => {
    const next = Number(tempo);
    if (next >= 30 && next <= 300 && next !== configuration.tempo) save({ ...configuration, tempo: next });
  };
  const updateGroup = (draft: VjGroup): void => {
    const live = mixer.state.mix;
    const required = [...draft.slots.map(slot => slot.deck), ...(draft.screens ?? []).flatMap(screen =>
      screen.regions.flatMap(region => region.source?.kind === 'layer' ? [region.source.deck] : []))];
    const mix = draft.mix ?? (mixer.connected && required.every(deck => vjLayerSettings(live, deck)) ? live : configuration.mix);
    const group = { ...draft, name: draft.name.trim(), mix };
    if (!group.name || (!group.slots.length && !group.screens?.length)) return;
    const groups = configuration.groups.some(entry => entry.id === group.id)
      ? configuration.groups.map(entry => entry.id === group.id ? group : entry) : [...configuration.groups, group];
    if (save({ ...configuration, groups })) setEditing(null);
  };
  return <div className="vj-live-input" aria-label="VJ 换场">
    <Field stacked label="现场速度（BPM）">{field => <TextInput {...field} type="number" min={30} max={300}
      value={tempo} onChange={event => setTempo(event.currentTarget.value)} onBlur={configureTempo} />}</Field>
    <Button size="sm" variant="primary" disabled={configuration.groups.length >= 64}
      onClick={() => setEditing({ id: crypto.randomUUID(), name: '', slots: [], screens: configuration.screens.length ? configuration.screens : undefined })}>新建换场</Button>
    {editing && <VjGroupEditor key={editing.id} group={editing} setGroup={setEditing} assets={assets} projectPath={projectPath}
      configuration={configuration} preview={preview} onSave={() => updateGroup(editing)} />}
    {configuration.groups.map(group => <div key={group.id} className="vj-live-input">
      <strong>{group.name}</strong>
      {!!group.screens?.length && <p className="vj-note">含 {group.screens.length} 个屏幕配置</p>}
      <div className="vj-deck-launchers">
        <Button size="sm" variant="primary" disabled={!projectPath || !mixer.connected || mixer.busy || !mixer.state.outputs.some(output => output.confirmed)}
          onClick={() => { if (projectPath) void mixer.launchGroup(vjGroupMedia({ mediaAssets: [...assets], vj: configuration }, projectPath, group.id)); }}>整组上屏</Button>
        <Button size="sm" variant="secondary" disabled={!schedule}
          onClick={() => schedule?.({ kind: 'vj.group', id: crypto.randomUUID(), label: group.name, groupId: group.id })}>加到播放头</Button>
        <Button size="sm" variant="secondary" onClick={() => setEditing(group)}>编辑</Button>
        <Button size="sm" variant="ghost" onClick={() => save({ ...configuration, groups: configuration.groups.filter(entry => entry.id !== group.id) })}>移除换场</Button>
      </div>
    </div>)}
  </div>;
}

function VjGroupEditor({ group, setGroup, assets, projectPath, configuration, onSave, preview }: {
  group: VjGroup; setGroup: (value: VjGroup | null) => void; assets: readonly LinkMediaAsset[];
  projectPath: string | null; configuration: VjConfiguration; onSave: () => void; preview: VjCanvasPreview;
}): JSX.Element {
  const [screenIndex, setScreenIndex] = useState<number | null>(null);
  const [regionId, setRegionId] = useState<string | null>(null);
  const mix = group.mix ?? configuration.mix;
  const screen = group.screens?.find(entry => entry.index === screenIndex) ?? group.screens?.[0];
  const region = screen?.regions.find(entry => entry.id === regionId) ?? screen?.regions[0];
  const update = (deck: VjDeck, assetId: string, loop: boolean): void => {
    const slots = group.slots.filter(entry => entry.deck !== deck);
    if (assetId) slots.push({ deck, assetId, loop });
    setGroup({ ...group, slots });
  };
  return <div className="vj-live-input">
    <Field stacked label="换场名称">{field => <TextInput {...field} value={group.name} maxLength={120}
      onChange={event => setGroup({ ...group, name: event.currentTarget.value })} />}</Field>
    {vjLayerOrder(mix).map(deck => {
      const slot = group.slots.find(entry => entry.deck === deck);
      return <div className="vj-live-input" key={deck}>
        <Field stacked label={vjLayerLabel(mix, deck)}>{field => <Select {...field} value={slot?.assetId ?? ''}
          onChange={event => update(deck, event.currentTarget.value, slot?.loop ?? true)}>
          <option value="">清空此层</option>
          {assets.filter(asset => asset.kind !== 'audio').map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </Select>}</Field>
        {slot && assets.some(asset => asset.id === slot.assetId && asset.kind === 'video') && <Switch
          label={`图层 ${deck} 循环`} checked={slot.loop} onChange={event => update(deck, slot.assetId, event.currentTarget.checked)} />}
      </div>;
    })}
    <Disclosure title="换场屏幕与区域" description={group.screens?.length ? `${group.screens.length} 个屏幕` : undefined}>
      <div className="vj-deck-launchers">
        <Button size="sm" variant="secondary" disabled={!configuration.screens.length}
          onClick={() => setGroup({ ...group, screens: configuration.screens, mix: undefined })}>使用当前屏幕配置</Button>
        <Button size="sm" variant="secondary" disabled={!group.screens?.length}
          onClick={() => setGroup({ ...group, screens: undefined })}>保留现场屏幕配置</Button>
      </div>
      {screen && region && <>
        <Field stacked label="换场屏幕">{field => <Select {...field} value={screen.index}
          onChange={event => { setScreenIndex(Number(event.currentTarget.value)); setRegionId(null); }}>
          {group.screens?.map(entry => <option key={entry.index} value={entry.index}>{entry.display?.name ?? `显示器 ${entry.index + 1}`}</option>)}
        </Select>}</Field>
        <Field stacked label="换场区域">{field => <Select {...field} value={region.id} onChange={event => setRegionId(event.currentTarget.value)}>
          {screen.regions.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </Select>}</Field>
        <VjRegionControls key={`${screen.index}:${region.id}`} region={region} disabled={false} assets={assets} mix={mix} projectPath={projectPath} preview={preview}
          update={next => setGroup({ ...group, screens: group.screens?.map(entry => entry.index === screen.index
            ? { ...entry, regions: entry.regions.map(item => item.id === next.id ? next : item) } : entry) })} />
      </>}
    </Disclosure>
    <div className="vj-deck-launchers">
      <Button size="sm" variant="primary" disabled={!group.name.trim() || (!group.slots.length && !group.screens?.length)} onClick={onSave}>保存换场</Button>
      <Button size="sm" variant="secondary" onClick={() => setGroup(null)}>取消</Button>
    </div>
  </div>;
}
