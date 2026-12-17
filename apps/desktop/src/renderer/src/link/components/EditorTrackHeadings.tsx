import { useMemo } from 'react';
import { GalleryHorizontalEnd, Lightbulb, Music2, Sparkles, Video, MonitorPlay, Image } from 'lucide-react';
import { vjTrackOutputs, trackLayoutCommand, togglePictureTrackCommand, type EditorTracks, type LinkCommand } from '@tb/core/link';
import type { LinkMediaAsset, RundownItem, VisualLayer } from '@tb/schema';
import { Button } from '../ui';
import { LightingHeadings, type LightingTimelineProps } from './LightingTimeline';
import type { AudioEditor } from './useAudioEditor';
import { pictureBlockKeys, type PictureRows } from './picture-tracks';
import { TimelineLayerHeading } from './TimelineLayerHeading';
import type { TimelineViewport } from './useTimelineViewport';
import { useLayerReorder } from './useLayerReorder';

type Controls = {
  musicItem?: RundownItem | undefined; layers: VisualLayer[]; assets: LinkMediaAsset[]; durationMs: number;
  lighting?: LightingTimelineProps; pictureRows?: PictureRows; audioEditor?: AudioEditor;
  onTrackCommand: (command: LinkCommand) => void; onUpdateLayer: (layer: VisualLayer) => void; onDeleteLayer: (id: string) => void;
  onSelectAudio?: (id?: string) => void; onAddAudio?: () => void;
};

