import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test.beforeEach(async ({ page }) => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
      import { editClipPicturesCommand, replaceActionCommand, updateVisualLayerCommand, TimelineStateIndex, splitContentCommand } from '@tb/core/link';
      import { pictureRowActions, pictureRows } from './src/renderer/src/link/components/picture-tracks';
      import { EditorTrackHeadings } from './src/renderer/src/link/components/EditorTrackHeadings';
      import { timelineLayout } from './src/renderer/src/link/components/timeline-layout';
      import { PictureInspector, PictureLanes } from './src/renderer/src/link/components/PictureTracks';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/timeline-editing.css';
      import './src/renderer/src/link/components/editor-timeline.css';
      const at = seconds => ({ hours: 0, minutes: 0, seconds, frames: 0 });
      const base = parseLinkProject({ ...createEmptyLinkProject('舞台'), obsOutputMode: 'scenes',
        mediaAssets: [{id:'a', name:'舞台', kind:'video', durationMs:10000, folderId:null, relativePath:'assets/a.mp4', byteLength:100, width:1080, height:1920, sha256:'d'.repeat(64)}],
        rundown:[{id:'s',title:'节目',visualLayers:[{id:'v',name:'画面'},{id:'c',name:'机位'}],
          referenceMediaClips:[{id:'p',assetId:'a',startTimecode:at(0),durationMs:10000,label:'舞台',layerId:'v'}],
          cues:[{id:'c1',name:'近景',timecode:at(5),layerId:'c',durationMs:5000,actions:[{
            kind:'obs.setProgramScene',id:'a1',label:'切入',sceneName:'机位一',transition:{name:'滑动',durationMs:500}
          }]}]}]});
      function Tracks() {
        const [value, set] = useState(() => editClipPicturesCommand('s',['p'],{effect:'haze', atMs:1000}).execute(base));
        const [key, select] = useState(null), [calls, count] = useState(0);
        const [previous, remember] = useState(null);
        const act = command => {remember(value); set(parseLinkProject(JSON.parse(JSON.stringify(command.execute(value))))); count(calls + 1)};
        const song = value.rundown[0], panel = pictureRowActions(pictureRows(song,'30'),key, b => select(b.key),
          { selected: new Set(), editPicture: (ids, edit) => {
            const command = editClipPicturesCommand('s', ids, edit);
            act(command);
            return command.effectId;
          } },
          (id, action) => act(replaceActionCommand('s',id,action)), new TimelineStateIndex(value,song), '30', message => { throw Error(message); });
        const [lights,setLights] = useState({markers:[],tracks:[{id:'l',name:'灯光',clips:[],locked:false}]});
        const editor = {musicItem:song, assets:value.mediaAssets, layers:song.visualLayers, onTrackCommand:act,
          onUpdateLayer:layer=>act(updateVisualLayerCommand(song.id,layer)), audioRowHeight:56,
          audioEditor:{tracks:[{id:'a', title:'音乐',segments:[{id:'first'}]}]}, pictureRows:panel,
          lighting:{document:lights,onChange:setLights}};
        const {headingStyle,contentStyle,order,positions} = timelineLayout(editor,1000,100,100);
        return <><section className="reference-timeline" data-lighting-timeline="false" style={{display:'block',height:460}}>
          <div className="timeline-shell" style={{height:440}}>
            <div className="timeline-heading-viewport"><div className="timeline-track-headings" style={headingStyle}>
              <div className="track-heading time-heading"/><EditorTrackHeadings editor={editor} trackScroller={()=>document.querySelector('.timeline-heading-viewport')} order={order} positions={positions}/></div></div>
            <div className="timeline-content" style={contentStyle}><div className="timeline-ruler"/>
              {['a:a','lighting','v:v','v:c'].map(id => <div key={id} style={{order:positions.get(id)}}/>)}
              <PictureLanes panel={panel} positions={positions} scale={100} rate="30" view={{left:0,width:1000}}
              focus={()=>{}} seek={()=>{}} snapAt={n=>n}/></div></div></section>
          {panel.selected && <div style={{width:280}}><PictureInspector panel={panel} block={panel.selected}/></div>}
          <button onClick={()=>set(previous)}>撤销</button>
          <button onClick={()=>act(splitContentCommand('s',{kind:'clip',id:'p'},6033,'end'))}>切开</button>
          <output aria-label="图层顺序">{song.visualLayers.map(layer=>layer.id).join(',')}</output>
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
});

