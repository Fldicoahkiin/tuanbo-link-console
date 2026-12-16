import { useCallback, useEffect, useRef, type MouseEvent, type RefObject, type ReactNode } from 'react';
import './timeline-toolbar.css';
import { Field, IconButton, MenuButton, MenuItem, MenuNote, Select } from '../ui';
import { TimelinePanelButton } from './TimelinePanelButton';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Magnet,
  SlidersHorizontal,
  Maximize2,
  Pause,
  Play,
  Square,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { MtcFrameRate } from '@tb/schema';
import { playbackFramesPerSecond } from '@tb/core/link';
import { createPortal } from 'react-dom';
import { MIN_TIMELINE_PIXELS_PER_SECOND, MAX_TIMELINE_PIXELS_PER_SECOND, clampTimelineTime, formatTimelineTimecode, snapTimelineTime } from './timeline-geometry';
import type { ReferenceWaveformSource } from './ReferenceWaveform';
import { usePreviewMediaLifecycle } from './usePreviewMediaLifecycle';
import { keysBackToTimeline, nextEditPoint, previousEditPoint } from './timeline-commands';
import { usePlayheadPaint, type EditorPlayhead } from './editor-playhead';
import { commandKeyLabel, useKeyNames } from '../stores/shortcut-store';
import type { CommandId, KeyScope } from '../keys/keymap';

/** `text` with the keys that do it now, as the key table says (`（Esc 或 Shift+Esc）`); `text` alone without one. */
function withKey(text: string, id: CommandId, scope: KeyScope): string {
  const keys = commandKeyLabel(id, scope);
  return keys ? `${text}（${keys}）` : text;
}

/** The editor's main keys under the 「定位」 menu, from the key table. */
function keyNote(transport: KeyScope): ReactNode {
  const lines = ([['transport.playPause', transport, '播放 / 暂停'], ['transport.prevFrame', transport, '上一帧'], ['transport.nextFrame', transport, '下一帧'],
    ['edit.split', 'timeline', '在播放头分割'], ['edit.copy', 'timeline', '复制'], ['edit.paste', 'timeline', '粘贴']] as const)
    .map(([id, scope, text]) => [commandKeyLabel(id, scope), text] as const).filter(([keys]) => keys !== '');
  return lines.map(([keys, text], index) => <span key={text}>{index > 0 ? <br /> : null}{keys} {text}</span>);
}

type Props = {
  externalTransport?: boolean | undefined;
  onStop?: (() => void) | undefined;
  lightingControls?: ReactNode;
  tools?: ReactNode;
  edits?: ReactNode;
  stampControls?: ReactNode;
  outputControl?: ReactNode;
  displayControl?: ReactNode;
  compact?: boolean;
  stage?: boolean;
  wheelSeek?: { speed: number; setSpeed: (speed: number) => void } | undefined;
  frameRate: MtcFrameRate;
  durationMs: number;
  /** The readout follows it every frame. Explicit timeline seeks position the local audio. */
  playhead: EditorPlayhead;
  playing: boolean;
  playbackReady?: boolean;
  onAudioStatus?: ((status: import('@tb/core/link').InternalPlayerState['status']) => void) | undefined;
  referenceAudio: ReferenceWaveformSource | null;
  snapEnabled: boolean;
  snapDistance: number;
  onSnapDistanceChange: (distance: number) => void;
  editPoints: readonly number[];
  audioRef: RefObject<HTMLAudioElement>;
  onPlayheadChange: (milliseconds: number) => void;
  onAudioPosition: (milliseconds: number) => void;
  onSeek: (milliseconds: number) => void;
  /** The play button (ReferenceTimeline's, which Space presses too). */
  onPlayPause: () => void;
  onPlayingChange: (playing: boolean) => void;
  onPlaybackError: (message: string) => void;
  onSnapEnabledChange: (enabled: boolean) => void;
  onZoomOut: () => void;
  onFit: () => void;
  onZoomIn: () => void;
  transportHost?: HTMLElement | null | undefined;
  zoom?: { scale: number; change: (value: number) => void } | undefined;
};

