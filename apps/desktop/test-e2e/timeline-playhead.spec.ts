import { test, expect, _electron as electron } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { closeDiscarding } from './save-questions';

test('播放头合并高频移动，松手保留最后位置且旧帧不能拉回', async ({}, info) => {
  const project = parseLinkProject({ ...createEmptyLinkProject('播放头响应验收'), rundown: [{ id: 'song', title: '测试节目', cues: [] }] });
  const file = info.outputPath('playhead.tblink');
  await writeFile(file, JSON.stringify(project));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), process.env.TBLINK_MTC_SOAK_BUILD_DIR ?? 'out', 'main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, file);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '编辑器', exact: true }).click();
    const ruler = page.locator('.timeline-ruler');
    const bounds = await ruler.boundingBox();
    if (!bounds) throw new Error('时间尺不可见');
    await page.mouse.move(bounds.x + 120, bounds.y + 10); await page.mouse.down();
    const result = await ruler.evaluate(async element => {
      const line = document.querySelector<HTMLElement>('.timeline-playhead');
      if (!line) throw new Error('播放头不存在');
      const bounds = element.getBoundingClientRect();
      let writes = 0, frames = 0, measuring = true;
      const countFrame = (): void => { frames++; if (measuring) requestAnimationFrame(countFrame); };
      requestAnimationFrame(countFrame);
      const observer = new MutationObserver(records => { writes += records.length; });
      observer.observe(line, { attributes: true, attributeFilter: ['style'] });
      for (let i = 0; i < 80; i++) {
        element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: bounds.left + 120 + i * 2, clientY: bounds.top + 10 }));
        await new Promise(resolve => setTimeout(resolve, 1));
      }
      await new Promise<void>(resolve => requestAnimationFrame(() => { resolve(); }));
      const during = parseFloat(line.style.left);
      element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: bounds.left + 350, clientY: bounds.top + 10 }));
      element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: bounds.left + 420, clientY: bounds.top + 10 }));
      await new Promise(resolve => setTimeout(resolve, 60));
      observer.disconnect();
      measuring = false;
      return { writes, frames, during, final: parseFloat(line.style.left) };
    });
    await page.mouse.up();
    expect(result.during).toBeGreaterThan(250);
    expect(result.final).toBeGreaterThan(410);
    expect(result.final).toBeLessThan(430);
    expect(result.writes).toBeLessThanOrEqual(result.frames + 3);
    await writeFile(info.outputPath('pointer-metrics.json'), JSON.stringify(result, null, 2));
    await info.attach('pointer-metrics', { body: JSON.stringify(result), contentType: 'application/json' });
  } finally { await closeDiscarding(app); }
});

test('本地音频播放中拖标尺只在松手定位一次，试听的画面会话一直保留', async ({}, info) => {
  const seconds = 60, rate = 8000;
  const wav = Buffer.alloc(44 + rate * seconds, 128);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
  const relativePath = 'assets/reference-audio/music.wav';
  await mkdir(info.outputPath('assets/reference-audio'), { recursive: true });
  await writeFile(info.outputPath(relativePath), wav);
  const project = parseLinkProject({ ...createEmptyLinkProject('试听定位'), playbackSource: 'p1', rundown: [{ id: 'song', title: '试听',
    referenceAudio: { assetId: 'music', relativePath, sha256: createHash('sha256').update(wav).digest('hex'), durationMs: seconds * 1000 },
    cues: [{ id: 'cam', name: '机位', durationMs: 1200, timecode: { hours: 0, minutes: 0, seconds: 4, frames: 0 },
      actions: [{ id: 'cut', kind: 'obs.setProgramScene', label: '机位', sceneName: '近景' }] }] }] });
  const file = info.outputPath('preview.tblink'); await writeFile(file, JSON.stringify(project));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), process.env.TBLINK_MTC_SOAK_BUILD_DIR ?? 'out', 'main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ ipcMain, dialog }, file) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] });
      const counts = { starts: 0, stops: 0, seeks: 0 };
      Reflect.set(globalThis, '__auditionPictureCounts', counts);
      const positions: number[] = [];
      Reflect.set(globalThis, '__auditionPicturePositions', positions);
      ipcMain.removeHandler('link:obs-snapshot');
      ipcMain.handle('link:obs-snapshot', () => ({ status: 'connected', obsVersion: '32.2.2', webSocketVersion: '5.6.3', error: null }));
      ipcMain.removeHandler('link:editor-preview-picture');
      ipcMain.handle('link:editor-preview-picture', (_event, request: { kind: string; seek?: boolean; positionMs: number }) => {
        if (request.kind === 'start') counts.starts++;
        if (request.kind === 'stop') counts.stops++;
        if (request.seek) counts.seeks++;
        if (request.kind === 'position') positions.push(request.positionMs);
        return null;
      });
    }, file);
    const counts = () => app.evaluate(() => Reflect.get(globalThis, '__auditionPictureCounts') as { starts: number; stops: number; seeks: number });
    await page.reload();
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '编辑器', exact: true }).click();
    await page.getByRole('button', { name: '播放时间线', exact: true }).click();
    await expect.poll(counts).toEqual({ starts: 1, stops: 0, seeks: 0 });
    const audio = page.locator('audio.timeline-audio-engine');
    await audio.evaluate(node => { node.dataset.seeks = '0'; node.addEventListener('seeking', () => { node.dataset.seeks = String(Number(node.dataset.seeks) + 1); }); });
    const bounds = await page.locator('.timeline-ruler').boundingBox();
    if (!bounds) throw new Error('时间尺不可见');
    const at = (fraction: number) => page.mouse.move(bounds.x + fraction * bounds.width, bounds.y + 8, { steps: 4 });
    await at(0.25); await page.mouse.down(); await at(0.65); await at(0.4);
    const positions = () => app.evaluate(() => Reflect.get(globalThis, '__auditionPicturePositions') as number[]);
    const previous = await positions();
    // Holding still stops changes to the painted cursor; it must not starve the playing picture of audio positions.
    await expect.poll(async () => (await positions()).length).toBeGreaterThan(previous.length + 10);
    expect((await positions()).at(-1)!).toBeGreaterThan(previous.at(-1)! + 100);
    await expect(audio).toHaveAttribute('data-seeks', '0');
    await page.mouse.up();
    await expect.poll(counts).toEqual({ starts: 1, stops: 0, seeks: 1 });
    await expect(audio).toHaveAttribute('data-seeks', '1');
    await page.getByRole('button', { name: '暂停时间线', exact: true }).click();
    await expect.poll(counts).toEqual({ starts: 1, stops: 1, seeks: 1 });
  } finally { await closeDiscarding(app); }
});
