import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, _electron as electron } from '@playwright/test';
import { createEmptyLinkProject, parseLinkProject, type PixelCue } from '@tb/schema';
import { setPixelTrackCommand } from '@tb/core/link';
import { closeDiscarding, saveProject } from './save-questions';

test('浏览其他灯效后移动片段，保存和撤销均保留已修剪的原灯效', async ({}, info) => {
  const original: PixelCue = {
    id: 'saved', name: '已修剪的追光', effect: 'chase', color: '#ffe4ae', secondColor: '#321c12',
    periodMs: 1200, startMs: 0, durationMs: 1500, sourceOffsetMs: 250, sourceDurationMs: 2400,
    fadeInMs: 400, fadeOutMs: 300, repeat: 2
  };
  const project = parseLinkProject({ ...createEmptyLinkProject('灯箱编排'), rundown: [{ id: 'song', title: '走台' }] });
  const file = info.outputPath('show.tblink');
  await writeFile(file, JSON.stringify(setPixelTrackCommand('song', { width: 32, height: 8, cues: [original] }).execute(project)));
  const savedCue = async () => parseLinkProject(JSON.parse(await readFile(file, 'utf8'))).rundown[0]?.pixelTrack?.cues[0];
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      window.unmaximize();
      window.setContentSize(1280, 720);
    });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, file);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('打开工程').first().click();
    await button('编辑器').click();
    await button('灯箱').click();
    const clip = button('编辑灯箱片段 已修剪的追光');
    await expect(clip).toBeVisible();
    await expect(button('冰蓝对开')).toBeInViewport();
    const preview = page.getByRole('img', { name: '灯箱画面预览' });
    await expect(preview).toBeInViewport();
    await expect.poll(() => preview.evaluate(canvas => {
      if (!(canvas instanceof HTMLCanvasElement)) return false;
      const frame = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height);
      return frame?.data.some((channel, offset) => offset % 4 !== 3 && channel > 32);
    })).toBe(true);
    await page.screenshot({ path: info.outputPath('灯箱编排-1280.png') });
    await expect(button('移动片段')).toHaveCount(0);
    await clip.click();
    await button('预设').click();
    await page.getByRole('region', { name: '灯效素材库' }).locator('.pixel-preset-grid button').first().click();
    await page.getByLabel('开始（毫秒）', { exact: true }).fill('400');
    await button('移动片段').click();
    await saveProject(page);
    expect(await savedCue()).toEqual({ ...original, startMs: 400 });
    await clip.focus();
    await page.keyboard.press('Control+z');
    await saveProject(page);
    expect(await savedCue()).toEqual(original);
    const shelf = page.getByRole('region', { name: '灯效素材库' });
    await shelf.getByRole('searchbox').fill('冰蓝');
    const tile = shelf.getByRole('button', { name: '冰蓝对开', exact: true });
    await tile.scrollIntoViewIfNeeded();
    const source = (await tile.boundingBox())!;
    const lane = (await page.getByLabel('节目灯箱轨道', { exact: true }).boundingBox())!;
    const x = source.x + source.width / 2, y = source.y + source.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 8, y, { steps: 4 });
    await page.mouse.move(lane.x + 240, lane.y + 12, { steps: 12 });
    await page.mouse.move(lane.x + 241, lane.y + 12);
    await page.mouse.up();
    await expect(button('编辑灯箱片段 冰蓝对开')).toBeVisible();
    await expect(shelf.getByRole('searchbox')).toHaveValue('冰蓝');
    await saveProject(page);
    const cues = parseLinkProject(JSON.parse(await readFile(file, 'utf8'))).rundown[0]!.pixelTrack!.cues;
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual(original);
    expect(cues[1]!.layers?.length).toBeGreaterThan(1);
    expect(errors).toEqual([]);
  } finally {
    await closeDiscarding(app);
  }
});
