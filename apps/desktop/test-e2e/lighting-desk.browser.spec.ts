import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';
import { build } from 'esbuild';
import { resolve } from 'node:path';

async function deskPage(page: Page, playbackSource: 'internal' | 'p1' = 'internal', openProject = true, withMaterials = false) {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
    import { createRoot } from 'react-dom/client';
    import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
    import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
    import { PlayerViewStore } from './src/renderer/src/link/stores/player-view-store';

    import './src/renderer/src/styles/layers.css';
    import './src/renderer/src/styles/tokens.css';
    import './src/renderer/src/link/ui/ui.css';
    import { CueWorkspace } from './src/renderer/src/link/components/CueWorkspace';
    import './src/renderer/src/link/link.css';
    import './src/renderer/src/link/project-workspace.css';
    import './src/renderer/src/link/home-layout.css';
    import './src/renderer/src/link/appearance.css';
    import './src/renderer/src/link/interface.css';
    import { DeskCueLane } from './src/renderer/src/link/components/DeskCueLane';
    import { TitlebarStatus } from './src/renderer/src/link/components/TitlebarStatus';
    import './src/renderer/src/link/components/titlebar.css';
    import './src/renderer/src/link/lighting.css';
    import './src/renderer/src/link/timeline-editing.css';
    import './src/renderer/src/link/lighting-workbench.css';
    import './src/renderer/src/link/lighting-workbench-appearance.css';
    import LightingDesk from './src/renderer/src/link/components/LightingDesk';
    import { setMa2RealtimeEnabled, ma2SyncActive } from './src/renderer/src/link/runtime/ma2-realtime-preference';
    import { acceptMusicStructure, saveMa2MaterialLibraryCommand } from '@tb/core/link';
    import { useShowStateStore } from './src/renderer/src/link/stores/show-state-store';
    import { useMa2NetworkStatusStore } from './src/renderer/src/link/stores/ma2-network-status-store';
    useMa2NetworkStatusStore.setState({status:{connection:1,state:'connected',settings:{host:'192.0.2.8'}}});
    window.addEventListener('test-ma2-change',()=>useMa2NetworkStatusStore.setState({status:{connection:2,state:'connected'}}));
    import { keyRouter } from './src/renderer/src/link/keys/key-router';
    keyRouter.install(window);
    keyRouter.setPage('lighting');
    const view=new PlayerViewStore();
    window.addEventListener('test-running',()=>useShowStateStore.setState({show:{phase:'running',source:'internal',itemId:'item',program:null}}));
    window.addEventListener('test-idle',()=>useShowStateStore.setState({show:{phase:'idle',program:null}}));
    const referenceAudio={assetId:'music',relativePath:'song.wav',sha256:'a'.repeat(64),durationMs:20000};
    const music=acceptMusicStructure({},referenceAudio,{sourceSha256:referenceAudio.sha256,durationMs:20000,bpm:120,items:[
      ...Array.from({length:40},(_,i)=>({id:'b'+i,kind:'beat',name:'拍点',startMs:i*500,endMs:null})),
      ...Array.from({length:10},(_,i)=>({id:'d'+i,kind:'downbeat',name:'强拍',startMs:i*2000,endMs:null}))
    ]},'test');
    if (${openProject}) useDocumentStore.getState().setProject(parseLinkProject({...createEmptyLinkProject('舞台'),playbackSource:${JSON.stringify(playbackSource)},
      schemaVersion:3, rundown:[
        { id: 'item', title:'演出音乐', referenceAudio, music, playback:{volume:85,startMs:1500,endMs:0,mtcOffsetMs:480000,shortcut:'',endAction:'stop'} },
        { id: 'disabled', title:'停用的节目', enabled:false, referenceAudio, music }
      ]}), 'test.tblink');
    if (${withMaterials}) useDocumentStore.getState().execute(saveMa2MaterialLibraryCommand('192.0.2.8:30000',{
      directory:{show:'练习',generation:'session',version:'3.7.0.5',entries:[]},readAt:new Date().toISOString(),fixtureUsage:[],errors:[],
      sequences:[{sequence:37,name:'舞曲',cues:[{index:0,number:'1.000',name:'开场'},{index:1,number:'2.500',name:'高潮'},{index:2,number:'3.000',name:'收光'}]},
        {sequence:39,name:'独舞',cues:[{index:0,number:'5.000',name:'追光'}]}]
    }));
    window.addEventListener('test-sync-toggle',()=>setMa2RealtimeEnabled(!ma2SyncActive()));
    window.addEventListener('test-undo',()=>useDocumentStore.getState().undo());
    const notify=msg=>document.getElementById('notice').textContent=msg;
    const controller={play:async (id,at)=>notify(id+'@'+at),stop:async()=>notify('已停止')};
    keyRouter.register('global',()=>({'transport.playPause':()=>notify('不应触发首页播放'),'transport.stop':()=>controller.stop()}));
    function Shared() {
      const track=useDocumentStore(s=>s.project?.rundown[0].deskTrack);
      return <>
        <TitlebarStatus player={{view,state:view.readControl(),controller}} onSettings={()=>notify('打开了设置')}/>
        <button onClick={()=>useDocumentStore.getState().undo()}>撤销导入</button>
        <button onClick={()=>useDocumentStore.getState().redo()}>重做导入</button>
        <div style={{display:'grid',gridTemplateRows:'50px'}}>{track && <DeskCueLane track={track} scale={50} duration={20000}
          view={{left:0,width:1000}} playing={false} seek={ms=>notify('定位'+ms)} />}</div>
      </>;
    }
    createRoot(document.getElementById('shared')).render(<Shared/>);
    const root=createRoot(document.getElementById('app'));
    window.addEventListener('test-leave',()=>root.unmount());
    const player={view,state:view.readControl(),controller};
    const software=<LightingDesk editingLocked={false} sidebar={document.getElementById('side')}
      create={()=>notify('新建')} open={()=>notify('打开')} write={()=>notify('保存')}
      player={player} notify={notify}/>;
    const render=desk=>root.render(<CueWorkspace workspace="lighting" softwareDesk={desk?software:null} player={player}
      playbackProject={null} coordinator={null} notify={notify} documentActions={{}} sidebarHost={document.getElementById('side')} toolbarHost={null} syncHost={null}
      onOpenProject={()=>{}} onIndependent={()=>{}} onShowProject={()=>{}}/>);
    window.addEventListener('test-workbench',()=>render(false));
    window.addEventListener('test-desk',()=>render(true));
    render(true);
    `
    },
    bundle: true,
    write: false,
    outfile: 'desk.js',
    jsx: 'automatic',
    platform: 'browser',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/desk') },
    alias: {
      '@tb/schema': resolve('../../packages/schema/src/index.ts'),
      '@tb/core/link': resolve('../../packages/core/src/link-public.ts')
    }
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route('http://127.0.0.1/desk', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<meta charset="UTF-8">
    <div style="height:655px;display:grid;grid-template-columns:220px 1fr"><aside id="side"></aside><main style="min-height:0;min-width:0" id="app"></main></div><p id="notice"></p><div id="shared"></div>
    <script>
    let active=false,blackout=false;
    const commands=[];
    window.tbLink={onMa2AuditionState:()=>()=>{},controlMa2Audition:async()=>({version:1,revision:0,generation:0,phase:'idle',targets:[]}),prepareSelectedLights:async()=>{},chooseMa2ExecutorChannel:async()=>{},
      getAutomaticMusicStatus:async()=>({jobs:[]}),onAutomaticMusicJob:()=>()=>{},
      resolveReferenceAudioUrl:async()=> 'song.wav',
      generateWaveform:async()=>({state:'verified',waveform:{sampleRate:1000,sampleCount:20000,spectrum:null,levels:[
        {samplesPerBucket:20,rhythm:null,wave:Int16Array.from({length:2000},(_,i)=>{
           const level=(i<400? .35 : i<800 ? .7 : i<1000 ? 0 : i<1600 ? 1 : .45);
           return (i%2?1:-1)*Math.floor(23000*level*(.3+.55*Math.abs(Math.cos(i*.064))+.15*Math.sin(i*1.65)));
        })}]}}),
      listenDesk:async({analysis, model})=>{
        if(model==='测试模型') {
          document.getElementById('notice').textContent='正在分析';
          await new Promise(resolve=>window.addEventListener('test-result',resolve,{once:true}));
        }
        return analysis.map((_,index)=>({index,feeling:'紧张',rhythm:'强拍',texture:'低频重'}));
      },
      planDesk:async({analysis})=>analysis.map((_,index)=>({index,slot:index%2})),
      readDeskStage:async request=> {
        if(request.kind==='files' && request.xml[0]!=='test-fixture')throw Error('文件不一致');
        const station=request.kind==='files'?undefined:{host:'192.0.2.8',connection:1};
        const model=request.kind!=='matched'?undefined:{show:'本机模型',fixtures:[
          {id:101,type:'Wash',name:'一号',instances:1,patches:['2.001'],position:{x:6,y:-1,z:5},rotation:null},
          {id:102,type:'Wash',name:'二号',instances:1,patches:['2.099'],position:{x:-3,y:2,z:5},rotation:null}
        ]};
        return {show:'练习舞台',station,model,inventory:{fixtures:[
          {id:101,type:'Wash',name:'一号',instances:1,patches:['513'],position:{x:1,y:2,z:3},rotation:null},
          {id:102,type:'Wash',name:'二号',instances:1,patches:['517'],position:null,rotation:null}
        ],candidates:[{source:'group',group:1,ids:[101],name:'侧光'},{source:'group',group:2,ids:[101],name:'逆光'}],
        warnings:[],presets:[]}};
      },
      controlDesk:async({kind,live})=>{
        if(kind!=='status' && kind!=='monitor'){
          commands.push(kind);
          document.body.dataset.commands=commands.join(',');
        }
        if(kind==='start'){
          if(!document.body.dataset.simulate) throw Error('不允许开启');
          active=true;
        }
        if(kind==='blackout')blackout=true;
        if(kind==='start'||kind==='mix')blackout=live.blackout;
        if(kind==='stop')active=false;
        return {active,blackout,sent:active?1:0,error:'',message:kind==='check'?'自检通过':'离线预演'};
      }}</script>`
    })
  );
  await page.goto('http://127.0.0.1/desk');
  await page.addStyleTag({ content: bundle.outputFiles.find((f) => f.path.endsWith('.css'))!.text });
  await page.addScriptTag({ content: bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text });
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(btn('试用示例舞台'))
    .toBeVisible({ timeout: 4500 })
    .catch((e) => {
      throw new Error(String(e) + ' ' + errors.join());
    });
  return { btn, errors };
}

