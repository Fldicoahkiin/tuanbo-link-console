import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, _electron as electron, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createEmptyLinkProject, parseLinkProject, type PixelCue } from '@tb/schema';
import { setPixelTrackCommand } from '@tb/core/link';
import { createDefaultIntegrationProfile } from '../src/renderer/src/link/view-models/local-integration-profile';
import { closeDiscarding, saveProject } from './save-questions';

const electronEntry = join(process.cwd(), process.env.TBLINK_PIXEL_E2E_OUT || 'out', 'main/index.cjs');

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

async function expectLampLayout(page: Page): Promise<void> {
  const panels = [
    page.getByRole('region', { name: '灯效素材库' }),
    page.getByRole('region', { name: '灯箱画布编辑' }),
    page.locator('.reference-stage'),
    page.getByRole('region', { name: '素材参数' }),
    page.getByRole('complementary', { name: '灯箱属性' })
  ];
  for (const panel of panels) await expect(panel).toBeInViewport();
  const [resources, ...workspace] = await Promise.all(panels.map(async panel => (await panel.boundingBox())!));
  expect(resources!.x + resources!.width).toBeLessThanOrEqual(workspace[0]!.x + 1);
  for (let i = 1; i < workspace.length; i++) {
    expect(workspace[i - 1]!.x + workspace[i - 1]!.width).toBeLessThanOrEqual(workspace[i]!.x + 1);
  }
  expect(Math.max(...workspace.map(box => box.y))).toBeLessThan(Math.min(...workspace.map(box => box.y + box.height)));
  const draft = page.getByRole('region', { name: '灯箱编辑预览' });
  const output = page.getByRole('region', { name: '当前灯箱输出' });
  await expect(draft).toBeInViewport();
  await expect(output).toBeInViewport();
  const [draftBox, outputBox] = await Promise.all([draft.boundingBox(), output.boundingBox()]);
  expect(draftBox!.y + draftBox!.height).toBeLessThanOrEqual(outputBox!.y);
  expect(outputBox!.height).toBeGreaterThan(64);
  expect(outputBox!.y + outputBox!.height).toBeLessThanOrEqual(workspace[0]!.y + workspace[0]!.height);
  const lane = page.getByLabel('节目灯箱轨道', { exact: true });
  await expect(lane).toBeInViewport();
  const track = (await lane.boundingBox())!;
  expect(Math.max(...workspace.map(box => box.y + box.height))).toBeLessThanOrEqual(track.y + 1);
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
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, electronEntry] });
  try {
    const page = await openLampProject(app, file);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const clip = button('编辑灯箱片段 已修剪的追光');
    await expect(clip).toBeVisible();
    await expectLampLayout(page);
    await button('本地素材').click();
    await expect(page.getByRole('complementary', { name: '歌曲设置' })).toBeInViewport();
    await expect(page.getByRole('complementary', { name: '灯箱属性' })).toBeHidden();
    await button('灯箱').click();
    await expect(button('左右滑动')).toBeInViewport();
    const motion = page.getByRole('group', { name: '常用动效' }).getByRole('button', { name: '应用左右滑动' });
    for (const action of await page.getByRole('group', { name: '常用动效' }).getByRole('button').all()) {
      await expect(action).toBeInViewport({ ratio: 1 });
    }
    await motion.click();
    await expect(motion).toHaveAttribute('aria-pressed', 'true');
    const preview = page.getByRole('img', { name: '灯箱画面预览' });
    await expect(preview).toBeInViewport();
    await expect.poll(() => preview.evaluate(canvas => {
      if (!(canvas instanceof HTMLCanvasElement)) return false;
      const frame = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height);
      return frame?.data.some((channel, offset) => offset % 4 !== 3 && channel > 32);
    })).toBe(true);
    await page.screenshot({ path: info.outputPath('灯箱编排-1280.png') });
    await button('实灯试调').click();
    await expect(page.getByText(/这台电脑还没有设备设置|请先在灯箱输出设置中保存接收器地址/).first()).toBeVisible();
    await expect(button('实灯试调')).toHaveAttribute('aria-pressed', 'false');
    await expect(button('移动片段')).toHaveCount(0);
    await clip.click();
    await button('预设').click();
    await page.getByRole('region', { name: '灯效素材库' }).locator('.pixel-preset-grid button').first().click();
    const inspector = page.getByRole('complementary', { name: '灯箱属性' });
    await inspector.getByLabel('开始（毫秒）', { exact: true }).fill('400');
    await inspector.getByRole('button', { name: '移动片段' }).click();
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
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('navigation', { name: '设置子菜单', exact: true }).getByRole('button', { name: '画面', exact: true }).click();
    await page.getByRole('radio', { name: /低功耗模式/ }).check();
    await button('编辑器').click();
    await button('灯箱').click();
    await expect(page.locator('.reference-stage')).toBeHidden();
    await expect(preview).toBeHidden();
    await button('开启灯箱预览').click();
    await expect(preview).toBeInViewport();
    await button('暂停灯箱预览').click();
    await expect(preview).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await closeDiscarding(app);
  }
});

