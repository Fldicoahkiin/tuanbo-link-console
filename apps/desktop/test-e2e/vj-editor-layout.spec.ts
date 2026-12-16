import { expect, test, _electron as electron } from '@playwright/test';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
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
  await promisify(execFile)(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '10', audio], { windowsHide: true });
  const audioHash = createHash('sha256').update(await readFile(audio)).digest('hex');
  const project = parseLinkProject({ ...createEmptyLinkProject('VJ 编辑器布局'), playbackSource: 'internal',
    mediaAssets: [{ id: 'film', kind: 'video', name: '舞台画面', relativePath: 'assets/reference-media/vj.mp4',
      width: 640, height: 360, durationMs: 2000, byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }],
    rundown: [{ id: 'song', title: '返场', referenceAudio: { assetId: 'music', relativePath: 'assets/reference-audio/song.wav', sha256: audioHash, durationMs: 10000 }, visualLayers: [{id:'visual', name:'画面'}], cues: [{ id: 'intro', layerId:'visual', name: 'VJ · 主歌粒子', timecode: { hours: 0, minutes: 0, seconds: 4, frames: 0 },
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
      window.unmaximize();
      window.setContentSize(1280, 720);
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, file);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('打开工程').first().click();
    const nav = page.getByRole('navigation', { name: '主要工作区' });
    await nav.getByRole('button', { name: 'VJ', exact: true }).click();
    const desk = page.getByRole('region', { name: 'VJ', exact: true });
    const track = page.getByRole('region', { name: 'VJ 时间线' });
    const editor = desk.getByLabel('Phosphor VJ 编辑器');
    await expect(editor).toHaveAttribute('data-ready', 'true');
    const geometry = () => page.evaluate(() => {
      const rect = (css: string) => document.querySelector(css)!.getBoundingClientRect();
      const native = rect('.phosphor-editor'), timeline = rect('[aria-label="VJ 时间线"]'), body = rect('.content-scroll');
      return Math.max(Math.abs(native.left - body.left), Math.abs(native.top - body.top),
        Math.abs(native.right - body.right), Math.abs(native.bottom - timeline.top), Math.abs(timeline.bottom - body.bottom));
    });
    await expect.poll(geometry).toBeLessThanOrEqual(1);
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
    await button('保存工程').click();
    const savedColumn = async () => {
      const saved = parseLinkProject(JSON.parse(await readFile(file, 'utf8')));
      return saved.rundown[0]?.cues.find(cue => cue.actions.some(action => action.kind === 'vj.phosphorColumn' && action.column === 4 && action.layer === '54'));
    };
    await expect.poll(savedColumn).toBeDefined();
    const cue = (await savedColumn())!;
    expect(cue.timecode.seconds + cue.timecode.frames).toBeGreaterThan(0);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1540, 900));
    await expect.poll(geometry).toBeLessThanOrEqual(1);
    await button('OBS 编排').click();
    const shelf = page.getByRole('region', { name: '大屏素材' });
    await expect(desk.getByRole('region', { name: 'VJ 混合画布' })).toBeInViewport();
    await expect(button('输出到大屏')).toBeDisabled();
    await shelf.getByRole('button', { name: /舞台画面/ }).dragTo(track.locator('[data-new-visual-layer]'), { targetPosition: { x: 32, y: 14 } });
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(3);
    await button('屏幕设置').click();
    await expect(track).toHaveCount(0);
    await button('返回 Phosphor').click();
    await expect(track).toBeInViewport();
    await nav.getByRole('button', { name: '编辑器', exact: true }).click();
    await expect(track).toHaveCount(0);
    await nav.getByRole('button', { name: 'VJ', exact: true }).click();
    await expect(track.locator('[data-kind="cue"]')).toHaveCount(3);
  } finally {
    await closeDiscarding(app);
  }
});
