import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('灯箱素材库在窄侧栏用键盘挑效果，选片段后保留分类、搜索与页码', async ({ page }) => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { PixelLibraryBrowser } from './src/renderer/src/link/components/PixelLibraryBrowser';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/components/pixel-track.css';

      const presets = Array.from({ length: 18 }, (_, i) => ({ name: '效果 ' + i, effect: 'solid', color: '#225588',
        secondColor: '#000000', periodMs: 1000, durationMs: 4000, ...(i === 15 ? { sound: { band: 'bass', mode: 'bar', floor: 0, sensitivity: 1 } } : {}) }));
      const entries = presets.map((_, i) => ({ id: 'favorite-' + i, name: '返场 ' + i }));
      const imports = presets.map((_, i) => ({ id: 'media:' + i, name: '导入 ' + i }));
      const timeline = presets.map((preset, i) => ({ ...preset, id: 'cue-' + i, name: '片段 ' + i, startMs: i * 4000 }));
      function Harness() {
        const [source, choose] = useState('preset:0');
        return <><aside style={{ width: 188 }}><PixelLibraryBrowser entries={entries} imports={imports} source={source} busy={false}
          select={choose} remove={() => {}} presets={presets.map((material, i) => ({ key: 'preset:' + i, material }))} timeline={timeline} rate="25" selectedId={source.slice(9)}
          read={cue => choose('timeline:' + cue.id)} /></aside>
          <output>{source}</output><button onClick={() => choose('timeline:cue-1')}>点击时间线片段</button>
          <button onClick={() => choose('media:17')}>导入新素材</button>
          <button onClick={() => choose('favorite-16')}>收藏当前效果</button></>;
      }
      createRoot(document.getElementById('root')).render(<Harness />);
    ` }, bundle: true, write: false, outfile: 'pixel-library.js', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/pixel-library') },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  page.on('pageerror', error => { throw error; });
  await page.route('http://127.0.0.1/pixel-library', route => route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8"><div id="root"></div>' }));
  await page.goto('http://127.0.0.1/pixel-library');
  await page.addStyleTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.css'))!.text });
  await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js'))!.text });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const search = (name: string) => page.getByRole('searchbox', { name });
  await button('效果 0').focus();
  await page.keyboard.press('ArrowDown');
  await expect(button('效果 2')).toBeFocused();
  await page.keyboard.press('End');
  await expect(button('效果 17')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('output')).toHaveText('preset:17');
  await search('搜索预设').fill('低频');
  const tile = button('效果 15');
  await tile.click();
  await expect(tile).toHaveAttribute('draggable', 'true');
  const drag = await page.evaluateHandle(() => new DataTransfer());
  await tile.dispatchEvent('dragstart', { dataTransfer: drag });
  expect(await drag.evaluate(data => data.getData('application/x-tblink-lamp-material'))).toBe('preset:15');
  await expect(search('搜索预设')).toHaveValue('低频');
  const thumbnail = await tile.locator('canvas').boundingBox();
  expect(thumbnail?.width).toBeGreaterThan(48);
  expect(thumbnail?.height).toBeGreaterThan(24);
  await button('我的收藏').click();
  await search('搜索收藏').fill('返场');
  await button('下一页素材').click();
  await button('返场 14').click();
  await expect(page.locator('output')).toHaveText('favorite-14');
  await button('点击时间线片段').click();
  await expect(search('搜索收藏')).toHaveValue('返场');
  await expect(button('返场 14')).toBeVisible();
  await button('本节目').click();
  await search('搜索节目灯效').fill('片段');
  await button('下一页素材').click();
  await page.getByRole('button', { name: /片段 17$/ }).click();
  await expect(search('搜索节目灯效')).toHaveValue('片段');
  await expect(page.locator('output')).toHaveText('timeline:cue-17');
  await button('导入新素材').click();
  await expect(button('导入 17')).toHaveAttribute('aria-pressed', 'true');
  await button('收藏当前效果').click();
  await expect(button('返场 16')).toHaveAttribute('aria-pressed', 'true');
});
