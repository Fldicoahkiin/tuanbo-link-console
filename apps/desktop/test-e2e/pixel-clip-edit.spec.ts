import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createEmptyLinkProject, parseLinkProject, type PixelCue } from '@tb/schema';
import { setPixelTrackCommand } from '@tb/core/link';
import { closeDiscarding, saveProject } from './save-questions';

async function openLampProject(app: ElectronApplication, file: string): Promise<Page> {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!;
    window.unmaximize();
    window.setContentSize(1280, 720);
  });
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, file);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('打开工程').first().click();
  await button('编辑器').click();
  await button('灯箱').click();
  return page;
}

async function dragToLampLane(page: Page, tile: Locator): Promise<void> {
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
}

async function dragHandle(page: Page, title: string, dx: number, dy: number): Promise<void> {
  const handle = page.getByTitle(title, { exact: true });
  await expect(handle).toBeInViewport();
  const bounds = (await handle.boundingBox())!;
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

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
    const page = await openLampProject(app, file);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const clip = button('编辑灯箱片段 已修剪的追光');
    await expect(clip).toBeVisible();
    await expect(button('左右滑动')).toBeInViewport();
    await button('左右滑动').click();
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
    await button('更多素材选项').click();
    await page.getByLabel('开始（毫秒）', { exact: true }).fill('400');
    await button('移动片段').click();
    await page.getByRole('dialog', { name: '素材与片段' }).getByRole('button', { name: '关闭' }).click();
    await saveProject(page);
    expect(await savedCue()).toEqual({ ...original, startMs: 400 });
    await clip.focus();
    await page.keyboard.press('Control+z');
    await saveProject(page);
    expect(await savedCue()).toEqual(original);
    const shelf = page.getByRole('region', { name: '灯效素材库' });
    await shelf.getByRole('searchbox').fill('对开');
    await dragToLampLane(page, shelf.getByRole('button', { name: '上下对开', exact: true }));
    await expect(button('编辑灯箱片段 上下对开')).toBeVisible();
    await expect(shelf.getByRole('searchbox')).toHaveValue('对开');
    await saveProject(page);
    const cues = parseLinkProject(JSON.parse(await readFile(file, 'utf8'))).rundown[0]!.pixelTrack!.cues;
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual(original);
    expect(cues[1]!.effect).toBe('splitY');
    expect(errors).toEqual([]);
  } finally {
    await closeDiscarding(app);
  }
});

