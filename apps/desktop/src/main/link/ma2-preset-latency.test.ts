import { expect, it } from 'vitest';
import { selectedEffectCatalog, selectedLightEffects } from '@tb/core/link';
import { Ma2StageService, type StageRun } from './ma2-stage-service';
import { Ma2LuaConsole } from './fixtures/ma2-lua-console';
import { setSelectedConsole } from './fixtures/ma2-selected-console';
import { runMa2GuardedLua } from './ma2-lua-command';

function service(run: StageRun, release = run) {
  let generation = 1;
  const stage = new Ma2StageService(() => ({ version: '3.3.4.3', generation, run, release,
    directory: () => Promise.reject(new Error('不应访问本地 Show')) }), '');
  return { stage, reconnect: () => { generation++; } };
}

it('260 个内置预设在默认速度和队形下都能随 Show 核对一起装进一条网线命令', async () => {
  const desk = new Ma2LuaConsole(null);
  desk.lua("FAKE.vars.SHOWFILE='现场灯光工作台20261216'");
  let ready = false;
  const lines: string[] = [];
  const { stage } = service(body => runMa2GuardedLua(ready ? {
    command: line => {
      lines.push(line);
      return Promise.resolve(line.includes('READY') ? 'READY' : 'OK:5/0');
    },
  } : desk, body, () => undefined), () => Promise.resolve('released'));
  await stage.prepareSelected();
  ready = true;
  for (const { key: effect, lines: rows, beats } of selectedLightEffects) {
    lines.length = 0;
    await stage.previewSelected({ effect, lines: rows, beats, bpm: 128, destination: 'programmer' });
    expect(lines, effect).toHaveLength(1);
    expect(lines[0]).toContain('SHOWFILE');
  }
});

function deskWithSelection() {
  const desk = new Ma2LuaConsole(null);
  setSelectedConsole(desk);
  desk.lua(`FAKE.objects['Form "Sin"']={number=8}
    local children=FAKE.objects['Fixture 1.1'].children
    for _,attr in ipairs({'PAN','TILT','COLORRGB1','COLORRGB2','COLORRGB3','ZOOM'}) do
      table.insert(children,{properties={Attribute=attr,Default=50}})
    end`);
  return { desk, ...service(body => runMa2GuardedLua(desk, body, () => undefined)) };
}

it('准备期间共用一次安装，同一组属性只核对一次，卡片数量和顺序保留', async () => {
  const { stage, desk } = deskWithSelection();
  await Promise.all([stage.prepareSelected(), stage.prepareSelected()]);
  expect(desk.commands()).toEqual([]);
  expect(desk.lines.filter(line => line.includes('return type(_G.TBLINK_SELECTED_'))).toHaveLength(1);
  const prep = desk.lines.length;
  const bank = Object.values(selectedEffectCatalog.跑灯!).flat().map(r => r.lines.map(l => l.attribute));
  const requirements = [['TILT', 'PAN'], ['IRIS'], ['PAN', 'TILT'], ...bank];
  const coverage = await stage.selectedCoverage(requirements);
  expect(coverage.counts).toHaveLength(requirements.length);
  expect(coverage.counts.slice(0, 3)).toEqual([1, 0, 1]);
  expect(desk.lines).toHaveLength(prep + 1);
});

it('连续微调和试听先在同一条命令里重新选灯、调用、回执，再清理上一次效果', async () => {
  const { stage, desk } = deskWithSelection();
  await stage.prepareSelected();
  const effects = ['Dim_Chase', 'Phrase_CrossFan', 'Phrase_TwinFan', 'Col_Cool', 'Chorus_GatherHold',
    'Col_ExchangeRings', 'Col_TwoCourts', 'Col_StepReply'];
  for (const [index, effect] of effects.entries()) {
    const start = desk.lines.length;
    const preview = index === 3;
    let applied = 0;
    const result = await stage.previewSelected({ effect, bpm: 120, destination: preview ? 'preview' : 'programmer' },
      () => { applied = desk.lines.length - start; });
    expect(result.count).toBe(1);
    expect(applied).toBe(1);
    const calls = desk.perLine.slice(start);
    expect(calls).toHaveLength(index === 0 ? 1 : 2);
    expect(calls[0]!.commands.some(cmd => cmd.startsWith(preview ? 'Flash On ' : 'Call Sequence '))).toBe(true);
    expect(calls[0]!.commands.filter(cmd => cmd.startsWith('Export Group '))).toHaveLength(1);
  }
});

it('换成相同数量的其他灯也按最新选区生效，切换 Show 不写入、不重发，重连后重新准备', async () => {
  const { stage, desk, reconnect } = deskWithSelection();
  await stage.selectedCoverage([['DIM']]);
  desk.lua(`FAKE.objects['Fixture 2.1']=FAKE.objects['Fixture 1.1']
    FAKE.objects['Fixture 1.1']=nil
    local command=gma.cmd
    gma.cmd=function(s)
      local file=s:match('^Export Group %d+ ([%w_]+) /o$')
      local name=s:match('^Import ([%w_]+)%.xml At Sequence')
      if name then FAKE.cue=FAKE.files['/fake/importexport/'..name..'.xml'] end
      command(s)
      if file then FAKE.files['/fake/importexport/'..file..'.xml']='<Subfixture fix_id="2"/>' end
    end`);
  const request = { effect: 'Dim_Chase', bpm: 128, destination: 'programmer' as const };
  const result = await stage.previewSelected(request);
  expect(desk.lua('return FAKE.cue')[0]!.toString()).toContain('fixture_id="2"');
  await stage.stopIdentification(result.id);
  const before = desk.commands();
  desk.lua("FAKE.vars.SHOWFILE='new_show'");
  await expect(stage.previewSelected(request)).rejects.toThrow('Show');
  expect(desk.commands()).toEqual(before);
  await stage.prepareSelected();
  const prior = desk.lines.length;
  reconnect();
  await stage.prepareSelected();
  expect(desk.lines.length).toBeGreaterThan(prior);
  expect((await stage.previewSelected(request)).show).toBe('new_show');
});
