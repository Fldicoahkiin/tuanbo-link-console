import { chromium, expect } from '../apps/desktop/node_modules/@playwright/test/index.mjs';
import { mkdir, writeFile } from 'node:fs/promises';

const output = 'acceptance-20260914-inspector-design';
await mkdir(output, { recursive: true });
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = browser.contexts()[0].pages()[0];
const results = [];
if (!await page.locator('.cue-inspector').count()) await page.getByRole('button', { name: '编辑器', exact: true }).click();
const original = await page.evaluate(() => ({
  row: globalThis.document.querySelector('.editor-preview-row').getAttribute('style'),
  bench: globalThis.document.querySelector('.timeline-workbench').getAttribute('style'),
  theme: globalThis.document.documentElement.dataset.theme
}));
const common = async () => {
  const button = page.getByRole('button', { name: '返回歌曲设置', exact: true });
  if (await button.count()) await button.click();
  await expect(page.locator('.common-properties')).toBeVisible();
};
try {
  for (const width of [810, 560, 300]) {
    await page.evaluate((width) => {
      globalThis.document.querySelector('.editor-preview-row').style.gridTemplateColumns = `minmax(240px, 1fr) 6px ${width}px`;
      globalThis.document.querySelector('.timeline-workbench').style.gridTemplateRows = '420px 6px minmax(200px, 1fr)';
    }, width);
    for (const [name, selector] of [['common', null], ['cue', '.timeline-cue'], ['media', '.timeline-clip'], ['lighting', '.lighting-track-name'], ['lighting-event', '.lighting-timeline-point']]) {
      if (selector) await page.locator(selector).first().click();
      else await common();
      const panel = page.locator('.cue-inspector');
      const overflow = await panel.evaluate((root) => {
        const bounds = root.getBoundingClientRect();
        return [...root.querySelectorAll('input, select, button, textarea')].filter((element) => element.checkVisibility()).filter((element) => {
          const box = element.getBoundingClientRect();
          return box.left < bounds.left - 1 || box.right > bounds.right + 1;
        }).map((element) => element.getAttribute('aria-label') || element.outerHTML.slice(0, 100));
      });
      results.push({ width, name, overflow });
      if (name === 'common') {
        const choices = panel.getByRole('group', { name: '歌曲设置分类' });
        const playback = choices.getByRole('button', { name: '歌曲播放' });
        const timing = choices.getByRole('button', { name: '节拍与循环' });
        const a = await playback.boundingBox(), b = await timing.boundingBox();
        expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1);
        expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
        await timing.click();
        await expect(panel.locator('.tempo-primary-fields')).toBeVisible();
        await playback.click();
        await expect(panel.getByLabel('歌曲音量')).toBeVisible();
      }
      await panel.screenshot({ path: `${output}/${name}-${width}.png` });
    }
  }
  await common();
  await page.getByRole('button', { name: '节拍与循环', exact: true }).click();
  await page.locator('.tempo-points summary').click();
  await expect(page.getByRole('button', { name: '添加变速点', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '歌曲播放', exact: true }).click();
  await page.locator('.song-advanced summary').click();
  await expect(page.getByRole('textbox', { name: 'MTC 起始时间（时:分:秒）', exact: true })).toBeVisible();
  await page.locator('.cue-inspector').screenshot({ path: `${output}/advanced-300.png` });
  await page.locator('.song-advanced summary').click();
  await page.evaluate(() => {
    globalThis.document.documentElement.dataset.theme = 'light';
    globalThis.document.querySelector('.editor-preview-row').style.gridTemplateColumns = 'minmax(240px, 1fr) 6px 810px';
  });
  await page.locator('.cue-inspector').screenshot({ path: `${output}/common-light.png` });
  await writeFile(`${output}/results.json`, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
  expect(results.every((result) => result.overflow.length === 0)).toBe(true);
} finally {
  await page.evaluate((original) => {
    for (const [selector, style] of [['.editor-preview-row', original.row], ['.timeline-workbench', original.bench]]) {
      if (style === null) globalThis.document.querySelector(selector).removeAttribute('style');
      else globalThis.document.querySelector(selector).setAttribute('style', style);
    }
    if (original.theme) globalThis.document.documentElement.dataset.theme = original.theme;
    else delete globalThis.document.documentElement.dataset.theme;
  }, original);
  await browser.close();
}