test('未开工程时默认空白，可以单独试用和退出示例', async ({ page }) => {
  const { btn, errors } = await deskPage(page, 'internal', false);
  await expect(btn('打开工程')).toBeVisible();
  await expect(page.locator('.dmx-plot g')).toHaveCount(0);
  await btn('试用示例舞台').click();
  await expect(page.locator('.dmx-plot g')).toHaveCount(22);
  await expect(btn('采用示例舞台')).toHaveCount(0);
  await btn('退出示例').click();
  await expect(btn('试用示例舞台')).toBeVisible();
  expect(errors).toEqual([]);
});

test('示例可试调，未采用时不写工程、不允许加点、编排或直出', async ({ page }, info) => {
  const { btn, errors } = await deskPage(page);
  const badge = page.locator('.titlebar-overview');
  await expect(page.locator('.reference-timeline canvas')).toBeVisible();
  await expect(page.locator('.dmx-plot g')).toHaveCount(0);
  await expect(btn('加 Cue')).toBeDisabled();
  await expect(btn('一键编排')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('empty.png') });
  await btn('读取当前 MA2').click();
  await expect(page.getByLabel('核对 MA2 灯位')).toContainText('缺少灯位');
  await btn('取消导入').click();
  await btn('试用示例舞台').click();
  await page.locator('.dmx-grid button').nth(1).click();
  await page.getByLabel('场景名称').fill('仅试用');
  await btn('改名').click();
  await expect(page.locator('.dmx-grid')).toContainText('仅试用');
  await expect(btn('加 Cue')).toBeDisabled();
  await expect(btn('一键编排')).toBeDisabled();
  await btn('节目单').click();
  await expect(btn('AI 分析乐句')).toBeDisabled();
  await expect(btn('AI 编排')).toBeDisabled();
  await btn('输出').click();
  await expect(btn('开启实灯输出')).toBeDisabled();
  await expect(btn('扫描起始域 RDM')).toBeDisabled();
  await expect(badge).not.toContainText('软件控台');
  await btn('退出示例').click();
  await btn('试用示例舞台').click();
  await expect(page.locator('.dmx-grid')).not.toContainText('仅试用');
  await btn('采用示例舞台').click();
  await expect(btn('加 Cue')).toBeEnabled();
  await expect(badge).toContainText('软件控台');
  await btn('撤销导入').click();
  await expect(btn('试用示例舞台')).toBeVisible();
  await expect(btn('加 Cue')).toBeDisabled();
  await expect(badge).not.toContainText('软件控台');
  await btn('试用示例舞台').click();
  await page.locator('.dmx-grid button').nth(2).click();
  await btn('重做导入').click();
  await expect(btn('退出示例')).toHaveCount(0);
  await expect(page.locator('.dmx-grid [aria-pressed="true"]')).toHaveCount(0);
  await btn('撤销导入').click();
  await expect(btn('试用示例舞台')).toBeVisible();
  expect(errors).toEqual([]);
});

