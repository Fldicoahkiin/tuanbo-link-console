import { readPositionPath } from './madrix-position';
import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { compilePixelMotion, compilePixelScript, formatPixelScript, renderPixelFrame } from '@tb/core/link';
import { requiredSchemaVersion, parseLinkProject, createEmptyLinkProject, type PixelCue } from '@tb/schema';
import { readMadrixSetup } from './madrix-setup';

const render = (cue: PixelCue, ms = 0) => {
  const out = new Uint8ClampedArray(8);
  renderPixelFrame({ width: 2,height: 1,cues: [] },cue,ms,out);
  return [...out];
};
it('压缩工程保留空位、场景地址、色标和已启用的图层宏，逐格报告未知效果', async () => {
  const effect = '<effect info="SCE Gradient"><facade><renderer><effect_feature_color_list><color_list><color r="255" g="0" b="0" pos="0"/><color r="0" g="0" b="255" pos="1"/></color_list></effect_feature_color_list><macro_effect info="macro running"><script_wrapper><script_text value="void PostRenderEffect(){Dim(0.5);}"/></script_wrapper></macro_effect></renderer></facade></effect>';
  const xml = '<madrix_setup><storage_place_pool><storage_place storage_id="8" place_id="7"><place><description value="红蓝"/>' + effect + '</place></storage_place><storage_place storage_id="8" place_id="9"><place><effect info="未知设备效果"/></place></storage_place></storage_place_pool><cuelist><cuelist_entry ce_storage="8" ce_place="9" ce_runtime="300"/><cuelist_entry ce_storage="8" ce_place="7" ce_runtime="500"/></cuelist></madrix_setup>';
  const imported = await readMadrixSetup(new Blob([Uint8Array.from(gzipSync(xml))]));
  expect(imported.cues[1]).toMatchObject({bank:8,slot:7,start:300,duration:500});
  expect(imported.slots[1]?.scene).toBeUndefined();
  expect(imported.slots[1]?.issues).toContain('效果：未知设备效果');
  const {sceneName, ...scene} = imported.slots[0]!.scene!;
  const cue = { ...scene,id:'sample',name:sceneName!,startMs:0,durationMs:1000 };
  expect(render(cue)).toEqual([128,0,0,255,0,0,128,255]);
  const project = parseLinkProject({ ...createEmptyLinkProject('灯箱'), schemaVersion:17,rundown:[{ id:'song',title:'测试',pixelTrack:{width:2,height:1,cues:[cue]}}] });
  expect(requiredSchemaVersion(project)).toBe(17);
});
it('棋盘灰度宏可以编辑、导出、重新编译并按坐标执行', () => {
  const script = compilePixelScript('void PostRenderEffect(){for(int row=0;row<GetMatrixHeight();row++){for(int col=0;col<GetMatrixWidth();col++){if((col+row)%2==1)SetPixelGrayscale(col,row);}}}');
  expect(compilePixelScript(formatPixelScript(script))).toEqual(script);
  expect(render({id:'m',name:'宏',startMs:0,durationMs:500,color:'#ff0000',secondColor:'#000000',periodMs:1000,effect:'solid',script})).toEqual([255,0,0,255,54,54,54,255]);
});
it('拒绝带文档类型的 XML、重复地址和损坏的压缩包', async () => {
  for (const blob of [new Blob(['<!DOCTYPE external><madrix_setup/>']),new Blob([new Uint8Array([31,139,1])]),new Blob(['<madrix_setup><storage_place_pool>' + '<storage_place storage_id="1" place_id="1"><place/></storage_place>'.repeat(2) + '</storage_place_pool></madrix_setup>'])])
    await expect(readMadrixSetup(blob)).rejects.toThrow();
});

it('位置宏仅在完整程序可识别时转换，移动中心使用节目帧位置', () => {
  const code = 'float phase,h,v,d; void InitEffect(){v=GetCenterY();d=GetCenterZ();} void PreRenderEffect(){phase=(GetFrameId()/GetFrameCount())*2.0*PI;h=(0.5+(sin(phase)/2.0))*100.0;SetCenter(h,v,d);} void PostRenderEffect(){}';
  expect(compilePixelMotion(code)).toBe('horizontal');
  expect(() => compilePixelMotion(code.replace('SetCenter(h,v,d);','SetCenter(h,v,d);ReadExternal();'))).toThrow();
  const ring: PixelCue = {id:'r',name:'光环',startMs:0,periodMs:400,durationMs:1000,color:'#ff0000',secondColor:'#000000',effect:'rings'};
  expect(render({...ring,centerMotion:'horizontal'},50)).not.toEqual(render(ring,50));
});

