import { test, expect, _electron as electron, type Page, type ElectronApplication } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LinkUpdateStatus } from '@tb/core/link';
import type { Ma2NetworkStatus, Ma2NetworkSave } from '@tb/schema';
import { createEmptyLinkProject, type PhosphorScreens, type PhosphorScreenRequest } from '@tb/schema';
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from '../src/renderer/src/link/components/settings-navigation';
import { closeDiscarding } from './save-questions';
import { createDefaultIntegrationProfile } from '../src/renderer/src/link/view-models/local-integration-profile';


async function installSettingsDevices(app: ElectronApplication): Promise<void> {
  const initial = createDefaultIntegrationProfile();
  initial.obs.autoConnectOnLaunch = false;
  await app.evaluate(({ ipcMain }, profile) => {
    let saved = profile;
    const handlers: Record<string, () => unknown> = {
      'link:license-require-output': () => undefined,
      'link:load-profile': () => saved,
      'link:security-availability': () => true,
      'link:update-status': () => ({ phase: 'upToDate', currentVersion: '0.4.46', availableVersion: null, releaseDate: null, progressPercent: null, transferredBytes: null, totalBytes: null, feedConfigured: true, installBlockedReason: null, message: '当前已是最新版本' }),
      'link:native-player-devices': () => ({ protocol: 4, audio: [], midiOutputs: [], midiInputs: [] }),
      'link:loop-midi': () => ({ state: 'missing', executablePath: null, pid: null, startTime: null }),
      'link:obs-release-check': () => ({ action: 'update', version: '33.0.3', installed: '32.2.2', executable: 'D:/obs/bin/64bit/obs64.exe' }),
      'link:obs-snapshot': () => ({ status: 'disconnected', obsVersion: null, webSocketVersion: null, error: null }),
      'link:ma2-network-status': () => ({ state: 'disconnected', settings: null, passwordSaved: false, profiles: [], version: null, error: null }),
      'link:ma2-network-disconnect': () => ({ state: 'disconnected', settings: null, passwordSaved: false, profiles: [], version: null, error: null })
    };
    for (const [channel, handler] of Object.entries(handlers)) { ipcMain.removeHandler(channel); ipcMain.handle(channel, handler); }
    const displayState: PhosphorScreens = {
      canvasWidth: 1920, canvasHeight: 1080, first: null,
      screens: [
        { token: 'main', key: '操作屏', width: 1920, height: 1080, x: 0, y: 0, main: true },
        { token: 'stage', key: '舞台 LED', width: 1920, height: 1080, x: 1920, y: 0, main: false }
      ],
      outputs: [{ id: '12', name: 'Output 1', width: 0, height: 0, screen: '', enabled: true, open: false, fullscreen: false }]
    };
    ipcMain.removeHandler('link:phosphor-screens');
    ipcMain.handle('link:phosphor-screens', (_event, { action }: PhosphorScreenRequest) => {
      displayState.first = null;
      const output = displayState.outputs[0]!;
      if (action.kind === 'apply') {
        output.screen = action.target?.key ?? '';
        output.width = action.width; output.height = action.height;
      }
      if (action.kind === 'open' || action.kind === 'close') output.open = action.kind === 'open';
      if (action.kind === 'split') {
        displayState.first = String(displayState.outputs.length + 12);
        for (let index = 0; index < action.cols * action.rows; index++) {
          displayState.outputs.push({ ...output, id: String(displayState.outputs.length + 12), name: 'Screen ' + (index + 1), screen: '', open: false });
        }
      }
      return displayState;
    });
    ipcMain.removeHandler('link:save-profile');
    ipcMain.handle('link:save-profile', (_event, payload: { profile: typeof profile }) => { saved = payload.profile; });
  }, initial);
}

async function select(page: Page, id: typeof SETTINGS_SECTIONS[number]['id']): Promise<void> {
  const section = SETTINGS_SECTIONS.find(entry => entry.id === id)!;
  const group = SETTINGS_GROUPS.find(entry => entry.id === section.group)!;
  await page.getByRole('navigation', { name: '设置子菜单', exact: true }).getByRole('button', { name: group.name, exact: true }).click();
  if (SETTINGS_SECTIONS.filter(entry => entry.group === group.id).length > 1) {
    await page.getByRole('navigation', { name: '设置子子菜单', exact: true }).getByRole('button', { name: section.name, exact: true }).click();
  }
  await expect(page.getByRole('region', { name: `${section.name}设置`, exact: true })).toBeVisible();
}

