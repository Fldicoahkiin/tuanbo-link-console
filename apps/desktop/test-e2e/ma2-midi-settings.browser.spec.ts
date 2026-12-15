import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

test('默认 MIDI 可直接编辑，网线可选，切换后不沿用旧连接或占用播放口', async ({ page }, info) => {
  const result = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import './src/renderer/src/styles/layers.css';
    import './src/renderer/src/styles/tokens.css';
    import './src/renderer/src/link/ui/ui.css';
    import './src/renderer/src/link/link.css';
    import { SettingsPage } from './src/renderer/src/link/components/SettingsPage';
    import { Ma2Settings } from './src/renderer/src/link/components/DeviceSettings';
    import { useIntegrationStore } from './src/renderer/src/link/stores/integration-store';
    const noop = () => {};
    useIntegrationStore.setState({ midiPorts: ['input','output'].map(direction => ({
      id:direction, direction, name:direction+'-desk', state:'connected', connection:'closed', manufacturer:'Test'
    })) });
    const root = createRoot(document.querySelector('main'));
    const render = disabled => root.render(<SettingsPage id="ma2" hidden={false}>
      <Ma2Settings disabled={disabled} notify={noop} onBusy={noop} onNavigate={noop} />
    </SettingsPage>);
    window.addEventListener('lock', () => render(true));
    window.addEventListener('unlock', () => render(false));
    render(false);
  ` }, bundle: true, write: false, outfile: 'test.js', platform: 'browser', format: 'esm', jsx: 'automatic' });
  await page.route('https://ma2.test/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main class="settings-session"></main>' }));
  await page.goto('https://ma2.test/');
  await page.evaluate(() => {
    type Settings = { host: string; port: number; monitorPort: number; username: string; autoConnect: boolean; midi?: { input: string; output: string } };
    const old = { host: '2.10.0.5', port: 30000, monitorPort: 30001, username: 'operator', autoConnect: false };
    const status: { connection: number; settings: Settings | null; profiles: Settings[]; state: string; passwordSaved: boolean; version: string | null; error: null } =
      { connection: 13, settings: null, profiles: [old], passwordSaved: false, state: 'disconnected', version: null, error: null };
    const trace = document.body.dataset;
    Object.defineProperty(window, 'tbLink', { value: {
      exportMa2Plugin: (payload: unknown) => {
        trace.install = JSON.stringify(payload);
        if (trace.fail === 'yes') return Promise.reject(new Error('目标目录不可写'));
        return Promise.resolve('安装目标已核对');
      },
      getMa2NetworkStatus: () => Promise.resolve(structuredClone(status)),
      saveMa2Network: (payload: { settings: Settings }) => {
        trace.saved = JSON.stringify(payload);
        status.settings = payload.settings;
        status.profiles.push(payload.settings);
        return Promise.resolve(structuredClone(status));
      },
      connectMa2Network: (input?: unknown) => {
        trace.connect = input ? 'lan' : 'midi';
        status.state = 'connected'; status.version = '3.3.4.3';
        return Promise.resolve(structuredClone(status));
      },
      disconnectMa2Network: () => {
        trace.disconnected = 'yes'; status.state = 'disconnected'; return Promise.resolve(structuredClone(status));
      },
      getMa2NetworkSetup: () => { trace.adapters = 'yes'; return Promise.resolve({ adapters: [], additions: [] }); }
    } });
  });
  await page.setViewportSize({ width: 1060, height: 720 });
  await page.addStyleTag({ content: result.outputFiles.find(f => f.path.endsWith('.css'))!.text });
  await page.addStyleTag({ content: 'html,body { height: auto; overflow: visible; }' });
  await page.addScriptTag({ type: 'module', content: result.outputFiles.find(f => f.path.endsWith('.js'))!.text });
  const mode = page.getByRole('radiogroup', { name: 'MA2 连接方式' });
  const midi = mode.getByRole('radio', { name: 'MIDI（默认）' });
  const guides = page.getByRole('region', { name: 'MIDI 插件安装' });
  await expect(midi).toBeChecked();
  await expect(mode.getByRole('radio')).toHaveCount(3);
  await expect(guides.getByText('网线直装', { exact: true })).toBeInViewport();
  await expect(guides.getByText('U 盘安装', { exact: true })).toBeInViewport();
  await expect(guides.getByText('本机 onPC', { exact: true })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('midi.png'), fullPage: true });
  await midi.focus();
  await expect(midi.locator('..')).toHaveCSS('outline-style', 'solid');
  const connect = page.getByRole('button', { name: '连接 MIDI 编辑' });
  await expect(connect).toBeDisabled();
  const install = page.getByRole('button', { name: '安装到控台' });
  await expect(install).toHaveCount(0);
  for (const [button, kind] of [['写入 U 盘', 'usb'], ['写入本机 onPC', 'onpc']] as const) {
    await page.getByRole('button', { name: button }).click();
    await expect(page.locator('body')).toHaveAttribute('data-install', JSON.stringify({ kind }));
  }
  await page.evaluate(() => { document.body.dataset.fail = 'yes'; });
  await guides.getByRole('button', { name: '写入 U 盘' }).click();
  await expect(guides.getByText(/目标目录不可写.*写入权限/)).toBeVisible();
  await page.evaluate(() => { document.body.dataset.fail = 'no'; });
  await page.getByLabel('发往控台').selectOption('output-desk');
  await expect(connect).toBeDisabled();
  await page.getByLabel('接收控台回复').selectOption('input-desk');
  await connect.click();
  await expect(page.getByRole('button', { name: '读取 Cue', exact: true })).toBeVisible();
  const trace = await page.evaluate(() => ({ ...document.body.dataset }));
  expect(trace.connect).toBe('midi');
  expect(trace.adapters).toBeUndefined();
  expect(JSON.parse(trace.saved!)).toEqual({ settings: { host: 'midi', username: expect.any(String), port: 30000, monitorPort: 30001, autoConnect: false,
    midi: { input: 'input-desk', output: 'output-desk' } } });
  await guides.getByRole('button', { name: '切换到网线' }).click();
  await expect(page.getByLabel('MA2 控台 IP')).toHaveValue('2.10.0.5');
  await expect(page.locator('body')).toHaveAttribute('data-disconnected', 'yes');
  await expect(page.locator('body')).toHaveAttribute('data-adapters', 'yes');
  await expect(install).toBeDisabled();
  await expect(guides.getByRole('button', { name: '写入 U 盘' })).toBeEnabled();
  await page.getByRole('button', { name: '连接控台', exact: true }).click();
  await expect(install).toBeEnabled();
  await page.screenshot({ path: info.outputPath('lan.png'), fullPage: true });
  await install.click();
  await expect(guides.getByText(/网线直装可跳过/)).toHaveCount(0);
  await expect(page.getByText('安装目标已核对')).toBeVisible();
  expect(JSON.parse((await page.locator('body').getAttribute('data-install'))!)).toEqual({
    kind: 'console', network: { host: '2.10.0.5', username: 'operator', port: 30000, monitorPort: 30001 }, connection: 13
  });
  await guides.getByRole('button', { name: '切换到 MIDI' }).click();
  await expect(page.getByLabel('发往控台')).toHaveValue('output-desk');
  await expect(page.getByLabel('接收控台回复')).toHaveValue('input-desk');
  await expect(connect).toBeEnabled();
  await mode.getByRole('radio', { name: '本机 onPC' }).check();
  await expect(guides.getByText('网线直装', { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('lock')));
  await expect(midi).toBeDisabled();
  for (const btn of await guides.getByRole('button').all()) await expect(btn).toBeDisabled();
  await expect(guides.getByText('安装后怎么用')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('unlock')));
  await midi.check();
  await expect(connect).toBeVisible();
  for (const width of [750, 320]) {
    await page.setViewportSize({ width, height: 680 });
    await page.getByRole('button', { name: '查看 MIDI 插件安装步骤' }).click();
    await expect(guides.getByText('网线直装', { exact: true })).toBeInViewport();
    await page.screenshot({ path: info.outputPath('narrow-' + width + '.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