test('灯箱画布保留图片比例，鼠标移动缩放和字体编辑随节目保存并可重开', async ({}, info) => {
  const smallMatrix = process.env.TBLINK_PIXEL_ACCEPTANCE_MATRIX === '32x8';
  const matrix = smallMatrix ? { width: 32, height: 8 } : { width: 256, height: 64 };
  const project = parseLinkProject({ ...createEmptyLinkProject('灯箱画布'), rundown: [{ id: 'song', title: '走台' }] });
  const file = info.outputPath('show.tblink');
  await writeFile(file, JSON.stringify(setPixelTrackCommand('song', { ...matrix, cues: [] }).execute(project)));
  const firstCue = async () => parseLinkProject(JSON.parse(await readFile(file, 'utf8'))).rundown[0]!.pixelTrack!.cues[0]!;
  const launch = (profile: string) => electron.launch({ args: [`--user-data-dir=${info.outputPath(profile)}`, electronEntry] });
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
    await shelf.getByRole('button', { name: '已导入', exact: true }).click();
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
    const sampleRows = () => picture.evaluate(canvas => {
      if (!(canvas instanceof HTMLCanvasElement)) throw new Error('灯箱预览不是画布');
      const { width, height } = canvas;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      const whitePixelsPerRow = Array.from({ length: height }, (_, row) => {
        let count = 0;
        for (let col = 0; col < width; col++) {
          const index = (row * width + col) * 4;
          if (pixels[index]! > 200 && pixels[index + 1]! > 200 && pixels[index + 2]! > 200) count++;
        }
        return count;
      });
      return { width, height, whitePixelsPerRow };
    });
    await expect.poll(async () => (await sampleRows()).whitePixelsPerRow.some(count => count > 0)).toBe(true);
    const originalRows = await sampleRows();
    expect(originalRows).toMatchObject(matrix);
    await expectLampLayout(page);
    const infoNotices = page.getByRole('button', { name: '关闭通知', exact: true });
    await expect(infoNotices).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('MAX原图-1280.png') });
    if (smallMatrix) {
      const zoom = button('放大所选对象');
      for (let i = 0; i < 5; i++) await zoom.click();
      const originalHeight = originalRows.whitePixelsPerRow.filter(count => count > 0).length;
      await expect.poll(async () => (await sampleRows()).whitePixelsPerRow.filter(count => count > 0).length).toBeGreaterThan(originalHeight);
      const zoomed = await sampleRows();
      await writeFile(info.outputPath('MAX矩阵取样.json'), JSON.stringify({ original: originalRows, zoomed }, null, 2));
      await page.screenshot({ path: info.outputPath('MAX原图放大-1280.png') });
      await button('适合').click();
      await expect.poll(async () => (await sampleRows()).whitePixelsPerRow).toEqual(originalRows.whitePixelsPerRow);
    }

    const canvasBox = (await page.getByLabel('灯箱排版画布').boundingBox())!;
    const pxX = canvasBox.width / matrix.width, pxY = canvasBox.height / matrix.height;
    await dragHandle(page, '缩放右下', -original.mediaRect!.width * pxX / 5, -original.mediaRect!.height * pxY / 5);
    await saveProject(page);
    const resized = (await firstCue()).mediaRect!;
    expect(resized.width).toBeLessThan(original.mediaRect!.width);
    expect(resized.width / resized.height).toBeCloseTo(ratio, 1);
    const imageX = matrix.width / 64, imageY = resized.y - matrix.height / 12;
    await dragHandle(page, '移动选中对象', (imageX - resized.x) * pxX, (imageY - resized.y) * pxY);
    await saveProject(page);
    const moved = (await firstCue()).mediaRect!;
    expect(moved.x).toBeLessThan(resized.x);
    expect(moved.y).toBeLessThan(resized.y);
    expect(Math.abs(moved.x - imageX)).toBeLessThanOrEqual(1 / pxX + 0.01);
    expect(Math.abs(moved.y - imageY)).toBeLessThanOrEqual(1 / pxY + 0.01);
    expect(moved.width).toBe(resized.width);

    await button('添加文字').click();
    await page.getByLabel('文字内容').fill('MAX');
    const fonts = page.getByLabel('字体', { exact: true });
    const builtIn = await fonts.locator('option').evaluateAll(options => options.map(option => option.getAttribute('value')));
    await button('本机字体').click();
    await expect.poll(() => fonts.locator('option').evaluateAll((options, previous) => options.some(option => !previous.includes(option.getAttribute('value'))), builtIn)).toBe(true);
    await fonts.selectOption('Arial');
    await expect(page.getByLabel('画布对象')).toHaveValue('1');
    await saveProject(page);
    const textLayer = (await firstCue()).layers![1]!;
    expect(textLayer.content?.kind).toBe('text');
    if (textLayer.content?.kind !== 'text') throw new Error('缺少文字图层');
    const text = textLayer.content.caption;
    expect(text).toMatchObject({ text: 'MAX', fontFamily: 'Arial' });
    const textCanvas = (await page.getByLabel('灯箱排版画布').boundingBox())!;
    const textPxX = textCanvas.width / matrix.width, textPxY = textCanvas.height / matrix.height;
    await dragHandle(page, '缩放右下', -text.rect!.width * textPxX / 5, -text.rect!.height * textPxY / 5);
    await saveProject(page);
    const styled = await firstCue();
    expect(styled.layers![1]!.paintRect!.width).toBeLessThan(text.rect!.width);
    expect(styled.layers![0]!.paintRect).toEqual(moved);
    const captionX = matrix.width * 15 / 32;
    await dragHandle(page, '移动选中对象', (captionX - styled.layers![1]!.paintRect!.x) * textPxX, 0);
    await saveProject(page);
    expect(Math.abs((await firstCue()).layers![1]!.paintRect!.x - captionX)).toBeLessThanOrEqual(1 / textPxX + 0.01);
    await expect(infoNotices).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('MAX文字与图片-1280.png') });
    await button('展开画布').click();
    await expect(page.getByLabel('节目灯箱轨道', { exact: true })).toBeHidden();
    const expanded = (await page.getByLabel('灯箱排版画布').boundingBox())!;
    expect(expanded.width).toBeGreaterThan(textCanvas.width);
    await page.screenshot({ path: info.outputPath('MAX展开画布.png') });
    await button('显示时间线').click();
    await expectLampLayout(page);
    await expect(page.getByLabel('文字内容')).toHaveValue('MAX');
    await button('添加文字').click();
    await page.getByLabel('文字内容').fill('第二行');
    await button('隐藏图层').click();
    await button('下移图层').click();
    await saveProject(page);
    const layers = (await firstCue()).layers!;
    expect(layers[1]).toMatchObject({ hidden: true, content: { kind: 'text', caption: { text: '第二行' } } });
    expect(layers[2]?.content).toMatchObject({ kind: 'text', caption: { text: 'MAX' } });
  } finally { await closeDiscarding(app); }

  const reopened = await launch('reopened-profile');
  try {
    const page = await openLampProject(reopened, file);
    await page.getByRole('button', { name: '编辑灯箱片段 MAX参考', exact: true }).click();
    await page.getByRole('button', { name: '文字 · MAX', exact: true }).click();
    await expect(page.getByLabel('文字内容')).toHaveValue('MAX');
    await expect(page.getByLabel('字体', { exact: true })).toHaveValue('Arial');
    await page.getByLabel('画布对象').selectOption('0');
    const rect = (await firstCue()).layers![0]!.paintRect!;
    const stage = (await page.getByRole('group', { name: '灯箱排版画布' }).boundingBox())!;
    const outline = (await page.locator('.pixel-object-outline').boundingBox())!;
    expect((outline.x - stage.x) * matrix.width / stage.width).toBeCloseTo(rect.x, 1);
    expect(outline.width * matrix.width / stage.width).toBeCloseTo(rect.width, 1);
  } finally { await closeDiscarding(reopened); }
});

