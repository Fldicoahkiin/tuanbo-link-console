import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ProjectPlayer } from './ProjectPlayerControls';
import { useSelectedProgram } from '../useSelectedProgram';
import { useDocumentStore } from '../stores/document-store';
import { LatestPosition } from '../runtime/latest-position';
import { useMa2SyncStore } from '../stores/ma2-sync-store';
import type { LinkRuntimeCoordinator } from '../runtime/link-runtime-coordinator';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { EditorPlayhead } from './editor-playhead';
import { editorPlayRequest } from './play-buttons';
import { songInPlayer } from '../view-models/picture-on-air';
import { currentShowGate } from '../stores/show-state-store';

export function useEditorProgram(player: ProjectPlayer, external: boolean, notify: (message: string, tone?: 'info' | 'error') => void): string | null {
  const [selected, select] = useSelectedProgram(notify);
  const heldItemId = songInPlayer(player.state, external);
  useEffect(() => { if (heldItemId) select(heldItemId); }, [heldItemId, select]);
  return heldItemId ?? selected;
}

/** The editor owns only its stopped cursor; the formal player owns audio and output.
 * The playhead is an EditorPlayhead, outside React (0.5.9 E2): while 联动台播放 holds this
 * song it follows the player's clock once a frame, otherwise the editor's own cursor. */
