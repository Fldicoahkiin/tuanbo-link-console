import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

let script: string;
let styles: string;
const scene = '机位一 · 主舞台全景 · 灯光与伴舞同时入镜 · 远端操作台';

test.beforeAll(async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { ResourceLibrary } from './src/renderer/src/link/components/ResourceLibrary';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/home-layout.css';
      import './src/renderer/src/link/lighting.css';
      import './src/renderer/src/link/interface.css';
      const scenes = [${JSON.stringify(scene)}, ...Array.from({length: 60}, (_, index) => '备用场景 ' + index)];
      function Sidebar() {
        const [selected, select] = useState(null), [added, add] = useState('');
        return <><div className="sidebar-editor" style={{width: 192, height: 500, display: 'flex'}}>
          <ResourceLibrary folders={[{ id: 'f', name: '开场素材', parentId: null }]} assets={[{ id: 'test', kind: 'video', name: '舞台.mxf', folderId: null, byteLength: 256 }]} assetAvailability={{}}
            onSelectAsset={() => {}} onAddAssetToTimeline={(id, mode) => add(id + '-' + mode)}
            projectPath={null} inventory={{scenes}} obsStatus="connected" selectedAssetId={null}
            selectedObsResourceId={selected} onSelectObsResource={resource => select(resource.id)}
            onAddObsResource={resource => { add(resource.name); return true; }} />
          </div><output aria-label="已添加场景">{added}</output></>;
      }
      createRoot(document.getElementById('root')).render(<Sidebar />);
    ` },
    bundle: true, write: false, outdir: 'out', format: 'esm', jsx: 'automatic',
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  script = result.outputFiles.find(file => file.path.endsWith('.js'))!.text;
  styles = result.outputFiles.find(file => file.path.endsWith('.css'))!.text;
});

test('素材导航切换后内容在菜单下方，OBS 长场景名可悬停、选择并加入时间线', async ({ page }) => {
  await page.route('http://127.0.0.1/editor-sidebar', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://127.0.0.1/editor-sidebar');
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ type: 'module', content: script });
  const menu = page.getByRole('navigation', { name: '编辑器素材菜单' });
  await expect(menu.getByRole('button')).toHaveText(['本地素材', 'OBS 场景']);
  const local = page.getByRole('complementary', { name: '本地素材库' });
  await expect(local.getByText('开场素材')).toBeVisible();
  for (const [label, mode] of [['只添加视频画面', 'picture'], ['追加到内容末尾', 'append'], ['添加到播放头', 'cursor']]) {
    await local.locator('.asset-row').click({ button: 'right' });
    await page.getByText(label!, { exact: true }).click();
    await expect(page.getByLabel('已添加场景')).toHaveText('test-' + mode);
  }
  await menu.getByRole('button', { name: 'OBS 场景' }).click();
  await expect(menu.getByRole('button', { name: 'OBS 场景' })).toHaveAttribute('aria-pressed', 'true');
  const list = page.getByRole('complementary', { name: 'OBS 场景列表' });
  const menuBox = (await menu.boundingBox())!, listBox = (await list.boundingBox())!;
  expect(listBox.y).toBeGreaterThanOrEqual(menuBox.y + menuBox.height);
  const name = list.getByTitle(scene, { exact: true });
  await name.hover();
  expect(await name.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(name).toHaveCSS('white-space', 'nowrap');
  const row = list.locator('.obs-camera-row').filter({ hasText: scene });
  await expect(row.locator('..')).toHaveCSS('height', '32px');
  await name.click();
  await expect(row).toHaveClass(/is-selected/);
  await row.getByRole('button', { name: `添加场景 ${scene} 到时间线` }).click();
  await expect(page.getByLabel('已添加场景')).toHaveText(scene);
  await list.getByRole('textbox', { name: '搜索素材' }).fill('备用场景 59');
  await expect(list.locator('.obs-camera-row')).toHaveText(['备用场景 59']);
  await list.getByRole('textbox', { name: '搜索素材' }).fill('');
  await menu.getByRole('button', { name: '本地素材' }).click();
  await expect(local.getByText('开场素材')).toBeVisible();
});
