import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createEmptyLinkProject, type Ma2CueDeletePrepare } from '@tb/schema';
import type { Ma2OnpcBridge } from './ma2-onpc-bridge';
import type { Ma2Telnet } from './ma2-telnet';
import { runMa2GuardedLua } from './ma2-lua-command';
import { Ma2CueDeleteService } from './ma2-cue-delete-service';
import { showMovingWhen } from './fixtures/show-gates';
import { SHOW_WAIT_CLOCK_MOVING } from '@tb/core/link';
import { Ma2LuaConsole } from './fixtures/ma2-lua-console';
import nativeDelete from './ma2-cue-delete.lua?raw';

vi.mock('./ma2-lua-command', async original => ({ ...await original<typeof import('./ma2-lua-command')>(), ma2LuaString: (value: string) => JSON.stringify(value), runMa2GuardedLua: vi.fn() }));
const source = { show: 'fixture', generation: 'g', version: '3.7.0.5' };
const body = '<Cue index="1"><Number number="1" sub_number="0"/><CueDatas/><CuePart index="0"/></Cue><Cue index="2"><Number number="2" sub_number="0"/><CueDatas/><CuePart index="0"/></Cue>';
const xml = (content = body): string => `<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA" major_vers="3" minor_vers="7" stream_vers="0"><Sequ index="0">${content}</Sequ></MA>`;
async function setup() {
  let current = xml(); let playing = false;
  const project = createEmptyLinkProject('test'); project.schemaVersion = 2;
  project.ma2MaterialLibrary = { version: 1, source: '192.0.2.1:30000', library: { directory: { ...source, entries: [{ target: 1, name: 'empty' }] }, readAt: new Date().toISOString(), sequences: [], errors: [], fixtureUsage: [] } };
  const input: Ma2CueDeletePrepare = { network: { host:'192.0.2.1',port:30000,monitorPort:30001,username:'test' }, expectedSource:source, projectId:project.projectId, projectPath:'fixture.tblink', refs:[{sequence:1,cue:'1.000'}] };
  const request = vi.fn<Ma2OnpcBridge['request']>((op) => Promise.resolve(op === 'SEQUENCE' ? current : JSON.stringify({ ...source, entries: op === 'LIST' ? [] : [{target:1,name:'empty'}] })));
  const exchange = vi.fn<Ma2OnpcBridge['exchange']>(() => Promise.resolve({response:current,requestId:'a'.repeat(32)}));
  const service = new Ma2CueDeleteService(await mkdtemp(join(tmpdir(),'tblink-delete-test-')), () => Promise.resolve(project), showMovingWhen(() => playing));
  vi.mocked(runMa2GuardedLua).mockReset();
  return { service, input, bridge:{request,exchange}, connection:{command:vi.fn<Ma2Telnet['command']>()}, setXml:(value:string)=>{current=value;}, play:()=>{playing=true;} };
}
it('prepares a fresh review list without deleting anything; consumes confirmation once', async () => {
  const f = await setup(); const plan = await f.service.prepare(f.bridge,f.input);
  expect(plan.items[0]).toMatchObject({sequence:1,cue:'1.000',eligible:true}); expect(runMa2GuardedLua).not.toHaveBeenCalled();
  vi.mocked(runMa2GuardedLua).mockImplementation((_connection,script,guard) => {
    guard();
    if (script.startsWith('return type(')) return Promise.resolve('function');
    expect(script).toContain(`,1,'tblink_library_${'a'.repeat(32)}','1.000')`);
    expect(script.length).toBeLessThan(300);
    f.setXml(xml(body.replace(/<Cue index="1">[\s\S]*?<\/Cue>/,'')));
    return Promise.resolve('deleted');
  });
  const context = { network:f.input.network, expectedSource:f.input.expectedSource, projectId:f.input.projectId, projectPath:f.input.projectPath };
  const result = await f.service.commit(f.connection,f.bridge,{...context,token:plan.token});
  expect(result.error).toBeUndefined(); expect(result.deleted).toEqual([{sequence:1,cue:'1.000'}]); expect(result.backups).toHaveLength(2);
  expect(result.library?.sequences[0]?.cues).toHaveLength(1);
  expect(f.bridge.exchange).toHaveBeenCalledWith('SEQUENCE',1,'keep');
  expect(f.bridge.request.mock.calls.filter(([op,,scope])=>op==='LISTSEQ' && !scope)).toHaveLength(1);
  expect(await readFile(result.backups.find(path=>path.endsWith('_1.xml'))!,'utf8')).toBe(xml());
  await expect(f.service.commit(f.connection,f.bridge,{...context,token:plan.token})).rejects.toThrow('失效');
});
it('refuses changed data or playback before any destructive command', async () => {
  const f = await setup(); const plan = await f.service.prepare(f.bridge,f.input);
  f.setXml(xml(body.replace('<CueDatas/>','<CueDatas><CueData><Channel fixture_id="1" attribute_name="DIM"/><Value>80</Value></CueData></CueDatas>')));
  const context = { network:f.input.network, expectedSource:f.input.expectedSource, projectId:f.input.projectId, projectPath:f.input.projectPath };
  const result = await f.service.commit(f.connection,f.bridge,{...context,token:plan.token});
  expect(result.deleted).toEqual([]); expect(result.error).toContain('变化'); expect(runMa2GuardedLua).not.toHaveBeenCalled();
  f.play(); await expect(f.service.prepare(f.bridge,f.input)).rejects.toThrow(SHOW_WAIT_CLOCK_MOVING);
});