async function audit(page: Page): Promise<unknown> {
  return page.locator('.settings-page:visible').evaluate(root => {
    const right = root.getBoundingClientRect().right;
    const elements = [...root.querySelectorAll<HTMLElement>('input,select,button,textarea,summary,h1,h2,h3,p,label')].filter(element => element.checkVisibility());
    const overflow = elements.filter(element => element.getBoundingClientRect().right > right + 1 || element.getBoundingClientRect().left < root.getBoundingClientRect().left - 1).map(element => element.getAttribute('aria-label') ?? element.textContent?.slice(0, 50));
    const small = elements.filter(element => !element.matches('input[type=checkbox],input[type=radio]') && parseFloat(getComputedStyle(element).fontSize) < 13).map(element => element.outerHTML.slice(0, 130));
    return { overflow, small, pageOverflow: root.scrollWidth > root.clientWidth + 1, viewport: [innerWidth, innerHeight] };
  });
}

test('OBS 设备设置显示实际的连接结果，并保留独立的场景读取错误', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), process.env.TBLINK_MTC_SOAK_BUILD_DIR ?? 'out', 'main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await installSettingsDevices(app);
    await page.reload();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'obs');
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('link:obs-connect');
      ipcMain.handle('link:obs-connect', () => ({ status: 'error', error: 'OBS 拒绝了这次连接，请确认是否允许远程控制。', obsVersion: null, webSocketVersion: null }));
      ipcMain.removeHandler('link:obs-connect-local');
      ipcMain.handle('link:obs-connect-local', () => ({
        version: 1, address: 'ws://127.0.0.1:4567', password: '',
        snapshot: { status: 'connected', obsVersion: '33.0.3', webSocketVersion: '5', error: null, connection: 7, videoPositioning: 'component', connectedAddress: 'ws://127.0.0.1:4567' }
      }));
      ipcMain.removeHandler('link:obs-inventory');
      ipcMain.handle('link:obs-inventory', () => { throw new Error('读取场景时 OBS 没有回应'); });
    });
    await page.getByRole('button', { name: '保存并连接 OBS' }).click();
    await expect(page.getByText('OBS 拒绝了这次连接，请确认是否允许远程控制。')).toBeVisible();
    await page.getByRole('button', { name: '连接本机 OBS' }).click();
    await expect(page.getByRole('button', { name: '断开 OBS' })).toBeVisible();
    await expect(page.getByText('ws://127.0.0.1:4567', { exact: true })).toBeVisible();
    await expect(page.getByText(/OBS 已连接，但读取场景列表失败.*OBS 没有回应/)).toBeVisible();
    await expect(page.getByRole('button', { name: '检查并修复组件' })).toBeVisible();
    await expect(page.getByRole('button', { name: '安装或更新组件' })).toBeVisible();
    await page.getByRole('button', { name: '检查 OBS 更新' }).click();
    await expect(page.getByRole('button', { name: '更新 OBS 到 33.0.3' })).toBeVisible();
    await expect(page.getByText(/本机 OBS 32.2.2/)).toBeVisible();
  } finally { await closeDiscarding(app); }
});

