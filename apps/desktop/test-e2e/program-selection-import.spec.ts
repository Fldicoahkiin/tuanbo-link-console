import { test, expect, _electron as electron } from '@playwright/test';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { closeDiscarding, savedValue } from './save-questions';

test('在搜索框右侧拖动滑杆可缩放整张节目单的卡片', async ({}, info) => {
  const file = info.outputPath('cards.tblink');
  const rundown = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, title: `节目 ${i + 1}`, cues: [] }));
  await writeFile(file, JSON.stringify(parseLinkProject({ ...createEmptyLinkProject('卡片大小'), rundown })));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog, BrowserWindow }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
      BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 720);
    }, file);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    const slider = page.getByRole('slider', { name: '节目卡片大小' });
    await expect(slider).toHaveValue('100');
    const search = (await page.getByRole('textbox', { name: '搜索节目' }).boundingBox())!;
    const track = (await slider.boundingBox())!;
    expect(track.x).toBeGreaterThanOrEqual(search.x + search.width);
    expect(track.y + track.height / 2).toBeLessThan(search.y + search.height);
    const card = page.locator('.home-card').first();
    await slider.press('Home');
    const small = (await card.boundingBox())!;
    await page.mouse.move(track.x + 2, track.y + track.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width - 1, track.y + track.height / 2, { steps: 8 });
    await expect(slider).toHaveValue('150');
    const large = (await card.boundingBox())!;
    expect(large.width).toBeGreaterThan(small.width);
    expect(large.height).toBeGreaterThan(small.height);
    const row = (await page.locator('.home-grid-row').first().boundingBox())!;
    expect(large.width).toBeCloseTo(row.width, 0);
    expect(large.height).toBeCloseTo(row.height, 0);
    await page.mouse.up();
    await card.press('End');
    const last = page.locator('[data-program-id="p59"]');
    await expect(last).toBeFocused();
    expect((await last.boundingBox())!.height).toBeCloseTo(large.height, 0);
    await page.getByRole('button', { name: '列表视图' }).click();
    await expect(slider).toHaveCount(0);
    await page.getByRole('button', { name: '卡片视图' }).click();
    await expect(slider).toHaveValue('150');
  } finally {
    await closeDiscarding(app);
  }
});

test('节目框选批量删除、撤销以及外部音视频拖入', async ({}, info) => {
  if (!ffmpegPath) throw new Error('缺少 FFmpeg');
  const audio = info.outputPath('music.wav'), video = info.outputPath('video.mp4');
  await promisify(execFile)(ffmpegPath, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', audio], { windowsHide: true });
  await promisify(execFile)(ffmpegPath, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=30:d=1', '-i', audio, '-c:v', 'mpeg4', '-c:a', 'aac', video], { windowsHide: true });
  const path = info.outputPath('programs.tblink');
  await writeFile(path, JSON.stringify(parseLinkProject({ ...createEmptyLinkProject('节目选择验收'), playbackSource: 'internal', rundown: Array.from({ length: 4 }, (_, index) => ({ id: `p${index}`, title: `节目 ${index + 1}`, cues: [] })) })));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog, BrowserWindow }, file) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] }); BrowserWindow.getAllWindows()[0]?.setSize(1540, 960); }, path);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    const grid = page.getByLabel('节目列表', { exact: true });
    const cards = page.locator('.home-card');
    await expect(cards).toHaveCount(4);
    expect(await cards.first().getAttribute('draggable')).toBe('false');
    expect(await page.locator('.home-clock').evaluate(el => getComputedStyle(el).userSelect)).toBe('none');
    expect(await page.getByLabel('搜索节目', { exact: true }).evaluate(el => getComputedStyle(el).userSelect)).toBe('text');
    const first = (await cards.first().boundingBox())!, second = (await cards.nth(1).boundingBox())!;
    await page.mouse.move(first.x - 5, first.y - 5); await page.mouse.down();
    await page.mouse.move(second.x + second.width - 2, second.y + second.height - 2, { steps: 8 }); await page.mouse.up();
    await expect(page.locator('[data-batch-selected=true]')).toHaveCount(2);
    await expect(page.locator('.program-selection-actions')).toHaveCount(0);
    await cards.first().click({ button: 'right' });
    await page.screenshot({ path: info.outputPath('multi-selection.png') });
    page.once('dialog', dialog => void dialog.dismiss());
    await page.getByRole('menuitem', { name: '删除所选 2 个节目', exact: true }).click();
    await expect(cards).toHaveCount(4);
    await cards.nth(1).click({ button: 'right' });
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('menuitem', { name: '删除所选 2 个节目', exact: true }).click();
    await expect(cards).toHaveCount(2);
    await page.keyboard.press('Control+z');
    await expect(cards).toHaveCount(4);
    await cards.first().click({ modifiers: ['Control'] });
    await cards.nth(2).click({ modifiers: ['Control'] });
    await expect(page.locator('[data-batch-selected=true]')).toHaveCount(2);
    await grid.focus(); await page.keyboard.press('Control+a');
    await expect(page.locator('[data-batch-selected=true]')).toHaveCount(4);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-batch-selected=true]')).toHaveCount(0);
    await page.evaluate(() => { const input = document.createElement('input'); input.id = 'test-drop-files'; input.type = 'file'; input.multiple = true; input.hidden = true; document.body.append(input); });
    await page.locator('#test-drop-files').setInputFiles([audio, video]);
    await page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('#test-drop-files')!;
      const transfer = new DataTransfer(); for (const file of input.files!) transfer.items.add(file);
      document.querySelector('.home-grid')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    });
    await expect(cards).toHaveCount(6);
    await expect.poll(() => savedValue(page, async () => parseLinkProject(JSON.parse(await readFile(path, 'utf8'))).rundown.length)).toBe(6);
    const saved = parseLinkProject(JSON.parse(await readFile(path, 'utf8')));
    expect(saved.rundown.find(item => item.title === 'music.wav')?.referenceAudio).toBeTruthy();
    const importedVideo = saved.rundown.find(item => item.title === 'video.mp4')!;
    expect(importedVideo.referenceMediaClips).toHaveLength(1); expect(importedVideo.referenceAudio).toBeTruthy();
    expect(saved.mediaAssets).toHaveLength(1);
    expect((await stat(audio)).size).toBeGreaterThan(0); expect((await stat(video)).size).toBeGreaterThan(0);
    await page.screenshot({ path: info.outputPath('imported-programs.png') });
  } finally {
    const page = await app.firstWindow();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '节目单', exact: true }).click();
    const stop = page.getByRole('button', { name: '停止播放', exact: true });
    if (await stop.isEnabled()) await stop.click();
    await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null }));
    await app.close();
  }
});