test('跨切点移动特效，毫秒输入和拖动都保留选中状态，撤销一步还原', async ({ page }) => {
  await page.getByText('切开').click();
  const effect = page.locator('.picture-block[aria-label="半透明"]');
  const box = (await effect.boundingBox())!;
  const x = box.x + 80, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 550, y, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByLabel('开始位置')).toHaveValue('6.5');
  await expect(page.getByLabel('持续时间')).toHaveValue('3');
  await page.getByLabel('持续时间').fill('2.125');
  await page.getByLabel('持续时间').press('Enter');
  await expect(effect).toHaveCSS('width', '212.5px');
  await page.getByLabel('开始位置').fill('5.367');
  await page.getByLabel('开始位置').press('Enter');
  await expect(page.getByLabel('开始位置')).toHaveValue('5.367');
  await expect(page.getByLabel('持续时间')).toHaveValue('2.125');
  await expect(page.getByLabel('操作次数')).toHaveText('4');
  await page.getByText('撤销', { exact: true }).click();
  await expect(effect).toHaveCSS('left', '650px');
  await expect(effect).toHaveCSS('width', '212.5px');
});

test('独立特效和转场色块可拖动、修剪、在属性栏精调，删除后保留机位和原素材', async ({ page }) => {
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

test('轨道头按类型显示按钮，拖动一次只提交一次，锁定阻止移动和编辑，保存后保持对齐', async ({page}) => {
  const head = (key: string) => page.locator('[data-track-key^="' + key + '"]');
  const drag = async (key: string, target: string) => {
    const start = (await head(key).locator('.track-kind').boundingBox())!;
    const end = (await head(target).boundingBox())!;
    const x = start.x + start.width / 2;
    await page.mouse.move(x, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, end.y + end.height / 2 + (end.y < start.y ? -3 : 3), { steps: 6 });
    await page.mouse.up();
  };
  await expect(head('v:v').locator('button')).toHaveCount(5);
  await expect(head('effect:').locator('button')).toHaveCount(3);
  const panel = (await head('v:v').boundingBox())!;
  const solo = (await head('v:v').locator('.track-solo').boundingBox())!;
  expect(solo.x + solo.width).toBeLessThanOrEqual(panel.x + panel.width);
  await drag('v:v', 'v:c');
  await expect(page.getByLabel('图层顺序')).toHaveText('c,v');
  await expect(page.getByLabel('操作次数')).toHaveText('1');
  await page.getByText('撤销', {exact:true}).click();
  await expect(page.getByLabel('图层顺序')).toHaveText('v,c');
  await drag('effect:', 'a:a');
  await expect(head('effect:')).toHaveAttribute('data-track-position','1');
  const effect = page.locator('.picture-lane[data-kind=effect]');
  expect(Math.abs((await effect.boundingBox())!.y - (await head('effect:').boundingBox())!.y)).toBeLessThan(2);
  await head('effect:').locator('button').nth(2).click();
  await expect(effect.locator('.picture-block')).toHaveAttribute('data-muted', 'true');
  await head('effect:').locator('.track-kind').click();
  for (const key of ['effect:', 'transition:', 'a:a', 'lighting', 'v:c', 'v:v']) {
    const row = head(key), pos = await row.getAttribute('data-track-position');
    const lock = row.locator('button').nth(1);
    await lock.click();
    await expect(lock).toHaveAttribute('aria-pressed','true');
    if (key === 'effect:') await expect(page.getByLabel('持续时间')).toBeDisabled();
    await drag(key, key === 'effect:' ? 'v:c' : 'effect:');
    await expect(row).toHaveAttribute('data-track-position', pos!);
    await lock.click();
    await expect(lock).toHaveAttribute('aria-pressed','false');
    await drag(key, key === 'effect:' ? 'v:c' : 'effect:');
    await expect(row).not.toHaveAttribute('data-track-position', pos!);
  }
});

test('拖住轨道停在下边缘时持续滚动，松手才排到末尾', async ({page}) => {
  const viewport = page.locator('.timeline-heading-viewport');
  await viewport.evaluate(el => { el.style.height = '156px'; });
  const row = page.locator('[data-track-key="a:a"]');
  const handle = (await row.locator('.track-kind').boundingBox())!;
  const bounds = (await viewport.boundingBox())!;
  const x = handle.x + handle.width / 2;
  await page.mouse.move(x, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, bounds.y + bounds.height - 1, { steps: 4 });
  await expect.poll(() => viewport.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
  await expect(row).toHaveAttribute('data-track-position', '1');
  await page.mouse.up();
  await expect(row).toHaveAttribute('data-track-position', '6');
  await expect(page.getByLabel('操作次数')).toHaveText('1');
});