test('MA2 连接与工程读取结果随内容宽度分栏', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  const page = await app.firstWindow();
  try {
    await installSettingsDevices(app);
    const host = '192.0.2.10';
    await app.evaluate(({ ipcMain }, host) => {
      const settings = { host, port: 30000, monitorPort: 30001, username: 'operator', autoConnect: false };
      ipcMain.removeHandler('link:ma2-network-status');
      ipcMain.handle('link:ma2-network-status', () => ({ state: 'connected', settings, profiles: [settings], passwordSaved: true, version: null, error: null }));
    }, host);
    const file = info.outputPath('settings.tblink');
    const directory = { show: '晚场排练', generation: '1', version: '3.9', entries: [{ target: 1, name: '开场' }] };
    const readAt = '2026-11-28T12:00:00Z';
    await writeFile(file, JSON.stringify({
      ...createEmptyLinkProject('排练'), schemaVersion: 2,
      ma2ReadState: {
        source: `${host}:30000`, catalog: { directory, readAt, entries: [{ target: 1, name: '开场', eventCount: 0, events: [], offset: null, slot: null, frameFormat: null, warnings: [], error: null }] },
        pairs: {}, pairings: {}, failures: [], selectedTarget: null, query: '', filter: 'all', message: ''
      },
      ma2MaterialLibrary: {
        version: 1, source: `${host}:30000`, library: { directory, readAt, sequences: [{ sequence: 1, name: '开场', cues: [{ index: 0, number: '1.000', name: '开场' }] }], fixtureUsage: [], errors: [] }
      }
    }));
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] }); }, file);
    await page.reload();
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'ma2');
    await page.getByRole('radiogroup', { name: 'MA2 连接方式' }).getByRole('radio', { name: '网线（局域网）' }).check();
    const results = page.getByRole('region', { name: '最近读取结果' });
    await expect(results.getByText('已读完', { exact: true })).toHaveCount(2);
    const connect = page.getByRole('region', { name: '控台连接', exact: true });
    for (const [width, height, zoom] of [[1920, 1080, 1], [1280, 720, 1], [1280, 720, 1.5]] as const) {
      await app.evaluate(({ BrowserWindow }, { width, height, zoom }) => {
        const window = BrowserWindow.getAllWindows()[0]!;
        window.setSize(width, height);
        window.webContents.setZoomFactor(zoom);
      }, { width, height, zoom });
      await expect.poll(async () => {
        const left = await connect.boundingBox(), right = await results.boundingBox();
        if (!left || !right) return false;
        return zoom === 1 ? right.x >= left.x + left.width && right.y < left.y + left.height : right.y >= left.y + left.height;
      }).toBe(true);
      expect(await audit(page)).toMatchObject({ overflow: [], pageOverflow: false });
      await page.screenshot({ path: info.outputPath(`ma2-${width}-${zoom}.png`) });
    }
    await page.getByRole('button', { name: '程序与维护', exact: true }).click();
    await expect(page.getByLabel('MA2 onPC 程序位置')).toBeVisible();
    await expect(connect).toBeHidden();
    await page.getByRole('button', { name: '歌曲导入与同步', exact: true }).click();
    await expect(page.getByRole('button', { name: '更新控台读取' })).toBeVisible();
    await page.getByRole('button', { name: '连接与试听', exact: true }).click();
    await expect(page.getByLabel('MA2 控台 IP', { exact: true })).toHaveValue(host);
  } finally { await closeDiscarding(app); }
});

test('声音设备与采样率同组，MIDI 接口在同一列选择', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await installSettingsDevices(app);
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('link:native-player-devices');
      ipcMain.handle('link:native-player-devices', () => ({
        protocol: 4, audio: [{ id: 'studio', name: 'USB Audio', isDefault: false }],
        midiOutputs: [{ id: 0, name: '团播联动台 P1 MTC' }], midiInputs: []
      }));
    });
    await page.reload();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'audio');
    const sound = page.getByRole('region', { name: '声音输出', exact: true });
    const midi = page.getByRole('region', { name: 'MIDI 接口', exact: true });
    await sound.getByLabel('音乐监听设备').selectOption('studio');
    await sound.getByLabel('音频采样率').selectOption('44100');
    await midi.getByLabel('灯光 MIDI 输出').selectOption('团播联动台 P1 MTC');
    await expect.poll(() => page.evaluate(async () => (await window.tbLink.loadIntegrationProfile())?.internalPlayer)).toMatchObject({
      nativeAudioOutputDeviceId: 'studio', audioSampleRate: 44100
    });
    await expect(midi.getByRole('combobox')).toHaveCount(1);
    await expect(midi.getByLabel('灯光事件输出端口')).toBeHidden();
    await midi.getByText('更多 MIDI 设置', { exact: true }).click();
    await expect(midi.getByRole('combobox')).toHaveCount(4);
    for (const width of [1280, 1920]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setSize(w, w === 1280 ? 720 : 1080), width);
      const controls = await midi.locator('details').getByRole('combobox').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().left));
      expect(Math.max(...controls) - Math.min(...controls)).toBeLessThanOrEqual(1);
      expect(await audit(page)).toMatchObject({ overflow: [], pageOverflow: false });
      await page.screenshot({ path: info.outputPath(`audio-${width}.png`) });
    }
    await page.getByRole('button', { name: '时间码设置', exact: true }).click();
    await expect(page.getByRole('region', { name: '时间码设置', exact: true })).toBeVisible();
    await select(page, 'audio');
    await expect(midi.getByLabel('灯光 MIDI 输出')).toHaveValue('团播联动台 P1 MTC');
  } finally { await closeDiscarding(app); }
});

