import { requestMidiAccess, type MidiMessage } from '../../registry/midi-access';
import { useEffect, useRef, useState } from 'react';
import type { PlaybackClock } from '../../registry/playback-clock';
import { LightingRecorder, LightingTempoMap } from '@tb/core/link';
import type { LightingClip, LightingTempo, LightingTrack } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { FolderInput } from 'lucide-react';
import type { LightingTimelineProps } from './LightingTimeline';
import { Button, MenuButton, MenuItem } from '../ui';

function LightingRecordingControls(props: { inputName: string; audioAvailable?: boolean; clip: LightingClip; track: LightingTrack; tempos: LightingTempo[]; clock: PlaybackClock; onRecorded: (take: LightingClip) => void; notify: (message: string, tone?: 'info' | 'error') => void }): JSX.Element {
  const initialized = useIntegrationStore((state) => state.initialized);
  const [recording, setRecording] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const latest = useRef(props); latest.current = props;
  const session = useRef<{ recorder: LightingRecorder; cleanup: () => void; position: () => number; clip: LightingClip; map: LightingTempoMap } | null>(null);
  const generation = useRef(0);
  const saveTake = (current: NonNullable<typeof session.current>, end: number): void => {
    const events = current.recorder.finish(end); if (!events.length) return;
    const toMs = (at: number): number => current.clip.timeLock === 'time' ? current.clip.start + at : current.map.beatToMs(current.clip.start + at);
    const start = toMs(0);
    latest.current.onRecorded({ ...current.clip, id: crypto.randomUUID(), name: `${current.clip.name} · 录制`, timeLock: 'time', start, duration: toMs(current.clip.duration) - start, events: events.map((event) => event.kind === 'note' ? { ...event, at: toMs(event.at) - start, duration: toMs(event.at + event.duration) - toMs(event.at) } : { ...event, at: toMs(event.at) - start }) });
    const rawCount = events.filter((event) => event.kind === 'raw' && event.bytes[0] === 0xf0).length;
    if (latest.current.track.kind === 'ma2' && rawCount) latest.current.notify(`有 ${rawCount} 条反馈对不上已绑定的执行器或暂时无法解析，已原样保存这些 MIDI 消息`, 'info');
  };
  const position = (): number => session.current?.position() ?? 0;
  const stop = (): void => {
    generation.current += 1;
    const current = session.current; if (!current) return;
    const end = position(); current.cleanup(); session.current = null; setRecording(false);
    saveTake(current, end);
  };
  useEffect(() => () => {
    generation.current += 1;
    const current = session.current;
    if (current) {
      const end = position(); current.cleanup(); session.current = null; saveTake(current, end);
    }
  }, [props.clock]);
  const start = async (): Promise<void> => {
    if (!props.audioAvailable || !props.clock.read().ready) { props.notify('请先准备好歌曲音频，再录制灯光', 'error'); return; }
    const token = ++generation.current; setConnecting(true);
    /** Closes the input when recording did not start after it opened. */
    let abandon = (): void => undefined;
    try {
      const access = await requestMidiAccess();
      const matching = [...access.inputs.values()].filter((port) => port.name === props.inputName && port.state === 'connected');
      const input = matching[0]; if (matching.length !== 1 || !input) throw new Error('录制输入端口没有连接，或有多个同名端口');
      const closeInput = (): void => { void input.close().catch((error: unknown) => console.error(`MIDI 接口「${input.name}」关闭失败`, error)); };
      abandon = closeInput;
      await input.open(); if (token !== generation.current) { closeInput(); return; }
      const map = new LightingTempoMap(props.tempos);
      const audioEndMs = props.clock.read().durationMs;
      const end = audioEndMs > 0 ? (props.clip.timeLock === 'time' ? audioEndMs : map.msToBeat(audioEndMs)) - props.clip.start : props.clip.duration;
      const recordingClip = { ...structuredClone(props.clip), duration: Math.max(props.clip.duration, end) };
      const bindings = props.track.clips.flatMap((clip) => clip.events.flatMap((event) => event.kind === 'ma2' && event.sequence !== undefined ? [{ executor: event.executor, sequence: event.sequence }] : []));
      const recorder = new LightingRecorder(props.track.channel, recordingClip.duration, bindings);
      const clock = props.clock;
      if (!clock.read().ready) throw new Error('录制用的音频已关闭');
      const readPosition = (): number => (recordingClip.timeLock === 'time' ? clock.read().positionMs : map.msToBeat(clock.read().positionMs)) - recordingClip.start;
      let lastPosition = readPosition();
      const unsubscribe = clock.subscribeBoundary(boundary => {
        if (boundary === 'seek') recorder.interrupt(lastPosition);
        else if (!clock.read().seeking) { lastPosition = readPosition(); recorder.interrupt(lastPosition); }
      });
      const disconnected = (): void => {
        if (session.current?.recorder !== recorder || input.state === 'connected' && input.connection === 'open') return;
        stop(); latest.current.notify(`${input.closedReason ?? '灯光录制输入已断开'}，已保存收到的内容`, 'error');
      };
      const timer = window.setInterval(() => {
        const output = clock.read();
        if (!output.ready || !output.playing || output.seeking) return;
        lastPosition = readPosition(); recorder.advance(lastPosition);
      }, 16);
      const listener = (event: MidiMessage): void => {
        const output = clock.read();
        try { if (output.ready && output.playing && !output.seeking) { lastPosition = readPosition(); recorder.receive([...event.data], lastPosition); } }
        catch (error) { stop(); latest.current.notify(error instanceof Error ? error.message : String(error), 'error'); }
      };
      let unsubscribeState = (): void => undefined, unsubscribeMessages = (): void => undefined;
      const cleanup = (): void => { window.clearInterval(timer); unsubscribeMessages(); unsubscribeState(); unsubscribe(); closeInput(); };
      session.current = { cleanup, position: () => clock.read().ready ? readPosition() : lastPosition, recorder, clip: recordingClip, map };
      unsubscribeState = access.onStateChange(disconnected);
      unsubscribeMessages = input.onMessage(listener); setRecording(true);
      abandon = () => undefined;
    } catch (error) {
      abandon();
      if (token === generation.current) props.notify(error instanceof Error ? error.message : String(error), 'error');
    }
    finally { if (token === generation.current) setConnecting(false); }
  };
  return <Button variant="ghost" className="timeline-record-button" data-recording={recording || undefined} disabled={!initialized || connecting || (!recording && props.track.locked)} aria-pressed={recording} title="记录播放时收到的 MIDI 操作，输入端口在设置里选择" onClick={() => { if (recording) stop(); else void start(); }}>{connecting ? '连接中…' : recording ? '结束录制' : '录制灯光'}</Button>;
}