test('时间线共用吸附、缩放和逐帧定位，按选中场景打点，切歌后选区独立', async ({ page }, info) => {
  const { btn, errors } = await deskPage(page);
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  await page.locator('.dmx-grid button').nth(1).click();
  await expect(page.getByLabel('灯光点场景')).toHaveValue('1');
  const wave = page.locator('.reference-timeline');
  const cue = wave.locator('[data-at]');
  const width = () => wave.locator('.timeline-content').evaluate(el => el.clientWidth);
  const fit = await width();
  await wave.locator('.waveform-lane').click();
  await expect(wave).toBeFocused();
  await page.keyboard.press('n');
  await expect(page.locator('.timeline-snap-state')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('n');
  await page.keyboard.press('Control+Equal');
  await expect.poll(width).toBeGreaterThan(fit);
  await page.keyboard.press('Shift+z');
  await expect.poll(width).toBe(fit);
  await page.keyboard.press('m');
  await expect(cue).toHaveAttribute('data-at', '10000');
  await expect(cue).toContainText('水波');
  await expect(page.locator('#shared .desk-cue-lane')).toContainText('水波');
  await page.screenshot({ path: info.outputPath('timeline.png') });
  await page.getByLabel('渐变 ms').focus();
  await page.keyboard.press('Delete');
  await expect(cue).toHaveCount(1);
  const marker = (await cue.boundingBox())!;
  await page.mouse.move(marker.x + 6, marker.y + 8);
  await page.mouse.down();
  await page.mouse.move(marker.x - 90, marker.y + 8);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(cue).toHaveAttribute('data-at', '10000');
  await cue.click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(page.locator('#notice')).toHaveText(/item@100(33|40|42)/);
  await cue.click();
  await page.keyboard.press('Delete');
  await expect(cue).toHaveCount(0);
  const music = wave.locator('.waveform-lane');
  await music.dragTo(music, { sourcePosition: { x: 56, y: 15 }, targetPosition: { x: 270, y: 15 } });
  await expect(btn('重排选区')).toBeVisible();
  await btn('停用的节目').click();
  await expect(btn('一键编排')).toBeVisible();
  await expect(page.locator('.dmx-song-name')).toContainText('停用的节目');
  await expect(wave.locator('.desk-track-range')).toHaveCount(0);
  for (const size of [1024, 1280, 1536, 1920]) {
    await page.setViewportSize({ width: size, height: 720 });
    await expect.poll(() => page.locator('.dmx-timeline').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  await page.evaluate(() => {
    document.documentElement.dir = 'rtl';
    document.documentElement.style.zoom = '200%';
  });
  await expect(wave.locator('.timeline-viewport')).toHaveCSS('direction', 'ltr');
  await expect.poll(() => page.locator('.dmx-timeline').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(errors).toEqual([]);
});

test('本机 MA 3D 匹配当前控台，禁用冲突灯，核对后只追加选中的灯，换连接时拦截旧预览', async ({ page }, info) => {
  const { btn, errors } = await deskPage(page);
  await page.evaluate(() => window.dispatchEvent(new Event('test-running')));
  await expect(btn('读取当前 MA2')).toBeDisabled();
  await expect(btn('匹配本机 MA 3D')).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('test-idle')));
  await btn('匹配本机 MA 3D').click();
  const preview = page.getByLabel('核对 MA2 灯位');
  await expect(preview).toContainText('192.0.2.8');
  await expect(preview).toContainText('本机模型');
  await expect(preview).toContainText('6, -1, 5 m');
  await expect(preview).toContainText('两边配接不同');
  await expect(page.getByLabel('导入灯 102')).toBeDisabled();
  await expect(page.locator('.titlebar-overview')).not.toContainText('软件控台');
  await page.getByLabel('Wash 对应灯型').selectOption({ index: 2 });
  await page.getByLabel('Wash 安装方向').selectOption('hanging');
  await page.screenshot({ path: info.outputPath('matched.png') });
  await btn('导入 1 台').click();
  await expect(page.locator('.dmx-plot g')).toHaveCount(1);
  await btn('配接').click();
  await expect(page.getByLabel('灯型 101')).toHaveCount(1);
  await expect(page.getByLabel('灯型 102')).toHaveCount(0);
  await expect(page.getByLabel('左右', { exact: true })).toHaveValue('6');
  await btn('撤销导入').click();
  await btn('读取当前 MA2').click();
  await page.getByLabel('Wash 对应灯型').selectOption({ index: 2 });
  await page.getByLabel('Wash 安装方向').selectOption('hanging');
  await expect(btn('导入 1 台')).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('test-ma2-change')));
  await expect(preview).toContainText('连接已变化');
  await expect(btn('导入 1 台')).toBeDisabled();
  await expect(page.locator('body')).not.toHaveAttribute('data-commands');
  expect(errors).toEqual([]);
});