test('画面直接打开预览和视频定位，两项本机设置分别保存', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await installSettingsDevices(app);
    await page.reload();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 720));
    const settings = page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true });
    const lowPower = page.getByRole('radio', { name: /低功耗模式/ });
    const cache = page.getByRole('switch', { name: '视频定位缓存' });
    await settings.click();
    await select(page, 'picture');
    await expect(page.getByRole('navigation', { name: '设置子子菜单', exact: true })).toHaveCount(0);
    await expect(cache).toBeChecked();
    await lowPower.check();
    await expect(cache).toBeChecked();
    await cache.uncheck();
    await expect(page.getByText(/部分视频可能定位不准/)).toBeVisible();
    await expect(lowPower).toBeChecked();
    expect(await audit(page)).toMatchObject({ overflow: [], pageOverflow: false });
    await page.screenshot({ path: info.outputPath('picture-1280.png') });
    await page.reload();
    await settings.click();
    await select(page, 'picture');
    await expect(lowPower).toBeChecked();
    await expect(cache).not.toBeChecked();
  } finally { await app.close(); }
});

test('设置全部页面双主题三尺寸、展开状态与缩放视觉矩阵', async ({}, info) => {
  test.setTimeout(240_000);
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    // UI-only authorization substitute in this disposable test process; no license files or product gates change.
    await installSettingsDevices(app);
    await page.reload();
    await page.getByRole('button', { name: '新建工程', exact: true }).waitFor();
    const file = info.outputPath('settings.tblink');
    const content = JSON.stringify({ ...createEmptyLinkProject('设置界面验收'), playbackSource: 'internal' });
    await writeFile(file, content);
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, file);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'source');
    await expect(page.getByRole('radio', { name: /联动台播放/ })).toBeChecked();
    const results: unknown[] = [];
    for (const theme of ['dark', 'light']) {
      await page.evaluate(value => { localStorage.setItem('tblink.appearance.v1', value); window.dispatchEvent(new Event('tblink-appearance-change')); }, theme);
      for (const [width, height] of [[1180, 720], [1540, 960], [1920, 1080]]) {
        await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size[0]!, size[1]!), [width!, height!]);
        for (const section of SETTINGS_SECTIONS) {
          await select(page, section.id);
          const result = await audit(page);
          results.push({ theme, width, section: section.id, result });
          await page.screenshot({ path: info.outputPath(`${theme}-${width}-${section.id}.png`) });
          expect.soft(result, `${theme}/${width}/${section.id}`).toMatchObject({ overflow: [], small: [], pageOverflow: false });
        }
      }
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1180, 720));
    for (const zoom of [1.25, 1.5, 2]) {
      await app.evaluate(({ BrowserWindow }, factor) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(factor), zoom);
      for (const id of ['obs', 'audio', 'ma2', 'license', 'shortcuts', 'logs', 'feedback'] as const) {
        await select(page, id);
        expect(await audit(page), `zoom ${zoom}/${id}`).toMatchObject({ overflow: [], small: [], pageOverflow: false });
        await page.screenshot({ path: info.outputPath(`zoom-${zoom}-${id}.png`) });
      }
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1540, 960));
    for (const id of ['obs', 'ma2', 'maintenance', 'license', 'songs'] as const) {
      await select(page, id);
      await page.locator('.settings-page:visible details').evaluateAll(details => details.forEach(element => { if (element instanceof HTMLDetailsElement) element.open = true; }));
      expect(await audit(page), `expanded ${id}`).toMatchObject({ overflow: [], small: [], pageOverflow: false });
      await page.screenshot({ path: info.outputPath(`expanded-${id}.png`) });
      await page.locator('.content-scroll').evaluate(element => { element.scrollTop = element.scrollHeight; });
      await page.screenshot({ path: info.outputPath(`expanded-${id}-bottom.png`) });
    }
    await writeFile(info.outputPath('matrix.json'), JSON.stringify(results, null, 2));
    expect(errors).toEqual([]);
  } catch (error) {
    await page.screenshot({ path: info.outputPath('failure.png') });
    await writeFile(info.outputPath('failure.txt'), await page.locator('body').innerText());
    throw error;
  } finally { await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null })); await app.close(); }
});