export function LightingWorkbenchTools({ lighting, audioAvailable, clock, onError }: {
  lighting: Pick<LightingTimelineProps, 'document' | 'selectedClipId' | 'onChange' | 'onOpenTools'>;
  audioAvailable: boolean;
  clock: PlaybackClock;
  onError: (message: string) => void;
}): JSX.Element {
  const inputName = useIntegrationStore(state => state.profile?.midiPortProfiles.find(port => port.id === 'lighting-record-input' && port.direction === 'input')?.portName);
  const { document, selectedClipId } = lighting;
  const track = document.tracks.find(entry => entry.clips.some(clip => clip.id === selectedClipId)) ?? document.tracks[0];
  const clip = track?.clips.find(entry => entry.id === selectedClipId) ?? track?.clips[0];
  return <>
    <MenuButton label="灯光" menuLabel="灯光工具" className="timeline-lighting-tools">{close =>
      <MenuItem icon={FolderInput} onSelect={() => { close(); lighting.onOpenTools?.('files'); }}>导入与导出</MenuItem>
    }</MenuButton>
    {inputName && track && clip ? <LightingRecordingControls key={track.id + clip.id} inputName={inputName} audioAvailable={audioAvailable}
      clip={clip} track={track} tempos={document.tempos} clock={clock} notify={onError}
      onRecorded={take => lighting.onChange({ ...document, tracks: document.tracks.map(entry => entry.id === track.id ? { ...entry, clips: [...entry.clips, take] } : entry) }, '录制灯光片段')} /> : null}
  </>;
}
