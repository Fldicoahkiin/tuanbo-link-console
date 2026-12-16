import { useEffect, useRef, useState } from 'react';
import { createDeskStage, type DeskView, type StageData } from './desk-stage';
import { useCapturedDrag } from './useCapturedDrag';
import { Button } from '../ui';
import './lighting-desk.css';

export const monitorName = 'tblink-desk-monitor';
export function DeskMonitor() {
  const [frame, set] = useState<StageData>();
  useEffect(() => {
    const channel = new BroadcastChannel(monitorName);
    channel.onmessage = (event: MessageEvent<StageData>) => set(event.data);
    const closed = () => channel.postMessage('closed');
    window.addEventListener('pagehide', closed);
    return () => { window.removeEventListener('pagehide', closed); channel.close(); };
  }, []);
  return <main className="dmx-monitor">{frame ? <DeskStage data={frame} /> : '等待舞台预演'}</main>;
}
export function DeskStage({ data }: { data: StageData }) {
  const capture = useCapturedDrag();
  const canvas = useRef<HTMLCanvasElement>(null), overlay = useRef<HTMLCanvasElement>(null);
  const engine = useRef<ReturnType<typeof createDeskStage>>();
  const [error, setError] = useState('');
  const [view, change] = useState<DeskView>({ yaw: 0, elevation: 12, distance: Math.max(12, data.width * .88), grid: true, beams: true, spots: true, labels: false });
  useEffect(() => {
    try { engine.current = createDeskStage(canvas.current!, overlay.current!); }
    catch (e) { setError(String(e)); }
    return () => engine.current?.close();
  }, []);
  useEffect(() => { engine.current?.paint(data, view); }, [data, view]);
  return <div className="dmx-stage">
    <canvas ref={canvas} aria-label="3D 舞台" />
    <canvas {...capture} ref={overlay} title="拖动旋转，滚轮缩放" onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => { if (e.buttons === 1) change({ ...view, yaw: Math.max(-78, Math.min(78, view.yaw + e.movementX * .4)), elevation: Math.max(0, Math.min(84, view.elevation + e.movementY * .4)) }); }}
      onWheel={e => change({ ...view, distance: Math.max(3, Math.min(130, view.distance + e.deltaY * .012)) })} />
    {error && <span role="alert">{error}</span>}
    <div className="dmx-tools">{([['grid', '网格'], ['beams', '光束'], ['spots', '光斑'], ['labels', '灯号']] as const).map(([id, name]) =>
      <Button variant="secondary" size="sm" key={id} aria-pressed={view[id]} onClick={() => change({ ...view, [id]: !view[id] })}>{name}</Button>)}</div>
  </div>;
}
