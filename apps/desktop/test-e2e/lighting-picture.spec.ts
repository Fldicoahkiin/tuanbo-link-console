import { expect, test, _electron as electron, type TestInfo } from '@playwright/test';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import OBSWebSocket from 'obs-websocket-js';
import { materialSceneNames } from '@tb/core/link';
import { createDefaultIntegrationProfile } from '../src/renderer/src/link/view-models/local-integration-profile';
import { createEmptyLinkProject, createLightingDocument, parseLinkProject } from '@tb/schema';
import { closeDiscarding } from './save-questions';

async function writePictureProject(info: TestInfo, outputCanvas = { width: 360, height: 640 }, playbackSource: 'p1' | 'internal' = 'p1'): Promise<string> {
  if (!ffmpeg) throw new Error('缺少测试媒体生成工具');
  const relativePath = 'assets/reference-media/dance.mp4';
  const videoPath = info.outputPath(relativePath);
  await mkdir(dirname(videoPath), { recursive: true });
  await promisify(execFile)(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=24', '-t', '20', '-c:v', 'libx264', '-preset', 'ultrafast', videoPath], { windowsHide: true });
  const bytes = await readFile(videoPath);
  const audioPath = 'assets/reference-audio/music.wav';
  await mkdir(dirname(info.outputPath(audioPath)), { recursive: true });
  await promisify(execFile)(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '20', info.outputPath(audioPath)], { windowsHide: true });
  const audio = await readFile(info.outputPath(audioPath));
  const project = parseLinkProject({ ...createEmptyLinkProject('画面对照'), schemaVersion: 2, playbackSource,
    outputCanvas,
    mediaAssets: [{ id: 'dance', name: '舞蹈', kind: 'video', relativePath, width: 360, height: 640, durationMs: 20000,
      sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }],
    rundown: [{ id: 'song', title: '舞蹈', cues: [], visualLayers: [{ id: 'layer', name: '视频' }],
      referenceAudio: { assetId: 'music', relativePath: audioPath, durationMs: 20000, sha256: createHash('sha256').update(audio).digest('hex') },
      lighting: { ...createLightingDocument(), tracks: [{ id: 'lights', name: '灯光', kind: 'ma2', color: '#68c9ed', group: 'effect-canvas',
        muted: false, solo: false, locked: false, channel: 1, portProfileId: '', controller: 7, noteNames: {},
        clips: [{ id: 'points', name: '灯光', start: 0, duration: 20000, timeLock: 'time', muted: false, events: [{ id: 'point', at: 1000, kind: 'empty-cue', label: '' }] }] }] },
      referenceMediaClips: [{ id: 'clip', assetId: 'dance', layerId: 'layer', label: '舞蹈', durationMs: 20000,
        startTimecode: { hours: 0, minutes: 0, seconds: 0, frames: 0 } }] }] });
  const path = info.outputPath('picture.tblink');
  await writeFile(path, JSON.stringify(project));
  return path;
}

