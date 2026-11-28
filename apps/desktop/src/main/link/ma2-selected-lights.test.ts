import { expect, it } from 'vitest';
import { StageIdentification } from './ma2-stage-identification';
import { selectedLightCoverage, startSelectedLights } from './ma2-selected-lights';
import { Ma2LuaConsole } from './fixtures/ma2-lua-console';
import { ma2LuaString, runMa2GuardedLua } from './ma2-lua-command';
import callCue from './ma2-selected-cue-call.lua?raw';

it.each(['主动停止', '自动清理', 'Cue 已换'])('Programmer 中的效果按原 Cue 停止：%s', action => {
  const desk = new Ma2LuaConsole(null);
  desk.set('Sequence 9999', { label: '已有序列' });
  desk.lua(`local command=gma.cmd
    gma.cmd=function(s)
      command(s)
      if s=='Import own.xml At Sequence 9998 /nc' then
        FAKE.objects['Sequence 9998']={label='own'}; FAKE.objects['Sequence 9998 Cue 1']={}
      elseif s=='Delete Sequence 9998 /nc' then FAKE.objects['Sequence 9998']=nil end
    end`);
  expect(desk.lua("local tag='own';" + callCue).map(v=>v.toString())).toEqual(['started','9998']);
  expect(desk.commands()).toEqual(['Import own.xml At Sequence 9998 /nc', 'Call Sequence 9998 Cue 1']);
  if (action === 'Cue 已换') {
    desk.lua("FAKE.objects['Sequence 9998 Cue 1']={}");
    expect(() => desk.lua('own(true)')).toThrow('效果已变化');
    expect(desk.commands().slice(2)).toEqual([]);
  } else if (action === '主动停止') {
    desk.lua('own(true)');
    expect(desk.commands().slice(2)).toEqual(['Off Sequence 9998 Cue 1', 'Delete Sequence 9998 /nc']);
  } else {
    desk.lua('FAKE.timers[1].fn(nil,2)');
    expect(desk.commands().slice(2)).toEqual(['Delete Sequence 9998 /nc']);
  }
});

it.each([
  ['Beam_Relay', [1,3,5,4,2]], ['Snake_SilverZip', [1,5,2,4,3]], ['Profile_CenterWalk', [3,4,2,5,1]],
  ['Beam_Relay', [1,3,4,2]], ['Snake_SilverZip', [1,4,2,3]], ['Profile_CenterWalk', [3,2,4,1]],
  ['Beam_Relay', [1]], ['Chorus_ClaveBanks',[1,3,2]], ['Chorus_ClaveBanks',[1,2,5,6,3,4]],
  ['Hit_BrakeRun',[4,3,2,1]], ['Chorus_SixLaces',[1,6,2,5,3,4]],
  ['Chorus_CrossLanes',[1,8,3,6,4,5,2,7]], ['Hit_BrokenCross',[1,6,3,4,5,2]],
  ['Hit_SealedCentre',[1,8,2,7,3,6,4,5]],
] as const)('按 %s 的顺序把相位写进实际导出的 Cue', async (effect, order) => {
  const desk=new Ma2LuaConsole(null);
  desk.lua(`FAKE.vars.SELECTEDFIXTURESCOUNT=N
    local nodes={}
    for i=1,N do
      FAKE.objects['Fixture '..i..'.1']={children={{properties={Attribute='DIM'}}}}
      nodes[i]='<Subfixture fix_id="'..i..'"/>'
    end
    FAKE.objects['Form "Pwm"']={number=1};FAKE.objects['Form "Ramp Minus"']={number=2}
    gma.cmd=function(s)
      if s:match('^Store Group') then FAKE.objects['Group 9999']={label='test'}
      elseif s:match('^Export Group') then FAKE.files['/fake/importexport/test_order.xml']=table.concat(nodes)
      elseif s:match('^Delete Group') then FAKE.objects['Group 9999']=nil end end`, {N:String(order.length)});
  const result=await startSelectedLights({effect,bpm:120},'3.3.4.3','test',
    "FAKE.rendered=FAKE.files['/fake/importexport/test.xml'];return 'started',9999",
    script=>runMa2GuardedLua(desk,script,()=>undefined));
  expect(result.count).toBe(order.length);
  const xml=desk.lua('return FAKE.rendered')[0]!.toString();
  const rows=[...xml.matchAll(/<Channel fixture_id="(\d+)" attribute_name="DIM"\/>[\s\S]*?<EffectPhase>([\d.]+)<\/EffectPhase>/g)];
  if(effect==='Chorus_ClaveBanks' && order.length===3) expect(rows.map(row=>Number(row[2]))).toEqual([0,90,225]);
  if(effect==='Hit_BrakeRun') expect(rows.map(row=>Number(row[2]))).toEqual([45,90,180,0]);
  expect(rows.sort((a,b)=>(360-Number(a[2]))%360-(360-Number(b[2]))%360).map(row=>Number(row[1]))).toEqual(order);
});

