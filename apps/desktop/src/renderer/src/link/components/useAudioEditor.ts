import { useEffect, useMemo, useRef, useState } from 'react';
import { audioTracks, audioTracksEndMs, editedSongDurationMs, editReferenceAudioCommand, setReferenceAudioCommand, songBeats, songBeatsAtDensity, splitAudioSegments, updateAudioSegment, type LinkCommand } from '@tb/core/link';
import { referenceAudioSchema, type AudioBeatLevel, type AudioSegment, type AudioTrack, type RundownItem } from '@tb/schema';
import { songAudioEditWait, useDocumentStore } from '../stores/document-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { useShowStateStore } from '../stores/show-state-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { songBeatSnapPoints } from './timeline-snap-points';
import { useSongPadding } from './useSongPadding';

export const DEFAULT_TIMELINE_BEAT_LEVEL = 'dense' satisfies AudioBeatLevel;

/** The stop reply, playback state and show gate travel independently. Wait for the two mirrors
 * after a paused edit's one stop, without resending the stop or modifying a new playback. */
function waitForPausedRelease(itemId: string): Promise<void> {
  const waiting = (): boolean => {
    const runtime = useRuntimeStore.getState();
    return (!runtime.currentItemId || runtime.currentItemId === itemId) &&
      (runtime.state === 'paused' || runtime.state === 'stopping' ||
        (runtime.state === 'idle' && !!songAudioEditWait(itemId, useShowStateStore.getState().show)));
  };
  if (!waiting()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (): void => { clearTimeout(timeout); unsubscribeRuntime(); unsubscribeShow(); };
    const changed = (): void => { if (!waiting()) { done(); resolve(); } };
    const unsubscribeRuntime = useRuntimeStore.subscribe(changed);
    const unsubscribeShow = useShowStateStore.subscribe(changed);
    const timeout = setTimeout(() => {
      done();
      reject(new Error('还没收到节目停止的确认，音频没有修改。请确认停止后再试。'));
    }, 2000);
  });
}

