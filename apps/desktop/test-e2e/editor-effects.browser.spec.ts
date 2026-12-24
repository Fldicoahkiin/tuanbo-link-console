import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
      import { editClipPicturesCommand, replaceActionCommand, updateVisualLayerCommand, TimelineStateIndex, splitContentCommand } from '@tb/core/link';
      import { pictureRowActions, pictureRows } from './src/renderer/src/link/components/picture-tracks';
      import { EditorTrackHeadings } from './src/renderer/src/link/components/EditorTrackHeadings';
      import { timelineLayout } from './src/renderer/src/link/components/timeline-layout';
      import { keyRouter } from './src/renderer/src/link/keys/key-router';
      import { keyInTimeline } from './src/renderer/src/link/keys/key-owner';
      import { useKeyCommands } from './src/renderer/src/link/keys/useKeyCommands';
      import { useTimelineViewport } from './src/renderer/src/link/components/useTimelineViewport';
      import { PictureInspector, PictureLanes, pictureEditKeys } from './src/renderer/src/link/components/PictureTracks';
      import { useTimelineMarquee } from './src/renderer/src/link/components/timeline-marquee';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/timeline-editing.css';
      import './src/renderer/src/link/components/editor-timeline.css';
      import './src/renderer/src/link/components/inspector.css';
      import './src/renderer/src/link/components/clip-properties.css';
      const at = seconds => ({ hours: 0, minutes: 0, seconds, frames: 0 });
      const base = parseLinkProject({ ...createEmptyLinkProject('舞台'), obsOutputMode: 'scenes',
        mediaAssets: [{id:'a', name:'舞台', kind:'video', durationMs:10000, folderId:null, relativePath:'assets/a.mp4', byteLength:100, width:1080, height:1920, sha256:'d'.repeat(64)}],
        rundown:[{id:'s',title:'节目',visualLayers:[{id:'v',name:'画面'},{id:'c',name:'机位'}],
          referenceMediaClips:[{id:'p',assetId:'a',startTimecode:at(0),durationMs:10000,label:'舞台',layerId:'v'}],
          cues:[{id:'c1',name:'近景',timecode:at(5),layerId:'c',durationMs:5000,actions:[{
            kind:'obs.setProgramScene',id:'a1',label:'切入',sceneName:'机位一',transition:{name:'滑动',durationMs:500}
          }]}]}]});
      keyRouter.setPage('cues');
      keyRouter.install(window);
      function Tracks() {
        const container = React.useRef(null);
        const viewport = useTimelineViewport(10000,100);
        const [value, set] = useState(() => editClipPicturesCommand('s',['p'],{effect:'haze', atMs:1000}).execute(base));
        const [key, select] = useState(null), [calls, count] = useState(0);
        const [previous, remember] = useState(null);
        const act = command => {remember(value); set(parseLinkProject(JSON.parse(JSON.stringify(command.execute(value))))); count(calls + 1)};
        const song = value.rundown[0], panel = pictureRowActions(pictureRows(song,'30'),key, (b,keys) => select(keys ?? b.key),
          { selected: new Set(), select: () => select(null), editPicture: (ids, edit) => {
            const command = editClipPicturesCommand('s', ids, edit);
            act(command);
            return command.effectId;
          } },
          (id, action) => act(replaceActionCommand('s',id,action)), new TimelineStateIndex(value,song), '30', message => { throw Error(message); });
        const parentKeys = { 'edit.delete': () => { throw Error('删除特效后不应继续删除素材'); } };
        useKeyCommands('timeline', pictureEditKeys(panel) ?? parentKeys, press => keyInTimeline(press.target));
        const [lights,setLights] = useState({markers:[],tracks:[{id:'l',name:'灯光',clips:[],locked:false}]});
        const editor = {musicItem:song, assets:value.mediaAssets, layers:song.visualLayers, onTrackCommand:act,
          onUpdateLayer:layer=>act(updateVisualLayerCommand(song.id,layer)), audioRowHeight:56,
          audioEditor:{tracks:[{id:'a', title:'音乐',segments:[{id:'first'}]}]}, pictureRows:panel,
          lighting:{document:lights,onChange:setLights}};
        const {headingStyle,contentStyle,order,positions} = timelineLayout(editor,1000,100,100);
        const box = useTimelineMarquee(viewport, () => container.current.focus({preventScroll:true}),
          () => new Set([...panel.selectedKeys].map(id => 'block:' + id)),
          keys => panel.selectEffects([...keys].map(id => id.slice('block:'.length))), () => {});
        return <><section ref={container} tabIndex={-1} className="reference-timeline" data-lighting-timeline="false" style={{display:'block',height:460}}>
          <div className="timeline-shell" style={{height:440}}>
            <div ref={viewport.headingViewportRef} className="timeline-heading-viewport"><div className="timeline-track-headings" style={headingStyle}>
              <div className="track-heading time-heading"/><EditorTrackHeadings editor={editor} trackScroller={()=>document.querySelector('.timeline-heading-viewport')} order={order} positions={positions}/></div></div>
            <div className="timeline-viewport" ref={viewport.viewportRef} onScroll={viewport.onScroll}><div className="timeline-content" style={contentStyle} {...box.handlers}><div className="timeline-ruler"/>
              {['a:a','lighting','v:v','v:c'].map(id => <div key={id} style={{order:positions.get(id)}}/>)}
              <PictureLanes panel={panel} positions={positions} scale={100} rate="30" view={{left:0,width:1000}}
              focus={()=>container.current.focus({preventScroll:true})} newLayer={{active:false,onDrop:()=>{}}} seek={()=>{}} snapAt={n=>n}/></div></div></div></section>
          {panel.selected && <div className="cue-inspector" style={{width:280}}><PictureInspector panel={panel} block={panel.selected} transitions={['滑动','淡出']}/></div>}
          <button onClick={()=>set(previous)}>撤销</button>
          <button onClick={()=>act(editClipPicturesCommand('s',['p'],{transform:{...song.referenceMediaClips[0].canvasTransform,
            x:0.52, crop:{top:0.23125,bottom:0.346875,left:0,right:0}}}))}>模拟旧片段</button>
          <output aria-label="基础裁剪">{song.referenceMediaClips[0].canvasTransform.crop?.top ?? 0}</output>
          <button onClick={()=>panel.addEffect('slowShutter',5500,'c')}>机位应用慢门</button>
          <output aria-label="机位特效">{song.cues[0].effects?.[0]?.kind ?? '无'}</output>
          <button onClick={()=>act(editClipPicturesCommand('s',['p'],{effect:'mono',atMs:5000}))}>加黑白</button>
          <button onClick={()=>act(editClipPicturesCommand('s',['p'],{effect:'slowShutter',atMs:2000}))}>加慢门</button>
          <button onClick={()=>act(splitContentCommand('s',{kind:'clip',id:'p'},6033,'end'))}>切开</button>
          <output aria-label="图层顺序">{song.visualLayers.map(layer=>layer.id).join(',')}</output>
          <output aria-label="画面焦点">{key ? '素材' : '未选择'}</output>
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

test('删首个特效保留轨道和相邻色块，跨行框选后一次删除和撤销', async ({ page }) => {
  await page.getByText('加黑白').click();
  const lanes = page.locator('.picture-lane[data-kind="effect"]');
  const blocks = lanes.locator('.picture-block');
  await expect(blocks).toHaveCount(2);
  await lanes.first().evaluate(el => el.setAttribute('data-keep', 'yes'));
  await blocks.last().evaluate(el => el.setAttribute('data-keep', 'yes'));
  await blocks.first().click();
  await page.getByText('删除特效').click();
  await expect(blocks).toHaveCount(1);
  await expect(lanes.first()).toHaveAttribute('data-keep', 'yes');
  await expect(blocks.first()).toHaveAttribute('data-keep', 'yes');
  await page.getByText('撤销', { exact: true }).click();
  await page.getByText('加慢门').click();
  await expect(lanes).toHaveCount(2);
  const first = (await lanes.first().boundingBox())!, last = (await lanes.last().boundingBox())!;
  await page.mouse.move(first.x + 45, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + 570, last.y + last.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(lanes.locator('[aria-pressed="true"]')).toHaveCount(3);
  await page.getByText('删除所选特效').click();
  await expect(blocks).toHaveCount(0);
  await expect(page.getByLabel('原始内容')).toHaveText('1|机位一');
  await expect(page.getByRole('button', { name: '滑动', exact: true })).toBeVisible();
  await expect(page.getByLabel('操作次数')).toHaveText('4');
  await page.getByText('撤销', { exact: true }).click();
  await expect(blocks).toHaveCount(3);
});

test('底部空白处反向框选，Ctrl 逐个增减，Delete 不会再删素材', async ({ page }) => {
  await page.getByText('加黑白').click();
  const lane = page.locator('.picture-lane[data-kind="effect"]');
  const blank = (await page.locator('.timeline-new-layer-drop').boundingBox())!;
  const box = (await lane.boundingBox())!;
  await page.mouse.move(blank.x + 600, blank.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 50, box.y + 10, { steps: 5 });
  await page.mouse.up();
  const selected = lane.locator('[aria-pressed="true"]');
  await expect(selected).toHaveCount(2);
  const first = lane.locator('.picture-block').first();
  await first.click({ modifiers: ['Control'] });
  await expect(selected).toHaveCount(1);
  await first.click({ modifiers: ['Control'] });
  await expect(selected).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(lane).toHaveCount(0);
  await expect(page.getByLabel('画面焦点')).toHaveText('素材');
  await page.keyboard.press('Delete');
  await expect(page.getByLabel('原始内容')).toHaveText('1|机位一');
  await expect(page.getByLabel('操作次数')).toHaveText('2');
});

test('时间线和轨道头默认左右滚动，Shift 上下滚动，两轴互不影响', async ({ page }) => {
  const viewport = page.locator('.timeline-viewport');
  await viewport.evaluate(el => { el.style.width = '420px'; el.style.height = '150px'; });
  await viewport.hover();
  await page.mouse.wheel(0, 128);
  await expect.poll(() => viewport.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual([128, 0]);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 64);
  await page.keyboard.up('Shift');
  await expect.poll(() => viewport.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual([128, 64]);
  await page.locator('.timeline-heading-viewport').hover();
  await page.mouse.wheel(0, -32);
  await expect.poll(() => viewport.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual([96, 64]);
});

test('从特效属性切换画幅，设置开合、取景和慢门，撤销和重置保留时长', async ({ page }) => {
  await page.getByText('加慢门').click();
  await page.locator('.picture-block[aria-label="慢门"]').click();
  const type = page.getByLabel('特效类型', { exact: true });
  const input = async (name: string, value: string) => {
    const field = page.getByLabel(name + '数值', { exact: true });
    await field.fill(value);
    await field.press('Enter');
    await expect(field).toHaveValue(value);
  };
  await expect(page.getByLabel('曝光频率数值')).toHaveValue('8');
  await input('曝光频率', '12');
  await type.selectOption('frame4x5');
  await expect(page.getByLabel('曝光频率数值')).toHaveCount(0);
  await page.getByLabel('裁幅方式').selectOption('both');
  await input('取景位置', '25');
  await type.selectOption('frame16x9');
  await expect(page.getByLabel('取景位置数值')).toHaveValue('25');
  await expect(page.getByLabel('裁幅方式')).toHaveValue('both');
  await expect(page.locator('.picture-block[aria-label="16:9 宽屏"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByText('撤销', { exact: true }).click();
  await expect(type).toHaveValue('frame4x5');
  await page.getByText('重置参数').click();
  await expect(page.getByLabel('取景位置数值')).toHaveValue('50');
  await expect(page.getByLabel('裁幅方式')).toHaveValue('hold');
  await type.selectOption('shake');
  await input('强度', '42');
  await page.getByLabel('变速曲线').selectOption('easeOut');
  await expect(page.getByLabel('变速曲线')).toHaveValue('easeOut');
  await type.selectOption('tripleRows');
  await input('分屏缩放', '125');
  await expect(page.getByLabel('开始位置')).toHaveValue('2');
  await expect(page.getByLabel('持续时间')).toHaveValue('3');
  await page.locator('.picture-block[aria-label="滑动"]').click();
  await page.getByLabel('机位转场类型').selectOption('淡出');
  await expect(page.locator('.picture-block[aria-label="淡出"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('持续时间')).toHaveValue('0.5');
  await expect(page.getByLabel('原始内容')).toHaveText('1|机位一');
});

test('机位在其他素材下方也能添加慢门、调节时长、删除和撤销', async ({ page }) => {
  await page.getByText('机位应用慢门', { exact: true }).click();
  await expect(page.getByLabel('机位特效', { exact: true })).toHaveText('slowShutter');
  await expect(page.getByLabel('开始位置')).toHaveValue('5.5');
  await page.getByLabel('持续时间').fill('1.5');
  await page.getByLabel('持续时间').press('Enter');
  const effect = page.locator('.picture-block[aria-label="慢门"]');
  await expect(effect).toHaveCSS('width', '150px');
  await effect.click();
  await page.keyboard.press('Delete');
  await expect(page.getByLabel('机位特效', { exact: true })).toHaveText('无');
  await expect(page.getByLabel('原始内容')).toHaveText('1|机位一');
  await page.getByText('撤销', { exact: true }).click();
  await expect(effect).toHaveCSS('width', '150px');
});

test('机位切到风吹雪，调强度和速度，重置后保留机位和原始素材', async ({ page }) => {
  await page.getByText('机位应用慢门', { exact: true }).click();
  await page.getByLabel('特效类型', { exact: true }).selectOption('windSnow');
  await expect(page.getByLabel('机位特效', { exact: true })).toHaveText('windSnow');
  for (const [label, value] of [['强度数值', '65'], ['飘动速度数值', '125']] as const) {
    const field = page.getByLabel(label, { exact: true });
    await field.fill(value);
    await field.press('Enter');
    await expect(field).toHaveValue(value);
  }
  await page.getByText('重置参数').click();
  await expect(page.getByLabel('飘动速度数值')).toHaveValue('100');
  await expect(page.getByLabel('强度数值')).toHaveValue('100');
  await expect(page.getByLabel('原始内容')).toHaveText('1|机位一');
});

test('手动裁幅支持自定比例、四边和撤销，始终保留色块时段', async ({ page }) => {
  await page.getByText('加慢门').click();
  await page.locator('.picture-block[aria-label="慢门"]').click();
  await page.getByLabel('特效类型', { exact: true }).selectOption('frame4x3');
  const start = await page.getByLabel('开始位置').inputValue();
  const duration = await page.getByLabel('持续时间').inputValue();
  const mode = page.getByLabel('画幅', { exact: true });
  await mode.selectOption('ratio');
  const fill = async (label: string, value: string) => {
    const input = page.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.press('Enter');
    await expect(input).toHaveValue(value);
  };
  await fill('比例宽', '7');
  await fill('比例高', '5');
  await expect(page.locator('.picture-block[aria-label="7:5 自定"]')).toHaveCount(1);
  await mode.selectOption('edges');
  await fill('上边裁掉数值', '30');
  await expect(page.locator('.picture-block[aria-label="手动裁剪"]')).toHaveCount(1);
  await fill('左边裁掉数值', '12');
  await page.getByText('撤销', { exact: true }).click();
  await expect(page.getByLabel('左边裁掉数值')).toHaveValue('0');
  await expect(page.getByLabel('上边裁掉数值')).toHaveValue('30');
  await expect(page.getByLabel('开始位置')).toHaveValue(start);
  await expect(page.getByLabel('持续时间')).toHaveValue(duration);
  await page.getByText('重置参数').click();
  await expect(mode).toHaveValue('preset');
});

test('已有片段误写的整段裁剪可以单独清除和撤销，保留时间线色块', async ({ page }) => {
  await page.getByText('模拟旧片段').click();
  await page.getByText('加慢门').click();
  await page.locator('.picture-block[aria-label="慢门"]').click();
  await page.getByLabel('特效类型', { exact: true }).selectOption('frame4x3');
  await page.getByText('清除整段裁剪', { exact: true }).click();
  await expect(page.getByLabel('基础裁剪')).toHaveText('0');
  await expect(page.getByText('清除整段裁剪')).toHaveCount(0);
  await expect(page.getByLabel('特效类型', { exact: true })).toHaveValue('frame4x3');
  await page.getByText('撤销', { exact: true }).click();
  await expect(page.getByLabel('基础裁剪')).toHaveText('0.23125');
  await expect(page.getByText('清除整段裁剪')).toBeEnabled();
});