test('导入 MA 3D 后没有已存场景也能离线预览，工作台选区重排可撤销，不接受过期编排', async ({ page }, info) => {
  const { btn, errors } = await deskPage(page);
  await btn('匹配本机 MA 3D').click();
  await page.getByLabel('Wash 对应灯型').selectOption({ index: 2 });
  await page.getByLabel('Wash 安装方向').selectOption('hanging');
  await btn('导入 1 台').click();
  const points = page.locator('.reference-timeline .desk-cue-lane [data-at]');
  await btn('一键编排').click();
  await expect(page.getByLabel('场景来源', { exact: true })).toHaveValue('stage');
  await expect(page.locator('.arrange-counts')).toContainText(/新增 [1-9]/);
  await expect(points).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.dmx-stage')).toHaveCount(1);
  const drafts = page.locator('.reference-timeline .desk-cue-lane [data-draft]');
  await drafts.last().click();
  await expect(page.getByLabel('预览编排点')).toHaveValue('4');
  await expect(page.locator('.dmx-timeline')).toContainText('16.42');
  await expect(page.locator('#shared .desk-cue-lane')).toHaveCount(0);
  await btn('取消').click();
  await expect(points).toHaveCount(0);
  await expect(drafts).toHaveCount(0);
  await btn('一键编排').click();
  await page.evaluate(() => window.dispatchEvent(new Event('test-running')));
  await expect(btn('采用编排')).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('test-idle')));
  await btn('采用编排').click();
  await expect.poll(() => points.count()).toBeGreaterThan(1);
  const count = await points.count();
  await page.evaluate(() => window.dispatchEvent(new Event('test-workbench')));
  const target = page.getByLabel('打点轨道', { exact: true });
  await expect(target).toHaveValue('ma2');
  await btn('一键编排').click();
  await expect(page.locator('.lighting-arrangement')).toContainText('读取当前 Show');
  await expect(btn('采用编排')).toBeDisabled();
  await btn('取消').click();
  await target.selectOption('desk');
  await expect(points).toHaveCount(count);
  const music = page.locator('.reference-timeline .waveform-lane');
  await music.dragTo(music, { sourcePosition: { x: 56, y: 15 }, targetPosition: { x: 670, y: 15 } });
  await btn('重排选区').click();
  await page.getByLabel('场景来源', { exact: true }).selectOption('stage');
  await expect(page.locator('.arrange-counts')).toContainText('新增 0 个场景');
  const stage = page.getByRole('region', { name: '草稿灯光' });
  await expect(stage).toBeInViewport({ ratio: 1 });
  await stage.getByRole('button', { name: '网格', exact: true }).click();
  await expect(stage.getByRole('button', { name: '网格', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await drafts.first().click();
  await page.screenshot({ path: info.outputPath('auto-range.png') });
  await btn('采用编排').click();
  await expect(points).toHaveCount(count);
  await btn('一键编排').click();
  await page.evaluate(() => window.dispatchEvent(new Event('test-undo')));
  await expect(page.locator('.lighting-arrangement')).toContainText('工程已修改');
  await expect(btn('采用编排')).toBeDisabled();
  await btn('取消').click();
  await btn('撤销导入').click();
  await expect(points).toHaveCount(0);
  await expect(page.getByLabel('灯光点场景', { exact: true })).toContainText('暂无场景');
  expect(errors).toEqual([]);
});

test('草稿留在当前时间线上，切歌或切页时丢弃，按 M 不改原轨', async ({ page }) => {
  const { btn, errors } = await deskPage(page);
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  const timeline = page.locator('.reference-timeline');
  const proposed = timeline.locator('[data-draft]');
  await btn('一键编排').click();
  await expect(proposed.first()).toBeInViewport();
  await timeline.focus();
  await page.keyboard.press('m');
  await expect(btn('采用编排')).toBeEnabled();
  await expect(page.locator('#shared .desk-cue-lane')).toHaveCount(0);
  await btn('停用的节目').click();
  await expect(btn('采用编排')).toHaveCount(0);
  await btn('演出音乐').click();
  await expect(proposed).toHaveCount(0);
  await btn('一键编排').click();
  await expect(proposed.first()).toBeInViewport();
  await page.evaluate(() => window.dispatchEvent(new Event('test-workbench')));
  await expect(page.getByLabel('打点轨道', { exact: true })).toHaveValue('ma2');
  await expect(proposed).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('test-desk')));
  await expect(page.getByLabel('打点轨道', { exact: true })).toHaveValue('desk');
  await expect(timeline.locator('[data-draft], [data-at]')).toHaveCount(0);
  await expect(page.locator('.dmx-grid [data-proposed=true]')).toHaveCount(0);
  await expect(page.locator('#shared .desk-cue-lane')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('MA2 只用已读序列，实时同步时拦截采用，换页看到两轨，撤销一次只还原当前轨', async ({ page }, info) => {
  const { btn, errors } = await deskPage(page, 'internal', true, true);
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  await btn('一键编排').click();
  await page.getByLabel('场景来源', { exact: true }).selectOption('stage');
  await expect(btn('采用编排')).toBeEnabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.dmx-stage')).toHaveCount(1);
  const created = page.locator('.dmx-grid [data-proposed=true]');
  await expect(created).toHaveCount(4);
  await created.first().click();
  await expect(page.locator('.reference-timeline [data-draft]').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('效果预设')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('auto-stage.png') });
  await btn('采用编排').click();
  await expect(created).toHaveCount(0);
  await expect(page.getByLabel('效果预设')).toBeEnabled();
  const timeline = page.locator('.reference-timeline');
  const points = timeline.locator('.desk-cue-lane [data-at]');
  await expect.poll(() => points.count()).toBeGreaterThan(1);
  const count = await points.count();
  const ma2 = timeline.locator('.waveform-cue-point');
  await page.getByLabel('打点轨道', { exact: true }).selectOption('ma2');
  await timeline.locator('.waveform-lane').click();
  await page.keyboard.press('m');
  await expect(ma2).toHaveCount(1);
  await btn('一键编排').click();
  const sequence = page.getByLabel('编排序列', { exact: true });
  await sequence.selectOption('39');
  const proposed = timeline.getByRole('group', { name: 'MA2 编排草稿' });
  await expect(proposed).toContainText('追光');
  await sequence.selectOption('37');
  await expect(page.locator('.arrange-counts')).toHaveAttribute('aria-label', /保留 1 个已有点/);
  await expect(proposed.getByRole('button').first()).toContainText('开场');
  await expect(ma2).toHaveCount(1);
  await expect(page.getByLabel('换 Cue', { exact: true })).toBeDisabled();
  await proposed.locator('[data-draft="4000"]').click();
  await expect(page.getByLabel('换 Cue', { exact: true })).toBeEnabled();
  await page.screenshot({ path: info.outputPath('auto-ma2.png') });
  await proposed.locator('[data-draft="16000"]').click();
  await page.getByLabel('换 Cue', { exact: true }).selectOption('2.500');
  await expect(proposed.locator('[data-draft="16000"]')).toContainText('高潮');
  await expect(page.getByLabel('换 Cue', { exact: true })).toHaveAttribute('title', '手动选择，重排时保留');
  await expect(ma2).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('test-sync-toggle')));
  await expect(btn('采用编排')).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('test-sync-toggle')));
  await btn('采用编排').click();
  await expect.poll(() => ma2.count()).toBeGreaterThan(1);
  await page.evaluate(() => window.dispatchEvent(new Event('test-workbench')));
  await expect(page.getByLabel('打点轨道', { exact: true })).toHaveValue('ma2');
  await expect.poll(() => ma2.count()).toBeGreaterThan(1);
  await expect(points).toHaveCount(count);
  await btn('一键编排').click();
  await expect(page.locator('.arrange-counts')).toHaveAttribute('aria-label', /保留 2 个已有点/);
  await btn('取消').click();
  await btn('框选编排').click();
  const music = timeline.locator('.waveform-lane');
  const width = (await music.boundingBox())!.width;
  await music.dragTo(music, { sourcePosition: { x: width * 0.1, y: 15 }, targetPosition: { x: width * 0.45, y: 15 } });
  await btn('重排选区').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(proposed).toBeInViewport();
  await expect(page.locator('.arrange-counts')).toHaveAttribute('aria-label', /替换 2 个自动点/);
  await expect(proposed.locator('[data-draft="0"]')).toHaveCount(0);
  await btn('取消').click();
  await btn('取消选区').click();
  await btn('撤销导入').click();
  await expect(ma2).toHaveCount(1);
  await expect(points).toHaveCount(count);
  expect(errors).toEqual([]);
});

