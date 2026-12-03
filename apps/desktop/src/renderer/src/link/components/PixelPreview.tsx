import { useEffect, useMemo, useRef, useState } from 'react';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { pixelAuditionLevelPercent } from '../view-models/pixel-materials';
import { Pause, Play } from 'lucide-react';
import { Button, IconButton } from '../ui';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { PixelSoundInput, pixelCueAt, pixelFrameKey, pixelVideoFrame, pixelTimelinePosition } from '@tb/core/link';
import type { NativePlayerStatus, MtcFrameRate, PixelCue, PixelMaterial, PixelTrack } from '@tb/schema';
import type { EditorPlayhead } from './editor-playhead';
import type { PixelPreviewRequest } from './pixel-preview.worker';

type Frame = { points: PixelTrack['points']; volume: boolean; cue: PixelCue | null; width: number; height: number; ms: number; slice: number; level: number; depth: number };
/** A slow preview keeps only the newest pending position; it never queues work on the show clock. */
function previewSurface(canvas: HTMLCanvasElement, fail: (error: string) => void) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('无法打开灯箱预览画布');
  const worker = new Worker(new URL('./pixel-preview.worker.ts', import.meta.url), { type: 'module' });
  let sent: Frame | null = null, pending: Frame | null = null, busy = false, closed = false;
  let buffer: ArrayBuffer | undefined;
  let failedCue: PixelCue | undefined;
  function dispatch(): void {
    if (closed || busy || !pending) return;
    const frame = pending; pending = null;
    if (frame.cue && frame.cue === failedCue) return;
    if (failedCue) { failedCue = undefined; fail(''); }
    const setup = !sent || frame.cue !== sent.cue || frame.width !== sent.width || frame.height !== sent.height || frame.volume !== sent.volume || frame.depth !== sent.depth || frame.points !== sent.points;
    const length = (frame.volume ? 256 * 128 : frame.width * frame.height) * 4;
    const pixels = buffer?.byteLength === length ? buffer : new ArrayBuffer(length);
    const request: PixelPreviewRequest = { ms: frame.ms, depth: frame.depth, slice: frame.slice, level: frame.level, pixels, ...(setup ? { setup: { width: frame.width, height: frame.height, volume: frame.volume, points: frame.points, cue: frame.cue } } : {}) };
    sent = frame; busy = true; buffer = undefined;
    if (!frame.cue?.video) { worker.postMessage(request, [pixels]); return; }
    const cue = frame.cue;
    void linkDesktopViewModel.readPixelVideo(frame.cue.video, pixelVideoFrame(cue, frame.ms - cue.startMs + (cue.sourceOffsetMs ?? 0))).then(video => {
      if (!closed) worker.postMessage({ ...request, video }, [pixels, video.buffer]);
    }).catch((reason: unknown) => {
      if (closed) return;
      busy = false; buffer = pixels; sent = null; failedCue = cue;
      ctx?.clearRect(0, 0, canvas.width, canvas.height); fail(String(reason)); dispatch();
    });
  }
  worker.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    buffer = event.data; busy = false;
    if (!closed && sent && (!pending || (pending.cue === sent.cue && pending.width === sent.width && pending.height === sent.height && pending.volume === sent.volume && pending.depth === sent.depth && pending.points === sent.points))) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer), sent.volume ? 256 : sent.width, sent.volume ? 128 : sent.height), 0, 0);
    }
    dispatch();
  };
  worker.onerror = event => { closed = true; worker.terminate(); fail('灯箱预览失败：' + event.message); };
  return {
    draw(frame: Frame): void { pending = frame; dispatch(); },
    close(): void { closed = true; worker.terminate(); }
  };
}

type PreviewProps = { itemId: string; sourceKey: string; frameRate: MtcFrameRate; offsetMs: number; track: PixelTrack; playhead: EditorPlayhead; material: PixelMaterial | null; audition: boolean };

export function PixelPreview(props: PreviewProps): JSX.Element {
  const lowPower = useDisplayPreferences(state => state.lowPower);
  return lowPower ? <LowPowerPreview {...props} /> : <PreviewCanvas {...props} />;
}

function LowPowerPreview(props: PreviewProps): JSX.Element {
  const [enabled, setEnabled] = useState(false);
  return <>{enabled && <PreviewCanvas {...props} />}
    <Button size="sm" variant="secondary" aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>
      {enabled ? '暂停灯箱预览' : '开启灯箱预览'}
    </Button></>;
}

