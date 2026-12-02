import { expect, it, vi } from 'vitest';
import { readMa2NativeLibrary, readNativeCueChunks } from './ma2-native-library';
import type { Ma2OnpcBridge } from './ma2-onpc-bridge';
import type { Ma2Telnet } from './ma2-telnet';
import type { Ma2ReadProgressUpdate } from '@tb/schema';
import { showMovingWhen, showRunning, showStopped } from './fixtures/show-gates';
import { SHOW_WAIT_CLOCK_MOVING } from '@tb/core/link';
import { Ma2LuaConsole } from './fixtures/ma2-lua-console';

const directory = { show: '实机工程', generation: '1', version: '3.3.4.3', entries: [{ target: 7, name: '灯光序列 7 7' }] };
function connection(replies: string[]): Pick<Ma2Telnet, 'command'> {
  return { command: vi.fn<Ma2Telnet['command']>((line, match) => {
    const prefix = /TBLINK_CUES_[a-f0-9]{32}:/.exec(line)?.[0];
    const reply = replies.shift();
    if (!reply) throw new Error('缺少测试响应');
    const lines = reply.match(/.{1,700}/g)?.map((chunk, index) => `${prefix}${index * 700 + 1}:${chunk}\n`).join('');
    const response = match(`${lines}${prefix}END:${reply.length}\n`);
    if (response === null) throw new Error('测试响应无效');
    return Promise.resolve(response);
  }) };
}
it('轻量读取保留真实索引、小数 Cue 和中文名，明确灯具详情未读取', async () => {
  const row = `3;${Buffer.from('灯光序列 7').toString('hex')};1,1.25,${Buffer.from('开场').toString('hex')};2,7.5,${Buffer.from('收尾').toString('hex')}`;
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify(directory));
  const library = await readMa2NativeLibrary(connection([row, row]), { request }, showStopped);
  expect(library.sequences[0]?.cues).toEqual([{ index: 1, number: '1.250', name: '开场' }, { index: 2, number: '7.500', name: '收尾' }]);
  expect(library.sequences[0]?.name).toBe('灯光序列 7');
  expect(library.fixtureDetails).toBe('unavailable');
  expect(request.mock.calls.map(call => call[0])).toEqual(['LISTSEQ', 'LISTSEQ']);
});

it('分段读取超过控台单行长度的中文名称，保留全部 100 个 Cue', async () => {
  const replies: string[] = [];
  for (let offset = 0; offset < 101; offset += offset ? 128 : 32) {
    const rows = Array.from({ length: Math.min(offset ? 128 : 32, 101 - offset) }, (_, index) => offset + index)
      .filter(index => index > 0).map(index => `${index},${index},${Buffer.from(`${index} 暖场灯光测试`).toString('hex')}`);
    const reply = `101;;${rows.join(';')}`;
    replies.push(reply, reply);
  }
  const result = await readMa2NativeLibrary(connection(replies), { request: vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify({ ...directory, version: '3.7.0.5' })) }, showStopped);
  expect(result.errors).toEqual([]);
  expect(result.sequences[0]?.cues).toHaveLength(100);
  expect(result.sequences[0]?.cues.at(-1)).toEqual({ index: 100, number: '100.000', name: '100 暖场灯光测试' });
});

