import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';

test('预览超时时继续显示 OBS 场景，收到实时帧以后恢复画布', async ({ page }) => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { ObsLiveCanvas } from './src/renderer/src/link/components/ObsLiveCanvas';
      createRoot(document.getElementById('root')).render(<ObsLiveCanvas />);
    ` },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/preview') }
  });
  await page.route('http://127.0.0.1/preview', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://127.0.0.1/preview');
  for (const sheet of ['styles/tokens.css', 'link/timeline-editing.css']) {
    await page.addStyleTag({ content: await readFile(resolve('src/renderer/src', sheet), 'utf8') });
  }
  await page.addStyleTag({ content: '#root { width: 800px; height: 450px; }' });
  await page.evaluate(() => {
    const image = document.createElement('canvas').toDataURL();
    Object.defineProperty(window, 'tbLink', { value: {
      getWindowVisible: () => Promise.resolve(true), onWindowVisibilityChanged: () => () => undefined,
      readObsLiveScene: () => Promise.resolve({ sceneName: '当前机位', width: 16, height: 16, items: [] }),
      onObsLiveChanged: () => () => undefined,
      getObsSourceScreenshot: ({ sourceName }: { sourceName: string }) => {
        if (sourceName !== '当前机位') throw new Error('没有请求正在显示的机位');
        return Promise.resolve(image);
      },
      openObsLiveFramePort: (requestId: string) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          if (!document.body.dataset.allowFrames) { port1.postMessage({ error: '等待 OBS 画面超时' }); return; }
          const rgba = new Uint8Array(16 * 16 * 4).fill(255);
          port1.postMessage({ width: 16, height: 16, rgba, sequence: 1, timestampNs: '0' }, [rgba.buffer]);
        };
        window.postMessage({ kind: 'obs-preview-port', requestId }, location.origin, [port2]);
      },
      closeObsLivePreview: () => Promise.resolve()
    } });
  });
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  await expect(page.getByRole('img', { name: 'OBS 场景预览' })).toBeVisible();
  // A transparent OBS snapshot must still have a visible output area on the editor desk.
  await expect(page.locator('.obs-live-canvas')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.getByRole('button', { name: '重新连接预览' })).toHaveCount(0);
  await expect(page.getByText('等待 OBS 画面超时')).toHaveCount(0);
  await page.evaluate(() => { document.body.dataset.allowFrames = 'true'; });
  await expect.poll(() => page.locator('canvas').evaluate(node => {
    if (!(node instanceof HTMLCanvasElement)) throw new Error('没有找到预览画布');
    return node.getContext('2d')?.getImageData(0, 0, 1, 1).data[0];
  })).toBe(255);
  await expect(page.getByRole('img', { name: 'OBS 场景预览' })).toHaveCount(0);
});
