import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { Eye, EyeOff, SkipBack, SkipForward, Trash2, X } from 'lucide-react';
import { Menu, MenuItem, MenuSeparator } from '../ui';
import { commandShortcut } from '../stores/shortcut-store';
import { deskSending, useDeskStatusStore } from '../stores/desk-status-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { useDocumentStore } from '../stores/document-store';
import type { KeyHandlers } from '../keys/key-router';
import { insideAudioSegment } from '@tb/core/link';
import { usePlayheadValue } from './editor-playhead';
import type { TimelineViewport } from './useTimelineViewport';
import type { ReferenceTimelineProps } from './ReferenceTimeline';
import { blockTitle, type Block } from './picture-tracks';
import { boxPart, useTimelineMarquee } from './timeline-marquee';
import { removeSelectionCommand, selectedTimelineParts, timelineSelectionKeys, type SelectedParts } from './timeline-selection';
import { bundleActions } from './clip-selection';
import { TimelineBundleItems } from './TimelineContextMenu';
import { pasteClipboard, type TimelineClipboard } from './timeline-commands';

type MenuState = { x: number; y: number; block?: Block; many?: boolean };
type Clipboard = { value: TimelineClipboard | null; copy: (target: TimelineClipboard) => void };

function contentSelection(props: ReferenceTimelineProps, clipboard: Clipboard, batch: ReadonlySet<string> | null, remove: () => boolean) {
  if (!batch || ![...batch].every(key => key.startsWith('clip:') || key.startsWith('cue:'))) return null;
  const bundle = () => {
    const { clips, cues } = selectedTimelineParts(props, batch);
    return { clips, cues, layers: props.layers.map(layer => layer.id) };
  };
  const actions = bundleActions(props.group, bundle, remove, data => clipboard.copy({ kind: 'bundle', bundle: data }));
  const paste = () => { if (clipboard.value) pasteClipboard(props, clipboard.value, props.playhead.read()); };
  const keys: KeyHandlers = { 'edit.copy': actions.copy, 'edit.cut': actions.cut, 'edit.duplicate': actions.duplicate, 'edit.paste': paste };
  return { actions, paste, keys };
}

/** Keep the existing inspector, clipboard and trim commands for homogeneous selections. */
function selectInInspector(props: ReferenceTimelineProps, parts: SelectedParts): boolean {
  const { clips, cues, blocks, audio, lights, count } = parts;
  if (!count) { props.onDeselect?.(); return true; }
  if (clips.length === count) { props.group.select(clips.map(clip => clip.id)); return true; }
  if (cues.length && count === 1) { props.onSelectCue(cues[0]!.id); return true; }
  if (blocks.length && count === 1) { props.pictureRows?.select(blocks[0]!); return true; }
  if (blocks.length === count && blocks.every(block => block.kind === 'effect')) {
    props.pictureRows?.selectEffects(blocks.map(block => block.key)); return true;
  }
  if (audio.length && count === 1) {
    const { track, segment } = audio[0]!;
    props.onSelectAudio?.(segment.id);
    props.audioEditor?.trackEditor(track).select(segment.id);
    return true;
  }
  if (lights.length === count && lights.every(point => point.clip === lights[0]?.clip) && props.lighting?.onSelectEvent) {
    const { track, clip, event } = lights[0]!;
    props.lighting.onSelectEvent(track.id, clip.id, event.id, lights.map(point => point.event.id));
    return true;
  }
  return false;
}

function requireEditableDesk() {
  const { project } = useDocumentStore.getState();
  if (!project?.desk || deskSending(useDeskStatusStore.getState().last) ||
    (project.playbackSource !== 'internal' && useRuntimeStore.getState().state !== 'idle')) {
    throw new Error('请先完成配灯，并停止跟随或实灯输出。');
  }
}

