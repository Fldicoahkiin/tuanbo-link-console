import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('两千个素材切换列表与缩略图，键盘、搜索、添加和窄栏布局正常', async ({ page }) => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import { ResourceLibrary } from './src/renderer/src/link/components/ResourceLibrary';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/home-layout.css';
      import './src/renderer/src/link/interface.css';
      const assets = Array.from({ length: 2000 }, (_, i) => ({
        id: String(i), name: '测试素材' + String(i).padStart(4, '0'),
        durationMs: 12345, kind: i % 2 === 0 ? 'audio' : 'video', width: 1080, height: 1920, folderId: null
      }));
      const add = id => { document.body.dataset.added = id; };
      createRoot(document.getElementById('root')).render(
        <div className="sidebar-editor" style={{width:208,height:420}}>
          <ResourceLibrary section="local" assetAvailability={{}} folders={[]} assets={assets} inventory={null} projectPath={null}
            obsStatus="disconnected" onSelectAsset={() => {}} onAddAssetToTimeline={add} />
        </div>);
    ` },
    bundle: true, write: false, outdir: 'out', format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route('http://127.0.0.1/library', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://127.0.0.1/library');
  await page.addStyleTag({ content: result.outputFiles.find(file => file.path.endsWith('.css'))!.text });
  await page.addScriptTag({ type: 'module', content: result.outputFiles.find(file => file.path.endsWith('.js'))!.text });
  const row = (i: number) => page.locator('[data-resource-index="' + i + '"] > .asset-row');
  const library = page.locator('.editor-resource-sidebar');
  await expect(row(0)).toBeInViewport();
  expect((await row(0).boundingBox())!.height).toBe(56);
  expect((await row(0).boundingBox())!.y - (await library.boundingBox())!.y).toBeLessThan(115);
  await page.getByRole('button', { name: '切换到缩略图' }).click();
  await expect(page.locator('.media-view-grid')).toBeVisible();
  await expect.poll(async () => (await row(1).boundingBox())!.x).toBeGreaterThan(80);
  await row(0).focus();
  await page.keyboard.press('ArrowRight');
  await expect(row(1)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row(3)).toBeFocused();
  await page.keyboard.press('End');
  await expect(row(1999)).toBeFocused();
  await expect(row(1999)).toBeInViewport();
  expect(await page.locator('.asset-row').count()).toBeLessThan(32);
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-added', '1999');
  await page.getByLabel('搜索素材').fill('0200');
  await expect(page.locator('.asset-row')).toHaveCount(1);
  await expect(row(0)).toBeInViewport();
  await expect(row(0)).toContainText('音频');
  await page.getByRole('button', { name: '切换到列表' }).click();
  await expect(page.locator('.media-view-list')).toBeVisible();
  await page.getByRole('button', { name: '清空搜索' }).click();
  await expect(row(1)).toBeInViewport();
  await row(0).press('End');
  await expect(row(1999)).toBeFocused();
  await row(1999).press('Home');
  await expect(row(0)).toBeInViewport();
  expect(await library.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
});
