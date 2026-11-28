import { expect, it } from 'vitest';
import { selectedCueSaveSchema } from '@tb/schema';
import { Ma2LuaConsole } from './fixtures/ma2-lua-console';
import saveCue from './ma2-selected-cue-save.lua?raw';

function desk() {
  const desk = new Ma2LuaConsole(null);
  desk.set('Sequence 9999', { number: '9999', label: 'preview' });
  desk.lua(`preview_keep=function() return true end
    local command=gma.cmd
    gma.cmd=function(s)
      command(s)
      if s=='Copy Sequence 9999 At Sequence 1 /nc' then FAKE.objects['Sequence 1']={number=1};FAKE.objects['Sequence 1 Cue 1']={} end
      if s=='Label Sequence 1 "saved"' then FAKE.objects['Sequence "saved"']=FAKE.objects['Sequence 1'] end
      local page=s:match('^Store Page (%d+) /nc$')
      if page then FAKE.objects['Page '..page]={number=page} end
      local addr=s:match('^Assign Sequence 1 At Executor ([%d%.]+) /nc$')
      if addr and not SKIP_ASSIGN then FAKE.objects['Executor '..addr..' Cue 1']=FAKE.objects['Sequence 1 Cue 1'] end
      if s=='Delete Sequence 1 /nc' then FAKE.objects['Sequence 1']=nil end
    end`);
  const save = (slot: number) => desk.lua(`local page,slot,preview_number=12,${slot},9999; local tag,saved='preview','saved';` + saveCue)[0]?.toString();
  return { desk, save };
}

it.each([1, 90, 101, 190])('将 Cue 分配给明确指定的格位 %i 并读回，重复请求不会再复制', slot => {
  const fixture = desk();
  expect(fixture.save(slot)).toBe(`12.${slot}/1`);
  expect(fixture.save(slot)).toBe(`12.${slot}/1`);
  expect(fixture.desk.commands().filter(cmd => cmd.startsWith('Copy '))).toHaveLength(1);
  expect(fixture.desk.commands().filter(cmd => cmd.startsWith('Assign '))).toEqual([`Assign Sequence 1 At Executor 12.${slot} /nc`]);
});

it('目标已有对象、或是多格执行器的延伸格时不写入', () => {
  const {desk: console, save} = desk();
  console.set('Executor 12.101', { name:'现场按键' });
  expect(() => save(101)).toThrow('已被占用');
  console.set('Page 12', { xml:'<MA><Page index="11"><Exec offset_from_first="0"></Exec><Exec offset_from_first="1"/></Page></MA>' });
  expect(() => save(2)).toThrow('已被占用');
  expect(console.commands().every(cmd => cmd.startsWith('Export '))).toBe(true);
  expect(console.exportFiles()).toEqual([]);
});

it('已有页的空格可以保存，执行器读回失败时释放本次复制的序列', () => {
  const {desk: console, save} = desk();
  console.set('Page 12', {xml:'<MA><Page index="11"><Exec xsi:nil="true"/></Page></MA>'});
  console.lua('SKIP_ASSIGN=true');
  expect(() => save(1)).toThrow('尚未确认');
  expect(console.commands()).toContain('Delete Sequence 1 /nc');
  expect(console.commands()).not.toContain('Store Page 12 /nc');
});

it('原生 XML 中整页为空也能指定目标格', () => {
  const fixture = desk();
  fixture.desk.set('Page 12', { xml:'<MA><Page index="11"/></MA>' });
  expect(fixture.save(105)).toBe('12.105/1');
});

it('跨进程保存要求有效的试听、页码及原生执行器编号', () => {
  const input = { id: crypto.randomUUID(), page: 9999, slot: 101 };
  expect(selectedCueSaveSchema.safeParse(input).success).toBe(true);
  for (const patch of [{slot:0},{slot:91},{slot:100},{slot:191},{slot:1.5},{page:0},{page:10000}])
    expect(selectedCueSaveSchema.safeParse({...input,...patch}).success).toBe(false);
});