export function useAudioToolbarKeys(props: ReferenceTimelineProps, keys: KeyHandlers, batch: boolean) {
  const audioSelection = props.audioEditor?.selected;
  const audioEditable = !!audioSelection && !props.audioEditor?.disabled;
  const insideAudio = usePlayheadValue(props.playhead, at => audioEditable && insideAudioSegment(audioSelection, at));
  if (!audioEditable || insideAudio || batch) return { toolbarKeys: keys, audioEditable };
  const toolbarKeys = { ...keys };
  delete toolbarKeys['edit.split'];
  delete toolbarKeys['edit.trimLeft'];
  delete toolbarKeys['edit.trimRight'];
  return { toolbarKeys, audioEditable };
}

export function useTimelineSelection(props: ReferenceTimelineProps, viewport: TimelineViewport, clipboard: Clipboard, focus: () => void, seekX: (x: number) => void, seek: (ms: number) => void) {
  const enabled = !props.lightingWorkspace && props.workspaceMode !== 'pixel';
  const [selected, select] = useState<ReadonlySet<string> | null>(null);
  const [menu, show] = useState<MenuState | null>(null);
  const nativeFocus = !!(props.selectedCueId || props.selectedClipId || props.audioEditor?.selected || props.lighting?.selectedClipId);
  const batch = enabled && !nativeFocus ? selected : null;
  const audioReadOnly = batch ? [...batch].some(key => key.startsWith('audio:')) && props.audioEditor?.controlsDisabled
    : props.audioEditor?.selected && props.audioEditor.controlsDisabled;
  const deleteHint = audioReadOnly ? (props.audioEditor?.busy ? '音频处理完成后可删除' : '选区含音频，停止播放后可删除') : undefined;
  const current = () => batch ?? timelineSelectionKeys(props);
  const clear = () => { select(null); props.onDeselect?.(); };
  const dismiss = () => { show(null); focus(); };
  useEffect(() => { select(null); show(null); }, [props.musicItem]);
  useEffect(() => { if (nativeFocus) select(null); }, [nativeFocus]);
  const apply = (keys: Set<string>) => {
    const parts = selectedTimelineParts(props, keys);
    if (selectInInspector(props, parts)) select(null);
    else { props.onDeselect?.(); select(keys); }
  };
  const remove = () => {
    try {
      if (!batch) return false;
      const parts = selectedTimelineParts(props, batch);
      if (!parts.count || parts.count !== batch.size) throw new Error('选中的内容已经变化，请重新选择');
      const itemId = props.timelineState.itemId;
      if (parts.desk.length) requireEditableDesk();
      if (parts.audio.length) {
        if (!props.audioEditor || props.audioEditor.controlsDisabled) return false;
        void props.audioEditor.removeSegments(new Set(parts.audio.map(value => value.segment)), command => {
          if (parts.desk.length) requireEditableDesk();
          return removeSelectionCommand(itemId, parts, command);
        });
        return false;
      }
      return props.onTrackCommand(removeSelectionCommand(itemId, parts)) !== false;
    } catch (error) {
      props.onHint?.(error instanceof Error ? error.message : String(error), 'error');
      return false;
    }
  };
  const box = useTimelineMarquee(viewport, focus, current, apply, seekX);
  const toggled = useRef(false);
  const handlers = !enabled ? {} : {
    ...box.handlers,
    onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || !event.isPrimary) return;
      toggled.current = false;
      const element = boxPart(event.target);
      const key = element?.dataset.boxKey;
      if (!key) {
        if (batch && event.target instanceof Element && event.target.closest('.lighting-clip')) select(null);
        box.handlers.onPointerDownCapture(event);
        return;
      }
      if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (batch) select(null);
        return;
      }
      // Preserve contiguous Shift selection on a single media lane.
      if (event.shiftKey && key.startsWith('clip:') && !batch && props.selectedClipId && !props.pictureRows?.hasBlockFocus) return;
      event.preventDefault(); event.stopPropagation();
      focus();
      toggled.current = true;
      if (element.dataset.boxLocked === 'true') return;
      const next = new Set(current());
      if (!next.delete(key)) next.add(key);
      apply(next);
    },
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      if (toggled.current && event.detail) { event.preventDefault(); event.stopPropagation(); toggled.current = false; }
    },
    onContextMenuCapture(event: MouseEvent<HTMLDivElement>) {
      const key = boxPart(event.target)?.dataset.boxKey;
      if (!key) return;
      const many = (batch?.has(key) && batch.size > 1) || (key.startsWith('block:') && current().size > 1 && current().has(key));
      if (!many && batch) select(null);
      if (!many && !key.startsWith('block:') && !key.startsWith('desk:')) return;
      event.preventDefault(); event.stopPropagation();
      focus();
      const at = { x: event.clientX, y: event.clientY };
      if (many) show({ ...at, many: true });
      else if (key.startsWith('desk:')) { apply(new Set([key])); show({ ...at, many: true }); }
      else {
        const panel = props.pictureRows;
        const block = panel && [...panel.inline, ...panel.rows.flatMap(row => row.blocks)].find(entry => 'block:' + entry.key === key);
        if (block) { panel.select(block); show({ ...at, block }); }
      }
    }
  };
  const bundle = contentSelection(props, clipboard, batch, remove);
  const keys: KeyHandlers | undefined = batch ? { ...bundle?.keys, ...(!deleteHint && { 'edit.delete': remove }) } : undefined;
  const block = menu?.block, panel = props.pictureRows;
  const group = menu?.many ? selectedTimelineParts(props, current()) : null;
  const bounds = group?.bounds();
  const run = (action: () => void) => { dismiss(); action(); };
  const contextMenu = menu && <Menu label="时间线右键菜单" title={block ? blockTitle(block) : '已选 ' + (group?.count ?? 0) + ' 项内容'} x={menu.x} y={menu.y} onClose={dismiss}>
    {block && panel && <>
      <MenuItem icon={SkipBack} onSelect={() => run(() => seek(block.start))}>定位到开头</MenuItem>
      <MenuItem icon={SkipForward} onSelect={() => run(() => seek(block.start + block.duration))}>定位到结尾</MenuItem>
      {!('scene' in block) && <MenuItem icon={block.disabled ? Eye : EyeOff} disabled={block.locked} onSelect={() => run(() => panel.change(block, 'toggle'))}>
        {block.disabled ? '启用' : '停用'}{block.kind === 'effect' ? '特效' : '转场'}</MenuItem>}
      <MenuSeparator />
      <MenuItem icon={Trash2} danger disabled={block.locked} onSelect={() => run(() => panel.change(block, 'remove'))}>{block.kind === 'effect' ? '删除特效' : '移除转场'}</MenuItem>
    </>}
    {group && bounds && <>
      {bundle && <>
        <TimelineBundleItems group={bundle.actions} playhead={props.playhead} paste={bundle.paste} canPaste={!!clipboard.value} run={run} />
        <MenuSeparator />
      </>}
      <MenuItem icon={SkipBack} onSelect={() => run(() => seek(bounds.start))}>定位到选区开头</MenuItem>
      <MenuItem icon={SkipForward} onSelect={() => run(() => seek(bounds.end))}>定位到选区结尾</MenuItem>
      <MenuItem icon={X} onSelect={() => run(clear)}>取消选择</MenuItem>
      <MenuSeparator />
      <MenuItem icon={Trash2} danger shortcut={commandShortcut('edit.delete', 'timeline')} disabled={!!deleteHint} title={deleteHint ?? '删除选中的内容'}
        onSelect={() => run(() => { if (batch) remove(); else if (panel?.selected) panel.change(panel.selected, 'remove'); })}>删除选中的 {group.count} 项内容</MenuItem>
    </>}
  </Menu>;
  return { handlers, keys, deleteHint, clear, contextMenu, selection: box.preview ?? batch, rect: box.rect };
}
