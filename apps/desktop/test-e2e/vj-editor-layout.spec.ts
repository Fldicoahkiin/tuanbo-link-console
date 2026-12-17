import { expect, test, _electron as electron } from '@playwright/test';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import { createEmptyLinkProject, parseLinkProject, phosphorPanelSchema, type VjLocate } from '@tb/schema';
import { createDefaultIntegrationProfile } from '../src/renderer/src/link/view-models/local-integration-profile';
import { closeDiscarding } from './save-questions';

test('VJ 在 1280×720 下独立监看、离线编排和设置屏幕', async ({}, info) => {
  if (!ffmpeg) throw new Error('缺少测试视频生成工具');
  const media = info.outputPath('assets', 'reference-media', 'vj.mp4');
  await mkdir(dirname(media), { recursive: true });
  await promisify(execFile)(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'mandelbrot=size=640x360:rate=25', '-t', '2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', media], { windowsHide: true });
  const bytes = await readFile(media);
  const audio = info.outputPath('assets', 'reference-audio', 'song.wav');
  await mkdir(dirname(audio), { recursive: true });
  await promisify(execFile)(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100', '-t', '10', audio], { windowsHide: true });
  const audioHash = createHash('sha256').update(await readFile(audio)).digest('hex');
  const project = parseLinkProject({ ...createEmptyLinkProject('VJ 编辑器布局'), schemaVersion: 24, playbackSource: 'internal',
    mediaAssets: [{ id: 'film', kind: 'video', name: '舞台画面', relativePath: 'assets/reference-media/vj.mp4',
      width: 640, height: 360, durationMs: 2000, byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }],
    rundown: [{id: 'second', title: '备用节目'}, { id: 'song', title: '返场', referenceAudio: { assetId: 'music', relativePath: 'assets/reference-audio/song.wav', sha256: audioHash, durationMs: 10000 }, visualLayers: [{id:'visual', name:'画面'}], cues: [{ id: 'intro', layerId:'visual', name: 'VJ · 主歌粒子', timecode: { hours: 0, minutes: 0, seconds: 4, frames: 0 },
      actions: [{ id: 'note', label: 'VJ · 主歌粒子', kind: 'midi.noteOn', portProfileId: 'vj-output', channel: 1, note: 62, velocity: 127, durationMs: 100 }] }] }] });
  const file = info.outputPath('vj.tblink');
  await writeFile(file, JSON.stringify(project));
  const settings = createDefaultIntegrationProfile();
  settings.obs.autoConnectOnLaunch = false;
  const profile = info.outputPath('profile', 'link-integrations', 'profile.json');
  await mkdir(dirname(profile), { recursive: true });
  await writeFile(profile, JSON.stringify(settings));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => { throw error; });
    await app.evaluate(({ BrowserWindow, dialog, ipcMain }, path) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      ipcMain.removeHandler('link:phosphor-position');
      ipcMain.handle('link:phosphor-position', () => undefined);
      ipcMain.removeHandler('link:phosphor-drop-accept');
      ipcMain.handle('link:phosphor-drop-accept', () => ({ label: '粒子素材', layer: '54', column: 4 }));
      ipcMain.removeHandler('link:phosphor-panel');
      ipcMain.handle('link:phosphor-panel', (_event, title: string) => { Object.assign(window, { panel: title }); });
      ipcMain.removeHandler('link:phosphor-media');
      ipcMain.handle('link:phosphor-media', () => ({ layer: '54', column: 6 }));
      ipcMain.removeHandler('link:vj-locate');
      ipcMain.handle('link:vj-locate', (_event, frame: VjLocate) => {
        Object.assign(window, { lastVjFrame: frame });
      });
      window.unmaximize();
      window.setContentSize(1280, 720);
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, file);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('打开工程').first().click();
    const nav = page.getByRole('navigation', { name: '主要工作区' });
    await nav.getByRole('button', { name: 'VJ', exact: true }).click();
    const direct = page.getByLabel('Phosphor VJ 编辑器');
    await expect(direct).toHaveAttribute('data-ready', 'true');
    await expect(page.getByRole('region', { name: 'OBS 混合画布' })).toHaveCount(0);
    await page.getByRole('combobox', { name: '当前节目', exact: true }).selectOption('song');
    const track = page.getByRole('region', { name: '节目时间线' });
    await expect(button('OBS 大屏工具')).toHaveCount(0);
    await expect(button('外接大屏')).toBeInViewport();
    await button('外接大屏').click();
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => String(Reflect.get(BrowserWindow.getAllWindows()[0]!, 'panel')))).toBe('Output & Stats');
    const openObsMixer = async () => {
      await nav.getByRole('button', { name: '编辑器', exact: true }).click();
      await button('OBS 场景').click();
      await button('OBS 混合').click();
      await expect(button('外接大屏')).toHaveCount(0);
    };
    await expect(page.locator('.reference-timeline')).toHaveCount(1);
    await expect(track.locator('.timeline-transport')).toBeInViewport();
    await expect(track.locator('.waveform-lane').first()).toBeInViewport();
    await expect(track.locator('.audio-segment-canvas').first()).toBeInViewport();
    await expect(track.locator('.audio-segment-name')).toContainText('返场');
    await expect(track.locator('[data-vj=true]').first()).toContainText('00:04.000 开始');
    await expect(track.locator('[data-vj=true]').first()).toBeInViewport();
    for (const label of ['收起 VJ 时间线', '显示 VJ 时间线', '节目时间线', 'OBS 编排', '预设库', '效果库', '读取特效列']) {
      await expect(button(label)).toHaveCount(0);
    }
    await expect(track.getByText('把上方的 VJ 拖到这里，松手处开始播放')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('vj-song.png') });
    await button('回到时间线开头').click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send('link:phosphor-drop',
      { id: '2ed29018-2d20-4a2c-93dd-61251e08bd47', placement: 'playhead' }));
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(2);
    await button('撤销').click();
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(1);
    const waveform = track.locator('.waveform-lane').first();
    const waveBox = (await waveform.boundingBox())!;
    await app.evaluate(({ BrowserWindow }, offer) => BrowserWindow.getAllWindows()[0]!.webContents.send('link:phosphor-drop', offer),
      { id: '19d29018-2d20-4a2c-93dd-61251e08bd47', x: waveBox.x + 64, y: waveBox.y + waveBox.height / 2 });
    const segment = track.locator('[data-vj=true]').filter({ hasText: '粒子素材' });
    await expect(segment).toContainText('时长 5.00s');
    const initial = (await segment.boundingBox())!;
    expect(Math.abs(initial.x - waveBox.x - 64)).toBeLessThan(2);
    const dragEdge = async (edge: string, dx: number) => {
      const grip = segment.locator('[data-edge="' + edge + '"]');
      await grip.scrollIntoViewIfNeeded();
      const bounds = (await grip.boundingBox())!;
      const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 5 });
      await page.mouse.up();
    };
    const display = () => app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      return (window as typeof window & { lastVjFrame?: VjLocate }).lastVjFrame;
    });
    const songRuler = (await track.locator('.timeline-ruler').boundingBox())!;
    const pointAt = (sec: number) => page.mouse.move(songRuler.x + 32 * sec, songRuler.y + songRuler.height - 5, { steps: 3 });
    await pointAt(3);
    await page.mouse.down();
    await expect.poll(display).toMatchObject({ itemId: 'song', positionMs: 3000, targets: [{ column: 4, layer: '54', offsetMs: 1000 }] });
    await pointAt(8);
    await expect.poll(display).toMatchObject({ positionMs: 8000, targets: [] });
    await pointAt(2.5);
    await expect.poll(display).toMatchObject({ positionMs: 2500, targets: [{ column: 4, offsetMs: 500 }] });
    await page.mouse.up();
    await dragEdge('end', 32);
    await expect(segment).toContainText('时长 6.00s');
    await dragEdge('start', 32);
    await expect(segment).toContainText('时长 5.00s');
    expect(Math.abs((await segment.boundingBox())!.x - initial.x - 32)).toBeLessThan(2);
    await expect.poll(display).toMatchObject({ positionMs: 2500, targets: [] });
    await button('撤销').click();
    await expect(segment).toContainText('时长 6.00s');
    await button('撤销').click();
    await expect(segment).toContainText('时长 5.00s');
    await expect(waveform).toBeInViewport();
    await expect.poll(display).toMatchObject({ positionMs: 2500, targets: [{ column: 4 }] });
    await button('撤销').click();
    await expect.poll(display).toMatchObject({ positionMs: 2500, targets: [] });
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(1);
    await expect(direct).toHaveAttribute('data-ready', 'true');
    await openObsMixer();
    const songs = page.getByRole('combobox', { name: '选择编排的歌曲' });
    await expect(songs).toHaveValue('song');
    const desk = page.getByRole('region', { name: 'OBS 混合', exact: true });
    await expect(page.getByRole('region', { name: 'OBS 混合画布' })).toBeInViewport();
    await expect(page.getByLabel('Phosphor VJ 编辑器')).toHaveCount(0);
    await expect(button('打开 OBS 投影')).toBeDisabled();
    await expect(track).toBeInViewport();
    await button('本首编排').click();
    await expect(page.getByText(/还没有启用的画面/)).toBeVisible();
    await button('素材库').click();
    const search = page.getByRole('textbox', { name: '搜索画面' });
    await search.fill('找不到的内容');
    await expect(page.getByText(/没有匹配的画面/)).toBeVisible();
    await search.fill('舞台');
    await page.screenshot({ path: info.outputPath('vj-native.png') });
    await button('返回编辑器').click();
    await nav.getByRole('button', { name: 'VJ', exact: true }).click();
    const editor = direct;
    await expect(editor).toHaveAttribute('data-ready', 'true');
    await expect(page.getByLabel('打开 VJ 面板')).toBeHidden();
    const panels = page.getByLabel('打开 VJ 面板').locator('optgroup option');
    const titles = await panels.evaluateAll(options => options.map(option => option.getAttribute('value')));
    expect(titles).toEqual([...phosphorPanelSchema.options]);
    expect(titles).not.toContain('Account');
    expect(titles).not.toContain('LEDs');
    const geometry = () => page.evaluate(() => {
      const rect = (css: string) => document.querySelector(css)!.getBoundingClientRect();
      const native = rect('.phosphor-editor'), timeline = rect('[aria-label="节目时间线"]'), body = rect('.content-scroll');
      return Math.max(Math.abs(native.left - body.left), Math.abs(native.top - body.top),
        Math.abs(native.right - body.right), Math.abs(native.bottom - timeline.top), Math.abs(timeline.bottom - body.bottom));
    });
    await expect.poll(geometry).toBeLessThanOrEqual(12);
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(1);
    await button('播放时间线').click();
    await expect(button('暂停时间线')).toBeVisible();
    await expect(track.locator('.timeline-transport code')).not.toHaveText('00:00');
    await button('暂停时间线').click();
    await expect(button('播放时间线')).toBeVisible();
    await button('停止时间线').click();
    await expect(button('读取素材列')).toHaveCount(0);
    await button('回到时间线开头').click();
    const landing = track.locator('[data-new-visual-layer]');
    await landing.scrollIntoViewIfNeeded();
    const rect = (await landing.boundingBox())!;
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-new-visual-layer]') !== null,
      { x: rect.x + 90, y: rect.y + rect.height / 2 });
    expect(hit, JSON.stringify(rect)).toBe(true);
    await app.evaluate(({ BrowserWindow }, offer) => BrowserWindow.getAllWindows()[0]!.webContents.send('link:phosphor-drop', offer),
      { id: '70b5ffba-1974-4c70-a8db-d3a729f2da70', x: rect.x + 90, y: rect.y + rect.height / 2 });
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(2);
    await expect(track.locator('[data-vj=true]').filter({ hasText: '粒子素材' })).toBeInViewport();
    await expect(direct).toHaveAttribute('data-ready', 'true');
    await page.screenshot({ path: info.outputPath('vj-added.png') });
    await landing.scrollIntoViewIfNeeded();
    const mediaRect = (await landing.boundingBox())!;
    const dragFile = info.outputPath('外部舞台素材.mp4');
    await writeFile(dragFile, bytes);
    // The native editor is stubbed in this layout test. Exercise a real file choice for the media importer.
    // The named pipe and its file grant are covered separately by phosphor-drop.test.ts.
    const pick = await page.evaluateHandle(() => {
      const input = document.createElement('input');
      input.type = 'file';
      return input;
    });
    await pick.setInputFiles(dragFile);
    await pick.evaluate(input => window.tbFile.getPathForFile(input.files![0]!));
    await pick.dispose();
    await app.evaluate(({ BrowserWindow, ipcMain }, offer) => {
      ipcMain.removeHandler('link:phosphor-drop-accept');
      ipcMain.handle('link:phosphor-drop-accept', () => ({ mediaPath: offer.path }));
      BrowserWindow.getAllWindows()[0]!.webContents.send('link:phosphor-drop', offer.point);
    }, { path: dragFile, point: { id: '22fb1fe5-a73d-4f44-888b-9c643e24cbef', x: mediaRect.x + 90, y: mediaRect.y + mediaRect.height / 2 } });
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(3);
    await expect(track.locator('[data-kind="clip"]')).toHaveCount(0);
    await button('保存工程').click();
    const song = async () => parseLinkProject(JSON.parse(await readFile(file, 'utf8'))).rundown[1]!;
    await expect.poll(async () => (await song()).cues.find(row => row.actions.some(action =>
      action.kind === 'vj.phosphorColumn' && action.column === 6 && action.layer === '54'))?.durationMs).toBe(2000);
    expect((await song()).referenceMediaClips).toHaveLength(0);
    await button('撤销').click();
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(2);
    await button('保存工程').click();
    const savedColumn = async () => {
      const saved = parseLinkProject(JSON.parse(await readFile(file, 'utf8')));
      return saved.rundown[1]?.cues.find(cue => cue.actions.some(action => action.kind === 'vj.phosphorColumn' && action.column === 4 && action.layer === '54'));
    };
    await expect.poll(savedColumn).toBeDefined();
    const cue = (await savedColumn())!;
    expect(cue.timecode.seconds + cue.timecode.frames).toBeGreaterThan(0);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1540, 900));
    await expect.poll(geometry).toBeLessThanOrEqual(12);
    await openObsMixer();
    await search.fill('舞台');
    await button('本首编排').click();
    const point = page.getByRole('button', { name: /定位到 .*粒子素材/ });
    await expect(point).toBeInViewport();
    await point.focus();
    await point.press('Enter');
    await expect(button('打开 OBS 投影')).toBeDisabled();
    await button('素材库').click();
    const shelf = page.getByRole('region', { name: 'OBS 混合素材' });
    await expect(desk.getByRole('region', { name: 'OBS 混合画布' })).toBeInViewport();
    await expect(button('打开 OBS 投影')).toBeDisabled();
    await shelf.getByRole('button', { name: /舞台画面/ }).dragTo(track.locator('[data-new-visual-layer]'), { targetPosition: { x: 32, y: 14 } });
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(3);
    await expect(page.locator('.editor-track > .track-label').filter({ hasText: /^OBS$/ }).first()).toBeVisible();
    await expect(page.locator('.editor-track > .track-label').filter({ hasText: /^VJ$/ }).first()).toBeVisible();
    await button('OBS 投影设置').click();
    await expect(track).toHaveCount(0);
    await button('返回编辑器').click();
    await expect(track).toBeInViewport();
    await nav.getByRole('button', { name: '编辑器', exact: true }).click();
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(3);
    await expect(track.locator('.stage-song-title')).toHaveCount(0);
    await nav.getByRole('button', { name: 'VJ', exact: true }).click();
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(3);
    await button('回到时间线开头').click();
    await openObsMixer();
    await button('加入节目画面').click();
    const timeline = page.getByRole('region', { name: '节目时间线' });
    await expect(timeline.locator('[data-kind="clip"]')).toHaveCount(1);
    await expect(timeline.locator('[data-kind="cue"]')).toHaveCount(3);
    await expect(timeline.getByRole('group', { name: '时间线剪辑工具' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('timeline.png') });
    await button('保存工程').click();
    const savedItems = async () => parseLinkProject(JSON.parse(await readFile(file, 'utf8'))).rundown;
    await expect.poll(async () => (await savedItems())[1]!.referenceMediaClips.length).toBe(1);
    expect((await savedItems())[1]!.referenceMediaClips[0]).toMatchObject({ assetId: 'film', embeddedAudioEnabled: false, durationMs: 2000 });
    expect((await savedItems())[0]!.referenceMediaClips).toHaveLength(0);
    expect((await savedItems())[0]!.cues).toHaveLength(0);
    await button('下一帧').click();
    const picture = timeline.locator('[data-kind="clip"]').first();
    await picture.click();
    const clipBox = (await picture.boundingBox())!;
    const ruler = (await page.locator('.timeline-ruler').boundingBox())!;
    await page.mouse.click(clipBox.x + clipBox.width / 2, ruler.y + ruler.height / 2);
    await page.locator('.reference-timeline').press('Control+b');
    await expect(timeline.locator('[data-kind="clip"]')).toHaveCount(2);
    await page.keyboard.press('Control+z');
    await expect(timeline.locator('[data-kind="clip"]')).toHaveCount(1);
    await button('返回编辑器').click();
    await nav.getByRole('button', { name: 'VJ', exact: true }).click();
    await expect(direct).toHaveAttribute('data-ready', 'true');
    await expect(track.locator('[data-kind="clip"]')).toHaveCount(1);
    await page.getByRole('combobox', { name: '当前节目', exact: true }).selectOption('second');
    await expect(page.getByRole('combobox', { name: '当前节目', exact: true })).toHaveValue('second');
    await expect(track.locator('.audio-segment-canvas')).toHaveCount(0);
    await expect(button('添加音频')).toBeInViewport();
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(0);
    await expect(track.locator('[data-kind="clip"]')).toHaveCount(0);
    await page.getByRole('combobox', { name: '当前节目', exact: true }).selectOption('song');
    await expect(track.locator('.audio-segment-canvas').first()).toBeInViewport();
    await expect(track.locator('[data-kind="cue"]').first()).toBeInViewport();
  } finally {
    await closeDiscarding(app);
  }
});
