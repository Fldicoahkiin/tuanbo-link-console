import { toUserErrorMessage } from '@tb/core/link';
import type { IntegrationProfile, LinkObsSnapshot } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { linkDesktopViewModel as desktop } from './link-desktop-view-model';

/** Keep OBS's own answer even if a later settings or inventory read fails. */
export function rememberObsConnection(snapshot: LinkObsSnapshot): void {
  useIntegrationStore.getState().setObs(snapshot);
  if (snapshot.status !== 'connected') throw new Error(snapshot.error ?? '没有连上 OBS，请检查 OBS 的 WebSocket 设置。');
}

type Report = (message: string) => void;

function currentRead(cancelled: () => boolean): () => boolean {
  const connection = useIntegrationStore.getState().obs.connection;
  return () => {
    const obs = useIntegrationStore.getState().obs;
    return !cancelled() && obs.status === 'connected' && obs.connection === connection;
  };
}

function readFailed(step: string, error: unknown, report: Report): void {
  const message = `OBS 已连接，但${step}失败：${toUserErrorMessage(error)}`;
  report(message);
  void desktop.recordLog({ level: 'warning', category: 'device', device: 'obs', message }).catch(console.error);
}

export async function refreshConnectedObsProfile(report: Report, cancelled = () => false): Promise<IntegrationProfile | null> {
  const current = currentRead(cancelled);
  if (!current()) return null;
  try {
    const saved = await desktop.loadIntegrationProfile();
    if (!current()) return null;
    if (saved) useIntegrationStore.getState().setProfile(saved);
    return saved;
  } catch (error) {
    if (current()) readFailed('刷新连接设置', error, report);
    return null;
  }
}

export async function refreshConnectedObsInventory(report: Report, cancelled = () => false): Promise<void> {
  const current = currentRead(cancelled);
  if (!current()) return;
  try {
    const inventory = await desktop.readObsInventory();
    if (current()) useIntegrationStore.getState().setInventory(inventory);
  } catch (error) {
    if (current()) readFailed('读取场景列表', error, report);
  }
}