export function TimelineToolbar(props: Props): JSX.Element {
  useKeyNames();
  const audioUrl = props.referenceAudio?.url;
  usePreviewMediaLifecycle(props.audioRef, props.externalTransport ? null : audioUrl);
  const { audioRef, onPlaybackError, onPlayingChange, onPlayheadChange, playhead, playing } = props;
  const callbacks = useRef(props);
  callbacks.current = props;
  useEffect(() => {
    const audio = audioRef.current;
    if (props.externalTransport || !audio || !audioUrl || !playing || props.playbackReady === false) return;
    const timer = window.setInterval(() => {
      const ms = audio.currentTime * 1000;
      // While dragging, the visual cursor follows the pointer. OBS keeps following the actual sound.
      callbacks.current.onAudioPosition(ms);
      callbacks.current.onPlayheadChange(ms);
      if (audio.ended) callbacks.current.onPlayingChange(false);
    }, 16);
    return () => window.clearInterval(timer);
  }, [audioRef, audioUrl, playing, props.playbackReady, props.externalTransport]);
  const externalTransport = props.externalTransport, playbackReady = props.playbackReady;
  useEffect(() => {
    const audio = audioRef.current;
    if (externalTransport || !audio || !audioUrl) return;
    if (playbackReady === false || !playing) { audio.pause(); return; }
    // A moving pointer paints the playhead while the sound clock keeps advancing.
    // Only the committed seek in ReferenceTimeline changes an already playing element.
    if (!audio.paused) return;
    const desiredSeconds = playhead.read() / 1_000;
    // A render can run between the native pause-at-end and ended events.
    // Calling play() there restarts the media before lighting can flush its tail.
    if (audio.ended && desiredSeconds > 0) {
      onPlayheadChange(audio.currentTime * 1000);
      onPlayingChange(false);
      return;
    }
    if (Math.abs(audio.currentTime - desiredSeconds) > 0.04) audio.currentTime = desiredSeconds;
    if (Number.isFinite(audio.duration) && desiredSeconds >= audio.duration) {
      audio.pause();
      onPlayingChange(false);
      return;
    }
    void audio.play().catch((error: unknown) => {
      onPlayingChange(false);
      onPlaybackError(error instanceof Error ? error.message : String(error));
    });
  }, [audioRef, audioUrl, onPlaybackError, onPlayheadChange, onPlayingChange, playing, playbackReady, externalTransport, playhead]);
  const readout = useRef<HTMLElement>(null);
  const frameRate = props.frameRate;
  usePlayheadPaint(playhead, useCallback((playheadMs: number) => {
    if (readout.current) readout.current.textContent = formatTimelineTimecode(playheadMs, frameRate, Boolean(callbacks.current.transportHost));
  }, [frameRate]));

  const seekTo = (milliseconds: number): void => {
    props.onPlayingChange(false);
    const target = props.snapEnabled ? snapTimelineTime(milliseconds, props.frameRate) : milliseconds;
    props.onSeek(clampTimelineTime(target, props.durationMs));
  };
  const framesPerSecond = playbackFramesPerSecond(props.frameRate);
  const frameDurationMs = 1_000 / framesPerSecond;
  /** Any button on the toolbar, the ones the pages put in it too: after a mouse click the keys go back to the timeline. */
  const giveKeysBack = (event: MouseEvent<HTMLDivElement>): void => {
    if (keysBackToTimeline<Element>({ detail: event.detail, target: event.target instanceof Element ? event.target : null }, event.currentTarget)) {
      event.currentTarget.closest<HTMLElement>('.reference-timeline')?.focus({ preventScroll: true });
    }
  };

  // The keys named on the buttons come from the key table (keys/keymap.ts, with this computer's keys): the editor's
  // play keys, or the lighting workbench's, which the user can change.
  const transport: KeyScope = props.compact ? 'lighting' : 'editor';
  const snapLabel = props.snapEnabled ? '关闭吸附' : '开启吸附';
  const snapTitle = withKey(snapLabel, 'view.snap', 'timeline');

  const controls = (
    <div className="timeline-transport" role="group" aria-label="时间线播放控制">
      <IconButton label="回到时间线开头" title={withKey('回到开头', 'transport.start', transport)} icon={SkipBack} onClick={() => seekTo(0)} />
      <IconButton label="上一帧" title={withKey('上一帧', 'transport.prevFrame', transport)} icon={StepBack} onClick={() => seekTo(playhead.read() - frameDurationMs)} />
      <IconButton className="timeline-play-button" variant="primary" label={props.playing ? '暂停时间线' : '播放时间线'} title={withKey(props.playing ? '暂停' : '播放', 'transport.playPause', transport)} icon={props.playing ? Pause : Play} onClick={() => props.onPlayPause()} />
      <IconButton label="下一帧" title={withKey('下一帧', 'transport.nextFrame', transport)} icon={StepForward} onClick={() => seekTo(playhead.read() + frameDurationMs)} />
      <IconButton label="跳到时间线结尾" title={withKey('跳到结尾', 'transport.end', transport)} icon={SkipForward} onClick={() => seekTo(props.durationMs)} />
      {props.onStop ? <IconButton label="停止时间线" title={withKey('停止播放', 'transport.stop', 'global')} icon={Square} onClick={() => props.onStop?.()} /> : null}
      <code ref={readout} title="当前播放头时间码">{formatTimelineTimecode(playhead.read(), props.frameRate, Boolean(props.transportHost))}</code>
      {props.transportHost && <small>/ {formatTimelineTimecode(props.durationMs, props.frameRate, true)}</small>}
      {props.outputControl}
    </div>
  );
  return <div className="timeline-toolbar" onClick={giveKeysBack}>
    {!props.stage && <div className="timeline-edit-controls" role="group" aria-label="时间线剪辑工具">
      {props.stampControls}
      {props.lightingControls}
      {props.edits}
      {props.tools ?? <>
        <MenuButton label="定位" menuLabel="跳到剪辑点" title="跳到上一个或下一个剪辑点">{(close) => <>
          <MenuItem icon={ArrowLeftToLine} shortcut={commandKeyLabel('transport.prevEditPoint', 'timeline')} onSelect={() => { close(); seekTo(previousEditPoint(props.editPoints, playhead.read(), props.frameRate)); }}>上一剪辑点</MenuItem>
          <MenuItem icon={ArrowRightToLine} shortcut={commandKeyLabel('transport.nextEditPoint', 'timeline')} onSelect={() => { close(); seekTo(nextEditPoint(props.editPoints, playhead.read(), props.frameRate, props.durationMs)); }}>下一剪辑点</MenuItem>
          <MenuNote>{keyNote(transport)}</MenuNote>
        </>}</MenuButton></>}
    </div>}

    {props.transportHost ? createPortal(controls, props.transportHost) : controls}

    <div className="timeline-view-controls" role="group" aria-label="时间线视图">
      {!props.stage && props.displayControl}
      {props.wheelSeek ? <TimelinePanelButton label="时间线设置" icon={SlidersHorizontal}>
        <Field stacked label="滚轮移动速度">{(field) => <Select {...field} value={props.wheelSeek?.speed} onChange={event => props.wheelSeek?.setSpeed(Number(event.currentTarget.value))}>{[0.1, 0.25, 0.5, 1, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}</Select>}</Field>
        <p className="timeline-panel-note">选中 Cue：滚轮移动 Cue<br />未选中：滚轮移动播放头<br />Shift + 滚轮：平移<br />Ctrl + 滚轮：缩放</p>
      </TimelinePanelButton> : null}
      {/* Icons only on both pages, so the editor's row keeps room for 音乐识别 at 1280×720 (0.5.9 E11). */}
      <IconButton className="timeline-snap-state" label={snapLabel} title={snapTitle} icon={Magnet} aria-pressed={props.snapEnabled} onClick={() => props.onSnapEnabledChange(!props.snapEnabled)} />
      {!props.compact && !props.stage ? <Select width="auto" className="timeline-snap-distance" aria-label="吸附强度" title="片段两端、机位边缘和播放头之间的吸附距离" value={props.snapDistance} disabled={!props.snapEnabled} onChange={(event) => props.onSnapDistanceChange(Number(event.currentTarget.value))}><option value={8}>轻 · 8 px</option><option value={14}>标准 · 14 px</option><option value={22}>强 · 22 px</option></Select> : null}
      <IconButton label="缩小时间线" title={withKey('缩小时间线', 'view.zoomOut', 'timeline')} icon={ZoomOut} onClick={() => props.onZoomOut()} />
      {props.zoom && <input type="range" className="timeline-zoom" aria-label="时间线缩放" min={Math.log2(MIN_TIMELINE_PIXELS_PER_SECOND)}
        max={Math.log2(MAX_TIMELINE_PIXELS_PER_SECOND)} step="any" value={Math.log2(Math.max(MIN_TIMELINE_PIXELS_PER_SECOND, props.zoom.scale))}
        onChange={event => props.zoom?.change(2 ** event.currentTarget.valueAsNumber)} />}
      <IconButton className="timeline-fit-button" label="适合节目时长" title={withKey('缩放至全部节目内容', 'view.zoomFit', 'timeline')} icon={Maximize2} onClick={() => props.onFit()} />
      <IconButton label="放大时间线" title={withKey('放大时间线', 'view.zoomIn', 'timeline')} icon={ZoomIn} onClick={() => props.onZoomIn()} />
    </div>

    {!props.externalTransport && props.referenceAudio ? <audio
      className="timeline-audio-engine"
      ref={props.audioRef}
      preload="auto"
      src={props.referenceAudio.url}
      onPlaying={event => { if (!event.currentTarget.paused) props.onAudioStatus?.('playing'); }}
      onWaiting={event => { if (!event.currentTarget.paused) props.onAudioStatus?.('preparing'); }}
      onPause={event => {
        const audio = event.currentTarget;
        if (audio.paused && !audio.error) props.onAudioStatus?.(audio.ended || audio.currentTime === 0 ? 'stopped' : 'paused');
      }}
      onError={() => { props.onAudioStatus?.('error'); props.onPlayingChange(false); props.onPlaybackError('当前音频读不出来。请检查文件是否还在、是否损坏，或格式是否支持'); }}
      onEnded={(event) => {
        // The event may have been queued before a seek or a new playback.
        if (!event.currentTarget.ended) return;
        props.onAudioStatus?.('stopped');
        props.onPlayheadChange(event.currentTarget.currentTime * 1000);
        props.onPlayingChange(false);
      }}
    /> : null}
  </div>;
}