test('当前输出从真实 sACN 发送帧取色，停止后编辑画布继续显示', async ({}, info) => {
  const receiver = createSocket('udp4');
  const packets: Buffer[] = [];
  receiver.on('message', packet => packets.push(packet));
  const listening = once(receiver, 'listening');
  receiver.bind(5568, '127.0.0.1');
  await listening;
  const file = info.outputPath('show.tblink');
  const project = parseLinkProject({ ...createEmptyLinkProject('当前输出'), rundown: [{ id: 'song', title: '走台' }] });
  await writeFile(file, JSON.stringify(setPixelTrackCommand('song', { width: 4, height: 2, cues: [] }).execute(project)));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, electronEntry] });
  try {
    const appPage = await app.firstWindow();
    const profile = { ...createDefaultIntegrationProfile(), pixelDestination: { address: '127.0.0.1', universe: 1, universes: 1, cid: crypto.randomUUID() } };
    profile.obs.autoConnectOnLaunch = false;
    await appPage.evaluate(value => window.tbLink.saveIntegrationProfile({ profile: value }), profile);
    await appPage.reload();
    const page = await openLampProject(app, file);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const output = page.getByRole('region', { name: '当前灯箱输出' });
    const canvas = output.getByRole('img', { name: '已发送的灯箱画面' });
    await expect(output.getByText('节目播放或实灯试调时显示发送画面')).toBeInViewport();
    await expect(output.getByText('未输出', { exact: true })).toBeVisible();
    await button('纯色').click();
    await button('实灯试调').click();
    await expect(output.getByText('实灯试调 · 纯色')).toBeVisible();
    await expect(canvas).toBeVisible();
    const pixel = await canvas.evaluate(element => [...(element as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data]);
    expect(packets.some(packet => [...packet.subarray(126, 129)].every((value, channel) => value === pixel[channel]))).toBe(true);
    await page.screenshot({ path: info.outputPath('编辑画布和当前输出.png') });
    await button('停止试调').click();
    await expect(output).toContainText('未输出');
    await expect(canvas).toBeHidden();
    await expect(page.getByRole('img', { name: '灯箱画面预览' })).toBeInViewport();
  } finally {
    try { await closeDiscarding(app); } finally { receiver.close(); }
  }
});
