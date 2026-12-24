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
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import { ResourceLibrary } from './src/renderer/src/link/components/ResourceLibrary';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/home-layout.css';
      import './src/renderer/src/link/lighting.css';
      import './src/renderer/src/link/interface.css';
      const scenes = [${JSON.stringify(scene)}, ...Array.from({length: 60}, (_, index) => '备用场景 ' + index)];
      function Sidebar() {
        const [selected, select] = useState(null), [added, add] = useState('');
        const [section, setSection] = useState('local');
        const [camera, change] = useState({kind:'obs.setProgramScene',id:'switch',sceneName:'机位二'});
        const [locked, lock] = useState(false), [connected, connect] = useState(true);
        const [material, cut] = useState(undefined);
        return <><div className="sidebar-editor" style={{width: 192, height: 500, display: 'flex'}}>
          <ResourceLibrary section={section} onSection={setSection} folders={[{ id: 'f', name: '开场素材', parentId: null }]} assets={[{ id: 'test', kind: 'video', name: '舞台.mxf', folderId: null, byteLength: 256 }]} assetAvailability={{}}
            replaceCount={2} onSelectAsset={() => {}} onAddAssetToTimeline={(id, mode) => add(id + '-' + mode)}
            projectPath={null} pictureTools={{scene:camera, locked, transitionLocked:locked, clipName:'舞台.mxf', clipCount:1, material,
              applyMaterial:(effect,duration)=>{cut(effect ? {effect,duration} : undefined); add(effect+'-'+duration);},
              applyEffect: effect=>add('effect-'+effect), applyTransition: action=>{ change(action); add(action.transition ? 'transition-'+action.transition.name+'-'+action.transition.durationMs : 'clear'); }}}
            inventory={{scenes, transitions:['淡入淡出','滑动','滑动','',${JSON.stringify(scene)}]}} obsStatus={connected?'connected':'disconnected'} selectedAssetId={null}
            selectedObsResourceId={selected} onSelectObsResource={resource => select(resource.id)}
            onAddObsResource={resource => { add(resource.name); return true; }} />
          </div><output aria-label="已添加场景">{added}</output>
          <button onClick={()=>change(undefined)}>选择视频</button>
          <button onClick={()=>lock(!locked)}>切换锁定</button><button onClick={()=>connect(!connected)}>切换连接</button></>;
      }
      createRoot(document.getElementById('root')).render(<Sidebar />);
    ` },
    bundle: true, write: false, outdir: 'out', format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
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
  await expect(menu.getByRole('button')).toHaveText(['素材', '转场', '特效', '机位']);
  const local = page.getByRole('complementary', { name: '本地素材库' });
  await expect(local.getByText('开场素材')).toBeVisible();
  for (const [label, mode] of [['替换选中的 2 段画面（保留时长）', 'replace'], ['只添加视频画面', 'picture'], ['追加到内容末尾', 'append'], ['添加到播放头', 'cursor']]) {
    await local.locator('.asset-row').click({ button: 'right' });
    await page.getByText(label!, { exact: true }).click();
    await expect(page.getByLabel('已添加场景')).toHaveText('test-' + mode);
  }
  await local.getByRole('button', { name: '音频', exact: true }).click();
  await expect(local.locator('.asset-row')).toHaveCount(0);
  await local.getByRole('button', { name: '全部', exact: true }).click();
  await menu.getByRole('button', { name: '转场', exact: true }).click();
  await page.getByLabel('转场时长').fill('450');
  await page.getByLabel('转场时长').press('Enter');
  await page.getByRole('button', { name: '淡入淡出' }).click();
  await expect(page.getByLabel('已添加场景')).toHaveText('transition-淡入淡出-450');
  await menu.getByRole('button', { name: '特效', exact: true }).click();
  await page.getByRole('button', { name: '震屏' }).click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-shake');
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

test('转场和动态特效在窄栏单行显示，锁定和断线时不能误用', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route('http://127.0.0.1/editor-sidebar', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://127.0.0.1/editor-sidebar');
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ type: 'module', content: script });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('转场').click();
  await expect(button('滑动')).toHaveCount(1);
  await expect(page.locator('.picture-choice[draggable=true]')).toHaveCount(30);
  await button('素材转场 30').click();
  await expect(button('淡出淡入')).toBeInViewport();
  await expect(button(scene)).toHaveCSS('height', '32px');
  await expect(button(scene)).toHaveAttribute('title', scene);
  await button('滑动').click();
  await button('600 毫秒').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('transition-滑动-600');
  await expect(button('滑动')).toHaveAttribute('aria-pressed', 'true');
  await button('切换锁定').click();
  await expect(button('淡入淡出')).toBeDisabled();
  await expect(button('沿用 OBS')).toBeDisabled();
  await button('切换锁定').click();
  await button('切换连接').click();
  await expect(button('滑动')).toHaveCount(0);
  await expect(page.getByLabel('搜索转场')).toBeVisible();
  await expect(page.locator('.picture-choice[draggable=true]')).toHaveCount(30);
  await expect(button('快速推近')).toHaveAttribute('draggable', 'true');
  await expect(button('快速推近')).toBeEnabled();
  await button('沿用 OBS').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('clear');
  await button('选择视频').click();
  await expect(page.locator('.picture-choice')).toHaveCount(31);
  await page.getByLabel('搜索转场').fill('三分屏');
  await button('三分屏切换').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('cutSplit-600');
  await button('清空搜索').click();
  await button('横向拉幕').click();
  await button('300 毫秒').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('cutCurtain-300');
  await button('向左推屏').click();
  await expect(button('向左推屏')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('横向拉幕')).toHaveAttribute('aria-pressed', 'false');
  await button('直接切换').click();
  await expect(button('直接切换')).toBeDisabled();
  await button('特效').click();
  await expect(page.locator('.picture-choice')).toHaveCount(112);
  for (const name of ['轻柔模糊', '强力虚化', '横向拖影', '纵向拖影', '像素化', '大块马赛克', '动作残影', '长曝光拖尾']) {
    await expect(button(name)).toHaveCount(0);
  }
  await expect(page.locator('.picture-choice').first()).toHaveText('悬浮分身');
  await page.getByLabel('特效分类').selectOption('粒子');
  await expect(page.locator('.picture-choice')).toHaveText([
    '下雪', '风吹雪', '暴风雪', '金箔飘落', '樱花飘落', '缤纷彩纸', '斜雨', '飞舞余烬', '萤火虫', '星尘', '气泡', '秋叶'
  ]);
  await button('风吹雪').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-windSnow');
  await page.getByLabel('特效分类').selectOption('');
  await page.getByLabel('搜索特效').fill('慢门');
  await expect(page.locator('.picture-choice')).toHaveText(['慢门', '抽帧慢门', '后帘同步', '舞台光轨']);
  await button('清空搜索').click();
  await page.getByLabel('特效分类').selectOption('新增');
  await expect(page.locator('.picture-choice')).toHaveCount(72);
  await page.getByLabel('特效分类').selectOption('裁幅');
  await expect(page.locator('.picture-choice')).toHaveCount(12);
  for (const word of ['16:9', '16：9', '16比9', '16 × 9']) {
    await page.getByLabel('搜索特效').fill(word);
    await expect(page.locator('.picture-choice')).toHaveText(['16:9 宽屏']);
  }
  await button('16:9 宽屏').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-frame16x9');
  await button('清空搜索').click();
  await page.getByLabel('特效分类').selectOption('新增');
  for (const [name, effect] of [['慢门', 'slowShutter'], ['抽帧慢门', 'stepShutter'], ['后帘同步', 'rearSync'], ['舞台光轨', 'lightPaint']] as const) {
    await button(name).click();
    await expect(page.getByLabel('已添加场景')).toHaveText('effect-' + effect);
  }
  await page.getByLabel('搜索特效').fill('急拉');
  await button('急拉全景').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-pullReveal');
  await page.getByLabel('搜索特效').fill('3连');
  await button('三连推近').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-triplePunch');
  await button('清空搜索').click();
  await page.getByLabel('特效分类').selectOption('');
  await button('上下关幕').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-irisClose');
  await page.getByLabel('特效分类').selectOption('分屏');
  await expect(page.locator('.picture-choice')).toHaveCount(10);
  await page.getByLabel('搜索特效').fill('3分屏');
  await expect(page.locator('.picture-choice')).toHaveText(['三分屏脉冲', '上下三分屏', '左右三分屏']);
  await button('左右三分屏').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-tripleColumns');
  await page.getByLabel('搜索特效').fill('黑白');
  await expect(page.getByRole('status').filter({ hasText: '没找到' })).toBeVisible();
  await page.getByLabel('特效分类').selectOption('');
  await button('黑白').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-mono');
  await button('清空搜索').click();
  await expect(button('震屏')).toHaveCSS('height', '32px');
  await expect(button('震屏').locator('svg').first()).toHaveCSS('width', '16px');
  await button('弹跳入场').click();
  await expect(page.getByLabel('已添加场景')).toHaveText('effect-bounce');
  await button('切换锁定').click();
  await expect(button('闪白')).toBeDisabled();
  expect(await page.locator('.picture-choices').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('切到编辑器时，左侧四个主菜单的顺序、位置、宽度和高度保持不变', async ({ page }) => {
  await page.setContent(`<div class="app-shell" data-workspace="project"><aside class="app-sidebar">
    <nav class="main-nav workspace-navigation">${['节目单', '编辑器', '灯光工作台', '设置'].map(name =>
      '<button><span><strong>' + name + '</strong></span></button>').join('')}</nav>
    <div class="sidebar-context"><div class="sidebar-editor" id="root"></div></div>
  </aside></div>`);
  await page.addStyleTag({ content: styles });
  const app = page.locator('.app-shell');
  const layout = () => page.locator('.workspace-navigation button').evaluateAll(buttons => buttons.map(button => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x, y, width, height };
  }));
  for (const width of [960, 1280, 1540, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await app.evaluate(el => el.setAttribute('data-workspace', 'project'));
    const before = await layout();
    await app.evaluate(el => el.setAttribute('data-workspace', 'cues'));
    const after = await layout();
    expect(after).toEqual(before);
    expect(new Set(after.map(button => button.x)).size).toBe(1);
    expect(new Set(after.map(button => button.y)).size).toBe(4);
  }
});
