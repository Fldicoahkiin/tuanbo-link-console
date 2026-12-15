import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { ma2PluginInstallSchema } from '@tb/schema';
import { Ma2LuaConsole } from './fixtures/ma2-lua-console';
import { installMidiPlugin, writeMidiFiles } from './ma2-midi-install';

const target = ma2PluginInstallSchema.parse({ kind: 'console', connection: 1,
  network: { host: '2.10.0.5', port: 30000, monitorPort: 30001, username: 'operator' } });
const files: [string, string][] = ['tblink_midi_setup', 'tblink_midi'].flatMap<[string, string]>((base, i) => [
  [base + '.lua', 'return function() end' + ' '.repeat(4096)],
  [base + '.xml', '<Plugin execute_on_load="0" name="TBLINK MIDI' + (i ? '' : ' Setup') + '" luafile="' + base + '.lua" />']
]);

function lab() {
  const desk = new Ma2LuaConsole(null);
  desk.set('Plugin 1', { label: '用户插件' });
  desk.lua(`gma.cmd=function(cmd)
    FAKE.log[#FAKE.log+1]=cmd
    local base,slot=cmd:match('^Import "([%w_]+)" At Plugin (%d+) /p="/fake/plugins"$')
    local xml=assert(FAKE.files['/fake/plugins/'..base..'.xml'])
    assert(FAKE.files['/fake/plugins/'..xml:match('luafile="([^"]+)"')])
    assert(not FAKE.objects['Plugin '..slot])
    FAKE.objects['Plugin '..slot]={label=xml:match('name="([^"]+)"')}
  end`);
  const start = (confirm = () => true) => installMidiPlugin(target, files, {
    guard: () => undefined, selectDrive: () => Promise.resolve(null), localDirectory: () => { throw new Error('unexpected'); },
    manager: { withMidiInstaller: (_network, _connection, run) => run(desk, () => undefined) },
    confirm: message => { expect(message).toContain('tblink_fake_show'); return Promise.resolve(confirm()); }
  });
  return { desk, start };
}

test('网线安装仅导入两个空闲位，重装同一版本不重复，Setup 和主插件都不运行', async () => {
  const { desk, start } = lab();
  await expect(start()).resolves.toContain('2 号 Setup');
  await expect(start()).resolves.toContain('3 号 TBLINK MIDI');
  expect(desk.commands()).toHaveLength(2);
  expect(desk.lines.every(line => Buffer.byteLength(line) <= 900)).toBe(true);
});

test('控台暂停 Lua 解压时接着核对，完整解压前不写文件和导入插件', async () => {
  const { desk, start } = lab();
  desk.lua(`local create=coroutine.create
    coroutine.create=function(fn) return create(function()
      for i=1,3 do
        assert(next(FAKE.files)==nil and #FAKE.log==0)
        coroutine.yield()
      end
      return fn()
    end) end`);
  await expect(start()).resolves.toContain('3 号 TBLINK MIDI');
  expect(desk.commands()).toHaveLength(2);
});

test('取消、切换 Show、已有旧插件都不会导入', async () => {
  const { desk, start } = lab();
  await expect(start(() => false)).resolves.toBeNull();
  await expect(start(() => { desk.lua("FAKE.vars.SHOWFILE='changed'"); return true; })).rejects.toThrow('Show changed');
  desk.lua("FAKE.vars.SHOWFILE='tblink_fake_show'");
  desk.set('Plugin 8', { label: 'TBLINK MIDI' });
  await expect(start()).rejects.toThrow('Older MIDI plugin');
  expect(desk.commands()).toHaveLength(0);
  expect(desk.state().toString()).not.toContain('/fake/plugins');
});

test('没有读回第一个插件时不导入第二个，也不报告成功', async () => {
  const { desk, start } = lab();
  desk.lua('gma.cmd=function(cmd) FAKE.log[#FAKE.log+1]=cmd end');
  await expect(start()).rejects.toThrow('Import unconfirmed');
  expect(desk.commands()).toHaveLength(1);
});

test('只允许指定目标，不接受脚本或外部路径', () => {
  for (const extra of [{ script: 'test' }, { path: 'plugins' }, { connection: -1 }]) {
    expect(ma2PluginInstallSchema.safeParse({ ...target, ...extra }).success).toBe(false);
  }
  expect(ma2PluginInstallSchema.safeParse({ kind: 'usb', path: 'test' }).success).toBe(false);
});

test('本地插件文件重复写入无变化，遇到同名冲突不覆盖', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tb-midi-'));
  try {
    const copy = () => writeMidiFiles(files, root, () => undefined);
    expect(await copy()).toBe(await copy());
    const dir = join(root, 'plugins');
    const names = await readdir(dir);
    expect(names).toHaveLength(4);
    const file = join(dir, names[0]!);
    await writeFile(file, '保留');
    await expect(copy()).rejects.toThrow('同名文件');
    expect(await readFile(file, 'utf8')).toBe('保留');
  } finally { await rm(root, { recursive: true, force: true }); }
});