function hitConsole() {
  const desk=new Ma2LuaConsole(null);
  desk.lua(`FAKE.vars.SELECTEDFIXTURESCOUNT='1'
    FAKE.objects['Fixture 1.1']={children={{properties={Attribute='DIM'}}}}
    FAKE.objects['Form "Pwm"']={number=1};FAKE.objects['Form 8']={name='Sin',number=8}
    gma.show.getobj.class=function(o) return o.class end
    gma.cmd=function(s)
      table.insert(FAKE.log,s)
      local objects=FAKE.objects
      local group,tag=s:match('^Store (Group %d+) "([%w_]+)" /nc$')
      if group then objects[group]={label=tag} end
      local file=s:match('^Export Group %d+ ([%w_]+) /o$')
      if file then FAKE.files['/fake/importexport/'..file..'.xml']='<Subfixture fix_id="1"/>' end
      local name,seq=s:match('^Import ([%w_]+)%.xml At (Sequence %d+) /nc$')
      if seq then objects[seq]={label=name,number=tonumber(seq:match('%d+'))};objects[seq..' Cue 1']={class='CMD_CUE'} end
      local src,dest=s:match('^Copy (Sequence %d+) At (Sequence %d+) /nc$')
      if src then objects[dest]={number=tonumber(dest:match('%d+'))};objects[dest..' Cue 1']={} end
      local dest,label=s:match('^Label (Sequence %d+) "(.*)"$')
      if dest then objects[dest].label=label end
      local page=s:match('^Store (Page %d+) /nc$');if page then objects[page]={} end
      local src,ex=s:match('^Assign (Sequence %d+) At (Executor [%d.]+) /nc$')
      if ex then objects[ex]={};objects[ex..' Cue 1']=objects[src..' Cue 1'] end
      local on=s:match('^Flash On (Executor [%d.]+)$');if on then objects[on..' Cue']=objects[on..' Cue 1'] end
      local off=s:match('^Flash Off (Executor [%d.]+)$');if off then objects[off..' Cue']=nil end
      local removed=s:match('^Delete (.+) /nc$')
      if removed then
        local cue=objects[removed..' Cue 1']
        if cue then for k,v in pairs(objects) do if v==cue then objects[k]=nil end end end
        objects[removed]=nil
      end
    end`);
  const manager=new StageIdentification();
  const run=(script:string)=>runMa2GuardedLua(desk,script,()=>undefined);
  const start=(destination:'programmer'|'preview',once:boolean)=>
    manager.startSelected({effect:'Bar_LastFrame',beats:4,bpm:120,destination,once},'tblink_fake_show',run,run,'3.3.4.3');
  return {desk,manager,start};
}

