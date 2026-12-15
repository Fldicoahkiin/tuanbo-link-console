import type { Ma2NetworkSettings, Ma2NetworkStatus } from '@tb/schema';
import { create } from 'zustand';

export type Ma2ConnectionMethod = 'midi' | 'local' | 'network';
export type Ma2EditorTransport = 'midi' | 'network' | 'saved';

// 'network' in the existing runtime means a managed bidirectional session.
// Only its saved target determines whether it uses the MIDI plugin or the LAN.
export function ma2EditorProfile(transport: Ma2EditorTransport, status: Pick<Ma2NetworkStatus, 'settings' | 'profiles'>): Ma2NetworkSettings | undefined {
  if (transport === 'saved' && status.settings) return status.settings;
  const midi = transport !== 'network';
  if (status.settings && Boolean(status.settings.midi) === midi) return status.settings;
  return [...status.profiles ?? []].reverse().find(profile => Boolean(profile.midi) === midi);
}

const key = 'tblink.ma2-connection-method.v1';

export function readMa2Method(): Ma2ConnectionMethod {
  if (typeof localStorage === 'undefined') return 'midi';
  const value = localStorage.getItem(key);
  if (value === 'midi' || value === 'local' || value === 'network') return value;
  return localStorage.getItem('tblink.ma2-onpc-data-directory.v1') ? 'local' : 'midi';
}

export const useMa2ModeStore = create<{ method: Ma2ConnectionMethod }>(() => ({ method: readMa2Method() }));

export async function setMa2Method(method: Ma2ConnectionMethod): Promise<void> {
  if (method === 'midi' || method === 'local') {
    const status = await window.tbLink.getMa2NetworkStatus();
    if (status.settings?.autoConnect) await window.tbLink.saveMa2Network({ settings: { ...status.settings, autoConnect: false } });
    await window.tbLink.disconnectMa2Network();
  }
  localStorage.setItem(key, method);
  useMa2ModeStore.setState({ method });
}
