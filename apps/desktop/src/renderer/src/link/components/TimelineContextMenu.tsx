import { groupActions, type bundleActions, type ClipGroup } from './clip-selection';
import { Paintbrush, ClipboardPaste, Copy, CopyPlus, Scissors, Trash2, SkipBack, SkipForward, Volume2, VolumeX, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { resolveTimelineClipSpan, resolveTimelineCueSpan, timecodeToMilliseconds } from '@tb/core/link';
import type { LinkCue, MtcFrameRate, ReferenceMediaClip, VisualLayer } from '@tb/schema';
import { Menu, MenuItem, MenuSeparator } from '../ui';
import { usePlayheadMs, type EditorPlayhead } from './editor-playhead';
import { commandShortcut } from '../stores/shortcut-store';
import { clipboardSource, cutClip, cutTarget, pasteClipboard, trimToPlayhead, type TimelineClipboard, type TimelineTarget, type TrimSide } from './timeline-commands';

export type { TimelineClipboard, TimelineTarget };
export type TimelineContext = { target: TimelineTarget | null; x: number; y: number };
type Actions = {
  onPastePixel?: (cue: import('@tb/schema').PixelCue, at: number) => void;
  group: ClipGroup;
  onDeleteClip: (id: string) => void;
  onDeleteCue: (id: string) => void;
  onDuplicateClip: (id: string, at: number) => void;
  onPasteClip: (clip: ReferenceMediaClip, at: number) => void;
  onDuplicateCue: (id: string, at: number) => void;
  onSplitClip: (id: string, at: number) => void;
  onTrim: (target: TimelineTarget, start: number, duration: number) => void;
  onSetClipEmbeddedAudioEnabled: (id: string, enabled: boolean) => void;
};

export function TimelineBundleItems({ group, playhead, paste, canPaste, run }: {
  group: ReturnType<typeof bundleActions>; playhead: EditorPlayhead; paste: () => void; canPaste: boolean; run: (action: () => void) => void;
}) {
  return <>
    <MenuItem icon={Copy} shortcut={commandShortcut('edit.copy', 'timeline')} onSelect={() => run(group.copy)}>复制选中片段</MenuItem>
    <MenuItem icon={Scissors} shortcut={commandShortcut('edit.cut', 'timeline')} onSelect={() => run(group.cut)}>剪切选中片段</MenuItem>
    <MenuItem icon={CopyPlus} shortcut={commandShortcut('edit.duplicate', 'timeline')} onSelect={() => run(group.duplicate)}>在后方创建整组副本</MenuItem>
    <MenuItem icon={ClipboardPaste} shortcut={commandShortcut('edit.paste', 'timeline')} disabled={!canPaste} onSelect={() => run(paste)}>粘贴到播放头</MenuItem>
    <MenuItem icon={SkipForward} onSelect={() => run(() => group.move(playhead.read()))}>将整组移到播放头</MenuItem>
  </>;
}

export function TimelineContextMenu({ look, onCopyLook, context, clipboard, clips, cues, layers, frameRate, playhead, actions, onCopy, onSeek, onClose }: {
  look: ReferenceMediaClip['canvasTransform'] | null; onCopyLook: (look: ReferenceMediaClip['canvasTransform']) => void;
  context: TimelineContext; clipboard: TimelineClipboard | null; clips: ReferenceMediaClip[]; cues: LinkCue[]; layers: VisualLayer[];
  frameRate: MtcFrameRate; playhead: EditorPlayhead; actions: Actions;
  onCopy: (target: TimelineClipboard) => void; onSeek: (at: number) => void; onClose: () => void;
}): JSX.Element {
  // Open for a moment: it follows the playhead every frame, as it did before (0.5.9 E2).
  const playheadMs = usePlayheadMs(playhead);
  const target = context.target;
  const clip = target?.kind === 'clip' ? clips.find((entry) => entry.id === target.id) : undefined;
  const cue = target?.kind === 'cue' ? cues.find((entry) => entry.id === target.id) : undefined;
  const source = clip ?? cue;
  const span = clip ? resolveTimelineClipSpan(clip, frameRate) : cue?.durationMs !== undefined ? resolveTimelineCueSpan(cue, frameRate) : null;
  const startMs = span?.startMs ?? (cue ? timecodeToMilliseconds(cue.timecode, frameRate) : null);
  const locked = layers.some((layer) => layer.id === source?.layerId && layer.locked);
  const copied = clipboardSource(clipboard, clips, cues);
  const canPaste = clipboard?.kind === 'bundle' || Boolean(copied) && !layers.some((layer) => layer.id === copied?.layerId && layer.locked);
  const inside = span !== null && playheadMs > span.startMs && playheadMs < span.endMs;
  const run = (action: () => void): void => { onClose(); action(); };
  const duplicate = (item: TimelineTarget, at: number): void => { if (item.kind === 'clip') actions.onDuplicateClip(item.id, at); else actions.onDuplicateCue(item.id, at); };
  const trim = (side: TrimSide): void => { if (!target || !span) return; const trimmed = trimToPlayhead(span, playheadMs, side); actions.onTrim(target, trimmed.startMs, trimmed.durationMs); };
  // Cut: the same as Ctrl+X (timeline-commands `cutTarget`), for a picture clip.
  const cut = clip ? cutTarget({ clips, cues, layers, selectedClipId: clip.id }) : null;
  const pasteLook = (ids: string[]) => <MenuItem icon={Paintbrush} disabled={locked || !look} onSelect={() => {
    if (look) run(() => actions.group.editPicture(ids, { transform: look }));
  }}>粘贴画面属性{ids.length > 1 ? '到选中片段' : ''}</MenuItem>;
  if (clip && actions.group.selected.has(clip.id) && actions.group.selected.size > 1) {
    const group = groupActions({ group: actions.group, clips, layers, selectedClipId: clip.id, frameRate }, bundle => onCopy({ kind: 'bundle', bundle }));
    return <Menu x={context.x} y={context.y} label="时间线右键菜单" title={`已选 ${actions.group.selected.size} 个素材片段`} onClose={onClose}>
      <TimelineBundleItems group={group} playhead={playhead} canPaste={canPaste} run={run}
        paste={() => { if (clipboard) pasteClipboard({ ...actions, clips }, clipboard, playhead.read()); }} />
      {pasteLook([...actions.group.selected])}
      <MenuSeparator />
      <MenuItem icon={Scissors} shortcut={commandShortcut('edit.split', 'timeline')} onSelect={() => run(() => group.cutAt(playheadMs, 'split'))}>在播放头分割选中片段</MenuItem>
      <MenuItem icon={ChevronsLeft} shortcut={commandShortcut('edit.trimLeft', 'editor')} onSelect={() => run(() => group.cutAt(playheadMs, 'start'))}>将选中片段的开头修剪至播放头</MenuItem>
      <MenuItem icon={ChevronsRight} shortcut={commandShortcut('edit.trimRight', 'editor')} onSelect={() => run(() => group.cutAt(playheadMs, 'end'))}>将选中片段的结尾修剪至播放头</MenuItem>
      <MenuSeparator />
      <MenuItem icon={Trash2} danger shortcut={commandShortcut('edit.delete', 'timeline')} onSelect={() => run(group.remove)}>删除选中片段</MenuItem>
    </Menu>;
  }
  const name = clip?.label ?? cue?.actions.find((action) => action.kind === 'obs.setProgramScene')?.sceneName ?? cue?.name ?? '时间线';
  return <Menu x={context.x} y={context.y} label="时间线右键菜单" title={locked ? `${name} · 已锁定` : name} onClose={onClose}>
    {target && source ? <>
      <MenuItem icon={Copy} shortcut={commandShortcut('edit.copy', 'timeline')} onSelect={() => run(() => onCopy(target))}>复制</MenuItem>
      {cut ? <MenuItem icon={Scissors} shortcut={commandShortcut('edit.cut', 'timeline')} disabled={cut === 'locked'} onSelect={() => { if (cut !== 'locked') run(() => cutClip(cut, onCopy, actions.onDeleteClip)); }}>剪切</MenuItem> : null}
      <MenuItem icon={CopyPlus} shortcut={commandShortcut('edit.duplicate', 'timeline')} disabled={locked} onSelect={() => run(() => duplicate(target, span?.endMs ?? startMs ?? playheadMs))}>{span ? '在后方创建副本' : '在原位置创建副本'}</MenuItem>
    </> : null}
    <MenuItem icon={ClipboardPaste} shortcut={commandShortcut('edit.paste', 'timeline')} disabled={!canPaste} onSelect={() => { if (clipboard) run(() => pasteClipboard({ ...actions, clips }, clipboard, playheadMs)); }}>粘贴到播放头</MenuItem>
    {target && source ? <>
      <MenuSeparator />
      {clip ? <><MenuItem icon={Paintbrush} onSelect={() => run(() => onCopyLook(clip.canvasTransform))}>复制画面属性</MenuItem>{pasteLook([clip.id])}</> : null}
      {clip && span ? <MenuItem icon={Scissors} shortcut={commandShortcut('edit.split', 'timeline')} disabled={locked || !inside} onSelect={() => run(() => actions.onSplitClip(clip.id, playheadMs))}>在播放头分割</MenuItem> : null}
      {span ? <>
        <MenuItem icon={ChevronsRight} shortcut={commandShortcut('edit.trimLeft', 'editor')} disabled={locked || !inside} onSelect={() => run(() => trim('start'))}>将开头修剪至播放头</MenuItem>
        <MenuItem icon={ChevronsLeft} shortcut={commandShortcut('edit.trimRight', 'editor')} disabled={locked || !inside} onSelect={() => run(() => trim('end'))}>将结尾修剪至播放头</MenuItem>
      </> : null}
      <MenuItem icon={SkipBack} disabled={startMs === null} onSelect={() => { if (startMs !== null) run(() => onSeek(startMs)); }}>{span ? '定位到开头' : '定位到触发点'}</MenuItem>
      {span ? <MenuItem icon={SkipForward} onSelect={() => run(() => onSeek(span.endMs))}>定位到结尾</MenuItem> : null}
      {clip ? <MenuItem icon={clip.embeddedAudioEnabled === false ? Volume2 : VolumeX} disabled={locked} onSelect={() => run(() => actions.onSetClipEmbeddedAudioEnabled(clip.id, clip.embeddedAudioEnabled === false))}>{clip.embeddedAudioEnabled === false ? '开启素材原声' : '关闭素材原声'}</MenuItem> : null}
      <MenuSeparator />
      <MenuItem icon={Trash2} danger shortcut={commandShortcut('edit.delete', 'timeline')} disabled={locked} onSelect={() => run(() => { if (clip) actions.onDeleteClip(clip.id); else if (cue) actions.onDeleteCue(cue.id); })}>删除</MenuItem>
    </> : null}
  </Menu>;
}