function PreviewCanvas({ itemId, sourceKey, frameRate, offsetMs, track, playhead, material, audition }: PreviewProps): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const surface = useRef<ReturnType<typeof previewSurface> | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'volume' | 'slice'>('volume');
  const volume = (track.depth ?? 1) > 1 && view === 'volume';
  const [slice, setSlice] = useState(0), [testLevel, setTestLevel] = useState(pixelAuditionLevelPercent);
  const native = useRef<NativePlayerStatus | null>(null);
  const sound = useRef(new PixelSoundInput());
  const trackUsesSound = useMemo(() => track.cues.some(cue => !!cue.sound), [track.cues]);
  const needsSound = audition ? !!material?.sound : trackUsesSound;
  useEffect(() => {
    native.current = null;
    if (needsSound) return linkDesktopViewModel.onNativePlaybackStatus(status => { native.current = status; });
  }, [itemId, needsSound]);
  const origin = useRef(0), slider = useRef<HTMLInputElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  const time = (duration: number) => Math.max(0, performance.now() - origin.current) % duration;
  useEffect(() => {
    if (!canvas.current) return;
    try { surface.current = previewSurface(canvas.current, setError); }
    catch (reason) { setError(String(reason)); }
    return () => { surface.current?.close(); surface.current = null; };
  }, []);
  useEffect(() => { origin.current = performance.now(); setHeld(null); }, [audition, sourceKey]);
  useEffect(() => {
    let last: PixelCue | null | undefined, frame = -2, lastLevel = -1;
    function paint(cue: PixelCue | null, ms: number): void {
      const next = pixelFrameKey(cue, ms);
      const level = cue?.sound ? (audition && native.current?.status !== 'playing' ? testLevel / 100 : sound.current.read(native.current, itemId, cue.sound.band)) : 0;
      if (last === cue && frame === next && lastLevel === level) return;
      lastLevel = level;
      surface.current?.draw({ cue, ms, points: track.points, volume, width: track.width, height: track.height, depth: track.depth ?? 1, slice: Math.min(slice, (track.depth ?? 1) - 1), level });
      last = cue; frame = next;
    }
    if (!audition) {
      const draw = (ms: number) => {
        const position = pixelTimelinePosition(ms, frameRate, offsetMs);
        paint(pixelCueAt(track, position), position);
      };
      draw(playhead.read()); return playhead.subscribeFrame(draw);
    }
    const draft = material && { ...material, id: 'preview', startMs: 0 };
    let lastSlider = -Infinity;
    const draw = () => {
      const ms = draft ? Math.min(draft.durationMs - 1, held ?? time(draft.durationMs)) : 0;
      paint(draft, pixelTimelinePosition(ms, frameRate, 0));
      const now = performance.now();
      if (slider.current && now - lastSlider >= 100) { slider.current.value = String(Math.floor(ms)); lastSlider = now; }
    };
    draw();
    if (held !== null || !draft || (pixelFrameKey(draft, 0) < 0 && !draft.fadeOutMs)) return;
    let id: number;
    const loop = () => { draw(); id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop); return () => cancelAnimationFrame(id);
  }, [track, playhead, material, audition, frameRate, offsetMs, held, sourceKey, itemId, slice, testLevel, volume]);
  return <><canvas className="pixel-track-preview" ref={canvas} data-volume={volume} width={volume ? 256 : track.width} height={volume ? 128 : track.height} aria-label="灯箱画面预览" role="img" />
    {(track.depth ?? 1) > 1 && <div className="pixel-volume-toggle"><Button variant="ghost" size="sm" aria-pressed={volume} onClick={() => setView('volume')}>三维预览</Button>
      <Button variant="ghost" size="sm" aria-pressed={!volume} onClick={() => setView('slice')}>逐层查看</Button></div>}
    {(track.depth ?? 1) > 1 && !volume && <label>预览层（Z）<input type="range" min={1} max={track.depth} value={Math.min(slice + 1, track.depth!)} onChange={e => setSlice(e.currentTarget.valueAsNumber - 1)} /> {Math.min(slice + 1, track.depth!)} / {track.depth}</label>}
    {audition && material?.sound && <label>停播试音电平（%）<input type="range" min={0} max={100} value={testLevel} onChange={e => setTestLevel(e.currentTarget.valueAsNumber)} /> {testLevel}</label>}
    {audition && material && (pixelFrameKey({ ...material, id: 'preview', startMs: 0 }, 0) >= 0 || !!material.fadeOutMs) && <div className="pixel-preview-transport" onDragStart={event => event.preventDefault()}>
      <IconButton size="sm" label={held === null ? '暂停素材预览' : '继续素材预览'} icon={held === null ? Pause : Play} onClick={() => {
        if (held === null) setHeld(time(material.durationMs)); else { origin.current = performance.now() - held; setHeld(null); }
      }} />
      <input ref={slider} type="range" min={0} max={material.durationMs - 1} step={1} aria-label="素材预览位置（毫秒）"
        onChange={event => setHeld(event.currentTarget.valueAsNumber)} />
    </div>}
    {error && <p role="alert">{error}</p>}</>;
}