export function EditorTrackHeadings({ editor, order, positions, trackScroller }: {
  trackScroller?: TimelineViewport['trackScroller'];
  editor: Controls; order: string[]; positions: ReadonlyMap<string, number>;
}) {
  const { musicItem: item, audioEditor: audio, lighting, pictureRows, onTrackCommand } = editor;
  const layout = (): EditorTracks => ({
    order, locked: item?.editorTracks?.locked.filter(key => positions.has(key)) ?? [],
    groups: pictureRows?.rows.map(row => ({ id: row.id, blocks: row.blocks.flatMap(pictureBlockKeys) })) ?? []
  });
  const move = (id: string, target: number) => {
    if (item) onTrackCommand(trackLayoutCommand(item.id, layout(), { id, target }));
  };
  const reorder = useLayerReorder(order, move, trackScroller);
  const common = (id: string) => ({ id, position: positions.get(id)!, count: order.length, move, reorder });
  const lock = (id: string) => ({
    value: !!item?.editorTracks?.locked.includes(id),
    change: () => {
      if (!item) return;
      const next = layout();
      next.locked = next.locked.includes(id) ? next.locked.filter(key => key !== id) : [...next.locked, id];
      onTrackCommand(trackLayoutCommand(item.id, next));
    }
  });
  const stage = useMemo(() => vjTrackOutputs(item?.cues ?? []), [item?.cues]);
  const media = useMemo(() => {
    const assets = new Map(editor.assets.map(asset => [asset.id, asset.kind]));
    const kinds = new Map<string, LinkMediaAsset['kind']>();
    for (const clip of item?.referenceMediaClips ?? []) {
      const kind = assets.get(clip.assetId);
      if (clip.layerId && kind && kinds.get(clip.layerId) !== 'video') kinds.set(clip.layerId, kind);
    }
    return kinds;
  }, [editor.assets, item?.referenceMediaClips]);
  const track = lighting?.document.tracks.find(row => row.clips.some(clip => clip.id === lighting.selectedClipId)) ?? lighting?.document.tracks[0];
  const lightControl = (field: 'locked' | 'solo' | 'muted') => ({
    value: !!track?.[field], disabled: field !== 'locked' && !!track?.locked,
    change: () => {
      if (track && lighting) lighting.onChange({ ...lighting.document, tracks: lighting.document.tracks.map(row =>
        row.id === track.id ? { ...row, [field]: !track[field] } : row) }, '修改灯光轨道');
    }
  });
  return <>
    {!order.some(key => key.startsWith('a:')) ? null : audio?.tracks.length ? audio.tracks.map(track => {
      const id = 'a:' + track.id, locked = lock(id), busy = audio.controlsDisabled;
      return <TimelineLayerHeading {...common(id)} key={id} label={'音轨 · ' + track.title} icon={Music2}
        className="audio-heading" grip="audio-track-edit" lock={{ ...locked, disabled: audio.busy }} busy={audio.busy}
        select={() => { const segment = track.segments[0]!; audio.trackEditor(track).select(segment.id); editor.onSelectAudio?.(segment.id); }}
        mute={{ value: !!track.muted, disabled: busy || locked.value, change: () => void audio.mixTrack(track.id, 'muted') }}
        solo={{ value: !!track.solo, disabled: busy || locked.value, change: () => void audio.mixTrack(track.id, 'solo') }}
        remove={busy ? undefined : () => void audio.removeTrack(track.id)} />;
    }) : <div className="track-heading" data-track-position={positions.get('a:')} style={{ order: positions.get('a:') }}>
      {editor.onAddAudio && !item?.referenceAudio ?
        <Button size="sm" variant="ghost" icon={Music2} disabled={audio?.disabled} onClick={editor.onAddAudio}>添加音频</Button> :
        <Button size="sm" variant="ghost" icon={Music2} onClick={() => editor.onSelectAudio?.()}>歌曲音频</Button>}
    </div>}
    {editor.layers.map((layer, index) => {
      const id = 'v:' + layer.id, kind = media.get(layer.id);
      const output = stage.get(layer.id);
      const label = output ? output + ' · ' + layer.name : (kind === 'video' ? '视频' : kind === 'image' ? '图片' : kind === 'audio' ? '声音' : '机位') + '轨 ' + (index + 1);
      const control = (field: 'locked' | 'visible' | 'muted' | 'solo') => ({
        value: !!layer[field], disabled: field !== 'locked' && layer.locked,
        change: () => editor.onUpdateLayer({ ...layer, [field]: !layer[field],
          ...(field === 'solo' && !layer.solo && { visible: true }), ...(field === 'visible' && layer.visible && layer.solo && { solo: false }) })
      });
      return <TimelineLayerHeading {...common(id)} key={id} shortLabel={output} className="visual-layer-heading" grip="layer-name"
        label={label} icon={stage.has(layer.id) || kind === 'video' ? MonitorPlay : kind === 'image' ? Image : kind === 'audio' ? Music2 : Video}
        remove={() => editor.onDeleteLayer(layer.id)} lock={control('locked')} show={control('visible')} solo={control('solo')}
        mute={kind === 'video' || kind === 'audio' ? control('muted') : undefined} />;
    })}
    {lighting && (track ? <TimelineLayerHeading {...common('lighting')} className="lighting-heading" grip="lighting-grip"
      label={'灯光轨 · ' + track.name} icon={Lightbulb} lock={lightControl('locked')} mute={lightControl('muted')}
      solo={lighting.document.tracks.length > 1 ? lightControl('solo') : undefined}
      select={() => lighting.onSelect(track.id, track.clips[0]?.id ?? null)}
      remove={() => lighting.onChange({ ...lighting.document, tracks: lighting.document.tracks.filter(row => row.id !== track.id) }, '删除灯光轨道')} />
      : <LightingHeadings {...lighting} durationMs={editor.durationMs} rowOrder={positions.get('lighting')} />)}
    {pictureRows?.rows.map((row, index) => {
      const effect = row.kind === 'effect', enabled = row.blocks.some(block => !block.trackHidden);
      return <TimelineLayerHeading {...common(row.id)} key={row.renderKey ?? row.id} className="picture-heading"
        label={(effect ? '特效轨 ' : '转场轨 ') + (index + 1)} icon={effect ? Sparkles : GalleryHorizontalEnd}
        lock={lock(row.id)} select={() => pictureRows.select(row.blocks[0]!)}
        show={{ value: enabled, disabled: row.blocks.some(block => block.locked), change: () => {
          if (item) onTrackCommand(togglePictureTrackCommand(item.id, row.blocks.flatMap(pictureBlockKeys), enabled));
        } }} />;
    })}
  </>;
}