it('原厂脚本效果用同一个绘图引擎，触发图层标明需要补录', async () => {
  const raw = '<madrix_storage_place><place><effect info="MAS Script"><facade><renderer><renderer_derived><script_effect_running value="1"/><script_wrapper><script_text value="void RenderEffect(){Clear(RED);}"/></script_wrapper></renderer_derived></renderer></facade></effect><effect info="TRI Flash"/></place></madrix_storage_place>';
  const data = await readMadrixSetup(new Blob([raw]));
  const slot = data.slots[0]!;
  expect(slot.needsTriggers).toBe(true);
  expect(slot.scene?.layers?.[0]?.postScript).toEqual([{op:'clear',color:0xff0000}]);
  expect(slot.scene?.layers?.[1]?.effect).toBe('triggerFlash');
});

it('场景和图层可分别导入万花筒与提亮，和其他绘图指令一起保存', async () => {
  const raw = '<madrix_storage_place><place><filter info="6x"/><effect info="SCE Gradient"><facade><renderer><filter info="Brighten"/></renderer></facade></effect></place></madrix_storage_place>';
  const {slots} = await readMadrixSetup(new Blob([raw]));
  expect(slots[0]?.scene?.script).toEqual([{op:'filter',kind:'kaleido6'}]);
  expect(slots[0]?.scene?.layers?.[0]?.postScript).toEqual([{op:'filter',kind:'brighten'}]);
  const ops = compilePixelScript('void PostRenderEffect(){LampFilter(kaleido4);LampChessGray(1);}');
  expect(compilePixelScript(formatPixelScript(ops))).toEqual(ops);
  const gradient: PixelCue = {effect:'gradient',id:'g',name:'g',color:'#ff0000',secondColor:'#0000ff',periodMs:400,startMs:0,durationMs:600};
  expect(render({...gradient,script:[{op:'filter',kind:'kaleido4'}]})).toEqual([0,0,255,255,0,0,255,255]);
});

it('缺一层时可单独取回有效图层，未知效果不会变成白色底层', async () => {
  const raw = '<madrix_storage_place><place><effect info="未知"/><effect info="SCE Cells"/></place></madrix_storage_place>';
  const slot = (await readMadrixSetup(new Blob([raw]))).slots[0]!;
  expect(slot.scene).toBeUndefined();
  expect(slot.partial?.layers?.map(layer => layer.effect)).toEqual(['cells']);
  expect(slot.issues).toContain('效果：未知');
});

it('把原厂零基 DMX 通道和 sACN 输出域转换为本机路由草稿',async()=>{
  const device=(u:number) => '<dmx_device><activ value="1"/><in_out value="0"/><universe value="'+u+'"/><protocol value="10"/><settings_streaming_acn><acn_enable value="1"/><acn_priority value="100"/><acn_universe_output value="'+(u-1)+'"/><acn_ip value="'+(u*16777216+65519)+'"/></settings_streaming_acn></dmx_device>';
  const raw='<madrix_setup><dmx_controller><dmx_device_settings>'+device(1)+device(2)+'</dmx_device_settings><patch><fixture_list><fixture fixture_uuid="a"><fixture_specification><display_name value="灯条"/><channel name="Blue"/><channel number="1" name="Red"/><channel number="2" name="Green"/></fixture_specification><fixture_settings><position x="2" y="1" z="0"/><dmx_universe value="1"/><dmx_channel value="5"/></fixture_settings></fixture></fixture_list></patch></dmx_controller></madrix_setup>';
  const result=await readMadrixSetup(new Blob([raw]));
  expect(result.route).toEqual({address:'239.255.0.1',universe:1,universes:2});
  expect(result.stage?.groups[0]).toMatchObject({x:2,y:1,channels:'BRG',universe:2,channel:6});
  const second=device(2).replace('acn_universe_output value="1"','acn_universe_output value="9"')
    .replace('acn_ip value="33619951"','acn_ip value="16777343"');
  const multi=await readMadrixSetup(new Blob([raw.replace(device(2),second)]));
  expect(multi.route).toEqual({address:'239.255.0.1',universe:1,universes:1,
    bindings:[{port:2,address:'127.0.0.1',universe:10,universes:1}]});
  expect(multi.stage?.groups[0]).toMatchObject({port:2,universe:1,channel:6});

});

it('图形位置宏保留同一帧内的连续判断，并能直接定位到循环任一帧', () => {
  const source = 'int dir=0; float x=5; float y=10; void PreRenderEffect(){' +
    'if(dir==0){x=x+5;if(x>=15){x=15;dir=1;}}' +
    'if(dir==1){x=x-5;if(x<=5){x=5;dir=0;}}' +
    'SetPosition(x,y,0.0);}';
  const path = readPositionPath(source);
  expect(path.anchor).toEqual([0,0.1]);
  expect(path.cycles).toEqual([{repeatFrom:0,points:[[0.1,0],[0.1,0],[0.05,0]]}]);
  expect(() => readPositionPath(source.replace('SetPosition','CustomDraw();SetPosition'))).toThrow();
});