test('灯箱画布保留图片比例，鼠标移动缩放和字体编辑随节目保存并可重开', async ({}, info) => {
  const matrix = { width: 256, height: 64 };
  const project = parseLinkProject({ ...createEmptyLinkProject('灯箱画布'), rundown: [{ id: 'song', title: '走台' }] });
  const file = info.outputPath('show.tblink');
  await writeFile(file, JSON.stringify(setPixelTrackCommand('song', { ...matrix, cues: [] }).execute(project)));
  const firstCue = async () => parseLinkProject(JSON.parse(await readFile(file, 'utf8'))).rundown[0]!.pixelTrack!.cues[0]!;
  const launch = (profile: string) => electron.launch({ args: [`--user-data-dir=${info.outputPath(profile)}`, join(process.cwd(), 'out/main/index.cjs')] });
  const app = await launch('profile');
  try {
    const page = await openLampProject(app, file);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const input = process.env.TBLINK_PIXEL_ACCEPTANCE_IMAGE;
    const encoded = input ? (await readFile(input)).toString('base64') : await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 240; canvas.height = 120;
      const context = canvas.getContext('2d')!;
      context.fillStyle = 'black'; context.fillRect(0, 0, 240, 120);
      context.fillStyle = 'white'; context.font = 'bold 70px Arial'; context.fillText('MAX', 32, 80);
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
    const source = await app.evaluate(({ nativeImage }, bytes) => {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes, 'base64'));
      return { size: image.getSize(), png: image.toPNG().toString('base64') };
    }, encoded);
    await page.getByLabel('导入灯箱素材文件').setInputFiles({ name: 'MAX参考.png', mimeType: 'image/png', buffer: Buffer.from(source.png, 'base64') });
    const shelf = page.getByRole('region', { name: '灯效素材库' });
    const imported = shelf.getByRole('button', { name: 'MAX参考', exact: true });
    await expect(imported).toBeInViewport();
    await dragToLampLane(page, imported);
    await button('编辑灯箱片段 MAX参考').click();
    await page.getByLabel('画布对象').selectOption('media');
    await saveProject(page);
    const original = await firstCue();
    const ratio = source.size.width / source.size.height;
    expect(original.mediaRect!.width / original.mediaRect!.height).toBeCloseTo(ratio, 1);
    expect(original.mediaRect!.x).toBeGreaterThan(0);
    expect(original.mediaRect!.height).toBe(matrix.height);
    const picture = page.getByRole('img', { name: '灯箱画面预览' });
    await expect.poll(() => picture.evaluate(canvas => {
      if (!(canvas instanceof HTMLCanvasElement)) return false;
      const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels?.some((red, index) => index % 4 === 0 && red > 200);
    })).toBe(true);
    await page.screenshot({ path: info.outputPath('MAX原图-1280.png') });

    await dragHandle(page, '缩放右下', -24, -12);
    await saveProject(page);
    const resized = (await firstCue()).mediaRect!;
    expect(resized.width).toBeLessThan(original.mediaRect!.width);
    expect(resized.width / resized.height).toBeCloseTo(ratio, 1);
    const canvasBox = (await page.getByLabel('灯箱排版画布').boundingBox())!;
    await dragHandle(page, '移动选中对象', (4 - resized.x) * canvasBox.width / matrix.width, -5);
    await saveProject(page);
    const moved = (await firstCue()).mediaRect!;
    expect(moved.x).toBeLessThan(resized.x);
    expect(moved.y).toBeLessThan(resized.y);
    expect(moved.width).toBe(resized.width);

    await button('添加文字').click();
    await page.getByLabel('文字内容').fill('MAX');
    const fonts = page.getByLabel('字体', { exact: true });
    const builtIn = await fonts.locator('option').evaluateAll(options => options.map(option => option.getAttribute('value')));
    await button('本机字体').click();
    await expect.poll(() => fonts.locator('option').evaluateAll((options, previous) => options.some(option => !previous.includes(option.getAttribute('value'))), builtIn)).toBe(true);
    await fonts.selectOption('Arial');
    await page.getByLabel('画布对象').selectOption('caption');
    await saveProject(page);
    const text = (await firstCue()).caption!;
    expect(text).toMatchObject({ text: 'MAX', fontFamily: 'Arial' });
    await dragHandle(page, '缩放右下', -21, -7);
    await saveProject(page);
    const styled = await firstCue();
    expect(styled.caption!.rect!.width).toBeLessThan(text.rect!.width);
    expect(styled.mediaRect).toEqual(moved);
    const textCanvas = (await page.getByLabel('灯箱排版画布').boundingBox())!;
    await dragHandle(page, '移动选中对象', (120 - styled.caption!.rect!.x) * textCanvas.width / matrix.width, 0);
    await saveProject(page);
    await page.screenshot({ path: info.outputPath('MAX文字与图片-1280.png') });
    await button('展开画布').click();
    await expect(page.getByLabel('节目灯箱轨道', { exact: true })).toBeHidden();
    const expanded = (await page.getByLabel('灯箱排版画布').boundingBox())!;
    expect(expanded.width).toBeGreaterThan(textCanvas.width);
    await page.screenshot({ path: info.outputPath('MAX展开画布.png') });
    await button('显示时间线').click();
    await expect(page.getByLabel('节目灯箱轨道', { exact: true })).toBeInViewport();
  } finally { await closeDiscarding(app); }

  const reopened = await launch('reopened-profile');
  try {
    const page = await openLampProject(reopened, file);
    await page.getByRole('button', { name: '编辑灯箱片段 MAX参考', exact: true }).click();
    await expect(page.getByLabel('文字内容')).toHaveValue('MAX');
    await expect(page.getByLabel('字体', { exact: true })).toHaveValue('Arial');
    await page.getByLabel('画布对象').selectOption('media');
    const rect = (await firstCue()).mediaRect!;
    const stage = (await page.getByRole('group', { name: '灯箱排版画布' }).boundingBox())!;
    const outline = (await page.locator('.pixel-object-outline').boundingBox())!;
    expect((outline.x - stage.x) * matrix.width / stage.width).toBeCloseTo(rect.x, 1);
    expect(outline.width * matrix.width / stage.width).toBeCloseTo(rect.width, 1);
  } finally { await closeDiscarding(reopened); }
});