export function useEditorTransport(player: ProjectPlayer, itemId: string | null, external: boolean,
  notify: (message: string, tone?: 'info' | 'error', key?: string) => void, previewCoordinator: LinkRuntimeCoordinator | null = null, localAudioReady = true) {
  const [playhead] = useState(() => new EditorPlayhead());
  const cursorRef = useRef(0);
  const [localTransport, setLocalTransport] = useState<'stopped' | 'playing' | 'paused'>('stopped');
  useEffect(() => { if (external) setLocalTransport('stopped'); }, [external]);
  const localPlaying = localTransport === 'playing';
  useEffect(() => { useMa2SyncStore.setState({ previewPlaying: localPlaying }); return () => { useMa2SyncStore.setState({ previewPlaying: false }); }; }, [localPlaying]);
  const [seeking, setSeeking] = useState(false);
  const seekQueue = useRef<LatestPosition | null>(null);
  const runningSeek = useRef<Promise<void> | null>(null);
  const dragPosition = useRef<number | null>(null);
  const resumeAfterSeek = useRef(false);
  useEffect(() => { setSeeking(false); return () => { seekQueue.current?.cancel(); seekQueue.current = null; runningSeek.current = null; dragPosition.current = null; }; }, [itemId, player.controller, previewCoordinator]);
  // The song 联动台播放 holds, as the picture marks see it (view-models/picture-on-air).
  const active = itemId !== null && songInPlayer(player.state, external) === itemId;
  // The player's clock shows while it holds this song and no seek is under way; the cursor otherwise.
  const following = active && !seeking;
  const view = player.view;
  const followRef = useRef(following);
  const activeRef = useRef(active);
  // A render reads the playhead as it draws (a server render too); the effect then tells the subscribers.
  playhead.place(following ? view.readClock().positionMs : cursorRef.current);
  useLayoutEffect(() => {
    followRef.current = following; activeRef.current = active;
    if (!following) { playhead.set(cursorRef.current); return; }
    const follow = (): void => { if (followRef.current) playhead.set(view.readClock().positionMs); };
    follow();
    return view.subscribeClock(follow);
  }, [active, following, playhead, view]);
  const playing = external ? active && player.state.status === 'playing' : localPlaying;
  const clock = player.controller?.clock;
  useEffect(() => { if (external && player.state.error) notify(player.state.error, 'error'); }, [external, player.state.error, notify]);
  useEffect(() => { if (external) notify(player.state.status === 'preparing' ? '' : player.state.notice ?? '', 'info', 'player-notice'); }, [external, player.state.notice, player.state.status, notify]);
  const report = (error: unknown): void => notify(error instanceof Error ? error.message : String(error), 'error');
  const reset = useCallback((startMs = 0) => {
    seekQueue.current?.cancel(); seekQueue.current = null; runningSeek.current = null; dragPosition.current = null; setSeeking(false); cursorRef.current = startMs; setLocalTransport('stopped');
    if (!activeRef.current) playhead.set(startMs);
  }, [playhead]);
  /** A seek starts: the cursor shows at once, before the render that stops following the clock. */
  const showSeek = (position: number): void => { followRef.current = false; setSeeking(true); playhead.set(position); };
  const setPlayheadMs = (position: number, pointer?: 'moving' | 'released' | 'cancelled'): void => {
    if (pointer === 'cancelled') {
      if (dragPosition.current === null) return;
      dragPosition.current = null; seekQueue.current?.cancel(); seekQueue.current = null; setSeeking(false);
      return;
    }
    if (pointer === 'released' && dragPosition.current === null || !pointer && !external && localPlaying && dragPosition.current !== null) return;
    const alreadyPlaced = !playing && pointer === 'released' && dragPosition.current === position && seekQueue.current === null;
    dragPosition.current = pointer === 'moving' ? position : null;
    cursorRef.current = position;
    if (playing && pointer === 'moving') { showSeek(position); return; }
    if (localPlaying && pointer === 'released') { playhead.set(position); setSeeking(false); return; }
    if (!followRef.current) playhead.set(position);
    if (alreadyPlaced || !itemId || !pointer && !external && localPlaying) return;
    if (!active) {
      if (!previewCoordinator) return;
      const gate = currentShowGate('editor.preview');
      if (gate.kind === 'wait') { notify(gate.message, 'info'); return; }
      showSeek(position);
      if (!seekQueue.current) {
        resumeAfterSeek.current = false;
        seekQueue.current = new LatestPosition(
          (target, current) => previewCoordinator.previewEditor(itemId, target, useDisplayPreferences.getState().preciseSeeking, current),
          () => { seekQueue.current = null; setSeeking(false); if (resumeAfterSeek.current) setPlaying(true); },
          // A failed picture preview must not cancel the operator's play. The program owns audio and
          // timecode and reports its picture separately; pause/stop still cancel the pending play.
          report);
      }
      seekQueue.current.push(position, pointer === 'moving');
      return;
    }
    if (!player.controller) return;
    const controller = player.controller;
    const item = useDocumentStore.getState().project?.rundown.find((entry) => entry.id === itemId);
    const endMs = item?.playback?.endMs || item?.referenceAudio?.durationMs;
    if (!endMs) return;
    const target = Math.max(item?.playback?.startMs ?? 0, Math.min(position, endMs - 1));
    showSeek(position);
    if (playing) {
      const request = controller.scrub(itemId, target, true);
      runningSeek.current = request;
      void request.catch(report).finally(() => {
        if (runningSeek.current !== request) return;
        runningSeek.current = null;
        if (dragPosition.current === null) setSeeking(false);
      });
      return;
    }
    if (!seekQueue.current) {
      resumeAfterSeek.current = playing;
      seekQueue.current = new LatestPosition(
        (position) => controller.scrub(itemId, position),
        () => { seekQueue.current = null; setSeeking(false); if (resumeAfterSeek.current) void controller.resume().catch(report); },
        (error) => { resumeAfterSeek.current = false; report(error); });
    }
    seekQueue.current.push(target, pointer === 'moving');
  };
  const setPlaying = (next: boolean): void => {
    if (next && !external && !localAudioReady) { notify('音频还没准备好，请确认文件还在，并等它加载完成', 'error'); return; }
    // A console write in progress finishes on its own; playing never waits for it (2026-10-26) and later syncs wait for stop.
    if (seekQueue.current) {
      if (active || !next) { resumeAfterSeek.current = next; return; }
      // A stopped-cursor picture can still be preparing a large video. Give the
      // program the cursor now. An obsolete preview may finish preparing but cannot seek.
      seekQueue.current.cancel(); seekQueue.current = null;
      previewCoordinator?.cancelEditorPreview(); setSeeking(false);
    }
    if (!external) { useMa2SyncStore.setState({ previewPlaying: next }); setLocalTransport(next ? 'playing' : 'paused'); return; }
    const controller = player.controller;
    if (!controller || !itemId) { if (next) notify('播放器还没准备好，请稍后再试', 'error'); return; }
    const item = useDocumentStore.getState().project?.rundown.find((entry) => entry.id === itemId);
    const request = editorPlayRequest(next, player.state.status, active, item?.playback?.startMs ?? 0, cursorRef.current);
    if (request?.kind === 'pause') void controller.pause().catch(report);
    else if (request?.kind === 'resume') void controller.resume().catch(report);
    else if (request?.kind === 'play') void controller.play(itemId, request.positionMs).catch(report);
  };
  const stop = (): void => { reset(); previewCoordinator?.cancelEditorPreview(); if (external) void player.controller?.stop().catch(report); };
  const stopForEdit = async (): Promise<void> => {
    if (!external || player.state.status !== 'paused') return;
    if (seekQueue.current) throw new Error('正在定位，请等定位完成后再编辑音频');
    cursorRef.current = playhead.read();
    await player.controller?.stop();
  };
  /** The show is being prepared: the play button and Space wait for it, so it never starts over (0.5.9). */
  const preparing = external && player.state.status === 'preparing';
  return { playhead, playing, localTransport, preparing, setPlayheadMs, setPlaying, reset, clock, stop, stopForEdit };
}