it('200 个空 Cue 共用一份双端备份，完整序列不再经删除命令传回控台',async()=>{
  const f=await setup();
  const refs=Array.from({length:200},(_,i)=>({sequence:1,cue:(i+1).toFixed(3)}));
  const remaining='<Cue index="1"><Number number="201" sub_number="0"/><CueDatas/><CuePart index="0"/></Cue>';
  const rows=refs.map((_,i)=>`<Cue index="${i+1}"><Number number="${i+1}" sub_number="0"/><CueDatas/><CuePart index="0"/></Cue>`).join('');
  const full=xml(rows+remaining.replace('index="1"','index="201"')+' '.repeat(131072));
  f.setXml(full);
  const plan=await f.service.prepare(f.bridge,{...f.input,refs});
  expect(plan.items.filter(item=>item.eligible)).toHaveLength(200);
  const desk=new Ma2LuaConsole(null);
  desk.set('Sequence 1',{xml:full});
  desk.lua(`FAKE.vars.SHOWFILE='fixture'; FAKE.vars.VERSION='3.7.0.5';TBLINK_BRIDGE_GENERATION='g'
    FAKE.files['/fake/importexport/tblink_library_'..string.rep('a',32)..'.xml']=XML
    for i=1,200 do FAKE.objects['Sequence 1 Cue '..i..'.000']={} end
    local cmd=gma.cmd
    gma.cmd=function(s) cmd(s)
      local target=s:match('^Delete (Sequence %d+ Cue [%d.]+) /cueonly /nc$')
      if target then FAKE.objects[target]=nil end
    end`,{XML:full});
  const native=await vi.importActual<typeof import('./ma2-lua-command')>('./ma2-lua-command');
  vi.mocked(runMa2GuardedLua).mockImplementation(async(_conn,script,guard)=>{
    const reply=await native.runMa2GuardedLua(desk,script,guard);
    if(reply==='deleted')f.setXml(xml(remaining));
    return reply;
  });
  const {network,expectedSource,projectId,projectPath}=f.input;
  const result=await f.service.commit(desk,f.bridge,{network,expectedSource,projectId,projectPath,token:plan.token});
  expect(result.error).toBeUndefined();
  expect(result.deleted).toEqual(refs.reverse());
  expect(result.backups).toHaveLength(2);
  expect(desk.commands().filter(line=>line.startsWith('Delete'))).toHaveLength(200);
  expect(desk.lines.length).toBeLessThan(30);
});
it('excludes commands, inherited-only steps and partial payloads from the deletion list', async () => {
  const f = await setup();
  f.setXml(xml(body.replace('index="0"/>','index="0" command="Go Macro 1"/>')));
  expect((await f.service.prepare(f.bridge,f.input)).items[0]?.eligible).toBe(false);
  f.setXml(xml(body.replace('<CueDatas/>','<CueDatas><CueData><Channel fixture_id="1" attribute_name="DIM"/><Value>70</Value></CueData></CueDatas>')));
  expect((await f.service.prepare(f.bridge,{...f.input,refs:[{sequence:1,cue:'2.000'}]})).items[0]?.eligible).toBe(false);
  f.setXml(xml(body.replace('<CueDatas/>','<UnrecognizedData/>')));
  expect((await f.service.prepare(f.bridge,f.input)).items[0]?.eligible).toBe(false);
  expect(runMa2GuardedLua).not.toHaveBeenCalled();
});
it('stops on uncertain deletion and reports backups without replaying a command', async () => {
  const f = await setup(); const plan = await f.service.prepare(f.bridge,f.input);
  vi.mocked(runMa2GuardedLua).mockResolvedValueOnce('function').mockRejectedValue(new Error('response timeout'));
  const context = { network:f.input.network, expectedSource:f.input.expectedSource, projectId:f.input.projectId, projectPath:f.input.projectPath };
  const result = await f.service.commit(f.connection,f.bridge,{...context,token:plan.token});
  expect(result.error).toContain('可能已经删掉了一部分'); expect(result.backups).toHaveLength(2); expect(runMa2GuardedLua).toHaveBeenCalledTimes(2);
});

