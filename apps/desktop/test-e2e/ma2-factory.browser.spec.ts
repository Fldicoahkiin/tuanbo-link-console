import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('MA2 原厂支持离线预览、读取失败后手动重读，换控台时不使用旧版预设', async ({ page }) => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { useMa2NetworkStatusStore } from './src/renderer/src/link/stores/ma2-network-status-store';
      import { LiveRigWorkspace } from './src/renderer/src/link/components/LiveRigWorkspace';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/lighting.css';
      const preset = name => ({ key:'MA_0', name, description:'Dimmer Chase', section:'MA2 原厂', beats:1,
        lines:[{attribute:'DIM',form:'Chase',graph:0,mode:'absolute',low:0,high:100,rate:1,phase:0,span:-360,
          width:100,attack:0,decay:0,groups:0,blocks:0,wings:0,reverse:false}] });
      const calls=document.querySelector('output');
      let reads=0, finish;
      window.tbLink={
        onMa2AuditionState:()=>()=>{},
        controlMa2Audition:async()=>({revision:0,generation:0,phase:'idle',targets:[]}),
        readSelectedLightLibrary:async()=>{
          reads++;
          if(reads===1) throw new Error('本机没有找到 MA2 原厂预设');
          if(reads===3) return new Promise(resolve=>{finish=()=>resolve([preset('旧控台')]);});
          return [preset(reads===2?'离线追逐':'新控台')];
        },
        selectedLightCoverage:async()=>{calls.textContent+='选灯';return {total:1,counts:[1]};},
        previewSelectedLights:async()=>{calls.textContent+='试听';throw new Error('不应试听');}
      };
      const connect = connection=>useMa2NetworkStatusStore.setState({status:{
        connection, state:'connected',version:connection===1?'3.3.4.3':'3.7.0.5'
      }});
      document.querySelector('#first').onclick=()=>connect(1);
      document.querySelector('#second').onclick=()=>connect(2);
      document.querySelector('#late').onclick=()=>finish();
      createRoot(document.querySelector('main')).render(<LiveRigWorkspace/>);
    ` },
    bundle: true, write: false, outfile: 'factory.js', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/presets') },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://127.0.0.1/presets', route => route.fulfill({ contentType: 'text/html', body:
    '<meta charset="UTF-8"><button id="first">首次连接</button><button id="second">换控台</button><button id="late">旧结果</button><output></output><main></main>' }));
  await page.goto('http://127.0.0.1/presets');
  await page.addStyleTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.css'))!.text });
  await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js'))!.text });
  await page.getByRole('button', { name: 'MA2 原厂' }).click();
  await expect(page.getByRole('alert')).toContainText('没有找到', { timeout: 3000 });
  await page.getByRole('button', { name: '重新读取' }).click();
  const card = page.locator('.fx-card');
  await expect(card).toHaveAccessibleName('离线追逐');
  await expect(card.locator('canvas')).toBeVisible();
  await expect(card).toHaveJSProperty('draggable', false);
  await card.click();
  await expect(page.getByRole('button', { name: '应用当前设置' })).toBeDisabled();
  await expect(page.locator('output')).toBeEmpty();
  await page.locator('#first').click();
  await expect(page.getByText('正在读取 MA2 原厂预设…')).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.locator('#second').click();
  await expect(card).toHaveAccessibleName('新控台');
  await page.locator('#late').click();
  await expect(page.locator('output')).toHaveText('选灯');
  await expect(card).toHaveAccessibleName('新控台');
  expect(errors).toEqual([]);
});
