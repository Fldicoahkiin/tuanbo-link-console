import { expect, test } from '@playwright/test';
import { zipSync } from 'fflate';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('软件控台 1280×720 离线预演、场景、灯库、配接与黑场', async ({ page }, info) => {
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
    import './src/renderer/src/link/link.css';
    import './src/renderer/src/link/appearance.css';
    import './src/renderer/src/link/interface.css';
    import { DeskCueLane } from './src/renderer/src/link/components/DeskCueLane';
    import { TitlebarStatus } from './src/renderer/src/link/components/TitlebarStatus';
    import './src/renderer/src/link/components/titlebar.css';
    import LightingDesk from './src/renderer/src/link/components/LightingDesk';
    import { acceptMusicStructure } from '@tb/core/link';
    const view=new PlayerViewStore();
    const referenceAudio={assetId:'music',relativePath:'song.wav',sha256:'a'.repeat(64),durationMs:20000};
    const music=acceptMusicStructure({},referenceAudio,{sourceSha256:referenceAudio.sha256,durationMs:20000,bpm:120,items:[
      ...Array.from({length:40},(_,i)=>({id:'b'+i,kind:'beat',name:'拍点',startMs:i*500,endMs:null})),
      ...Array.from({length:10},(_,i)=>({id:'d'+i,kind:'downbeat',name:'强拍',startMs:i*2000,endMs:null}))
    ]},'test');
    useDocumentStore.getState().setProject(parseLinkProject({...createEmptyLinkProject('舞台'),playbackSource:'internal',
      schemaVersion:3, rundown:[
        { id: 'item', title:'演出音乐', referenceAudio, music, playback:{volume:85,startMs:1500,endMs:0,mtcOffsetMs:480000,shortcut:'',endAction:'stop'} },
        { id: 'disabled', title:'停用的节目', enabled:false, referenceAudio, music }
      ]}), 'test.tblink');
    const notify=msg=>document.getElementById('notice').textContent=msg;
    const controller={play:async (id,at)=>notify(id+'@'+at),stop:async()=>notify('已停止')};
    function Shared() {
      const track=useDocumentStore(s=>s.project?.rundown[0].deskTrack);
      return <>
        <TitlebarStatus player={{view,state:view.readControl(),controller}} onSettings={()=>notify('打开了设置')}/>
        <button onClick={()=>useDocumentStore.getState().undo()}>撤销导入</button>
        <div style={{display:'grid',gridTemplateRows:'50px'}}>{track && <DeskCueLane track={track} scale={50} duration={20000}
          view={{left:0,width:1000}} playing={false} seek={ms=>notify('定位'+ms)} />}</div>
      </>;
    }
    createRoot(document.getElementById('shared')).render(<Shared/>);
    createRoot(document.getElementById('app')).render(<LightingDesk editingLocked={false} sidebar={document.getElementById('side')}
      player={{view,state:view.readControl(),controller}} notify={notify}/>);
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
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route('http://127.0.0.1/desk', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<meta charset="UTF-8">
    <div style="height:655px;display:grid;grid-template-columns:220px 1fr"><aside id="side"></aside><main style="min-height:0" id="app"></main></div><p id="notice"></p><div id="shared"></div>
    <script>window.tbLink={getAutomaticMusicStatus:async()=>({jobs:[]}),onAutomaticMusicJob:()=>()=>{},
      resolveReferenceAudioUrl:async()=> 'song.wav',
      generateWaveform:async()=>({state:'verified',waveform:{sampleRate:1000,sampleCount:20000,spectrum:null,levels:[
        {samplesPerBucket:20,rhythm:null,wave:Int16Array.from({length:2000},(_,i)=>{
           const level=(i<400? .35 : i<800 ? .7 : i<1000 ? 0 : i<1600 ? 1 : .45);
           return (i%2?1:-1)*Math.floor(23000*level*(.3+.55*Math.abs(Math.cos(i*.064))+.15*Math.sin(i*1.65)));
        })}]}}),
      listenDesk:async({analysis})=>analysis.map((_,index)=>({index,feeling:'紧张',rhythm:'强拍',texture:'低频重'})),
      planDesk:async({analysis})=>analysis.map((_,index)=>({index,slot:index%2})),
      readDeskStage:async request=> {
        if(request.kind==='files' && request.xml[0]!=='test-fixture')throw Error('文件不一致');
        return {show:'练习舞台',inventory:{fixtures:[
          {id:101,type:'Wash',name:'一号',instances:1,patches:['513'],position:{x:1,y:2,z:3},rotation:null},
          {id:102,type:'Wash',name:'二号',instances:1,patches:['517'],position:null,rotation:null}
        ],candidates:[{source:'group',group:1,ids:[101],name:'侧光'},{source:'group',group:2,ids:[101],name:'逆光'}],
        warnings:[],presets:[]}};
      },
      controlDesk:async({kind})=>{
        if(kind==='start')throw Error('不允许开启');
        return {active:false,blackout:false,sent:0,error:'',message:kind==='check'?'自检通过':'离线预演'};
      }}</script>`
    })
  );
  await page.goto('http://127.0.0.1/desk');
  await page.addStyleTag({ content: bundle.outputFiles.find((f) => f.path.endsWith('.css'))!.text });
  await page.addScriptTag({ content: bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text });
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(btn('采用示例舞台'))
    .toBeVisible({ timeout: 4500 })
    .catch((e) => {
      throw new Error(String(e) + ' ' + errors.join());
    });
  await expect(page.locator('.titlebar-overview')).not.toContainText('软件控台');
  await btn('配接').click();
  await btn('读取本机 MA2 灯位').click();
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
  await btn('采用示例舞台').click();
  await expect(btn('保存工程')).toBeVisible();
  await expect(page.locator('.dmx-grid button')).toHaveCount(24);
  await page.locator('.dmx-grid button').nth(1).click();
  await expect(page.locator('.dmx-grid button').nth(1)).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator('.dmx-plot svg').evaluate((e) => e.clientWidth)).toBeGreaterThan(200);
  await expect(page.locator('.dmx-wave canvas')).toBeVisible();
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
  await expect(page.locator('.dmx-wave b')).toHaveCount(1);
  await btn('+10 ms').click();
  await expect(page.locator('.dmx-wave b')).toHaveAttribute('data-at', '1510');
  const wave = page.locator('.dmx-wave');
  const box = (await wave.boundingBox())!;
  await page.locator('.dmx-wave b').dragTo(wave, { targetPosition: { x: Math.floor(box.width / 2), y: 35 } });
  await expect.poll(async () => Number(await page.locator('.dmx-wave b').getAttribute('data-at'))).toBeGreaterThan(9000);
  await btn('删除点').click();
  await expect(page.locator('.dmx-wave b')).toHaveCount(0);
  await wave.click({ position: { x: Math.floor(box.width / 2), y: 35 } });
  await btn('GO').click();
  await expect(page.locator('#notice')).toHaveText(/item@(99\d\d|10000)/);
  await btn('停止').click();
  await btn('GO').click();
  await expect(page.locator('#notice')).toHaveText('item@1500');
  await btn('一键编排').click();
  await expect(page.locator('.dmx-wave b').first()).toBeVisible();
  const count = await page.locator('.dmx-wave b').count();
  expect(count).toBeGreaterThanOrEqual(3);
  await btn('AI 分析乐句').click();
  await expect(page.getByText(/乐句分析 ·/)).toBeVisible();
  await btn('AI 编排').click();
  await expect(page.locator('.dmx-wave b')).toHaveCount(count);
  await page.getByLabel('延迟 ms').fill('200');
  const shared = page.locator('.desk-cue-lane button').first();
  const expected = Number(await page.locator('.dmx-wave b').first().getAttribute('data-at')) + 200;
  await shared.click();
  await expect(page.locator('#notice')).toHaveText('定位' + expected);
  await btn('输出').click();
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
