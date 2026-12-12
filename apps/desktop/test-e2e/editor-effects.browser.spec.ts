import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('独立特效和转场色块可拖动、修剪、在属性栏精调，删除后保留机位和原素材', async ({ page }) => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
      import { editClipPicturesCommand, replaceActionCommand } from '@tb/core/link';
      import { pictureRowActions, pictureRows } from './src/renderer/src/link/components/picture-tracks';
      import { PictureInspector, PictureHeadings, PictureLanes } from './src/renderer/src/link/components/PictureTracks';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/timeline-editing.css';
      import './src/renderer/src/link/components/editor-timeline.css';
      const at = seconds => ({ hours: 0, minutes: 0, seconds, frames: 0 });
      const base = parseLinkProject({ ...createEmptyLinkProject('舞台'), obsOutputMode: 'scenes',
        mediaAssets: [{id:'a', name:'舞台', kind:'image', folderId:null, relativePath:'assets/a.png', byteLength:100, width:1080, height:1920, sha256:'d'.repeat(64)}],
        rundown:[{id:'s',title:'节目',visualLayers:[{id:'v',name:'画面'},{id:'c',name:'机位'}],
          referenceMediaClips:[{id:'p',assetId:'a',startTimecode:at(0),durationMs:10000,label:'舞台',layerId:'v'}],
          cues:[{id:'c1',name:'近景',timecode:at(5),layerId:'c',durationMs:5000,actions:[{
            kind:'obs.setProgramScene',id:'a1',label:'切入',sceneName:'机位一',transition:{name:'滑动',durationMs:500}
          }]}]}]});
      function Tracks() {
        const [value, set] = useState(() => editClipPicturesCommand('s',['p'],{effect:'haze', atMs:1000}).execute(base));
        const [key, select] = useState(null), [calls, count] = useState(0);
        const act = command => {set(command.execute(value)); count(calls + 1)};
        const song = value.rundown[0], panel = pictureRowActions(pictureRows(song,'30'),key, b => select(b.key),
          { editPicture: (ids, edit) => act(editClipPicturesCommand('s', ids, edit)) },
          (id, action) => act(replaceActionCommand('s',id,action)));
        const rows = { display:'grid', gridAutoRows:'32px', minHeight:0 };
        return <><section className="reference-timeline" data-lighting-timeline="false" style={{display:'block',height:120}}>
          <div className="timeline-shell" style={{height:100}}>
            <div className="timeline-track-headings" style={rows}><PictureHeadings panel={panel}/></div>
            <div className="timeline-content" style={{...rows,width:1000}}><PictureLanes panel={panel} scale={100} rate="30" view={{left:0,width:1000}}
              focus={()=>{}} seek={()=>{}} snapAt={n=>n}/></div></div></section>
          {panel.selected && <div style={{width:280}}><PictureInspector panel={panel} block={panel.selected}/></div>}
          <output aria-label="操作次数">{calls}</output>
          <output aria-label="原始内容">{song.referenceMediaClips.length + '|' + song.cues[0].actions[0].sceneName}</output></>;
      }
      createRoot(document.getElementById('root')).render(<Tracks/>);
    ` },
    bundle: true, write: false, outdir: 'out', format: 'esm', jsx: 'automatic',
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  await page.route('http://127.0.0.1/picture-tracks', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://127.0.0.1/picture-tracks');
  await page.addStyleTag({ content: result.outputFiles.find(file => file.path.endsWith('.css'))!.text });
  await page.addScriptTag({ type: 'module', content: result.outputFiles.find(file => file.path.endsWith('.js'))!.text });
  const effect = page.getByRole('button', { name: '半透明', exact: true });
  const drag = async (at: number, delta: number) => {
    const box = (await effect.boundingBox())!;
    const x = box.x + at, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 6 });
    await page.mouse.up();
  };
  await expect(effect).toBeVisible();
  await drag(120, 100);
  await expect(page.getByLabel('开始位置')).toHaveValue('2');
  await expect(page.getByLabel('操作次数')).toHaveText('1');
  await drag(296, -100);
  await expect(page.getByLabel('持续时间')).toHaveValue('2');
  await drag(3, 50);
  await expect(page.getByLabel('持续时间')).toHaveValue('1.5');
  await expect(page.getByLabel('开始位置')).toHaveValue('2.5');
  await page.getByLabel('持续时间').fill('2.5');
  await page.getByLabel('持续时间').press('Enter');
  await expect(effect).toHaveCSS('width', '250px');
  await page.getByText('停用特效').click();
  await expect(effect).toHaveAttribute('data-muted', 'true');
  await page.getByText('删除特效').click();
  await expect(effect).toHaveCount(0);
  await page.getByRole('button', { name: '滑动', exact: true }).click();
  await expect(page.getByLabel('开始位置')).toBeDisabled();
  await page.getByLabel('持续时间').fill('0.75');
  await page.getByLabel('持续时间').press('Enter');
  await expect(page.getByRole('button', { name: '滑动' })).toHaveCSS('width', '75px');
  await page.getByText('移除转场').click();
  await expect(page.locator('.picture-block')).toHaveCount(0);
  await expect(page.getByLabel('原始内容')).toHaveText('1|机位一');
});
