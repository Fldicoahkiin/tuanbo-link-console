import { useEffect, useMemo, useState } from 'react';
import type { LightingDocument } from '@tb/schema';
import { useMa2NetworkStatusStore } from '../stores/ma2-network-status-store';
import { useMa2AuditionStore } from '../stores/ma2-audition-store';

/** The selected point only identifies an executor. Its requested Cue is never a readback. */
export function workbenchCueExecutor(lighting: LightingDocument, selected?: string): string | null {
  const song = lighting.consoleSong;
  if (song?.assignment === 'unassigned') return null;
  if (song?.executor) return song.executor;
  const targets = new Set<string>();
  for (const track of lighting.tracks) for (const clip of track.clips) for (const event of clip.events) {
    if (event.kind !== 'ma2' || !event.executor) continue;
    if (event.id === selected) return event.executor;
    targets.add(event.executor);
  }
  return targets.size === 1 ? [...targets][0]! : null;
}

export function WorkbenchCurrentCue({ lighting, selected }: { lighting: LightingDocument; selected: string | undefined }): JSX.Element {
  const address = useMemo(() => workbenchCueExecutor(lighting, selected), [lighting, selected]);
  const status = useMa2NetworkStatusStore(state => state.status);
  const statusError = useMa2NetworkStatusStore(state => state.error);
  const connected = !statusError && status?.state === 'connected' && status.settings;
  const { host, port, monitorPort, username } = connected || {};
  const connection = status?.connection;
  const scope = JSON.stringify([host, port, monitorPort, username, connection, address]);
  const [reading, setReading] = useState<{ scope: string; label: string; detail: string }>();
  useEffect(() => {
    if (!host || !port || !monitorPort || !username || !address) return;
    const [page, slot] = address.split('.').map(Number);
    const request = { network: { host, port, monitorPort, username }, page: page!, slot: slot! };
    let active = true, busy = false;
    let timer: ReturnType<typeof setTimeout>;
    const publish = (label: string, detail: string): void => {
      if (active) setReading(previous => previous?.scope === scope && previous.label === label && previous.detail === detail ? previous : { scope, label, detail });
    };
    const read = async (): Promise<void> => {
      clearTimeout(timer);
      if (!active || busy || document.hidden) return;
      busy = true;
      try {
        const cue = await window.tbLink.readMa2CurrentCue(request);
        publish(cue === null ? '未运行' : `Cue ${cue}`, `执行器 ${address}`);
        if (active) timer = setTimeout(() => { void read(); }, 400);
      } catch (error) {
        publish('无法确认', error instanceof Error ? error.message : String(error));
      } finally { busy = false; }
    };
    const refresh = (): void => { void read(); };
    // A click can light the desk with the local audio stopped. Also observe desk-side changes.
    const unwatch = useMa2AuditionStore.subscribe((now, previous) => {
      if (now.state.revision !== previous.state.revision && now.state.targets.every(target => target.state === 'sent')) refresh();
    });
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => { active = false; clearTimeout(timer); unwatch(); document.removeEventListener('visibilitychange', refresh); };
  }, [address, connection, host, monitorPort, port, scope, username]);
  let label = '读取中', detail = '正在读取控台的当前 Cue';
  if (!connected) { label = '未连接'; detail = statusError || status?.error || '连接 MA2 网络后可查看实际 Cue'; }
  else if (!address) { label = '无法确认'; detail = '当前节目还没有可单独核对的执行器'; }
  else if (reading?.scope === scope) { label = reading.label; detail = reading.detail; }
  return <span className="workbench-current-cue" aria-label="MA2 当前 Cue" role="status" title={detail}>MA2 {label}</span>;
}