for (const start of ['开头', '预载好的开头', '已定位的视频帧']) test(`网络触发试听时编辑器画布从${start}播放、暂停并继续 OBS 视频`, async ({}, info) => {
  const executable = process.env.TBLINK_OVERLAY_OBS_EXE;
  const url = process.env.TBLINK_OVERLAY_OBS_URL;
  test.skip(!executable || !url, '需要独立测试 OBS');
  test.setTimeout(90000);
  const file = await writePictureProject(info, undefined, 'internal');
  const project = parseLinkProject(JSON.parse(await readFile(file, 'utf8')));
  const { sourceName, sceneName } = materialSceneNames(project.projectId, project.mediaAssets[0]!);
  const app = await electron.launch({ env: { ...process.env, TBLINK_LOCAL_TEST_ACCESS: '1' },
    args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  const socket = new OBSWebSocket();
  try {
    const obsPassword = process.env.TBLINK_OVERLAY_OBS_PASSWORD ?? '';
    await socket.connect(url, obsPassword);
    const page = await app.firstWindow();
    const profile = createDefaultIntegrationProfile();
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, executable!);
    expect(await page.evaluate(() => window.tbLink.pickExecutable())).toBe(executable);
    profile.obs.executablePath = executable!;
    profile.obs.workingDirectory = dirname(executable!);
    profile.obs.webSocketUrl = url!;
    await page.evaluate(settings => window.tbLink.saveIntegrationProfile(settings), { profile, obsPassword });
    await page.reload();
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, file);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '灯光工作台', exact: true }).click();
    await page.getByRole('combobox', { name: '触发模式' }).selectOption('network');
    await page.getByRole('button', { name: '编辑器画面', exact: true }).click();
    const canvas = page.getByLabel('OBS 实时画面', { exact: true });
    await expect(canvas).toBeVisible();
    await expect(page.locator('.audio-segment-canvas[data-ready=true]').first()).toBeVisible();
    const media = async () => {
      const { sceneItems } = await socket.call('GetSceneItemList', { sceneName });
      const active = sceneItems.find(item => item.sceneItemEnabled && (item.sourceName === sourceName || item.sourceName === sourceName + '·预备'));
      return socket.call('GetMediaInputStatus', { inputName: typeof active?.sourceName === 'string' ? active.sourceName : sourceName });
    };
    const frame = () => canvas.evaluate(node => (node as HTMLCanvasElement).toDataURL());
    const play = page.getByRole('button', { name: '播放时间线', exact: true });
    if (start !== '开头') await expect.poll(async () => (await media().catch(() => null))?.mediaState, { timeout: 18000 }).toBe('OBS_MEDIA_STATE_PAUSED');
    if (start === '已定位的视频帧') {
      const scale = await page.locator('.audio-timeline-segment').first().evaluate(node => node.getBoundingClientRect().width / 20);
      await page.locator('.timeline-ruler').click({ position: { x: 2 * scale, y: 8 } });
      await expect.poll(async () => (await media()).mediaCursor ?? 0).toBeGreaterThan(1800);
    }
    await play.click();
    await expect.poll(async () => (await media().catch(() => null))?.mediaState, { timeout: 18000 }).toBe('OBS_MEDIA_STATE_PLAYING');
    await expect.poll(async () => (await media()).mediaCursor).toBeGreaterThan(300);
    await expect.poll(async () => (await socket.call('GetCurrentProgramScene')).currentProgramSceneName).toBe(sceneName);
    const first = await frame();
    await expect.poll(async () => (await frame()) !== first).toBe(true);
    await page.getByRole('button', { name: '暂停时间线', exact: true }).click();
    await expect.poll(async () => (await media()).mediaState).toBe('OBS_MEDIA_STATE_PAUSED');
    const paused = (await media()).mediaCursor;
    await play.click();
    await expect.poll(async () => (await media()).mediaCursor ?? 0).toBeGreaterThan(paused + 300);
    await page.getByRole('button', { name: '暂停时间线', exact: true }).click();
    const scale = await page.locator('.audio-timeline-segment').first().evaluate(node => node.getBoundingClientRect().width / 20);
    await page.locator('.timeline-ruler').click({ position: { x: 7 * scale, y: 8 } });
    await expect.poll(async () => (await media()).mediaCursor ?? 0).toBeGreaterThan(6800);
    await play.click();
    await expect.poll(async () => (await media()).mediaCursor ?? 0).toBeGreaterThan(7300);
  } finally { await socket.disconnect(); await closeDiscarding(app); }
});

test('灯光工作台在同一条时间线上定位和试听静音画面，切换菜单后释放预览', async ({}, info) => {
  const path = await writePictureProject(info);
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 720 });
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] }); }, path);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '灯光工作台', exact: true }).click();
    await expect(page.locator('.audio-segment-canvas[data-ready=true]').first()).toBeVisible();
    const menu = page.getByRole('navigation', { name: '灯光素材主菜单' });
    const picture = page.getByRole('region', { name: '编辑器画面' });
    await menu.getByRole('button', { name: '编辑器画面' }).click();
    const video = picture.locator('video');
    await expect(video).toBeVisible();
    await expect(video).toHaveJSProperty('muted', true);
    await expect(picture.locator('.stage-media-layer')).toBeEnabled();
    const inspector = picture.locator('.cue-inspector');
    await expect(inspector.locator('.panel-title')).toHaveText('属性');
    await picture.locator('.stage-media-layer').click();
    await expect(inspector.locator('.panel-title')).toContainText('媒体属性');
    await expect(inspector.getByRole('button', { name: '常用设置' })).toBeVisible();
    expect(await page.locator('.reference-timeline').evaluate(node => node.clientHeight)).toBeGreaterThanOrEqual(258);
    await page.locator('.timeline-ruler').click({ position: { x: 100, y: 8 } });
    const position = () => video.evaluate(element => (element as HTMLVideoElement).currentTime);
    await expect.poll(position).toBeGreaterThan(0.1);
    const start = await position();
    await page.getByRole('button', { name: '播放时间线', exact: true }).click();
    await expect.poll(position).toBeGreaterThan(start + 0.2);
    await page.getByRole('button', { name: '暂停时间线', exact: true }).click();
    await expect(video).toHaveJSProperty('paused', true);
    await menu.getByRole('button', { name: '控台素材', exact: true }).click();
    await expect(video).toHaveCount(0);
    await menu.getByRole('button', { name: '编辑器画面' }).click();
    await expect.poll(position).toBeGreaterThan(start);
    await page.locator('.waveform-cue-point').click();
    await expect(page.locator('.cue-composer')).toBeVisible();
    await expect(inspector).toHaveCount(0);
    await expect(video).toBeVisible();
    await page.screenshot({ path: info.outputPath('lighting-picture.png') });
  } finally {
    await closeDiscarding(app);
  }
});

