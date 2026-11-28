import { expect, it, vi } from 'vitest';
import { parseMa2ShowSource, readMa2ShowSource, verifyMa2ShowSource } from './ma2-show-probe';
import { Ma2LuaConsole } from './fixtures/ma2-lua-console';
import { ma2MidiInputProbe } from './ma2-capabilities';

it('按实体台双网口或 onPC 的 IP 读取 MIDI TC，同址 3D 和离线站点不参与', () => {
  const desk = new Ma2LuaConsole();
  desk.lua(`FAKE.vars.HOSTIP='2.20.0.1'
    local function station(keys,values)
      local p={};for i,key in ipairs(keys) do p[i-1]=values[i];p[key]=values[i] end
      return {propertyNames=keys,properties=p}
    end
    local host=FAKE.vars.HOSTIP
    local nodes={station({'IP|ETHERCON 1(ETH0)','IP|ETHERCON 2(ETH1)','Version','MIDI TC'},{host,host,'3.3.4.3','TC Slot 2'}),
      station({'IP','Version'},{host,'3.3.4.3'}),station({'IP','Version','MIDI TC'},{host,'','TC Slot 6'})}
    FAKE.objects.NetConfig={children={{children=nodes}}}`);
  const slot = () => desk.lua(ma2MidiInputProbe + ';return slot')[0]?.toString();
  expect(slot()).toBe('TC Slot 2');
  desk.lua("local n=FAKE.objects.NetConfig.children[1].children;n[3].properties.Version='3.7.0.5'");
  expect(slot()).toBe('?');
  desk.lua('table.remove(FAKE.objects.NetConfig.children[1].children,1)');
  expect(slot()).toBe('TC Slot 6');
});

const hex = (value: string): string => `H${Buffer.from(value).toString('hex')}`;
const consoleLine = (show: string, generation: string, version: string, slot?: string) => ({ command: vi.fn<(line: string, match: (text: string) => string | null, beforeSend?: unknown, priority?: string) => Promise<string>>((line, match) => {
  const marker = /TBLINK_SHOWCHECK_[a-f0-9]{32}/.exec(line)?.[0];
  const reply = match(`${marker}:${hex(show)},${hex(generation)},${hex(version)}${slot === undefined ? '' : ':' + slot}\r\n`);
  return reply === null ? Promise.reject(new Error('No response')) : Promise.resolve(reply);
}) });

it('同步核对 Show 时同一条命令也读当前站点的 MIDI 槽，未报告时保持未知', async () => {
  for (const [input, expected] of [['TC Slot 3', 3], ['Off', 0], ['?', null]] as const) {
    const line = consoleLine('带灯', 'g', '3.7', input);
    const received = vi.fn();
    await expect(readMa2ShowSource(line, received)).resolves.toEqual({ show: '带灯', generation: 'g', version: '3.7' });
    expect(line.command).toHaveBeenCalledTimes(1);
    expect(line.command.mock.calls[0]![0]).toContain('MIDI TC');
    expect(received).toHaveBeenCalledWith(expected);
  }
});

it('一条短命令读回 Show、插件会话和版本，中文 Show 名不走样', async () => {
  const line = consoleLine('12号直播间', '1234.5', '3.3.4.3');
  await expect(readMa2ShowSource(line)).resolves.toEqual({ show: '12号直播间', generation: '1234.5', version: '3.3.4.3' });
  const [command, , , priority] = line.command.mock.calls[0]!;
  // The native command line consumes $, | and ^; a second double quote would end the Lua string.
  expect(command.slice(5, -1)).not.toMatch(/["$|^]/);
  expect(priority).toBe('playback');
});

it('回答看不懂就报错，不当成 Show 没变', () => {
  expect(() => parseMa2ShowSource('H41,H42')).toThrow('无法识别');
  expect(() => parseMa2ShowSource('test|one|3.3')).toThrow('无法识别');
  expect(parseMa2ShowSource('H,H,H')).toEqual({ show: '', generation: '', version: '' });
});

it('Show、插件会话或版本变了就停，插件没在运行时说明', async () => {
  const expected = { show: 'test', generation: 'one', version: '3.3.4.3' };
  await expect(verifyMa2ShowSource(consoleLine('test', 'one', '3.3.4.3'), expected)).resolves.toBeUndefined();
  await expect(verifyMa2ShowSource(consoleLine('other', 'one', '3.3.4.3'), expected)).rejects.toThrow('Show 或连接变了');
  await expect(verifyMa2ShowSource(consoleLine('test', 'two', '3.3.4.3'), expected)).rejects.toThrow('Show 或连接变了');
  await expect(verifyMa2ShowSource(consoleLine('test', '', '3.3.4.3'), expected)).rejects.toThrow('插件没在运行');
});
