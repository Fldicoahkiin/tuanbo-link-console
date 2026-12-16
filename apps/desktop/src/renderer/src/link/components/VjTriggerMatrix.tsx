import { useState } from 'react';
import { vjClipBeatSchema, type LinkMediaAsset, type VjConfiguration, type VjDeck } from '@tb/schema';
import { vjClipSpeed, vjLayerLabel, vjLayerOrder, type VjTimelineAction } from '@tb/core/link';
import { Button, Disclosure, Field, Select, Switch, TextInput } from '../ui';
import type { useVjMixer } from './VjMixer';

export type VjTriggerOptions = { loop: boolean; take: boolean };
type Props = {
  assets: readonly LinkMediaAsset[];
  missing: (id: string) => boolean;
  projectPath: string | null;
  selected: LinkMediaAsset | null;
  preview: (id: string) => void;
  schedule: ((action: VjTimelineAction) => boolean) | undefined;
  mixer: ReturnType<typeof useVjMixer>;
  options: VjTriggerOptions;
  onOptions: (options: VjTriggerOptions) => void;
  configuration: VjConfiguration;
  save: (value: VjConfiguration) => boolean;
};

export function VjTriggerMatrix({ assets, missing, projectPath, selected, preview, schedule, mixer, options, onOptions, configuration, save }: Props): JSX.Element {
  const [query, setQuery] = useState('');
  const { loop, take } = options;
  const mix = mixer.connected ? mixer.state.mix : configuration.mix;
  const decks = vjLayerOrder(mix);
  const columns = { gridTemplateColumns: `minmax(100px, 1fr) repeat(${decks.length}, minmax(var(--space-4), auto))` };
  const rows = assets.filter(asset => asset.kind !== 'audio' && asset.name.toLowerCase().includes(query.trim().toLowerCase()));
  const launch = (deck: VjDeck, asset: LinkMediaAsset): void => {
    if (projectPath) void mixer.launch(deck, asset, projectPath, loop, take, vjClipSpeed(configuration, asset.id));
  };
  return <div className="vj-matrix">
    <TextInput aria-label="筛选触发素材" placeholder="搜索素材" value={query} onChange={event => setQuery(event.currentTarget.value)} />
    <div className="vj-matrix-options">
      <Switch label="循环视频" checked={loop} onChange={event => onOptions({ ...options, loop: event.currentTarget.checked })} />
      <Switch label="触发时切到大屏" checked={take} onChange={event => onOptions({ ...options, take: event.currentTarget.checked })} />
    </div>
    <div className="vj-cue-list" role="group" aria-label="现场触发矩阵">
      <div className="vj-matrix-row vj-matrix-heading" style={columns}><span>素材</span>
        {decks.map(deck => <span key={deck} title={vjLayerLabel(mix, deck)}>{deck}</span>)}</div>
      {rows.map(asset => <div className="vj-matrix-row" key={asset.id} style={columns}>
        <Button variant="ghost" size="sm" title={asset.name} aria-pressed={selected?.id === asset.id} onClick={() => preview(asset.id)}>{asset.name}</Button>
        {decks.map(deck => <Button key={deck} size="sm" variant="secondary" aria-label={`${asset.name} · 播放到 ${deck}`}
          disabled={!mixer.connected || !projectPath || missing(asset.id)} onClick={() => launch(deck, asset)}>{deck}</Button>)}
      </div>)}
      {rows.length === 0 && <p className="vj-note">没有可触发的素材</p>}
    </div>
    {selected && selected.kind !== 'audio' && <div className="vj-live-input">
      <span className="vj-matrix-selected" title={selected.name}>{selected.name}</span>
      {selected.kind === 'video' && <VjBeatControls key={selected.id} assetId={selected.id} configuration={configuration} save={save} />}
      <div className="vj-deck-launchers">{decks.map(deck => <Button key={deck} size="sm" variant="secondary"
        disabled={!schedule || missing(selected.id)} onClick={() => schedule?.({
          id: crypto.randomUUID(), kind: 'vj.launch', label: `VJ ${deck} · ${selected.name}`, assetId: selected.id, deck, loop, take
        })}>在播放头加 {deck}</Button>)}</div>
    </div>}
  </div>;
}

export function VjBeatControls({ assetId, configuration, save }: { assetId: string; configuration: VjConfiguration; save: (value: VjConfiguration) => boolean }): JSX.Element {
  const entry = configuration.clips.find(clip => clip.assetId === assetId);
  const change = (next: typeof entry): void => {
    const clips = configuration.clips.filter(clip => clip.assetId !== assetId);
    if (next) clips.push(next);
    save({ ...configuration, clips });
  };
  return <Disclosure title="片段跟拍" description={entry ? `${entry.sourceBpm} BPM` : undefined}>
    <Switch label="按 BPM 调整播放速度" checked={Boolean(entry)}
      onChange={event => change(event.currentTarget.checked ? { assetId, sourceBpm: configuration.tempo, start: 'immediate' } : undefined)} />
    {entry && <>
      <Field stacked label="素材原始速度（BPM）">{field => <TextInput {...field} type="number" min={30} max={300}
        key={entry.sourceBpm} defaultValue={entry.sourceBpm} onBlur={event => {
          const next = vjClipBeatSchema.safeParse({ ...entry, sourceBpm: event.currentTarget.valueAsNumber });
          if (next.success && next.data.sourceBpm !== entry.sourceBpm) change(next.data);
        }} />}</Field>
      <Field stacked label="跟歌触发时机">{field => <Select {...field} value={entry.start} onChange={event => {
        const next = vjClipBeatSchema.safeParse({ ...entry, start: event.currentTarget.value });
        if (next.success) change(next.data);
      }}>
        <option value="immediate">时间线原位</option><option value="beat">下一拍</option><option value="bar">下一小节</option>
      </Select>}</Field>
    </>}
  </Disclosure>;
}