test('大画布上的小视频在编辑器和灯光页显示同一幅 OBS 画面，停播定位共用 OBS', async ({}, info) => {
  const path = await writePictureProject(info, { width: 2160, height: 3840 });
  const project = parseLinkProject(JSON.parse(await readFile(path, 'utf8')));
  const { sourceName } = materialSceneNames(project.projectId, project.mediaAssets[0]!);
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ ipcMain, dialog }, { file, sourceName }) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] });
      ipcMain.removeHandler('link:obs-snapshot');
      ipcMain.handle('link:obs-snapshot', () => ({ status: 'connected', obsVersion: '32.2.2', webSocketVersion: '5.6.3', error: null }));
      ipcMain.removeHandler('link:obs-live-scene');
      ipcMain.handle('link:obs-live-scene', () => ({ sceneName: '竖屏现场', width: 2160, height: 3840, items: [{
        sourceName, sceneItemId: 1, sceneItemIndex: 0, sceneItemEnabled: true, sceneItemLocked: false,
        sceneItemTransform: { positionX: 1080, positionY: 1920, scaleX: 1, scaleY: 1, rotation: 0, alignment: 0,
          sourceWidth: 360, sourceHeight: 640, width: 360, height: 640, boundsType: 'OBS_BOUNDS_NONE', boundsWidth: 0, boundsHeight: 0,
          cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0 }
      }] }));
      ipcMain.removeHandler('link:obs-live-edit');
      ipcMain.handle('link:obs-live-edit', () => { throw new Error('单击选择来源时不应写入 OBS'); });
      ipcMain.removeHandler('link:obs-media-scenes-prepare');
      ipcMain.handle('link:obs-media-scenes-prepare', () => undefined);
      let positioned = false;
      ipcMain.removeHandler('link:obs-seek-managed-media');
      ipcMain.handle('link:obs-seek-managed-media', () => { positioned = true; });
      const rgba = new Uint8Array(36 * 64 * 4).fill(255);
      for (let i = 0; i < rgba.length; i += 4) rgba[i + 1] = i % 256;
      let sequence = 0;
      ipcMain.removeHandler('link:obs-live-frame');
      ipcMain.handle('link:obs-live-frame', () => {
        rgba[0] = positioned ? 91 : 43;
        return { width: 36, height: 64, rgba, sequence: ++sequence, timestampNs: '0' };
      });
      ipcMain.removeHandler('link:obs-live-close');
      ipcMain.handle('link:obs-live-close', () => undefined);
    }, { file: path, sourceName });
    await page.reload();
    await page.setViewportSize({ width: 1920, height: 1032 });
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    const navigation = page.getByRole('navigation', { name: '主要工作区' });
    await navigation.getByRole('button', { name: '编辑器', exact: true }).click();
    const canvas = page.getByLabel('OBS 实时画面', { exact: true });
    await expect(canvas).toBeVisible();
    const red = () => canvas.evaluate(element => (element as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data[0]);
    const picture = () => canvas.evaluate(element => {
      const frame = element.getBoundingClientRect();
      const panel = element.closest('.obs-live-container')!.getBoundingClientRect();
      return { pixels: (element as HTMLCanvasElement).toDataURL(), width: frame.width, height: frame.height, aspect: frame.width / frame.height, verticalMargin: panel.height - frame.height };
    });
    await expect.poll(red).toBe(43);
    await expect.poll(async () => (await picture()).aspect).toBeCloseTo(9 / 16, 3);
    const editor = await picture();
    await navigation.getByRole('button', { name: '灯光工作台', exact: true }).click();
    await page.getByRole('combobox', { name: '触发模式' }).selectOption('network');
    await page.getByRole('button', { name: '编辑器画面', exact: true }).click();
    await expect.poll(red).toBe(43);
    await expect.poll(async () => (await picture()).aspect).toBeCloseTo(editor.aspect, 3);
    const lighting = await picture();
    await expect(page.locator('.lighting-picture-preview .common-properties')).toBeVisible();
    expect(lighting.pixels).toBe(editor.pixels);
    expect(lighting.width).toBeCloseTo(editor.width, 0);
    expect(lighting.height).toBeCloseTo(editor.height, 0);
    expect(lighting.verticalMargin).toBeCloseTo(editor.verticalMargin, 0);
    await page.locator('.obs-live-source').click();
    await expect(page.locator('.lighting-picture-preview .panel-title')).toContainText('媒体属性');
    await expect(page.locator('.obs-edit-notice')).toHaveCount(0);
    await expect(page.locator('.lighting-picture-preview video')).toHaveCount(0);
    await page.locator('.timeline-ruler').click({ position: { x: 100, y: 8 } });
    await expect.poll(red).toBe(91);
  } finally {
    await closeDiscarding(app);
  }
});
