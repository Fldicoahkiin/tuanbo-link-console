import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';

for (const mode of ['offline', 'obs', 'proxy', 'fit', 'reopen']) test(mode === 'reopen' ? '九宫格素材适应 OBS 画布并离线重开后，仍完整显示在竖屏画布内' : mode === 'fit' ? '热更新后读取 OBS 竖屏基础画布，720p 素材适应 2160 × 3840 并居中，不受输出分辨率影响' : mode === 'proxy' ? '只能读出音轨的素材使用预览副本，按住滑块可见效果'
  : mode === 'obs' ? '停播时按住滑块就发出 OBS 画面变化，撤销恢复原样' : '本地预览拖动中就变色、放大，松手只记一次，可撤销', async ({ page }) => {
  const connected = mode === 'obs';
  const fitCanvas = mode === 'fit' || mode === 'reopen';
  if (mode === 'proxy') {
    const executable = ffmpeg;
    if (!executable) throw new Error('测试缺少 FFmpeg');
    const stream = async (options: string[]) => (await promisify(execFile)(executable, [
      '-loglevel', 'error', '-f', 'lavfi', '-i', ...options, 'pipe:1'
    ], { encoding: 'buffer' })).stdout;
    const audio = await stream(['anullsrc=cl=mono:r=8000:d=1', '-f', 'wav']);
    const video = await stream(['color=red:s=64x48:r=10:d=1', '-c:v', 'libvpx', '-f', 'webm']);
    await page.route('**/source.wav', route => route.fulfill({ contentType: 'audio/wav', body: audio }));
    await page.route('**/preview.webm', route => route.fulfill({ contentType: 'video/webm', body: video }));
  }
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React, { useMemo } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createEmptyLinkProject, latestSchemaVersion, parseLinkProject } from '@tb/schema';
      import { TimelineStateIndex, editClipPicturesCommand, replaceReferenceMediaClipCommand } from '@tb/core/link';
      import { useDocumentStore as store } from './src/renderer/src/link/stores/document-store';
      import { useIntegrationStore as devices } from './src/renderer/src/link/stores/integration-store';
      import { subscribeObsSceneSync } from './src/renderer/src/link/obs-scene-sync';
      import { createWorkspaceActions } from './src/renderer/src/link/components/workspace-actions';
      import { ClipInspector } from './src/renderer/src/link/components/ClipInspector';
      import { EditorPlayer } from './src/renderer/src/link/components/EditorPlayer';
      import { ReferenceStage } from './src/renderer/src/link/components/ReferenceStage';
      import { EditorPlayhead } from './src/renderer/src/link/components/editor-playhead';
      import { useEditorCanvas } from './src/renderer/src/link/components/useEditorCanvas';
      import { useLookPreview } from './src/renderer/src/link/components/useLookPreview';
      import { linkDesktopViewModel as desktop } from './src/renderer/src/link/view-models/link-desktop-view-model';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/components/inspector.css';
      import './src/renderer/src/link/home-layout.css';
      import './src/renderer/src/link/properties.css';
      import './src/renderer/src/link/interface.css';
      const project = parseLinkProject({ ...createEmptyLinkProject('样片'), obsOutputMode: 'scenes',
        ...(${mode === 'reopen'} && { schemaVersion: latestSchemaVersion }),
        mediaAssets: [{id:'a', name:'舞台', kind:'${mode === 'proxy' ? 'video' : 'image'}', durationMs:10000, folderId:null, relativePath:'assets/a.png', byteLength:100, width:${fitCanvas ? 720 : 1080}, height:${fitCanvas ? 1280 : 1920}, sha256:'d'.repeat(64)}],
        rundown:[{id:'s',title:'节目',visualLayers:[{id:'v',name:'视频'}], cues:[],
          referenceMediaClips:[{id:'p',assetId:'a',startTimecode:{hours:0, minutes:0, seconds:0, frames:0},durationMs:10000,label:'舞台',layerId:'v',
            effects:${mode === 'reopen' ? "[{id:'grid',kind:'nine',offsetMs:0,durationMs:3000}]" : 'undefined'},
            canvasTransform:${fitCanvas ? '{x:0.5,y:0.5,scale:1.5,rotation:0}' : 'undefined'}}]}] });
      store.getState().setProject(project, 'C:/test.tblink');
      const playhead = new EditorPlayhead(500);
      const notify = message => { document.body.dataset.error = message; };
      desktop.resolveMediaAssetUrl = async () => 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="red"/></svg>';
      if ('${mode}' === 'proxy') {
        desktop.resolveMediaAssetUrl = async () => '/source.wav';
        desktop.ensureMediaPreviewUrl = async () => '/preview.webm';
      }
      desktop.previewManagedLook = async ({ event }) => {document.body.dataset.look = JSON.stringify(event.transform || {});};
      if (${fitCanvas}) {
        desktop.onObsInventoryChanged = () => () => {};
        desktop.readObsInventory = async () => ({videoSettings: {baseWidth:2160, baseHeight:3840, outputWidth:1080, outputHeight:1920}});
        subscribeObsSceneSync(notify);
        devices.getState().setObs({status:'connected'});
      }
      function Preview() {
        const { obsCanvas: observed } = useEditorCanvas();
        const {project, execute, undo, past} = store();
        const canvas = observed ?? project.outputCanvas;
        const item = project.rundown[0], clip = item.referenceMediaClips[0], asset = project.mediaAssets[0];
        const actions = createWorkspaceActions({ project, item, execute, notify });
        const index = useMemo(() => new TimelineStateIndex(project, item), [project]);
        const preview = useLookPreview({project,projectPath:'C:/test.tblink',clip,asset,output:index.output,
          playhead,connected:${mode !== 'offline'},local:${mode === 'proxy'},playerOwns:false,notify});
        return <>
          <button onClick={undo}>撤销</button><output>{past.length}</output>
          {${mode === 'reopen'} && <button onClick={() => {
            devices.getState().setObs({ status:'disconnected' });
            store.getState().setProject(JSON.parse(JSON.stringify(project)), 'C:/test.tblink');
          }}>离线重开</button>}
          {${mode === 'fit'} && <>
            <button onClick={() => devices.getState().setObs({status:'disconnected'})}>断开</button>
            <button onClick={() => {
              desktop.readObsInventory = async () => ({videoSettings:{baseWidth:1440, baseHeight:2560, outputWidth:1080, outputHeight:1920}});
              devices.getState().setObs({status:'connected',connection:2});
            }}>重新连接</button>
            <button onClick={() => store.getState().setProject(project, 'C:/other.tblink')}>换工程</button>
          </>}
          {${mode === 'offline'} && <>
            <button onClick={() => execute(editClipPicturesCommand('s', ['p'], { effect: 'impact', atMs: 500 }))}>冲击推近</button>
            <button onClick={() => execute(editClipPicturesCommand('s', ['p'], { effect: 'tripleRows', atMs: 0 }))}>上下三分屏</button>
            <button onClick={() => execute(editClipPicturesCommand('s', ['p'], { effect: 'amberLeak', atMs: 0 }))}>暖色漏光</button>
            <button onClick={() => execute(editClipPicturesCommand('s', ['p'], { effect: 'mono', atMs: 0 }))}>黑白</button>
            {[500, 1000, 3500].map(ms => <button key={ms} onClick={() => playhead.set(ms)}>{ms} ms</button>)}
          </>}
          <div className="cue-studio" data-inspector="true" style={{width:'calc(100vw - 224px)',height:'calc(100vh - 80px)', '--preview-inspector-width':'388px','--timeline-height':'300px'}}>
          <div className="timeline-workbench" data-editor-picture="true" style={{flex:1}}>
          <div className="editor-preview-row">
            <EditorPlayer expandable title={item.title} source={null} transportHost={null}>
            <ReferenceStage obsStatus="${mode === 'proxy' ? 'connected' : 'disconnected'}" localMaterial={${mode === 'proxy'}} timelineIndex={index} timelineState={index.at(0)} outputCanvas={canvas}
              selectedClipId="p" playhead={playhead} activeMediaClipIds={new Set(['p'])} projectPath="C:/test.tblink"/>
            </EditorPlayer>
            <div className="workspace-splitter vertical"/>
            <div className="cue-inspector"><div className="panel-title">画面属性</div><ClipInspector canvas={canvas} clip={clip} asset={asset} itemId="s" live={false} notify={notify}
              onPreview={preview} onTransform={(canvasTransform, group, placement) => ${mode === 'reopen'}
                ? actions.transformClip(clip.id, canvasTransform, group, canvas, placement)
                : execute(replaceReferenceMediaClipCommand('s',{...clip,canvasTransform,obsTransform:'project'}))} /></div>
          </div>
          <div className="workspace-splitter horizontal"/><div className="reference-timeline"/>
          </div></div>
        </>;
      }
      function Host() {
        const [instance, reset] = React.useState(0);
        return <>
          {${mode === 'fit'} && <button onClick={() => reset(n => n + 1)}>重新进入编辑器</button>}
          <Preview key={instance}/>
        </>;
      }
      createRoot(document.querySelector('#root')).render(<Host/>);
    ` },
    bundle: true, write: false, outdir: 'out', format: 'esm', jsx: 'automatic',
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  await page.route('http://127.0.0.1/effect-textures/amberLeak.png', route =>
    route.fulfill({ path: resolve('src/renderer/public/effect-textures/amberLeak.png'), contentType: 'image/png' }));
  await page.route('http://127.0.0.1/adjust', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://127.0.0.1/adjust');
  page.on('pageerror', error => console.error(error.message));
  await page.addStyleTag({ content: result.outputFiles.find(file => file.path.endsWith('.css'))!.text });
  await page.addScriptTag({ type: 'module', content: result.outputFiles.find(file => file.path.endsWith('.js'))!.text });
  if (mode === 'reopen') {
    await page.setViewportSize({ width: 1540, height: 960 });
    const fit = page.getByRole('button', { name: '适应画布' });
    await expect(fit).toHaveAttribute('title', '适应画布 2160 × 3840');
    await fit.click();
    await expect(page.getByLabel('位置 X', { exact: true })).toHaveValue('1080');
    await page.getByRole('button', { name: '离线重开' }).click();
    await expect(page.locator('.stage-statusbar strong')).toHaveText('2160×3840');
    await expect(page.locator('.stage-color')).toHaveCSS('filter', /url/);
    for (const width of [1540, 1280, 1920]) {
      await page.setViewportSize({ width, height: width === 1540 ? 960 : 900 });
      const frame = (await page.locator('.stage-frame').boundingBox())!;
      const layer = (await page.locator('.stage-media-layer').boundingBox())!;
      const tile = (await page.locator('.stage-color > span').boundingBox())!;
      expect(frame.width / frame.height).toBeCloseTo(9 / 16, 2);
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(frame[key] - layer[key])).toBeLessThan(1);
      expect(Math.abs(tile.width * 3 - frame.width)).toBeLessThan(1);
      expect(Math.abs(tile.height * 3 - frame.height)).toBeLessThan(1);
    }
    return;
  }
  if (mode === 'fit') {
    await expect(page.getByRole('button', { name: '送到 OBS' })).toBeVisible();
    await expect(page.getByRole('button', { name: '用 OBS 里的样子' })).toHaveCount(0);
    const fit = page.getByRole('button', { name: '适应画布' });
    await expect(fit).toHaveAttribute('title', '适应画布 2160 × 3840');
    await fit.click();
    await expect(page.getByRole('button', { name: '用 OBS 里的样子' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '送到 OBS' })).toHaveCount(0);
    await expect.poll(() => page.locator('body').getAttribute('data-look')).toContain('"scale":3');
    await expect(page.getByLabel('位置 X', {exact:true})).toHaveValue('1080');
    await expect(page.getByLabel('位置 Y', {exact:true})).toHaveValue('1920');
    for (const width of [1280, 1600, 1540]) {
      if (width === 1540) await page.getByRole('button', { name: '断开', exact: true }).click();
      await page.setViewportSize({width,height:width === 1540 ? 960 : 900});
      const frame = (await page.locator('.stage-frame').boundingBox())!;
      const layer = (await page.locator('.stage-media-layer').boundingBox())!;
      expect(frame.height).toBeGreaterThan(100);
      expect(frame.width / frame.height).toBeCloseTo(9 / 16, 2);
      for (const key of ['x','y','width','height'] as const) expect(Math.abs(frame[key] - layer[key])).toBeLessThan(1);
    }
    await expect(fit).toHaveAttribute('title', '适应画布 2160 × 3840');
    await page.getByRole('button', { name: '重新进入编辑器' }).click();
    await expect(fit).toHaveAttribute('title', '适应画布 2160 × 3840');
    await expect(page.locator('.stage-statusbar strong')).toHaveText('2160×3840');
    await page.getByRole('button', { name: '重新连接' }).click();
    await expect(fit).toHaveAttribute('title', '适应画布 1440 × 2560');
    await page.getByRole('button', { name: '断开', exact: true }).click();
    await page.getByRole('button', { name: '重新进入编辑器' }).click();
    await expect(fit).toHaveAttribute('title', '适应画布 1440 × 2560');
    await page.getByRole('button', { name: '换工程' }).click();
    await expect(fit).toHaveAttribute('title', '适应画布 1080 × 1920');
    return;
  }
  const drag = async (label: string) => {
    const slider = page.getByRole('slider', { name: label });
    await slider.scrollIntoViewIfNeeded();
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .75, box.y + box.height / 2, { steps: 5 });
  };
  await expect(page.getByRole('slider', { name: '缩放' })).toBeVisible({ timeout: 4000 });
  const read = () => page.locator('body').getAttribute('data-look');
  const layer = page.locator('.stage-media-layer');
  if (mode === 'offline') {
    const width = () => layer.evaluate(node => parseFloat(node.style.width));
    const original = await width();
    await page.getByRole('button', { name: '冲击推近' }).click();
    await expect.poll(width).toBeGreaterThan(original * 1.4);
    const peak = await width();
    await page.getByRole('button', { name: '1000 ms' }).click();
    await expect.poll(width).toBeLessThan(peak);
    await page.getByRole('button', { name: '3500 ms' }).click();
    await expect.poll(width).toBe(original);
    await page.getByRole('button', { name: '500 ms', exact: true }).click();
    await expect.poll(width).toBe(peak);
    await page.getByRole('button', { name: '撤销' }).click();
    await expect.poll(width).toBe(original);
  }
  if (mode === 'proxy') {
    await expect(page.locator('video')).toHaveAttribute('src', '/preview.webm');
    await expect.poll(() => page.locator('video').evaluate(video => video instanceof HTMLVideoElement ? video.videoWidth : 0)).toBe(64);
  }
  if (mode === 'offline') {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('上下三分屏').click();
    await expect(layer.locator('feTile')).toHaveCount(1);
    await expect(layer.locator('feOffset')).toHaveAttribute('height', String(1 / 3));
    const loaded = page.waitForResponse(response => response.url().endsWith('/amberLeak.png'));
    await button('暖色漏光').click();
    expect((await loaded).ok()).toBe(true);
    await expect(layer.locator('feImage')).toHaveAttribute('preserveAspectRatio', 'none');
    await button('黑白').click();
    await expect(layer.locator('feColorMatrix[type="saturate"]')).toHaveAttribute('values', '0');
    await expect(layer.locator('img')).toHaveCount(1);
    await button('撤销').click();
    await expect(layer.locator('feColorMatrix[type="saturate"]')).toHaveAttribute('values', '1');
    await expect(layer.locator('feImage')).toHaveAttribute('href', /amberLeak/);
    await button('撤销').click();
    await expect(layer.locator('feImage')).toHaveCount(0);
    await expect(layer.locator('feTile')).toHaveCount(1);
    await button('撤销').click();
    await expect(layer.locator('.stage-color')).toHaveCSS('filter', 'none');
    const player = page.locator('.editor-player');
    const before = await player.boundingBox();
    await layer.evaluate(el => { el.dataset.sameLayer = 'yes'; });
    await button('放大播放器').click();
    await expect(page.locator('.cue-inspector')).toBeHidden();
    expect((await player.boundingBox())!.height).toBeGreaterThan(before!.height);
    await button('构图辅助线').click();
    await expect(player).toHaveAttribute('data-grid', 'true');
    await button('素材编辑框').click();
    await expect(layer.locator('.stage-media-handle').first()).toBeHidden();
    await button('还原播放器').click();
    await expect(layer).toHaveAttribute('data-same-layer', 'yes');
    await expect(page.locator('.cue-inspector')).toBeVisible();
    await expect(page.locator('output')).toHaveText('0');
    await button('向右转 90°').click();
    await button('左对齐').click();
    await button('底端对齐').click();
    await expect(page.locator('output')).toHaveText('3');
    const frame = (await page.locator('.stage-frame').boundingBox())!;
    const edge = (await layer.boundingBox())!;
    expect(Math.abs(edge.x - frame.x)).toBeLessThan(1);
    expect(Math.abs(edge.y + edge.height - frame.y - frame.height)).toBeLessThan(1);
    await button('撤销').click();
    await expect.poll(() => layer.evaluate(node => node.style.top)).toBe('50%');
    await button('撤销').click();
    await button('撤销').click();
    await page.getByText('位置大小', { exact: true }).click();
    await expect(button('水平居中')).toBeHidden();
    await page.getByText('位置大小', { exact: true }).click();
  }
  const initial = await layer.evaluate(node => node.style.width);
  await drag('缩放');
  if (connected) await expect.poll(read).toContain('"scale":');
  else await expect.poll(() => layer.evaluate(node => node.style.width)).not.toBe(initial);
  await expect(page.locator('output')).toHaveText('0');
  await page.mouse.up();
  await expect(page.locator('output')).toHaveText('1');
  await page.getByRole('button', { name: '撤销' }).click();
  await expect.poll(() => layer.evaluate(node => node.style.width)).toBe(initial);
  await page.getByRole('button', { name: '调整', exact: true }).click();
  await drag('亮度');
  if (connected) await expect.poll(read).toContain('"brightness":');
  else await expect(page.locator('.stage-color')).toHaveCSS('filter', /url/);
  await expect(page.locator('output')).toHaveText('0');
  await page.mouse.up();
  await expect(page.locator('output')).toHaveText('1');
  await page.getByRole('button', { name: '撤销' }).click();
  if (connected) await expect.poll(read).toBe('{}');
  else await expect(page.locator('.stage-color')).toHaveCSS('filter', 'none');
  const brightness = page.getByRole('spinbutton', { name: '亮度数值' });
  await brightness.fill('23');
  if (connected) await expect.poll(read).toContain('"brightness":23');
  else await expect(page.locator('.stage-color')).toHaveCSS('filter', /url/);
  await brightness.press('Escape');
  await expect(page.locator('output')).toHaveText('0');
  if (connected) await expect.poll(read).toBe('{}');
  else await expect(page.locator('.stage-color')).toHaveCSS('filter', 'none');
  await expect(page.locator('body')).not.toHaveAttribute('data-error');
});