test('设置草稿隔离、密码显隐、离开自动保存、分类记忆与快捷键恢复', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  const page = await app.firstWindow();
  try {
    // UI-only authorization substitute in this disposable test process; no license files or product gates change.
    await installSettingsDevices(app);
    await page.reload();
    await page.getByRole('button', { name: '新建工程', exact: true }).waitFor();
    const profile = createDefaultIntegrationProfile(); profile.obs.autoConnectOnLaunch = false;
    await page.evaluate(value => window.tbLink.saveIntegrationProfile({ profile: value }), profile);
    await page.reload();
    const main = page.getByRole('navigation', { name: '主要工作区' });
    await main.getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'obs');
    await page.getByLabel('WebSocket 地址', { exact: true }).fill('127.0.0.1:4499');
    await page.getByLabel('OBS 密码', { exact: true }).fill('test-only-draft');
    await expect(page.getByLabel('OBS 密码', { exact: true })).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: '显示密码', exact: true }).click();
    await expect(page.getByLabel('OBS 密码', { exact: true })).toHaveAttribute('type', 'text');
    await page.getByRole('switch', { name: '启动时自动连接 OBS', exact: true }).check();
    await expect.poll(async () => (await page.evaluate(() => window.tbLink.loadIntegrationProfile()))?.obs.autoConnectOnLaunch).toBe(true);
    expect((await page.evaluate(() => window.tbLink.loadIntegrationProfile()))?.obs.webSocketUrl).toBe(profile.obs.webSocketUrl);
    await select(page, 'logs'); await select(page, 'obs');
    await expect(page.getByLabel('OBS 密码', { exact: true })).toHaveValue('test-only-draft');
    await expect(page.getByLabel('WebSocket 地址', { exact: true })).toHaveValue('127.0.0.1:4499');
    await select(page, 'preferences');
    await page.getByRole('navigation', { name: '设置子菜单' }).getByRole('button', { name: '设备连接', exact: true }).click();
    await expect(page.getByRole('region', { name: 'OBS Studio设置', exact: true })).toBeVisible();
    await select(page, 'maintenance');
    await page.getByText('技术参数（排查启动问题时使用）', { exact: true }).first().click();
    await page.getByLabel('OBS Studio 启动参数').fill('--minimize-to-tray');
    await main.getByRole('button', { name: '节目单', exact: true }).click();
    await expect(page.getByRole('main', { name: '节目单' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: '离开设置？' })).toHaveCount(0);
    expect((await page.evaluate(() => window.tbLink.loadIntegrationProfile()))?.obs).toMatchObject({ webSocketUrl: 'ws://127.0.0.1:4499', arguments: ['--minimize-to-tray'] });
    await main.getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'obs');
    await expect(page.getByLabel('OBS 密码', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('OBS 密码', { exact: true })).toHaveAttribute('type', 'password');
    await select(page, 'shortcuts');
    const count = await page.locator('.settings-key-edit').count();
    await page.locator('.settings-key-edit button').first().click();
    await expect(page.locator('.settings-key-edit')).toHaveCount(count - 1);
    await page.getByRole('button', { name: '恢复默认', exact: true }).click();
    await expect(page.locator('.settings-key-edit')).toHaveCount(count);
    await page.getByRole('button', { name: '全部恢复默认', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '全部恢复默认快捷键？' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '全部恢复默认', exact: true })).toBeFocused();
    await page.locator('.settings-key-edit input').first().focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('.settings-key-edit button').first()).toBeFocused();
  } finally { await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null })); await app.close(); }
});