it.each(['programmer','preview'] as const)('%s 的单次炸点按拍收掉一次，收掉后仍可保存 Cue',async destination=>{
  const {desk,manager,start}=hitConsole();
  const {id}=await start(destination,true);
  const off=()=>desk.commands().filter(command=>/^(Off Sequence|Flash Off)/.test(command));
  desk.lua('for _,t in ipairs(FAKE.timers) do if t.count==3 then shot=t end end;assert(shot.interval==2);FAKE.now=1001.9;shot.fn()');
  expect(await manager.read(id)).toBe('active');
  expect(off()).toHaveLength(0);
  desk.lua('FAKE.now=1002;shot.fn();shot.fn()');
  expect(await manager.read(id)).toBe('finished');
  expect(off()).toHaveLength(1);
  await expect(manager.saveSelected({id,page:8,slot:105})).resolves.toEqual({page:8,slot:105,sequence:1});
  await manager.stopSelected(id);
  expect(off()).toHaveLength(1);
});

it.each(['programmer','preview'] as const)('%s 连点后旧计时器不撤新效果，循环没有单次定时器',async destination=>{
  const {desk,manager,start}=hitConsole();
  await start(destination,true);
  desk.lua('for _,t in ipairs(FAKE.timers) do if t.count==3 then old=t end end;FAKE.now=1001');
  const second=await start(destination,true);
  desk.lua('FAKE.now=1002;old.fn()');
  expect(await manager.read(second.id)).toBe('active');
  const loop=await start(destination,false);
  const before=desk.commands();
  desk.lua('FAKE.now=1010;local shots=0;for _,t in ipairs(FAKE.timers) do if t.count==3 then shots=shots+1;t.fn() end end;assert(shots==2)');
  expect(desk.commands()).toEqual(before);
  expect(await manager.read(loop.id)).toBe('active');
});

it('拖动预设只创建持久素材 Cue，不执行或占用执行器', () => {
  const desk = new Ma2LuaConsole(null);
  desk.lua(`local cmd=gma.cmd; gma.cmd=function(s) cmd(s)
    if s=='Import fx.xml At Sequence 9999 /nc' then
      FAKE.objects['Sequence 9999']={label='fx'};FAKE.objects['Sequence 9999 Cue 1']={} end end`);
  expect(desk.lua("local tag='fx'; local programmer='material';" + callCue).map(v=>v.toString())).toEqual(['material','9999']);
  expect(desk.commands()).toEqual(['Import fx.xml At Sequence 9999 /nc']);
  expect(desk.lua("return type(_G.fx),tostring(#FAKE.timers)").map(v=>v.toString())).toEqual(['nil','0']);
});
it('导入的序列属于其他人时不会调用或删除', () => {
  const desk = new Ma2LuaConsole(null);
  desk.lua("local cmd=gma.cmd;gma.cmd=function(s) cmd(s);FAKE.objects['Sequence 9999']={label='其他人'} end");
  expect(()=>desk.lua("local tag='own';" + callCue)).toThrow('控台未确认');
  expect(desk.commands()).toEqual(['Import own.xml At Sequence 9999 /nc']);
});

it('选灯试听绑定本次结果，失败的切换保留原试听，停止后不能保存', async () => {
  const manager = new StageIdentification();
  let selection = 2, saves = 0;
  const desk = new Ma2LuaConsole(null);
  const run = (body: string) => {
    if (body.startsWith('return type(')) return Promise.resolve('function');
    if (body.startsWith('return _G.TBLINK_SELECTED_')) {
      if (!selection) return Promise.reject(new Error('请先选灯'));
      return Promise.resolve(selection+'/0');
    }
    if (body.startsWith('return assert(_G.tbl_ident_')) {
      expect(body).toContain("(8,105,'Dim_Chase_");
      expect(body).not.toContain('gma.cmd');
      saves++;
      return runMa2GuardedLua(desk, `assert(gma.show.getvar('SHOWFILE')==${ma2LuaString('tblink_fake_show')});` + body, () => undefined);
    }
    if (body.includes("return 'started'")) return Promise.resolve('started');
    return Promise.resolve(body.includes("return 'released'") ? 'released' : 'done');
  };
  const input = {effect:'Dim_Chase',bpm:128};
  const preview = await manager.startSelected(input,'Show',run,run,'3.3.4.3');
  desk.lua(`tbl_ident_${preview.id.replaceAll('-', '')}_save=function(page,slot) return page..'.'..slot..'/706' end`);
  expect(preview.count).toBe(2);
  expect(saves).toBe(0);
  selection=0;
  await expect(manager.startSelected(input,'Show',run,run,'3.3.4.3')).rejects.toThrow('选灯');
  await expect(manager.saveSelected({ id:'wrong', page:8, slot:105 })).rejects.toThrow();
  expect(await manager.saveSelected({id:preview.id,page:8,slot:105})).toEqual({page:8,slot:105,sequence:706});
  expect(desk.lines).toHaveLength(1);
  await manager.stop(preview.id);
  await expect(manager.saveSelected({id:preview.id,page:8,slot:105})).rejects.toThrow();
});

