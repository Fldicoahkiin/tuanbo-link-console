import { expect, test } from '@playwright/test';
import { pixelCanvasRectSchema } from '@tb/schema';
import { build, type BuildOptions } from 'esbuild';
import { resolve } from 'node:path';

test('灯箱画布拖动时预览与实灯取相同素材，只在松手保存，稀疏灯位可切换查看', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const address = 'http://127.0.0.1/canvas-test/';
  const options: BuildOptions = { bundle: true, write: false, platform: 'browser', jsx: 'automatic',
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') },
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify(address + 'main.js') } };
  const [view, worker] = await Promise.all([
    build({ ...options, outfile: 'main.js', stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import './src/renderer/src/styles/layers.css'; import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css'; import './src/renderer/src/link/components/pixel-track.css';
      import { PixelPreview } from './src/renderer/src/link/components/PixelPreview';
      import { EditorPlayhead } from './src/renderer/src/link/components/editor-playhead';
      const playhead = new EditorPlayhead();
      const track = { width: 16, height: 8, cues: [], points: Array.from({length: 128}, (_, i) => [i%16, Math.floor(i/16), 0]).filter(p=>p[0]!==7) };
      const initial = { name:'灯箱',effect:'solid',color:'#000000',secondColor:'#000000',durationMs:8000,periodMs:4000,
        image:{ name:'红', width:1,height:1,rgba:'/wAA/w==' }, mediaRect:{x:2,y:1,width:4,height:3} };
      function Test() {
        const [material, setMaterial] = useState(initial), [commits, setCommits] = useState(0);
        const [host, setHost] = useState(null);
        return <><section className="pixel-track-editor pixel-work-surface" style={{ width:1033, height:305, overflow:'auto' }}>
          <header style={{ flex:'0 0 158px' }} ref={setHost}/><figure className="pixel-monitor"><PixelPreview toolsHost={host} itemId="song" sourceKey="draft" audition material={material}
          track={track} playhead={playhead} frameRate="25" offsetMs={0}
          onCommit={patch=>{ setCommits(n=>n+1);setMaterial({...material,...patch}); }} /></figure></section>
          <output id="commits">{commits}</output><output id="saved">{JSON.stringify(material.mediaRect)}</output></>;
      }
      createRoot(document.getElementById('root')).render(<Test/>);
    ` } }),
    build({ ...options, entryPoints: ['src/renderer/src/link/components/pixel-preview.worker.ts'], outfile: 'worker.js' })
  ]);
  await page.route(address + '**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('pixel-preview.worker.ts')) return route.fulfill({ contentType: 'application/javascript', body: worker.outputFiles![0]!.text });
    return route.fulfill({ contentType: 'text/html', body: `<meta charset="utf-8"><div id="root"></div><output id="wall"></output>
      <script>window.tbLink={onPixelWallEnded:()=>()=>{},controlPixelWall:async command=>{
        if(command.cue) document.querySelector('#wall').textContent=JSON.stringify(command.cue.mediaRect);
        if(command.geometry?.target==='media') document.querySelector('#wall').textContent=JSON.stringify(command.geometry.rect);
      }};</script>` });
  });
  await page.goto(address);
  await page.addStyleTag({ content: view.outputFiles!.find(file => file.path.endsWith('.css'))!.text });
  await page.addScriptTag({ content: view.outputFiles!.find(file => file.path.endsWith('.js'))!.text });
  const stage = page.getByRole('group', { name: '灯箱排版画布' });
  const canvas = page.getByRole('img', { name: '灯箱画面预览' });
  const red = (x: number, y: number) => canvas.evaluate((element, point) => (element as HTMLCanvasElement).getContext('2d')!.getImageData(point[0]!, point[1]!, 1, 1).data[0], [x, y]);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect.poll(() => red(2, 1)).toBe(255);
  await page.locator('header').getByRole('button', { name: '实灯试调' }).click();
  const bounds = (await stage.boundingBox())!;
  expect(bounds.width / bounds.height).toBeCloseTo(2);
  await expect(stage.locator('[data-pixel-handle="se"]')).toBeInViewport();
  const point = (x: number, y: number) => ({ x: bounds.x + x * bounds.width / 16, y: bounds.y + y * bounds.height / 8 });
  const moveTo = async (x: number, y: number) => { const p = point(x, y); await page.mouse.move(p.x, p.y, { steps: 4 }); };
  await moveTo(3, 2); await page.mouse.down(); await moveTo(6, 4);
  await expect.poll(() => red(6, 4)).toBe(255);
  await expect.poll(() => red(2, 1)).toBe(0);
  await expect(page.locator('#commits')).toHaveText('0');
  await expect.poll(async () => pixelCanvasRectSchema.parse(JSON.parse((await page.locator('#wall').textContent())!)).x).toBeCloseTo(5, 1);
  await page.mouse.up();
  await expect(page.locator('#commits')).toHaveText('1');
  await expect.poll(() => red(7, 4)).toBe(0);
  await button('只看已配灯位').click();
  await expect.poll(() => red(7, 4)).toBe(255);
  const bottomRight = (await stage.locator('[data-pixel-handle="se"]').boundingBox())!;
  await button('等比缩放').click();
  await page.mouse.move(bottomRight.x + bottomRight.width / 2, bottomRight.y + bottomRight.height / 2);
  await page.mouse.down(); await moveTo(11, 7); await page.mouse.up();
  await expect(page.locator('#commits')).toHaveText('2');
  await expect.poll(async () => pixelCanvasRectSchema.parse(JSON.parse((await page.locator('#saved').textContent())!)).width).toBeCloseTo(6, 1);
  await button('铺满').click();
  await expect(page.locator('#saved')).toHaveText(JSON.stringify({ x: 0, y: -4, width: 16, height: 16 }));
  await button('放大所选对象').click();
  await expect(page.locator('#saved')).toHaveText(JSON.stringify({ x: -2, y: -6, width: 20, height: 20 }));
  await button('缩小所选对象').click();
  await expect(page.locator('#saved')).toHaveText(JSON.stringify({ x: 0, y: -4, width: 16, height: 16 }));
  await moveTo(6, 4); await page.mouse.down(); await moveTo(8, 5);
  await stage.dispatchEvent('pointercancel', { pointerId: 1, isPrimary: true }); await page.mouse.up();
  await expect(page.locator('#saved')).toHaveText(JSON.stringify({ x: 0, y: -4, width: 16, height: 16 }));
  await button('停止试调').click();
  await expect(button('实灯试调')).toBeVisible();
});
