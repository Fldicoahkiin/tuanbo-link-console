import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('不接大屏也能拖入文件与素材、编辑两层并编排，只在点输出时打开投影', async ({ page }) => {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { createEmptyLinkProject, DEFAULT_VJ_MIX, parseLinkProject } from '@tb/schema';
    import { useState } from 'react';
    import { StageWorkspace } from './src/renderer/src/link/components/StageWorkspace';
    import { EditorPlayhead } from './src/renderer/src/link/components/editor-playhead';
    import { useVjMixer } from './src/renderer/src/link/components/VjMixer';
    import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
    import { linkDesktopViewModel as desktop } from './src/renderer/src/link/view-models/link-desktop-view-model';
    import './src/renderer/src/styles/layers.css';
    import './src/renderer/src/styles/tokens.css';
    import './src/renderer/src/link/ui/ui.css';
    import './src/renderer/src/link/components/vj-resource-panel.css';
    const calls = window.stageCalls = [];
    const playhead = new EditorPlayhead(0);
    window.moveStageCursor = ms => playhead.set(ms);
    const asset = id => ({ id, name:id, kind:id.endsWith('.mp4')?'video':'image', relativePath:'assets/'+id+(id.endsWith('.mp4')?'':'.png'), width:1280,height:720,...(id.endsWith('.mp4')?{durationMs:5000}:{}),byteLength:1,sha256:'1'.repeat(64) });
    const project = parseLinkProject({...createEmptyLinkProject('排练'),mediaAssets:[asset('开场'),asset('副歌')],rundown:[{id:'s',title:'第一首'}]});
    useDocumentStore.getState().setProject(project, null);
    let state = {A:'已载入的画面',B:null,outputs:[],mix:DEFAULT_VJ_MIX};
    const frames = window.stageFrames = [];
    let publish;
    const monitor = {monitorName:'舞台 LED',monitorIndex:2,monitorWidth:1920,monitorHeight:1080,monitorPositionX:1920,monitorPositionY:0};
    window.stageScreen = confirmed => { state = {...state,outputs:[{index:2,label:'舞台 LED',monitor,confirmed}]}; publish(state); };
    Object.assign(desktop, {
      readVjEngine: async () => { calls.push('读取 OBS 混合'); return state; }, onVjEngineState: listener => { publish=listener; return () => {}; },
      readVjFrame: async index => { frames.push(index); return null; },
      showPhosphorPanel: async title => { calls.push('面板 ' + title); },
      readPhosphorColumns: async () => { calls.push('读取列'); return window.stageColumns ?? [1, 3]; },
      positionPhosphor: async bounds => { calls.push(bounds ? '显示原版工作区' : '收起原版工作区'); },
      onPhosphorClosed: () => () => {},
      controlVjCanvas: async action => state = { ...state, canvasPlaying: action === 'play' },
      setVjMix: async mix => state = {...state, mix},
      ejectVjDeck: async deck => { calls.push('移出 ' + deck); return state = {...state, [deck]:null}; },
      readObsProjectorDisplays: async () => ({ connection:1, monitors:[{...monitor,monitorIndex:0,monitorName:'主屏'},monitor] }),
      openObsProjector: async selection => calls.push('投影 ' + selection.monitor.monitorIndex),
      ensureMediaThumbnailUrl: async () => null,
      launchVjClip: async clip => { calls.push(clip.deck + ' ' + clip.label); return state={...state,mix:{...clip.canvasMix,layered:true},[clip.deck]:clip.label,manual:true}; },
      resumeVjFollow: async () => { calls.push('交回'); return state={...state,manual:false}; }
    });
    function Desk() {
      const [tab,setTab]=useState('phosphor'), mixer=useVjMixer(tab==='phosphor'?'disconnected':'connected');
      window.openEditorMix=()=>setTab('desk');
      const current = useDocumentStore(state => state.project);
      return <StageWorkspace project={current} path="C:/show.tblink" itemId="s" playhead={playhead}
        mixer={mixer} tab={tab} changeTab={setTab} sidebar={document.querySelector('#library')} lowPower={false} inventory={null}
        midi={null} details={null} inspect={()=>{}} locked={false} schedule={(action, at)=>{calls.push('编排'+action.label);if (action.kind==='vj.phosphorColumn') calls.push('列'+action.column+'@'+at);return true;}}
        importFiles={(files,place)=>{for(const file of files){const doc=useDocumentStore.getState();doc.setProject({...doc.project,mediaAssets:[...doc.project.mediaAssets,asset(file.name)]},null);place?.(file.name);}}}
        notify={message=>calls.push(message)} />;
    }
    createRoot(document.querySelector('#app')).render(<Desk/>);
  ` }, bundle: true, write: false, outfile: 'desk.js', platform: 'browser', jsx: 'automatic',
    alias: { '@tb/core/link': resolve('../../packages/core/src/link-public.ts'), '@tb/schema': resolve('../../packages/schema/src/index.ts') },
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/stage') } });
  page.on('pageerror', error => { throw error; });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route('http://127.0.0.1/stage', route => route.fulfill({ contentType: 'text/html',
    body: '<meta charset="utf-8"><main style="height:90vh;display:grid;grid-template-columns:210px 1fr"><aside id="library"></aside><section id="app" style="display:flex;flex-direction:column;min-height:0"></section></main>' }));
  await page.goto('http://127.0.0.1/stage');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    else await page.addScriptTag({ content: file.text });
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(page.getByLabel('Phosphor VJ 编辑器')).toHaveAttribute('data-ready', 'true');
  await expect.poll(() => page.evaluate('window.stageCalls.at(-1)')).toBe('显示原版工作区');
  await expect(button('读取素材列')).toHaveCount(0);
  await expect(button('读取特效列')).toHaveCount(0);
  await page.getByText('高级工具', { exact: true }).click();
  await page.getByRole('combobox', { name: '打开 VJ 面板' }).selectOption('Presets');
  await page.getByRole('combobox', { name: '打开 VJ 面板' }).selectOption('Designer');
  await expect.poll(() => page.evaluate('window.stageCalls.includes("面板 Presets") && window.stageCalls.includes("面板 Designer")')).toBe(true);
  await expect(page.getByRole('textbox', { name: '片段名称' })).toHaveCount(0);
  await expect(button('刷新特效列')).toHaveCount(0);
  expect(await page.evaluate('window.stageCalls.includes("读取列")')).toBe(false);
  await button('添加整列画面').click();
  await page.getByRole('combobox', { name: '片段区列号' }).selectOption('3');
  await page.getByRole('textbox', { name: '片段名称' }).fill('入场光束');
  await page.evaluate('window.moveStageCursor(4250)');
  await button('添加到 00:04.250').click();
  expect(await page.evaluate('window.stageCalls.slice(-2)')).toEqual(['编排入场光束', '列3@4250']);
  await expect(page.getByRole('textbox', { name: '片段名称' })).toHaveCount(0);
  await page.evaluate('window.stageColumns = []');
  await button('添加整列画面').click();
  await expect(page.getByText('片段区还没有画面。先把素材放进空格。')).toBeVisible();
  await page.evaluate('window.stageColumns = [7]');
  await button('添加整列画面').click();
  await expect(page.getByRole('combobox', { name: '片段区列号' })).toHaveValue('7');
  await button('取消').click();
  expect(await page.evaluate('window.stageCalls.filter(v=>v.startsWith("列"))')).toEqual(['列3@4250']);
  await expect(button('OBS 大屏工具')).toHaveCount(0);
  await button('外接大屏').click();
  await expect.poll(() => page.evaluate('window.stageCalls.at(-1)')).toBe('面板 Output & Stats');
  expect(await page.evaluate('window.stageCalls.includes("读取 OBS 混合")')).toBe(false);
  await page.evaluate('window.openEditorMix()');
  await expect.poll(() => page.evaluate('window.stageCalls.includes("读取 OBS 混合")')).toBe(true);
  const canvas = page.getByRole('region', { name: 'OBS 混合画布' });
  await expect(canvas).toBeVisible();
  await expect(button('打开 OBS 投影')).toBeDisabled();
  await expect.poll(() => page.evaluate('window.stageFrames.length')).toBeGreaterThan(0);
  expect(await page.evaluate('window.stageFrames.every(frame => frame === null)')).toBe(true);
  await button('开场').dragTo(canvas);
  await expect.poll(() => page.evaluate('window.stageCalls.includes("A 开场")')).toBe(true);
  await button('预备到图层 B').click();
  const file = await page.evaluateHandle(() => {
    const transfer = new DataTransfer(); transfer.items.add(new File(['movie'], '从文件夹拖入.mp4')); return transfer;
  });
  await canvas.dispatchEvent('dragover', { dataTransfer: file });
  await canvas.dispatchEvent('drop', { dataTransfer: file });
  await file.dispose();
  await expect(button('从文件夹拖入.mp4')).toBeVisible();
  await expect.poll(() => page.evaluate('window.stageCalls.includes("B 从文件夹拖入.mp4")')).toBe(true);
  await button('播放预览').click();
  await button('暂停预览').click();
  await expect(button('播放预览')).toBeVisible();
  await button('预备到图层 A').click();
  const box = page.getByRole('group', { name: '移动图层 B' });
  const pos = await box.boundingBox();
  if (!pos) throw new Error('画布缺少选框');
  await page.mouse.move(pos.x + pos.width / 2, pos.y + pos.height / 2);
  await page.mouse.down(); await page.mouse.move(pos.x + pos.width / 2 + 20, pos.y + pos.height / 2, { steps: 4 }); await page.mouse.up();
  await expect(button('预备到图层 B')).toHaveAttribute('aria-pressed', 'true');
  const horizontal = page.getByRole('slider', { name: /水平位置/ });
  expect(Number(await horizontal.inputValue())).toBeGreaterThan(0);
  const corner = await box.locator('[data-corner="nw"]').boundingBox();
  if (!corner) throw new Error('缺少缩放手柄');
  await page.mouse.move(corner.x + 2, corner.y + 2); await page.mouse.down();
  await page.mouse.move(corner.x + 23, corner.y + 18, { steps: 4 }); await page.mouse.up();
  expect(Number(await page.getByRole('slider', { name: /缩放/ }).inputValue())).toBeLessThan(100);
  const alpha = page.getByRole('slider', { name: /不透明度/ });
  await alpha.focus(); await alpha.press('ArrowLeft');
  await expect(alpha).toHaveValue('99');
  await button('添加混合片段').click();
  await expect.poll(() => page.evaluate('window.stageCalls.includes("编排从文件夹拖入.mp4")')).toBe(true);
  await alpha.focus();
  await page.keyboard.press('Delete');
  await expect(box).toBeVisible();
  await button('预备到图层 A').click();
  await box.click();
  await expect(box).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(box).toHaveCount(0);
  await expect(page.getByRole('group', { name: '移动图层 A' })).toBeVisible();
  expect(await page.evaluate('window.stageCalls.filter(call => call.startsWith("移出 "))')).toEqual(['移出 B']);
  await button('从文件夹拖入.mp4').dragTo(canvas);
  await expect(box).toBeVisible();
  await button('副歌').dragTo(button('放入素材 · 第 6 列图层 B'));
  await expect(button('预览 副歌 · 图层 B')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate('window.stageScreen(true)');
  await expect(button('打开 OBS 投影')).toBeEnabled();
  expect(await page.evaluate('window.stageCalls.some(call => call.startsWith("投影"))')).toBe(false);
  await button('打开 OBS 投影').click();
  await expect.poll(() => page.evaluate('window.stageCalls.filter(call => call.startsWith("投影"))')).toEqual(['投影 2']);
  await button('恢复跟歌').click();
  await expect(page.getByText('等待节目播放', { exact: true })).toBeVisible();
  await button('OBS 投影设置').click();
  await expect(page.getByLabel('OBS 投影显示器')).toBeVisible();
  await page.evaluate(() => {
    const dialog = document.createElement('section');
    dialog.setAttribute('role', 'dialog');
    dialog.hidden = true;
    document.body.append(dialog);
  });
  await button('返回编辑器').click();
  await expect(page.getByLabel('Phosphor VJ 编辑器')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => { document.querySelector<HTMLElement>('section[role="dialog"][hidden]')!.hidden = false; });
  await expect.poll(() => page.evaluate('window.stageCalls.at(-1)')).toBe('收起原版工作区');
  await page.getByRole('dialog').evaluate(dialog => dialog.remove());
  await expect.poll(() => page.evaluate('window.stageCalls.at(-1)')).toBe('显示原版工作区');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect.poll(() => page.evaluate('window.stageCalls.at(-1)')).toBe('收起原版工作区');

});