it('允许清理已确认所有灯具数值为零的 Cue，非零、效果与命令仍保留', async () => {
  const f = await setup();
  const zero = '<CueDatas><CueData><Channel fixture_id="1" attribute_name="DIM"/><Value>0.000</Value></CueData></CueDatas>';
  f.setXml(xml(body.replace('<CueDatas/>', zero)));
  expect((await f.service.prepare(f.bridge, f.input)).items[0]?.eligible).toBe(true);
  for (const extra of [zero.replace('0.000', '0.001'), zero.replace('</Value>', '</Value><Effect><Speed>0</Speed></Effect>')]) {
    f.setXml(xml(body.replace('<CueDatas/>', extra)));
    expect((await f.service.prepare(f.bridge, f.input)).items[0]?.eligible).toBe(false);
  }
  f.setXml(xml(body.replace('<CueDatas/>', zero).replace('<CuePart index="0"/>', '<CuePart index="0"><macro_text>Go Macro 1</macro_text></CuePart>')));
  expect((await f.service.prepare(f.bridge, f.input)).items[0]?.eligible).toBe(false);
});

it.each(['确认删除','末尾变更','控台备份缺失','更换 Show'] as const)('原生删除逐字节核对留存的序列，再按选中顺序发命令：%s', scenario=>{
  const desk=new Ma2LuaConsole(null);
  const prefix='<MA><Info timestamp="1"/><Sequ>'+ 'x'.repeat(142000);
  const original=prefix+'</Sequ></MA>';
  desk.set('Sequence 1',{xml:original.replace('timestamp="1"','timestamp="2222"').replace('</Sequ>',scenario==='末尾变更'?'Z</Sequ>':'</Sequ>')});
  desk.set('Sequence 1 Cue 9.000',{}); desk.set('Sequence 1 Cue 2.000',{});
  desk.lua(`TBLINK_BRIDGE_GENERATION='g'
    local cmd=gma.cmd
    gma.cmd=function(line)
      cmd(line)
      local cue=line:match('^Delete (Sequence %d+ Cue [%d.]+) /cueonly /nc$')
      if cue then FAKE.objects[cue]=nil end
    end
    if KEEP=='yes' then FAKE.files['/fake/importexport/backup.xml']=ORIGINAL end`, {ORIGINAL:original,KEEP:scenario==='控台备份缺失'?'no':'yes'});
  const execute=()=>desk.lua(`local remove=(function() ${nativeDelete} end)();return remove(SHOW,'g','3.3.4.3',1,'backup','9.000,2.000')`,
    {SHOW:scenario==='更换 Show'?'new-show':'tblink_fake_show'})[0]?.toString();
  if(scenario==='确认删除'){
    expect(execute()).toBe('deleted');
    expect(desk.commands().filter(cmd=>cmd.startsWith('Delete'))).toEqual(['Delete Sequence 1 Cue 9.000 /cueonly /nc','Delete Sequence 1 Cue 2.000 /cueonly /nc']);
  }else{
    expect(execute).toThrow();
    expect(desk.commands().some(cmd=>cmd.startsWith('Delete'))).toBe(false);
  }
  expect(desk.exportFiles()).toEqual(scenario==='控台备份缺失'?[]:['backup.xml']);
});

it('允许清理已确认所有灯具数值为零的 Cue，非零、效果与命令仍保留', async () => {
  const f = await setup();
  const zero = '<CueDatas><CueData><Channel fixture_id="1" attribute_name="DIM"/><Value>0.000</Value></CueData></CueDatas>';
  f.setXml(xml(body.replace('<CueDatas/>', zero)));
  expect((await f.service.prepare(f.bridge, f.input)).items[0]?.eligible).toBe(true);
  for (const extra of [zero.replace('0.000', '0.001'), zero.replace('</Value>', '</Value><Effect><Speed>0</Speed></Effect>')]) {
    f.setXml(xml(body.replace('<CueDatas/>', extra)));
    expect((await f.service.prepare(f.bridge, f.input)).items[0]?.eligible).toBe(false);
  }
  f.setXml(xml(body.replace('<CueDatas/>', zero).replace('<CuePart index="0"/>', '<CuePart index="0"><macro_text>Go Macro 1</macro_text></CuePart>')));
  expect((await f.service.prepare(f.bridge, f.input)).items[0]?.eligible).toBe(false);
});