it('收到结束标记前等待，截断或缺失分段不能冒充完整目录', () => {
  expect(readNativeCueChunks('TBLINK_TEST:1:abc\n', 'TBLINK_TEST:')).toBeNull();
  expect(() => readNativeCueChunks('TBLINK_TEST:1:abc\nTBLINK_TEST:END:4\n', 'TBLINK_TEST:')).toThrow('没有传完');
  expect(() => readNativeCueChunks('TBLINK_TEST:END:701\n', 'TBLINK_TEST:')).toThrow('没有传完');
});
it('读取期间 Cue 改变时拒绝不一致列表', async () => {
  const result = await readMa2NativeLibrary(connection(['2;;1,1,61', '2;;1,2,61']), { request: vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify(directory)) }, showStopped);
  expect(result.sequences).toEqual([]);
  expect(result.errors).toHaveLength(1);
  expect(result.errors[0]?.sequence).toBe(7);
  expect(result.errors[0]?.message).toContain('发生变化');
});
it('播放状态阻止发送任何素材读取命令', async () => {
  const peer = connection([]);
  await expect(readMa2NativeLibrary(peer, { request: vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify(directory)) }, showRunning)).rejects.toThrow(SHOW_WAIT_CLOCK_MOVING);
  expect(peer.command).not.toHaveBeenCalled();
});
it('一条序列损坏保留错误并继续其他序列，不把整个素材库清空', async () => {
  const two = { ...directory, entries: [...directory.entries, { target: 8, name: '可用序列' }] };
  const updates: Ma2ReadProgressUpdate[] = [];
  const result = await readMa2NativeLibrary(connection(['missing/2;;1,1.1,61', 'missing/2;;1,1.1,61']), { request: vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify(two)) }, showStopped, update => { updates.push(update); });
  expect(result.sequences[0]?.sequence).toBe(8);
  expect(result.sequences[0]?.cues[0]?.number).toBe('1.100');
  expect(result.errors[0]?.sequence).toBe(7);
  expect(updates.find(update => update.libraryError)?.libraryError?.sequence).toBe(7);
});
it('读取指定引用时不查询其他序列，不传输灯具数据', async () => {
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify({ ...directory, entries: [...directory.entries, { target: 8, name: '无关序列' }] }));
  const peer = connection(['2;;1,1,61', '2;;1,1,61']);
  const result = await readMa2NativeLibrary(peer, { request }, showStopped, undefined, 'library', undefined, [7]);
  expect(result.sequences.map(entry => entry.sequence)).toEqual([7]); expect(peer.command).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(call => call[0] === 'LISTSEQ')).toBe(true);
});
it('每条序列经双读核对后立即报告，取消后不再读取下一条', async () => {
  const two = { ...directory, entries: [{ target: 7, name: '第一条' }, { target: 8, name: '第二条' }] };
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify(two));
  const peer = connection(['2;;1,1,61/2;;1,1,62', '2;;1,1,61/2;;1,1,62']);
  const controller = new AbortController();
  const updates: Ma2ReadProgressUpdate[] = [];
  await expect(readMa2NativeLibrary(peer, { request }, showStopped, update => {
    updates.push(update);
    if (update.sequences?.length) controller.abort();
  }, 'library', controller.signal)).rejects.toThrow('已取消');
  expect(updates.find(update => update.sequences?.length)?.sequences?.[0]?.cues[0]?.name).toBe('a');
  expect(peer.command).toHaveBeenCalledTimes(2);
  expect(updates[0]).toMatchObject({ completed: 0, total: 3, show: '实机工程' });
});

it('序列标签跨分页改变时拒绝混合快照，不截掉名称本身的数字', async () => {
  const oldPage = `33;${Buffer.from('灯光 2026').toString('hex')};1,1,61`;
  const changedPage = `33;${Buffer.from('灯光 2027').toString('hex')};32,32,62`;
  const result = await readMa2NativeLibrary(connection([oldPage, oldPage, changedPage, changedPage]), { request: vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify(directory)) }, showStopped);
  expect(result.sequences).toEqual([]);
  expect(result.errors[0]?.message).toContain('序列名称发生变化');
});

it('最终复核时开始播放与目录真的变化分别报告，不把播放误报成控台改动', async () => {
  const row = `1;${Buffer.from('灯光序列 7').toString('hex')};1,1,${Buffer.from('开场').toString('hex')}`;
  let playing = false;
  const request = vi.fn<Ma2OnpcBridge['request']>().mockImplementation(() => Promise.resolve(JSON.stringify(directory)));
  request.mockImplementationOnce(() => Promise.resolve(JSON.stringify(directory))).mockImplementationOnce(() => { playing = true; return Promise.resolve(JSON.stringify(directory)); });
  await expect(readMa2NativeLibrary(connection([row, row]), { request }, showMovingWhen(() => playing))).rejects.toThrow(new RegExp(`^${SHOW_WAIT_CLOCK_MOVING}.*还没核对控台序列目录`));
  const changed = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify(directory)).mockResolvedValueOnce(JSON.stringify({ ...directory, entries: [...directory.entries, { target: 8, name: '新序列' }] }));
  await expect(readMa2NativeLibrary(connection([row, row]), { request: changed }, showStopped)).rejects.toThrow('控台的 Show 或序列有变化');
});

it('695 个短序列按组双读，一共 44 条 Cue 查询；每条序列仍独立核对', async () => {
  const entries = Array.from({ length: 695 }, (_, index) => ({ target: index + 1, name: String(index + 1) }));
  const replies: string[] = [];
  for (let index = 0; index < entries.length; index += 32) {
    const rows = entries.slice(index, index + 32).map(entry => `2;;1,${entry.target},61`).join('/');
    replies.push(rows, rows);
  }
  const peer = connection(replies);
  const result = await readMa2NativeLibrary(peer, { request: vi.fn().mockResolvedValue(JSON.stringify({ ...directory, entries })) }, showStopped);
  expect(result.errors).toEqual([]);
  expect(result.sequences.map(item => item.cues[0]!.number)).toEqual(entries.map(entry => entry.target + '.000'));
  expect(peer.command).toHaveBeenCalledTimes(44);
});