test('OBS 保存成功与连接失败分开显示，失败后可修正并连接', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  const page = await app.firstWindow();
  try {
    await installSettingsDevices(app);
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('link:obs-connect');
      ipcMain.handle('link:obs-connect', () => { throw new Error('测试：连接超时，请检查 OBS 地址'); });
    });
    await page.reload();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'obs');
    await page.getByLabel('WebSocket 地址', { exact: true }).fill('http://127.0.0.1:4455');
    await page.getByRole('button', { name: '保存并连接 OBS', exact: true }).click();
    await expect(page.getByLabel('WebSocket 地址', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('WebSocket 地址', { exact: true })).toBeFocused();
    await page.getByLabel('WebSocket 地址', { exact: true }).fill('4499');
    await page.getByRole('button', { name: '保存并连接 OBS', exact: true }).click();
    await expect(page.getByText('连接配置已保存到本机。', { exact: true })).toBeVisible();
    await expect(page.locator('.settings-page:visible .ui-notice[data-tone=error]')).toContainText('连接超时');
    expect((await page.evaluate(() => window.tbLink.loadIntegrationProfile()))?.obs.webSocketUrl).toBe('ws://127.0.0.1:4499');
    await app.evaluate(({ ipcMain, BrowserWindow }) => {
      ipcMain.removeHandler('link:obs-connect');
      ipcMain.handle('link:obs-connect', () => ({ status: 'connected', obsVersion: '32', webSocketVersion: '5', error: null }));
      ipcMain.removeHandler('link:obs-inventory');
      ipcMain.handle('link:obs-inventory', () => ({ scenes: [], inputs: [], filters: {}, inputKinds: {}, inputAudioStates: {}, sceneItems: {}, transitions: [], videoSettings: { baseWidth: 1920, baseHeight: 1080 }, sourceSizes: {}, sceneItemTransforms: {} }));
      ipcMain.removeHandler('link:obs-disconnect');
      ipcMain.handle('link:obs-disconnect', () => { BrowserWindow.getAllWindows()[0]!.webContents.send('link:obs-status', { status: 'disconnected', obsVersion: null, webSocketVersion: null, error: null }); });
    });
    await page.getByRole('button', { name: '保存并连接 OBS', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'OBS 已连接', exact: true })).toBeVisible();
    await expect(page.locator('.settings-page:visible .ui-notice[data-tone=error]')).toHaveCount(0);
    await page.getByRole('button', { name: '断开 OBS', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'OBS 还没连接', exact: true })).toBeVisible();
  } finally { await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null })); await app.close(); }
});

test('更新阶段直接呈现在设置页，下载信息与动作一致', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  const page = await app.firstWindow();
  try {
    await installSettingsDevices(app); await page.reload();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'updates');
    for (const phase of ['disabled', 'notConfigured', 'idle', 'checking', 'upToDate', 'available', 'downloading', 'downloaded', 'error'] as const) {
      const status: LinkUpdateStatus = { phase, currentVersion: '0.4.46', availableVersion: '0.4.47', releaseDate: null, progressPercent: 45, transferredBytes: 4500000, totalBytes: 10000000, feedConfigured: phase !== 'notConfigured', installBlockedReason: null, message: `验收更新状态：${phase}` };
      await app.evaluate(({ BrowserWindow }, value) => { BrowserWindow.getAllWindows()[0]!.webContents.send('link:update-status', value); }, status);
      await expect(page.getByText(status.message, { exact: true })).toBeVisible();
      if (phase === 'downloading') await expect(page.getByRole('progressbar')).toHaveJSProperty('value', 45);
      if (phase === 'downloaded') await expect(page.getByRole('button', { name: '重启并安装' })).toBeVisible();
      if (phase === 'available') await expect(page.getByRole('button', { name: '下载更新' })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`update-${phase}.png`) });
    }
  } finally { await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null })); await app.close(); }
});

