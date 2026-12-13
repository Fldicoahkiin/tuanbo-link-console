import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { LinkObsSnapshot } from '@tb/schema';
import { ObsDeviceSettings } from './ObsDeviceSettings';

const fixture = vi.hoisted(() => ({
  obs: { status: 'connected', obsVersion: '33.0.3', webSocketVersion: '5', error: null, connection: 4, videoPositioning: 'component' } as LinkObsSnapshot
}));
vi.mock('../stores/integration-store', () => ({
  useIntegrationStore: (select: (state: typeof fixture) => unknown) => select(fixture)
}));
vi.mock('../view-models/link-desktop-view-model', () => ({ linkDesktopViewModel: {} }));
vi.mock('../useStatusCenter', () => ({ useLiveConnectionChecks: () => ({
  preview: { state: 'ready', detail: '已收到 OBS 预览画面' }
}) }));
afterEach(() => { vi.unstubAllGlobals(); delete fixture.obs.connectedAddress; });

function settings() {
  vi.stubGlobal('React', React);
  return renderToStaticMarkup(React.createElement(ObsDeviceSettings, {
    url: 'ws://127.0.0.1:21126', password: '', passwordEdited: false, onUrl: vi.fn(), onPassword: vi.fn(),
    onBusy: vi.fn(), disabled: false, notify: vi.fn()
  }));
}

it('手动输入的地址不能作连接凭据，连接未确认时隐藏上一套 OBS 的预览成功提示', () => {
  const html = settings();
  expect(html).toContain('OBS 连接未确认');
  expect(html).not.toContain('OBS 已连接');
  expect(html).not.toContain('已收到 OBS 预览画面');
  expect(html).not.toContain('检查并修复组件');
});

it('已验证的地址独立于手动输入框，普通视频来源不提示升级', () => {
  fixture.obs.connectedAddress = 'ws://127.0.0.1:4455';
  const html = settings();
  expect(html).toContain('OBS 已连接');
  expect(html).toContain('ws://127.0.0.1:4455');
  expect(html).toContain('已收到 OBS 预览画面');
  expect(html).not.toContain('原有的视频定位方式');
});