it('32 个五位数编号中夹有长中文 Cue，超出组内容量的序列单独双读', async () => {
  const console = new Ma2LuaConsole();
  const entries = Array.from({ length: 32 }, (_, index) => ({ target: 99968 + index, name: '序列' + index }));
  const longLabel = '暖场灯光'.repeat(32);
  for (const [index, entry] of entries.entries()) {
    const cues = Array.from({ length: index === 31 ? 20 : 1 }, (_, j) => ({ number: String(j + 1), label: index === 31 ? longLabel : entry.name }));
    console.set('Sequence ' + entry.target, { name: entry.name, label: entry.name, cues });
  }
  const result = await readMa2NativeLibrary(console, { request: vi.fn().mockResolvedValue(JSON.stringify({ ...directory, entries })) }, showStopped);
  expect(result.errors).toEqual([]);
  expect(result.sequences.map(s => s.sequence)).toEqual(entries.map(entry => entry.target));
  expect(result.sequences.at(-1)?.cues).toEqual(Array.from({ length: 20 }, (_, j) => ({ number: `${j + 1}.000`, index: j, name: longLabel })));
  expect(console.lines).toHaveLength(4);
  expect(console.lines.every(line => Buffer.byteLength(line) <= 1024)).toBe(true);
});

it('128 个 Cue 的后续页面太长时从同一位置分段双读，保留每一个编号和名称', async () => {
  const console = new Ma2LuaConsole();
  const cues = Array.from({ length: 166 }, (_, index) => ({ number: String(index + 1), label: index < 32 ? '开场' : '灯'.repeat(110) + index }));
  console.set('Sequence 7', { label: '音乐', cues });
  const result = await readMa2NativeLibrary(console, { request: vi.fn().mockResolvedValue(JSON.stringify(directory)) }, showStopped);
  expect(result.errors).toEqual([]);
  expect(result.sequences[0]?.cues).toEqual(cues.map((cue, index) => ({ index, number: cue.number + '.000', name: cue.label })));
});

it('随软件安装的组件在控台核对两次，只回传一次并分组报告已读序列', async () => {
  const desk = new Ma2LuaConsole();
  const entries = Array.from({ length: 97 }, (_, i) => ({ target: i + 1, name: '灯' + i }));
  for (const item of entries) desk.set('Sequence ' + item.target, { label: item.name, cues: [{ number: '0', label: '' }, { number: '1.125', label: '收尾' }] });
  const updates: Ma2ReadProgressUpdate[] = [];
  const result = await readMa2NativeLibrary(desk, { request: vi.fn().mockResolvedValue(JSON.stringify({ ...directory, entries })) }, showStopped, update => { updates.push(update); }, 'library', undefined, undefined, { bundled: true });
  expect(desk.lines).toHaveLength(2);
  expect(result.errors).toEqual([]);
  expect(result.sequences).toHaveLength(97);
  expect(updates.flatMap(update => update.sequences ?? [])).toEqual(result.sequences);
  expect(updates.filter(update => update.sequences?.length)).toHaveLength(7);
  expect(result.sequences[96]?.cues).toEqual([{ index: 1, number: '1.125', name: '收尾' }]);
});

it('控台同一页的两次读取发现 Cue 改名，保留同组其他序列', async () => {
  const desk = new Ma2LuaConsole();
  for (const number of [7, 8]) desk.set('Sequence ' + number, { label: String(number), cues: [{ number: '2', label: '灯 ' + number }] });
  desk.lua("local o=gma.show.getobj;local label=o.label;local seen=false;o.label=function(h) local s=label(h);if s=='灯 7' then if seen then return '改名' end;seen=true end;return s end");
  const entries = [7, 8].map(target => ({ target, name: String(target) }));
  const result = await readMa2NativeLibrary(desk, { request: vi.fn().mockResolvedValue(JSON.stringify({ ...directory, entries })) }, showStopped, undefined, 'library', undefined, undefined, { bundled: true });
  expect(result.errors.map(error => error.sequence)).toEqual([7]);
  expect(result.errors[0]?.message).toContain('发生变化');
  expect(result.sequences.map(sequence => sequence.sequence)).toEqual([8]);
  expect(desk.lines).toHaveLength(1);
});
