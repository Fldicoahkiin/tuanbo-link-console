import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

test('控台端口超时时直接显示电脑网卡，只有点应用才增加地址，控台目标保持不变', async ({ page }) => {
  const result = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { Ma2NetworkSettings } from './src/renderer/src/link/components/Ma2NetworkSettings';
    const noop = () => {};
    createRoot(document.querySelector('main')).render(<Ma2NetworkSettings transport="network" disabled={false} maintenanceHost={null}
      onInvalidDraft={noop} onMaintenance={noop} onBusy={noop} onStatus={noop} notify={noop}/>);
  ` }, bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic' });
  await page.route('https://ma2.test/', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('https://ma2.test/');
  await page.evaluate(() => {
    localStorage.setItem('tblink.ma2-connection-method.v1', 'network');
    const host = '2.12.0.1', address = '2.12.0.97';
    const adapter = { id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', index: 3, name: '以太网', description: 'Ethernet', connected: true,
      physical: true, wired: true, addresses: [{ address: '10.39.90.26', prefix: 24 }] };
    const id = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
    let applied = false;
    const settings = { host, port: 30000, monitorPort: 30001, username: 'administrator', autoConnect: false };
    const status = { settings, passwordSaved: true, state: 'disconnected', version: null, error: '控台连接超时', unreachable: true };
    const state = () => ({ adapters: [adapter], additions: applied ? [{ id, adapterId: adapter.id, adapterName: adapter.name, address, prefix: 24 }] : [] });
    Object.defineProperty(window, 'tbLink', { value: {
      getMa2NetworkStatus: () => Promise.resolve(status),
      saveMa2Network: () => Promise.resolve(status),
      connectMa2Network: (request: { host: string; prefix: number }) => {
        document.body.dataset.request = JSON.stringify(request);
        return Promise.resolve(status);
      },
      getMa2NetworkSetup: () => Promise.resolve(state()),
      planMa2NetworkSetup: (request: { host: string }) => Promise.resolve({ id, adapter, host: request.host, address, prefix: 24, needsChange: true, message: '给以太网增加 ' + address }),
      applyMa2NetworkSetup: () => { applied = true; return Promise.resolve(state()); }
    } });
  });
  await page.addScriptTag({ type: 'module', content: result.outputFiles[0]!.text });
  const ip = page.getByRole('textbox', { name: 'MA2 控台 IP' });
  await expect(ip).toHaveValue('2.12.0.1');
  const network = page.getByRole('region', { name: '电脑网卡配置' });
  await expect(network).toBeVisible();
  await page.getByRole('button', { name: '连接控台', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-request', JSON.stringify({ host: '2.12.0.1', prefix: 24 }));
  await expect(network.getByRole('list', { name: '当前电脑网卡地址' })).toContainText('10.39.90.26/24');
  await network.getByRole('button', { name: '检查电脑与控台网络' }).click();
  await expect(network.getByRole('status')).toContainText('2.12.0.97');
  await expect(network.getByRole('button', { name: '恢复原配置' })).toHaveCount(0);
  await network.getByRole('button', { name: '应用网卡设置' }).click();
  await expect(network.getByText('以太网 · 已添加 2.12.0.97/24')).toBeVisible();
  await expect(ip).toHaveValue('2.12.0.1');
  await ip.fill('2.12.0.2');
  await expect(network).toHaveCount(0);
});
