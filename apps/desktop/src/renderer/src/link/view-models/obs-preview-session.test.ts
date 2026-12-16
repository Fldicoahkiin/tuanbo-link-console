import { beforeEach, expect, it, vi } from 'vitest';
import type { LinkDesktopApi } from '@tb/core/link';
import { obsPreviewSession } from './obs-preview-session';
import { useIntegrationStore } from '../stores/integration-store';
import { useConnectionCheckStore } from '../stores/connection-check-store';

const api = vi.hoisted(() => ({
  getObsLiveFrame: vi.fn<LinkDesktopApi['getObsLiveFrame']>(),
  closeObsLivePreview: vi.fn<LinkDesktopApi['closeObsLivePreview']>()
}));
vi.mock('./link-desktop-view-model', () => ({ linkDesktopViewModel: api }));
beforeEach(() => {
  vi.resetAllMocks();
  useIntegrationStore.setState({ obs: { status: 'connected', obsVersion: '33', webSocketVersion: '5', error: null, connection: 1 } });
  api.getObsLiveFrame.mockResolvedValue({ width: 2, height: 2, sequence: 1, timestampNs: '1', rgba: new Uint8Array(16) });
  api.closeObsLivePreview.mockResolvedValue();
  useConnectionCheckStore.setState({ running: false, checks: {}, pending: [], completed: 0, total: 0 });
});

it('真实画面恢复时清除顶部旧错误，后续逐帧读取不重复刷新状态', async () => {
  useConnectionCheckStore.getState().finish('preview', 'error', '旧连接中断');
  const changed = vi.fn();
  const unsubscribe = useConnectionCheckStore.subscribe(changed);
  const canvas = obsPreviewSession.open();
  try {
    await canvas.next(); await canvas.next();
    expect(useConnectionCheckStore.getState().checks.preview?.state).toBe('ready');
    expect(changed).toHaveBeenCalledTimes(1);
  } finally { await canvas.close(); unsubscribe(); }
});

it('同一地址重连后，第一帧归新连接，迟到的旧帧不能给新连接报成功', async () => {
  const canvas = obsPreviewSession.open();
  try {
    await canvas.next();
    const next = useIntegrationStore.getState().obs;
    api.getObsLiveFrame.mockImplementationOnce(() => {
      useIntegrationStore.setState({ obs: { ...next, connection: 2 } });
      return Promise.resolve({ width: 1, height: 1, sequence: 2, timestampNs: '2', rgba: new Uint8Array(4) });
    });
    await expect(canvas.next()).rejects.toThrow('连接已切换');
    expect(useConnectionCheckStore.getState().checks.preview?.basis).toBe('obs:1');
    await canvas.next();
    expect(useConnectionCheckStore.getState().checks.preview).toMatchObject({ state: 'ready', basis: 'obs:2' });
  } finally { await canvas.close(); }
});

it('损坏帧不能把顶部错误伪装成已就绪', async () => {
  api.getObsLiveFrame.mockResolvedValue({ width: 2, height: 2, sequence: 1, timestampNs: '1', rgba: new Uint8Array(0) });
  const check = obsPreviewSession.open();
  try {
    await expect(check.next()).rejects.toThrow('画面数据不完整');
    expect(useConnectionCheckStore.getState().checks.preview?.state).toBe('error');
  } finally { await check.close(); }
});
