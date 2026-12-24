import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

let script: string, styles: string;
test.beforeAll(async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import './src/renderer/src/styles/layers.css';
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createPortal } from 'react-dom';
      import { createEmptyLinkProject, createLightingDocument, parseLinkProject } from '@tb/schema';
      import { resolveTimelineState, setLightingCommand } from '@tb/core/link';
      import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
      import { keyRouter } from './src/renderer/src/link/keys/key-router';
      import { EditorPlayhead } from './src/renderer/src/link/components/editor-playhead';
      import { contentEditRules } from './src/renderer/src/link/components/ContentTracks';
      import { ReferenceTimeline } from './src/renderer/src/link/components/ReferenceTimeline';
      import { AppTopbar } from './src/renderer/src/link/components/AppTopbar';
      import { TitlebarNotices } from './src/renderer/src/link/components/TitlebarNotices';
      import { useAppNotices } from './src/renderer/src/link/useAppNotices';
      import { StatusBadge, Button } from './src/renderer/src/link/ui';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/lighting.css';
      import './src/renderer/src/link/home-layout.css';
      import './src/renderer/src/link/timeline-editing.css';
      import './src/renderer/src/link/interface.css';
      keyRouter.install(window);
      keyRouter.setPage('cues');
      const sourceSha256 = 'b'.repeat(64);
      const project = parseLinkProject({...createEmptyLinkProject('测试'), schemaVersion:3, playbackSource:'internal',
        rundown:[{id:'s',title:'编排',lighting:createLightingDocument(),
          referenceAudio:{assetId:'audio',sha256:sourceSha256,durationMs:60000,relativePath:'music.wav'},
          music:{version:1,sourceSha256,sourceDurationMs:60000,method:'automatic',structure:{
            sourceSha256,version:1,algorithm:'music-structure-1',taskId:'t',durationMs:60000,state:'ready',
            bpm:120,beatsPerBar:4,beats:[],removedBeatMs:[],removedRanges:[],
            segments:[{id:'part',name:'开场',startMs:0,endMs:60000,bpm:120,endBpm:120,reason:'whole',edited:false}]
          }}
        }]});
      useDocumentStore.getState().setProject(project,null);
      const head=new EditorPlayhead();
      const report=(ms,phase)=>{ if (phase !== 'cancelled') {head.set(ms); document.getElementById('position').textContent=String(ms)} };
      const fail=message=>{throw Error(message)};
      function TestTimeline(){
        const {project,execute,undo}=useDocumentStore();
        const [playing,play]=useState(false);
        const item=project.rundown[0], timeline=resolveTimelineState(project,item,0);
        return <>
          <button onClick={()=>play(!playing)}>切换试听</button>
          <button onClick={undo}>撤销标记</button>
          <output id="position" /><output id="markers">{item.lighting.markers.map(m=>m.startMs).join(',')}</output>
          <div style={{height:500,display:'grid',gridTemplateRows:'0 0 1fr'}}>
            <ReferenceTimeline workspaceMode="visual" externalTransport assets={[]} clips={[]} cues={[]}
              projectPath={null} referenceAudio={null} musicItem={item} playing={playing} durationMs={60000}
              transportClock={{read:()=>({ready:true,positionMs:9000})}}
              playhead={head} playheadMs={0} frameRate="30" layers={item.visualLayers}
              timelineState={timeline} geometry={timeline} group={{selected:new Set()}} airtime={new Map()} onAirtime={null}
              pending={new Set()} editRules={contentEditRules(project,item.id)} selectedClipId={null} selectedCueId={null}
              lighting={{document:item.lighting,selectedClipId:null,onChange:doc=>execute(setLightingCommand('s',doc))}}
              onPlayheadChange={report} onPlaybackError={fail} onPlayingChange={()=>{}} />
          </div>
        </>;
      }
      function Header(){
        const {notices,setNotices,notify}=useAppNotices();
        const [save,setSave]=useState(null),[connect,setConnect]=useState(null);
        const status=<div className="titlebar-status"><div className="titlebar-overview">
          {['OBS','视频','MIDI','MA2'].map(name=><StatusBadge key={name} name={name} showName status={{state:'ready',value:'已连接'}}/>)}
        </div><Button variant="ghost" className="titlebar-details">详细</Button></div>;
        return <>
          <div className="app-shell" style={{height:54}}><AppTopbar status={status} saveHostRef={setSave} connectHostRef={setConnect}
            notices={<TitlebarNotices notices={notices} dismiss={id=>setNotices(ns=>ns.filter(n=>n.id!==id))} />} /></div>
          {save&&createPortal(<Button variant="secondary">保存</Button>,save)}
          {connect&&createPortal(<Button variant="primary">一键连接</Button>,connect)}
          <button onClick={()=>notify('保存成功')}>发提示</button>
          <button onClick={()=>notify('设备连接失败，'+'很长的报错'.repeat(60),'error',undefined,true)}>发错误</button>
        </>;
      }
      createRoot(document.getElementById('root')).render(location.hash==='#header'?<Header/>:<TestTimeline/>);
    ` }, bundle: true, write: false, outfile: 'ruler.js', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/test'), 'process.env.NODE_ENV': '"production"' },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  script = result.outputFiles.find(f => f.path.endsWith('.js'))!.text;
  styles = result.outputFiles.find(f => f.path.endsWith('.css'))!.text;
});

test.beforeEach(async ({page}, info) => {
  page.on('pageerror', error => { throw error; });
  await page.route('http://127.0.0.1/test', route => route.fulfill({ contentType:'text/html', body:`<meta charset="UTF-8"><main id="root"></main>
    <script>window.tbLink={recordLog:async()=>{},getAutomaticMusicStatus:async()=>({jobs:[]}),onAutomaticMusicJob:()=>()=>{}}</script>` }));
  await page.goto('http://127.0.0.1/test' + (info.title.includes('通知') ? '#header' : ''));
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ content: script });
});

test('黄色 BPM 条拖动与标尺相同，右键和工具栏打点，吸附与撤销，播放中按时钟打点', async ({ page }) => {
  const segment = page.locator('.music-tempo-segment');
  await expect(segment).toBeVisible();
  const box = (await segment.boundingBox())!;
  await page.mouse.move(box.x + 32, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 128, box.y + 8, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#position')).toHaveText('4000');
  await page.getByRole('button', { name: '打点', exact: true }).click();
  await expect(page.locator('#markers')).toHaveText('4000');
  await page.mouse.click(box.x + 192, box.y + 8, {button:'right'});
  await expect(page.locator('#markers')).toHaveText('4000,6000');
  await page.mouse.click(box.x + 199, box.y + 8);
  await expect(page.locator('#position')).toHaveText('6000');
  await page.getByText('撤销标记').click();
  await expect(page.locator('#markers')).toHaveText('4000');
  await page.mouse.click(box.x + 192, box.y + 8);
  await page.keyboard.press('m');
  await expect(page.locator('#markers')).toHaveText('4000,6000');
  await page.getByText('切换试听').click();
  await segment.click({button:'right',position:{x:72,y:8}});
  await expect(page.locator('#markers')).toHaveText('4000,6000,9000');
  await page.mouse.click(box.x + 320, box.y + 8);
  await expect(page.locator('#position')).toHaveText('10000');
});

test('顶栏通知五秒消失，长错误不挤压按钮，展开后可逐条关闭', async ({ page }) => {
  await page.clock.install();
  const save = page.getByText('保存', {exact:true});
  const error = page.getByText('发错误');
  const popover = page.getByRole('dialog', {name:'最近通知'});
  for (const width of [1280, 1920, 1024]) {
    await page.setViewportSize({ width, height: 720 });
    const original = await save.boundingBox();
    await page.getByText('发提示').click();
    await error.click();
    const toast = page.locator('.toast.error');
    await expect(toast).toContainText('设备连接失败');
    expect(await save.boundingBox()).toEqual(original);
    const bounds = (await toast.boundingBox())!;
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(original!.x);
    expect(bounds.height).toBeLessThanOrEqual(40);
    await toast.getByRole('button').first().click();
    await expect(popover).toContainText('保存成功');
    await page.clock.fastForward(5100);
    await expect(toast).toHaveCount(0);
    await expect(popover).toContainText('设备连接失败');
    await popover.getByLabel('关闭错误通知').click();
    await popover.getByLabel('关闭通知').click();
    await expect(popover).toHaveCount(0);
  }
});