export function useAudioEditor(item: RundownItem | null, projectPath: string | null, disabled: boolean, notify: (message: string, tone?: 'info' | 'error') => void, beforeEdit?: () => Promise<void>) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  // How densely the beats are shown and split at; decided here and never saved.
  const [level, setLevel] = useState<AudioBeatLevel>(DEFAULT_TIMELINE_BEAT_LEVEL);
  const [busy, setBusy] = useState(false);
  const processing = useRef(false);
  // Blank time before and after the music: the handles on the audio track and the inspector's fields (0.5.9 E15).
  const padding = useSongPadding(item, notify);
  const audio = item?.referenceAudio;
  useEffect(() => { setSelectedId(null); }, [item?.id]);
  const tracks = audio ? audioTracks(audio, item?.title) : [];
  const locked = (id: string) => item?.editorTracks?.locked.includes('a:' + id) === true;
  const activeTrack = tracks.find(track => track.id === selectedTrackId) ?? tracks[0];
  const segments = activeTrack?.segments ?? [];
  const selected = segments.find((segment) => segment.id === selectedId) ?? null;
  // The song's beats come from songBeats(item), the same as in the lighting workspace (useMusicBeatSegments); they
  // are recognised and cleared there, by the 音乐识别 panel of either page.
  const beats = item ? songBeats(item) : undefined;
  const shown = beats?.state === 'ready' ? songBeatsAtDensity(beats.beats, level) : null;
  const points = useMemo(() => shown ? shown.map(beat => beat.atMs) : [], [shown]);
  // What dragging, trimming and moving the playhead snap to: the beats drawn now and the section edges (0.5.9 E12).
  const snapPoints = songBeatSnapPoints(beats, level);
  const currentItem = (): RundownItem | undefined => useDocumentStore.getState().project?.rundown.find((entry) => entry.id === item?.id);
  const current = (): boolean => currentItem()?.referenceAudio === audio;
  const commit = (next: RundownItem['referenceAudio'], label: string, combine?: (command: LinkCommand) => LinkCommand): void => {
    if (!item || !current() || (combine && currentItem() !== item)) throw new Error('节目或音频已经变了，请重新操作');
    if (disabled || useRuntimeStore.getState().state !== 'idle') throw new Error('请停止播放后再应用音频修改');
    const edit = next ? editReferenceAudioCommand(item.id, next, label) : setReferenceAudioCommand(item.id, null);
    useDocumentStore.getState().execute(combine ? combine(edit) : edit);
  };
  const run = async (operation: () => void | Promise<void>): Promise<void> => {
    // A press can finish after the controls become read-only. Leave the playing song untouched.
    if (disabled || useRuntimeStore.getState().state === 'running') return;
    if (processing.current) { notify('请等待音频处理完成', 'info'); return; }
    processing.current = true; setBusy(true);
    try { await operation(); } catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
    finally { processing.current = false; setBusy(false); }
  };
  const render = async (next: AudioTrack[], label: string, combine?: (command: LinkCommand) => LinkCommand): Promise<void> => {
    for (const track of tracks) {
      if (locked(track.id) && !next.includes(track)) throw new Error('请先解锁音轨，再修改');
    }
    if (beforeEdit) {
      const paused = useRuntimeStore.getState().state === 'paused';
      await beforeEdit();
      if (paused && item) await waitForPausedRelease(item.id);
    }
    if (useRuntimeStore.getState().state !== 'idle') throw new Error('节目状态已经变化，音频没有修改。请停止播放后再试。');
    if (!audio || !projectPath) throw new Error('请先保存工程并添加歌曲音频');
    if (!next.length) {
      commit(undefined, label, combine);
      return;
    }
    // A song that lasts past its music keeps that silence after an edit (editedSongDurationMs); others end with it.
    const durationMs = editedSongDurationMs(audio, next);
    const rendered = referenceAudioSchema.parse(await linkDesktopViewModel.renderAudioSegments({ projectPath, source: next[0]!.source, segments: next[0]!.segments, tracks: next,
      ...(durationMs === undefined ? {} : { durationMs }) }));
    const latest = currentItem();
    if (tracks.some(track => !next.includes(track) && latest?.editorTracks?.locked.includes('a:' + track.id))) {
      throw new Error('音轨已锁定，这次修改没有应用');
    }
    commit(rendered, label, combine);
  };
  const selectTrack = (trackId: string, id: string | null): void => { setSelectedTrackId(trackId); setSelectedId(id); };
  const changeTrack = (trackId: string, next: AudioSegment[], label: string): Promise<void> => render(tracks.flatMap(track => track.id === trackId ? next.length ? [{ ...track, segments: next }] : [] : [track]), label);
  const split = (track: AudioTrack, timeMs: number): Promise<void> => run(async () => {
    const next = splitAudioSegments(track.segments, [timeMs]);
    if (next.length !== track.segments.length) await changeTrack(track.id, next, '分割音频片段');
  });
  const update = (track: AudioTrack, id: string, patch: Partial<Pick<AudioSegment, 'startMs' | 'durationMs' | 'sourceOffsetMs'>>): Promise<void> => run(async () => {
    const sourceAudio = { ...track.source, durationMs: audioTracksEndMs([track]), timeline: { source: track.source, segments: track.segments } };
    await changeTrack(track.id, updateAudioSegment(sourceAudio, id, patch), '编辑音频片段');
  });
  const remove = (track: AudioTrack, id: string | null): Promise<void> => run(async () => { await changeTrack(track.id, track.segments.filter(segment => segment.id !== id), '删除音频片段'); setSelectedId(null); });
  return {
    audio, padding, title: activeTrack?.title ?? '歌曲音频', tracks, activeTrackId: activeTrack?.id, segments, selected, selectedId, setSelectedId, level, setLevel, points, snapPoints,
    /** The song has beats saved. */
    hasBeats: beats?.state === 'ready', simpleBeats: beats?.state === 'ready' && beats.method === 'ibt', beatsStale: beats?.state === 'stale' ? beats.reason : null, busy, locked: !!activeTrack && locked(activeTrack.id), disabled: disabled || busy || (!!activeTrack && locked(activeTrack.id)),
    controlsDisabled: disabled || busy,
    mixTrack: (id: string, field: 'muted' | 'solo') => run(() => render(tracks.map(track => track.id !== id ? track :
      { ...track, [field]: !track[field], ...(!track[field] && { [field === 'solo' ? 'muted' : 'solo']: false }) }), field === 'muted' ? '切换音轨静音' : '切换音轨独奏')),
    trackEditor: (track: AudioTrack) => ({ audio: track.source, title: track.title, segments: track.segments, selectedId: activeTrack?.id === track.id ? selectedId : null, busy, disabled: disabled || busy || locked(track.id), select: (id: string | null) => selectTrack(track.id, id), update: (id: string, patch: Partial<Pick<AudioSegment, 'startMs' | 'durationMs' | 'sourceOffsetMs'>>) => update(track, id, patch), remove: () => remove(track, selectedId), split: (timeMs: number) => split(track, timeMs) }),
    removeSegments: (selection: ReadonlySet<AudioSegment>, combine: (command: LinkCommand) => LinkCommand) => run(async () => {
      const next = tracks.flatMap(track => {
        const segments = track.segments.filter(segment => !selection.has(segment));
        return segments.length === track.segments.length ? [track] : segments.length ? [{ ...track, segments }] : [];
      });
      if (next.length === tracks.length && next.every((track, i) => track === tracks[i])) throw new Error('音轨已经变化，请重新选择');
      await render(next, '删除选中的音频片段', combine);
    }),
    removeTrack: (id: string) => run(() => render(tracks.filter(track => track.id !== id), '删除音轨')),
    select: (id: string | null) => { setSelectedId(id); if (id) setSelectedTrackId(tracks.find(track => track.segments.some(segment => segment.id === id))?.id ?? null); },
    splitAtBeats: () => run(async () => {
      if (!audio || !activeTrack || !points.length) throw new Error('这首歌还没有节拍，先在「音乐识别」里识别一次');
      const next = splitAudioSegments(segments, points);
      if (next.length === segments.length) throw new Error('当前音轨内没有可切分的节拍点');
      await changeTrack(activeTrack.id, next, '按节拍切分音频');
    }),
    split: (timeMs: number) => activeTrack ? split(activeTrack, timeMs) : Promise.resolve(),
    update: (id: string, patch: Partial<Pick<AudioSegment, 'startMs' | 'durationMs' | 'sourceOffsetMs'>>) => activeTrack ? update(activeTrack, id, patch) : Promise.resolve(),
    remove: () => activeTrack && selected ? remove(activeTrack, selected.id) : Promise.resolve()
  };
}

export type AudioEditor = ReturnType<typeof useAudioEditor>;