it('只有当前 Programmer 效果可显式停止，控台未确认时能手动再停', async () => {
  const manager = new StageIdentification();
  const releases: string[] = [];
  const run = (script: string) => Promise.resolve(script.startsWith('return type(') ? 'function' : '1/0');
  const release = (script: string) => {
    releases.push(script);
    return Promise.resolve(releases.length === 1 ? 'ended' : 'released');
  };
  const receipt = await manager.startSelected({ effect: 'Beam_Arch', bpm: 128, destination: 'programmer' },
    'Show', run, release, '3.3.4.3');
  await expect(manager.stopSelected('wrong')).rejects.toThrow('已变更');
  expect(releases).toHaveLength(0);
  await expect(manager.stopSelected(receipt.id)).rejects.toThrow('无法确认');
  await expect(manager.stopSelected(receipt.id)).resolves.toBe('released');
  expect(releases[0]).toContain(')(true);');
  expect(releases[1]).toBe(releases[0]);
  await expect(manager.stopSelected(receipt.id)).rejects.toThrow('已变更');
});

it('选灯筛选分别返回每组所需属性的可用灯数，拒绝截断或越界的控台回执', async () => {
  const rows = [['DIM'], ['PAN','TILT'], ['COLORRGB1','COLORRGB2','COLORRGB3']];
  const coverage = (reply: string) => selectedLightCoverage(rows, '3.3.4.3', "return 'started'", script =>
    Promise.resolve(script.startsWith('return type(') ? 'function' : reply));
  await expect(coverage('6/6/4/2')).resolves.toEqual({total:6,counts:[6,4,2]});
  await expect(coverage('0/0/0/0')).resolves.toEqual({total:0,counts:[0,0,0]});
  for (const reply of ['6/6/4','6/6/4/','6/6/4/7']) await expect(coverage(reply)).rejects.toThrow('完整');
});

it('切换效果复用控台脚本，每次重新取得选区，逐灯用独立的亮灯窗口', async () => {
  const cold: string[] = [], warm: string[] = [];
  const call = (log: string[], exists: boolean) => (script: string) => {
    log.push(script);
    return Promise.resolve(script.startsWith('return type(') ? (exists ? 'function' : 'nil') : '4/1');
  };
  const input = {effect:'Dim_Chase', bpm:120};
  const start = (request: typeof input, run: ReturnType<typeof call>) =>
    startSelectedLights(request, '3.3.4.3', 'tbl_test', "return 'started'", run);
  await expect(start(input, call(cold, false))).resolves.toEqual({ count: 4, skipped: 1 });
  await start({...input, effect:'Dim_Sine'}, call(warm, true));
  expect(cold[0]).toBe(warm[0]);
  expect(cold[1]).toContain('local function capture()');
  expect(cold[1]).toContain("attr='DIM',form='Pwm'");
  expect(warm[1]).not.toContain('local function capture()');
  expect(warm[1]!.length).toBeLessThan(400);
  await expect(start({...input,effect:'unknown'}, call([], true))).rejects.toThrow('找不到');
});