test('MA2 三种连接方式、凭证隔离、自动保存与搜索取消', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  const page = await app.firstWindow();
  try {
    await installSettingsDevices(app);
    await app.evaluate(({ ipcMain }) => {
      let status: Ma2NetworkStatus = { state: 'disconnected', settings: null, passwordSaved: false, profiles: [], version: null, error: null };
      let completeSearch: (() => void) | undefined;
      ipcMain.removeHandler('link:ma2-network-status');
      ipcMain.handle('link:ma2-network-status', () => status);
      ipcMain.removeHandler('link:ma2-network-save');
      ipcMain.handle('link:ma2-network-save', (_event, request: Ma2NetworkSave) => {
        status = { ...status, settings: request.settings, profiles: [request.settings], passwordSaved: Boolean(request.password) };
        return status;
      });
      ipcMain.removeHandler('link:ma2-discover');
      ipcMain.handle('link:ma2-discover', () => new Promise(resolve => { completeSearch = () => resolve({ hosts: [], ranges: ['192.168.0.0/24'], warnings: [] }); }));
      ipcMain.removeHandler('link:ma2-discovery-cancel');
      ipcMain.handle('link:ma2-discovery-cancel', () => completeSearch?.());
    });
    await page.reload();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'ma2');
    await expect(page.getByRole('button', { name: '选择 MIDI 端口' })).toBeVisible();
    await page.getByRole('radiogroup', { name: 'MA2 连接方式' }).getByRole('radio', { name: '网线（局域网）' }).check();
    await page.locator('.ma2-network-settings > .ma2-advanced-settings > summary').click();
    await page.getByLabel('MA2 控台 IP', { exact: true }).fill('192.168.0.10');
    await page.getByLabel('MA2 登录密码', { exact: true }).fill('test-only-password');
    await page.getByRole('button', { name: '显示密码', exact: true }).click();
    await page.getByLabel('MA2 控台 IP', { exact: true }).fill('192.168.0.11');
    await expect(page.getByLabel('MA2 登录密码', { exact: true })).toHaveValue('admin');
    await expect(page.getByLabel('MA2 登录密码', { exact: true })).toHaveAttribute('type', 'password');
    await page.getByLabel('MA2 登录密码', { exact: true }).fill('second-target-password');
    await select(page, 'audio'); await select(page, 'ma2');
    await expect(page.getByLabel('MA2 登录密码', { exact: true })).toHaveValue('second-target-password');
    await page.getByRole('radiogroup', { name: 'MA2 连接方式' }).getByRole('radio', { name: '本机 onPC' }).check();
    await expect(page.getByRole('button', { name: '连接本机 onPC' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('ma2-local.png') });
    await page.getByRole('radiogroup', { name: 'MA2 连接方式' }).getByRole('radio', { name: '网线（局域网）' }).check();
    await expect(page.getByLabel('MA2 登录密码', { exact: true })).toHaveValue('');
    expect((await page.evaluate(() => window.tbLink.getMa2NetworkStatus())).settings?.host).toBe('192.168.0.11');
    const main = page.getByRole('navigation', { name: '主要工作区' });
    await page.getByLabel('MA2 控台 IP').fill('192.168.');
    await main.getByRole('button', { name: '节目单', exact: true }).click();
    await expect(page.getByLabel('MA2 控台 IP')).toHaveValue('192.168.');
    await expect(page.getByLabel('MA2 控台 IP')).toHaveAttribute('aria-invalid', 'true');
    expect((await page.evaluate(() => window.tbLink.getMa2NetworkStatus())).settings?.host).toBe('192.168.0.11');
    await page.getByLabel('MA2 控台 IP').fill('192.168.0.12');
    await main.getByRole('button', { name: '节目单', exact: true }).click();
    await expect(page.getByRole('main', { name: '节目单' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: '离开设置？' })).toHaveCount(0);
    expect((await page.evaluate(() => window.tbLink.getMa2NetworkStatus())).settings?.host).toBe('192.168.0.12');
    await main.getByRole('button', { name: '设置', exact: true }).click();
    await select(page, 'ma2');
    await expect(page.getByLabel('MA2 控台 IP')).toHaveValue('192.168.0.12');
    await page.getByRole('button', { name: '搜索控台' }).click();
    await expect(page.getByRole('radio', { name: 'MIDI（默认）' })).toBeDisabled();
    await page.getByRole('button', { name: '取消搜索', exact: true }).click();
    await expect(page.getByText('没找到开放的远程端口。检查网络和控台 Telnet 设置，或手动填写 IP。')).toBeVisible();
    await expect(page.getByRole('radio', { name: 'MIDI（默认）' })).toBeEnabled();
    expect(await audit(page)).toMatchObject({ overflow: [], small: [], pageOverflow: false });
    await page.screenshot({ path: info.outputPath('ma2-network.png') });
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('link:ma2-discover');
      ipcMain.handle('link:ma2-discover', () => ({ hosts: [{ host: '2.0.0.3', port: 30000, identity: 'ma2' }], ranges: [], warnings: [] }));
    });
    await page.getByRole('button', { name: '搜索控台' }).click();
    await page.getByRole('button', { name: '选择控台 2.0.0.3:30000' }).click();
    await main.getByRole('button', { name: '节目单', exact: true }).click();
    await expect(page.getByRole('main', { name: '节目单' })).toBeVisible();
    expect(await page.evaluate(() => window.tbLink.getMa2NetworkStatus())).toMatchObject({ settings: { host: '2.0.0.3' }, state: 'disconnected' });
  } finally { await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null })); await app.close(); }
});

