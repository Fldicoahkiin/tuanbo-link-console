import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('1280×720 配灯导入、冲突提示、复制和保存重开', async ({ page }) => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { PixelStageEditor } from './src/renderer/src/link/components/PixelStageEditor';
      import './src/renderer/src/styles/layers.css'; import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      function Harness() {
        const [active, open] = useState(true), [stage, setStage] = useState();
        return active ? <PixelStageEditor stage={stage} itemId="song" track={{width:16,height:4,cues:[]}} disabled={false}
          save={setStage} close={() => open(false)} /> : <button onClick={() => open(true)}>重新配灯</button>;
      }
      createRoot(document.getElementById('root')).render(<Harness />);
    ` }, bundle: true, write: false, outfile: 'stage.js', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/stage') },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  page.on('pageerror', error => { throw error; });
  await page.route('http://127.0.0.1/stage', route => route.fulfill({ contentType:'text/html',
    body:'<meta charset="utf-8"><div id="root"></div><script>window.tbLink={onPixelWallEnded:()=>()=>{}}</script>' }));
  await page.goto('http://127.0.0.1/stage');
  await page.addStyleTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text });
  await page.addScriptTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text });
  const save = page.getByRole('button', { name:'保存舞台并用于本首歌' });
  await page.getByText('从 MADRIX 导入配灯', { exact:true }).click();
  await page.getByLabel('读取配灯清单').setInputFiles({ name:'patch.csv', mimeType:'text/csv', buffer:Buffer.from(
    'Identifier;Type;Mode;Channel Count;Universe;Channel;Position X;Position Y;Position Z;Display Name\n1;DMX;1 pixel;3;1;1;0;0;0;左墙\n2;DMX;1 pixel;3;1;4;1;0;0;左墙'
  ) });
  await expect(page.getByLabel('灯组名称')).toHaveValue('左墙');
  await page.getByText('从 MADRIX 导入配灯', { exact:true }).click();
  await page.getByRole('button', { name:'复制灯组' }).click();
  await page.getByLabel('上边距').fill('0');
  await expect(save).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('重叠');
  await page.getByLabel('上边距').fill('1');
  await save.click();
  await page.getByRole('button', {name:'重新配灯'}).click();
  await expect(page.getByLabel('舞台灯位图').getByRole('button')).toHaveCount(2);
  await expect(page.getByLabel('舞台高')).toHaveValue('2');
});
