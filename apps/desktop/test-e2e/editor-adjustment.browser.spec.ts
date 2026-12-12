import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';

for (const mode of ['offline', 'obs', 'proxy']) test(mode === 'proxy' ? '只能读出音轨的素材使用预览副本，按住滑块可见效果'
  : mode === 'obs' ? '停播时按住滑块就发出 OBS 画面变化，撤销恢复原样' : '本地预览拖动中就变色、放大，松手只记一次，可撤销', async ({ page }) => {
  const connected = mode === 'obs';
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
      import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
      import { TimelineStateIndex, replaceReferenceMediaClipCommand } from '@tb/core/link';
      import { useDocumentStore as store } from './src/renderer/src/link/stores/document-store';
      import { ClipInspector } from './src/renderer/src/link/components/ClipInspector';
      import { EditorPlayer } from './src/renderer/src/link/components/EditorPlayer';
      import { ReferenceStage } from './src/renderer/src/link/components/ReferenceStage';
      import { EditorPlayhead } from './src/renderer/src/link/components/editor-playhead';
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
        mediaAssets: [{id:'a', name:'舞台', kind:'${mode === 'proxy' ? 'video' : 'image'}', durationMs:10000, folderId:null, relativePath:'assets/a.png', byteLength:100, width:1080, height:1920, sha256:'d'.repeat(64)}],
        rundown:[{id:'s',title:'节目',visualLayers:[{id:'v',name:'视频'}], cues:[],
          referenceMediaClips:[{id:'p',assetId:'a',startTimecode:{hours:0, minutes:0, seconds:0, frames:0},durationMs:10000,label:'舞台',layerId:'v'}]}] });
      store.getState().setProject(project, 'C:/test.tblink');
      const playhead = new EditorPlayhead(500);
      const notify = message => { document.body.dataset.error = message; };
      desktop.resolveMediaAssetUrl = async () => 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="red"/></svg>';
      if ('${mode}' === 'proxy') {
        desktop.resolveMediaAssetUrl = async () => '/source.wav';
        desktop.ensureMediaPreviewUrl = async () => '/preview.webm';
      }
      desktop.previewManagedLook = async ({ event }) => {document.body.dataset.look = JSON.stringify(event.transform || {});};
      function Preview() {
        const {project, execute, undo, past} = store();
        const item = project.rundown[0], clip = item.referenceMediaClips[0], asset = project.mediaAssets[0];
        const index = useMemo(() => new TimelineStateIndex(project, item), [project]);
        const preview = useLookPreview({project,projectPath:'C:/test.tblink',clip,asset,output:index.output,
          playhead,connected:${mode !== 'offline'},local:${mode === 'proxy'},playerOwns:false,notify});
        return <>
          <button onClick={undo}>撤销</button><output>{past.length}</output>
          <div className="cue-studio" data-inspector="true" style={{width:'calc(100vw - 224px)',height:'calc(100vh - 80px)', '--preview-inspector-width':'388px','--timeline-height':'300px'}}>
          <div className="timeline-workbench" data-editor-picture="true" style={{flex:1}}>
          <div className="editor-preview-row">
            <EditorPlayer title={item.title}>
            <ReferenceStage obsStatus="${mode === 'proxy' ? 'connected' : 'disconnected'}" localMaterial={${mode === 'proxy'}} timelineIndex={index} timelineState={index.at(0)} outputCanvas={{width:1080,height:1920}}
              selectedClipId="p" playhead={playhead} activeMediaClipIds={new Set(['p'])} projectPath="C:/test.tblink"/>
            </EditorPlayer>
            <div className="workspace-splitter vertical"/>
            <div className="cue-inspector"><div className="panel-title">画面属性</div><ClipInspector canvas={project.outputCanvas} clip={clip} asset={asset} itemId="s" live={false} notify={notify}
              onPreview={preview} onTransform={canvasTransform => execute(replaceReferenceMediaClipCommand('s',{...clip,canvasTransform,obsTransform:'project'}))} /></div>
          </div>
          <div className="workspace-splitter horizontal"/><div className="reference-timeline"/>
          </div></div>
        </>;
      }
      createRoot(document.querySelector('#root')).render(<Preview/>);
    ` },
    bundle: true, write: false, outdir: 'out', format: 'esm', jsx: 'automatic',
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  await page.route('http://127.0.0.1/adjust', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://127.0.0.1/adjust');
  page.on('pageerror', error => console.error(error.message));
  await page.addStyleTag({ content: result.outputFiles.find(file => file.path.endsWith('.css'))!.text });
  await page.addScriptTag({ type: 'module', content: result.outputFiles.find(file => file.path.endsWith('.js'))!.text });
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
  if (mode === 'proxy') {
    await expect(page.locator('video')).toHaveAttribute('src', '/preview.webm');
    await expect.poll(() => page.locator('video').evaluate(video => video instanceof HTMLVideoElement ? video.videoWidth : 0)).toBe(64);
  }
  if (mode === 'offline') {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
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