test('设备页常用操作直接可见，虚拟 MIDI 可以直接选择接口', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  const page = await app.firstWindow();
  try {
    await installSettingsDevices(app);
    await page.reload();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    for (const [width, height] of [[1280, 720], [1920, 1080]] as const) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size.width, size.height), { width, height });
      for (const id of ['obs', 'virtual', 'maintenance'] as const) {
        await select(page, id);
        const panel = page.locator('.settings-page:visible');
        if (id === 'obs') {
          await expect(panel.getByLabel('WebSocket 地址', { exact: true })).toBeInViewport();
          await expect(panel.getByRole('button', { name: '保存并连接 OBS' })).toBeInViewport();
        } else if (id === 'virtual') {
          await expect(panel.getByRole('button', { name: '打开官网安装' })).toBeInViewport();
          await expect(panel.getByRole('button', { name: '选择 MIDI 接口' })).toBeInViewport();
        } else {
          await expect(panel.getByRole('button', { name: '选择 OBS Studio 可执行文件' })).toBeInViewport();
          await expect(panel.getByRole('button', { name: '启动或连接 OBS Studio' })).toBeInViewport();
          await expect(panel.getByRole('button', { name: '重新检测程序与设备' })).toBeInViewport();
        }
        expect(await audit(page)).toMatchObject({ overflow: [], pageOverflow: false });
        await page.screenshot({ path: info.outputPath(`${id}-${width}.png`) });
      }
    }
    await select(page, 'virtual');
    await page.getByRole('button', { name: '选择 MIDI 接口' }).click();
    await expect(page.getByRole('region', { name: '音频与 MIDI设置', exact: true })).toBeVisible();
  } finally { await closeDiscarding(app); }
});

test('外接大屏一级入口、设置尺寸和拼接，只有操作员开启才创建输出窗口', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await installSettingsDevices(app);
    await page.reload();
    const file = info.outputPath('vj-screen.tblink');
    await writeFile(file, JSON.stringify({ ...createEmptyLinkProject('外接大屏'), playbackSource: 'internal' }));
    await app.evaluate(({ dialog, BrowserWindow }, path) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      win.unmaximize();
      win.setContentSize(1280, 720);
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, file);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const settings = page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true });
    await settings.click();
    await expect(button('外接大屏')).toBeInViewport();
    await select(page, 'vj-screen');
    const form = page.locator('[data-settings-section="vj-screen"]');
    await form.getByRole('button', { name: '打开工程' }).click();
    await settings.click();
    await select(page, 'vj-screen');
    const width = form.getByLabel('宽度', { exact: true });
    const height = form.getByLabel('高度', { exact: true });
    const start = button('开启大屏');
    await expect(start).toBeInViewport();
    await expect(start).toBeDisabled();
    await form.getByRole('button', { name: /操作屏/ }).click();
    await button('应用设置').click();
    await expect(start).toBeDisabled();
    await form.getByRole('switch', { name: /允许在主屏/ }).check();
    await expect(start).toBeEnabled();
    await form.getByRole('button', { name: /舞台 LED/ }).click();
    await width.fill('8193');
    await expect(button('应用设置')).toBeDisabled();
    await width.fill('448');
    await height.fill('960');
    await button('交换宽高').click();
    await expect(width).toHaveValue('960');
    await button('交换宽高').click();
    await expect(start).toBeDisabled();
    await button('应用设置').click();
    await expect(start).toBeEnabled();
    await select(page, 'obs');
    await select(page, 'vj-screen');
    await expect(width).toHaveValue('448');
    await expect(height).toHaveValue('960');
    await expect(form.getByText('输出已关闭')).toBeVisible();
    expect(await audit(page)).toMatchObject({ overflow: [], pageOverflow: false });
    await start.click();
    await expect(width).toBeDisabled();
    await button('显示编号 3 秒').click();
    await expect(form.getByText(/核对输出编号/)).toBeVisible();
    await button('关闭大屏').click();
    await expect(width).toBeEnabled();
    await form.getByText('多屏拼接', { exact: true }).click();
    await button('新增拼接输出').click();
    await expect(form.getByRole('combobox', { name: 'VJ 输出' }).locator('option')).toHaveCount(3);
    await expect(start).toBeDisabled();
    expect(await audit(page)).toMatchObject({ overflow: [], pageOverflow: false });
  } finally { await closeDiscarding(app); }
});