test('P1 工程保留离线编排，播放键、输出自检和实灯都不可用', async ({ page }) => {
  const { btn, errors } = await deskPage(page, 'p1');
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  await btn('节目单').click();
  await btn('加 Cue').click();
  await expect(page.locator('.reference-timeline [data-at]')).toHaveCount(1);
  await expect(btn('GO')).toBeDisabled();
  await expect(page.locator('.dmx-timeline').getByRole('button', { name: '停止', exact: true })).toBeDisabled();
  await btn('输出').click();
  await expect(btn('输出自检')).toBeDisabled();
  await expect(btn('开启实灯输出')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('空格使用控台位置，停止键回到起播点，独立窗在配接页也能更新并手动关闭', async ({ page }) => {
  const { btn, errors } = await deskPage(page);
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  const wave = page.locator('.reference-timeline');
  await wave.locator('.waveform-lane').first().click();
  await page.keyboard.press('Space');
  await expect(page.locator('#notice')).toHaveText(/item@(99\d\d|10000)/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#notice')).toHaveText('已停止');
  await page.keyboard.press('Space');
  await expect(page.locator('#notice')).toHaveText('item@1500');
  await btn('独立 3D 窗').click();
  await btn('配接').click();
  const count = await page.evaluate(() => new Promise<number>(resolve => {
    const channel = new BroadcastChannel('tblink-desk-monitor');
    channel.onmessage = (e: MessageEvent<{ lamps: unknown[] }>) => {
      resolve(e.data.lamps.length);
      channel.postMessage('closed');
      channel.close();
    };
  }));
  expect(count).toBe(22);
  await expect(btn('独立 3D 窗')).toBeVisible();
  await page.getByLabel('舞台宽度 m', { exact: true }).focus();
  await page.keyboard.press('Shift+Escape');
  await expect(page.locator('#notice')).toHaveText('已停止');
  expect(errors).toEqual([]);
});

test('模拟实灯只在确认后打开，切页保持，退出只停直出，未完成的分析不写回', async ({ page }) => {
  const { btn, errors } = await deskPage(page);
  await page.evaluate(() => { document.body.dataset.simulate = 'true'; });
  const body = page.locator('body');
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  await btn('节目单').click();
  await page.getByLabel('本机 Ollama 模型').fill('测试模型');
  await btn('AI 分析乐句').click();
  await expect(page.locator('#notice')).toHaveText('正在分析');
  await btn('输出').click();
  await btn('开启实灯输出').click();
  await expect(body).not.toHaveAttribute('data-commands');
  await page.getByRole('dialog').getByRole('button', { name: '确认', exact: true }).click();
  await expect(btn('停止输出')).toBeVisible();
  await btn('节目单').click();
  await expect(btn('加 Cue')).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('test-result')));
  await expect(page.locator('#notice')).toContainText('保留');
  await expect(page.getByText(/乐句分析 ·/)).toHaveCount(0);
  await btn('黑场').click();
  await expect(body).toHaveAttribute('data-commands', 'start,blackout');
  await btn('恢复亮灯').click();
  await expect(body).toHaveAttribute('data-commands', 'start,blackout,mix');
  await page.evaluate(() => window.dispatchEvent(new Event('test-leave')));
  await expect(body).toHaveAttribute('data-commands', 'start,blackout,mix,stop');
  await expect(page.locator('#notice')).not.toHaveText('已停止');
  expect(errors).toEqual([]);
});

test('空白工程从第三格开始记录，删除后清掉亮灯选择，引用中的灯具保留选中', async ({ page }) => {
  const { btn, errors } = await deskPage(page);
  await btn('空白配灯').click();
  await btn('连续配接').click();
  await btn('控台').click();
  await btn('全选').click();
  const cell = page.locator('.dmx-grid button').nth(2);
  await cell.click();
  await btn('记录').click();
  await expect(page.getByLabel('灯光点场景')).toHaveValue('2');
  await expect(btn('加 Cue')).toBeEnabled();
  await cell.click();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  await btn('移除').click();
  await expect(cell).toHaveAttribute('aria-pressed', 'false');
  await btn('记录').click();
  await expect(cell).toHaveAttribute('aria-pressed', 'false');
  await btn('加 Cue').click();
  await btn('配接').click();
  await btn('移除选灯').click();
  await expect(page.locator('#notice')).toContainText('引用');
  await expect(btn('移除选灯')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('开始播放后不接收晚到的编排结果，保留节目单的设置', async ({ page }) => {
  const { btn, errors } = await deskPage(page);
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  await btn('节目单').click();
  await page.getByLabel('本机 Ollama 模型').fill('测试模型');
  await btn('AI 分析乐句').click();
  await expect(page.locator('#notice')).toHaveText('正在分析');
  await page.evaluate(() => window.dispatchEvent(new Event('test-running')));
  await expect(btn('一键编排')).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('test-result')));
  await expect(page.locator('#notice')).toContainText('保留');
  await expect(page.getByText(/乐句分析 ·/)).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('test-idle')));
  await btn('控台').click();
  await btn('节目单').click();
  await expect(page.getByLabel('本机 Ollama 模型')).toHaveValue('测试模型');
  expect(errors).toEqual([]);
});

test('软件控台 1280×720 离线预演、场景、灯库、配接与黑场', async ({ page }, info) => {
  const { btn, errors } = await deskPage(page);
  await expect(page.locator('.titlebar-overview')).not.toContainText('软件控台');
  await btn('配接').click();
  await btn('读取当前 MA2').click();
  await expect(page.getByLabel('核对 MA2 灯位')).toContainText('缺少灯位');
  await btn('取消导入').click();
  await page.getByLabel('灯具和灯组 XML').setInputFiles({ name: '灯具.xml', mimeType: 'text/xml', buffer: Buffer.from('test-fixture') });
  await expect(btn('导入 1 台')).toBeDisabled();
  await page.getByLabel('Wash 对应灯型').selectOption({ index: 2 });
  await page.getByLabel('Wash 安装方向').selectOption('hanging');
  await expect(page.getByLabel('核对 MA2 灯位')).toContainText('2.001');
  await page.screenshot({ path: info.outputPath('ma2-preview.png') });
  await btn('导入 1 台').click();
  await expect(page.getByLabel('灯型 101')).toHaveCount(1);
  await expect(page.getByLabel('灯型 1', { exact: true })).toHaveCount(0);
  await btn('控台').click();
  await btn('G1 · 侧光').click();
  await btn('G2 · 逆光').click();
  await expect(page.locator('.titlebar-overview')).toContainText('软件控台');
  await btn('撤销导入').click();
  await expect(page.locator('.titlebar-overview')).not.toContainText('软件控台');
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  await expect(btn('保存工程')).toBeVisible();
  await expect(page.locator('.dmx-grid button')).toHaveCount(24);
  await page.locator('.dmx-grid button').nth(1).click();
  await expect(page.locator('.dmx-grid button').nth(1)).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator('.dmx-plot svg').evaluate((e) => e.clientWidth)).toBeGreaterThan(200);
  await expect(page.locator('.reference-timeline canvas')).toBeVisible();
  await page.screenshot({ path: info.outputPath('desk.png') });
  expect(errors).toEqual([]);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByLabel('场景名称').fill('测试光幕');
  await btn('改名').click();
  await expect(page.locator('.dmx-grid button').nth(1)).toContainText('测试光幕');
  await btn('黑场').click();
  await btn('恢复亮灯').click();
  await btn('叠加区').click();
  await page.locator('.dmx-grid button').first().click();
  await btn('灯库').click();
  await page.getByLabel('灯库文件').setInputFiles({
    name: 'Test.qxf',
    mimeType: 'text/xml',
    buffer: Buffer.from(
      '<FixtureDefinition><Model>测试</Model><Mode Name="3色"><Channel Number="0">Red</Channel><Channel Number="1">Green</Channel><Channel Number="2">Blue</Channel></Mode></FixtureDefinition>'
    )
  });
  await btn('确认映射与锁定值').click();
  const checkProfile = async (name: string, data: string, coarse: string) => {
    const file = Buffer.from(data);
    const buffer = name.endsWith('.gdtf') ? Buffer.from(zipSync({ 'description.xml': file })) : file;
    await page.getByLabel('灯库文件').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
    await expect(btn('确认映射与锁定值')).toBeVisible();
    await expect(page.getByLabel('地址用途 1', { exact: true })).toHaveValue(coarse);
    await expect(page.getByLabel('地址用途 2', { exact: true })).toHaveValue(coarse + 'Fine');
    await btn('确认映射与锁定值').click();
  };
  await checkProfile('Spot.r20', 'DMX\r\n3 61 s 1 100 1N E 1 "Pan" 127 0 0\r\n0 0 L 2 100 1N E 1 "Pan Low" 0 0 0\r\nEND', 'pan');
  await checkProfile('Wash.xml', '<FixtureType><ChannelType attribute="COLORRGB1" coarse="1" fine="2"/></FixtureType>', 'red');
  await checkProfile(
    'LED.gdtf',
    '<GDTF><DMXMode Name="LED"><DMXChannel Offset="1,2"><LogicalChannel Attribute="ColorAdd_G"/></DMXChannel></DMXMode></GDTF>',
    'green'
  );
  await checkProfile(
    'Beam.d4',
    '<Fixture><Mode Name="Beam"><Attribute Name="Tilt" ChannelOffset="1" Fine="2"/></Mode></Fixture>',
    'tilt'
  );
  await btn('配接').click();
  await btn('连续配接').click();
  await expect(page.locator('#notice')).toContainText('重叠');
  await btn('节目单').click();
  await btn('停用的节目').click();
  await expect(btn('GO')).toBeDisabled();
  await btn('演出音乐').click();
  await btn('GO').click();
  await expect(page.locator('#notice')).toHaveText('item@1500');
  await btn('加 Cue').click();
  await expect(page.locator('.reference-timeline [data-at]')).toHaveCount(1);
  await btn('+10 ms').click();
  await expect(page.locator('.reference-timeline [data-at]')).toHaveAttribute('data-at', '1510');
  const wave = page.locator('.reference-timeline');
  const box = (await wave.boundingBox())!;
  await page.locator('.reference-timeline [data-at]').dragTo(wave, { sourcePosition: { x: 3, y: 9 }, targetPosition: { x: Math.floor(box.width / 2), y: 35 } });
  await expect.poll(async () => Number(await page.locator('.reference-timeline [data-at]').getAttribute('data-at'))).toBeGreaterThan(9000);
  await btn('删除点').click();
  await expect(page.locator('.reference-timeline [data-at]')).toHaveCount(0);
  await wave.locator('.waveform-lane').first().click();
  await btn('GO').click();
  await expect(page.locator('#notice')).toHaveText(/item@(99\d\d|10000)/);
  await page.locator('.dmx-timeline').getByRole('button', { name: '停止', exact: true }).click();
  await btn('GO').click();
  await expect(page.locator('#notice')).toHaveText('item@1500');
  await btn('一键编排').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('group', { name: '软件控台场景草稿' })).toBeVisible();
  await expect(page.locator('.reference-timeline [data-at]')).toHaveCount(0);
  await btn('采用编排').click();
  await expect(page.locator('.reference-timeline [data-at]').first()).toBeVisible();
  const count = await page.locator('.reference-timeline [data-at]').count();
  expect(count).toBeGreaterThanOrEqual(3);
  await btn('AI 分析乐句').click();
  await expect(page.getByText(/乐句分析 ·/)).toBeVisible();
  await btn('AI 编排').click();
  await expect(page.locator('.reference-timeline [data-at]')).toHaveCount(count);
  await page.getByLabel('延迟 ms').fill('200');
  const shared = page.locator('#shared .desk-cue-lane button').first();
  const expected = Number(await page.locator('.reference-timeline [data-at]').first().getAttribute('data-at')) + 200;
  await page.locator('.reference-timeline [data-at]').first().click();
  await btn('GO').click();
  await expect(page.locator('#notice')).toHaveText('item@' + expected);
  await page.locator('.dmx-timeline').getByRole('button', { name: '停止', exact: true }).click();
  await page.locator('.dmx-timeline .dmx-row').filter({ hasText: '渐变' }).getByRole('button', { name: / s$/ }).first().click();
  await btn('GO').click();
  await expect(page.locator('#notice')).toHaveText('item@' + expected);
  await shared.click();
  await expect(page.locator('#notice')).toHaveText('定位' + expected);
  await btn('输出').click();
  await page.getByLabel('输出协议').selectOption('USB');
  await page.getByLabel('串口').fill('COM');
  await page.getByLabel('输出协议').selectOption('Art-Net');
  await btn('输出自检').click();
  const badge = page.getByRole('button', { name: /软件控台：已自检/ });
  await badge.click();
  await expect(page.getByLabel('软件控台开播前检查')).toContainText('未开启实灯');
  await page.mouse.click(10, 10);
  await btn('输出').click();
  await page.getByLabel('接收器 IP').fill('127.0.0.2');
  await expect(badge).toHaveCount(0);
  await page.getByLabel('接收器 IP').fill('127.0.0.1');
  await expect(page.locator('.dmx-bytes span')).toHaveCount(512);
  await expect(btn('开启实灯输出')).toBeEnabled();
  await btn('开启实灯输出').click();
  await expect(page.getByRole('dialog')).toContainText('127.0.0.1');
  await btn('取消').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('灯光工作台和软件控台保留同一个播放头与缩放，两边都能编辑两轨并撤销', async ({ page }, info) => {
  const { btn, errors } = await deskPage(page);
  await btn('试用示例舞台').click();
  await btn('采用示例舞台').click();
  const timeline = page.locator('.reference-timeline');
  const target = page.getByLabel('打点轨道', { exact: true });
  const scene = timeline.locator('.desk-cue-lane [data-at]');
  const ma2 = timeline.locator('.waveform-cue-point');
  await expect(btn('GO')).toBeInViewport();
  await btn('音乐分析').click();
  await expect(page.getByRole('region', { name: '音乐节拍分段' })).toBeVisible();
  await btn('关闭节拍分段').click();
  await expect(btn('GO')).toBeInViewport();
  await expect(target).toHaveValue('desk');
  await timeline.locator('.waveform-lane').click();
  await page.keyboard.press('m');
  await expect(scene).toHaveAttribute('data-at', '10000');
  await expect(scene).toBeInViewport();
  await timeline.evaluate(el => el.setAttribute('data-linked', 'yes'));
  const width = () => timeline.locator('.timeline-content').evaluate(el => el.clientWidth);
  const fit = await width();
  await page.keyboard.press('Control+Equal');
  await expect.poll(width).toBeGreaterThan(fit);
  const zoom = await width();
  const offset = () => timeline.locator('.timeline-viewport').evaluate(el => el.scrollLeft);
  await expect.poll(offset).toBeGreaterThan(0);
  const left = await offset();
  await page.evaluate(() => window.dispatchEvent(new Event('test-workbench')));
  await expect(target).toHaveValue('ma2');
  await expect(timeline).toHaveAttribute('data-linked', 'yes');
  await expect.poll(width).toBe(zoom);
  await expect.poll(offset).toBe(left);
  await timeline.focus();
  await page.keyboard.press('m');
  await expect(ma2).toHaveCount(1);
  await scene.click();
  await expect(target).toHaveValue('desk');
  await btn('+10 ms').click();
  await expect(scene).toHaveAttribute('data-at', '10010');
  await page.getByLabel('灯光点场景').selectOption('1');
  await expect(scene).toContainText('水波');
  await timeline.screenshot({ path: info.outputPath('workbench.png') });
  await expect(target).toBeInViewport({ ratio: 1 });
  await scene.click();
  await page.evaluate(() => window.dispatchEvent(new Event('test-desk')));
  await expect(btn('GO')).toBeVisible();
  await expect(timeline).toHaveAttribute('data-linked', 'yes');
  await expect.poll(width).toBe(zoom);
  await expect(ma2).toHaveCount(1);
  await expect(scene).toContainText('水波');
  await timeline.screenshot({ path: info.outputPath('linked-desk.png') });
  await btn('GO').click();
  await expect(page.locator('#notice')).toHaveText('item@10010');
  await target.selectOption('ma2');
  await timeline.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('m');
  await expect(ma2).toHaveCount(2);
  await btn('撤销导入').click();
  await expect(ma2).toHaveCount(1);
  await expect(scene).toHaveAttribute('data-at', '10010');
  await page.evaluate(() => window.dispatchEvent(new Event('test-workbench')));
  await expect(target).toHaveValue('ma2');
  await expect(ma2).toHaveCount(1);
  await expect(scene).toContainText('水波');
  expect(errors).toEqual([]);
});
