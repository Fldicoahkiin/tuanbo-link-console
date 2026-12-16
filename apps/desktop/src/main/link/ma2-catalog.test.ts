import { inspectMa2SequenceXml } from './ma2-timecode-xml';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { Ma2LuaConsole } from './fixtures/ma2-lua-console';
import { readMa2CatalogPage } from './ma2-catalog-page';
import { readMa2Catalog } from './ma2-catalog';
import { Ma2OnpcBridge } from './ma2-onpc-bridge';
import { SHOW_WAIT_CLOCK_MOVING, isShowWait, type ShowState } from '@tb/core/link';
import { idleShow, runningShow, showPaused, showReader, showRunning, showStopped } from './fixtures/show-gates';

const tc = readFileSync(new URL('./fixtures/ma2-timecode-fractional-3.3.xml', import.meta.url), 'utf8');
const seq = readFileSync(new URL('./fixtures/ma2-sequence-fractional-3.3.xml', import.meta.url), 'utf8').match(/<Sequ\s[\s\S]*?<\/Sequ>/)?.[0];
if (!seq) throw new Error('测试 Sequence 缺失');
const snapshot = tc.replace('</MA>', `${seq}</MA>`);
const directory = { show: '现场', generation: 'session', version: '3.3.4.3', entries: [{ target: 9902, name: '小数 Cue' }] };

it('整理扫描保留稀疏编号、选曲辅助线和失败项，不读取序列或返回可导入的编排', async () => {
  const pool = JSON.stringify({ ...directory, entries: [{ target: 2, name: '故障' }, ...directory.entries,
    { target: 99999, name: '选曲', internal: true }] });
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(pool)
    .mockRejectedValueOnce(new Error('无法读取')).mockResolvedValueOnce(tc)
    .mockResolvedValueOnce(tc.replace('index="9901"', 'index="99998"')).mockResolvedValueOnce(pool);
  const result = await readMa2Catalog({ request }, showStopped, undefined, undefined, undefined, { inventory: true });
  expect(result.directory.entries[2]?.internal).toBe(true);
  expect(result.entries.map(entry => entry.target)).toEqual([2, 9902, 99999]);
  expect(result.entries[0]).toMatchObject({ error: '无法读取', eventCount: null });
  expect(result.entries[1]).toMatchObject({ eventCount: 2, inventory: { tracks: 1, actions: ['Goto'], executors: ['99.219'], sequences: [9901] } });
  expect(result.entries[2]?.inventory?.fingerprint).toHaveLength(64);
  expect(result.entries[2]?.nativeTimeline?.tracks[0]?.subtracks[0]?.events).toHaveLength(2);
  expect(result.entries.every(entry => !entry.preview && !entry.sourceXml && !entry.events.length)).toBe(true);
  expect(request.mock.calls.map(call => call[0])).toEqual(['LIST', 'READ', 'READ', 'READ', 'LIST']);
  request.mockReset().mockResolvedValue(pool);
  const songs = await readMa2Catalog({ request }, showStopped, undefined, undefined, undefined, { targets: [] });
  expect(songs.directory.entries.map(entry => entry.target)).toEqual([2, 9902]);
});

it('整理时分批读取完整目录，换 Show 后标明结果没有确认', async () => {
  const entries = Array.from({ length: 69 }, (_, index) => ({ target: 1000 + index * 100, name: '测试' }));
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify({ ...directory, entries }))
    .mockResolvedValueOnce(JSON.stringify({ ...directory, entries, generation: 'other' }));
  const readPage = vi.fn((numbers: number[]) => Promise.resolve(new Map(numbers.map(n => [n, { xml: tc.replace('index="9901"', `index="${n - 1}"`) }]))));
  const result = await readMa2Catalog({ request }, showStopped, undefined, undefined, undefined, { inventory: true, readPage });
  expect(result.entries.filter(row => row.inventory)).toHaveLength(69);
  expect(readPage.mock.calls.flatMap(([numbers]) => numbers)).toEqual(entries.map(row => row.target));
  expect(result.sourceUnverified).toBe(true);
  expect(result.incomplete).toContain('目录');
});

it('查看单条原始时间线保留静音、推杆、控台设定时长之外的事件和小数 Cue，不走节目导入', async () => {
  const xml = readFileSync(new URL('./fixtures/ma2-timecode-master-3.3.xml', import.meta.url), 'utf8');
  const pool = JSON.stringify({ ...directory, entries: [{ target: 1, name: '别的节目' }, ...directory.entries] });
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(pool).mockResolvedValueOnce(xml)
    .mockResolvedValueOnce(xml.replace('</MA>', `${seq}</MA>`)).mockResolvedValueOnce(pool);
  const result = await readMa2Catalog({ request }, showStopped, undefined, undefined, undefined, { inventory: 9902 });
  expect(result.entries).toHaveLength(1);
  const row = result.entries[0]!;
  expect(row.preview).toBeUndefined();
  expect(row.sourceXml).toBe(xml);
  expect(row.length).toBe('17');
  expect(row.events.map(e => e.cue)).toEqual(['9901 / 1.250', '9901 / 7.500', null, null]);
  const track = row.nativeTimeline?.tracks[0];
  expect(track?.attributes.muted).toBe('true');
  expect(track?.subtracks[0]?.events[1]?.attributes.time).toBe('45');
  expect(track?.subtracks[1]?.events[1]?.attributes.fader_level).toBe('0.755');
  expect(request.mock.calls.map(([op, target]) => [op, target])).toEqual([['LIST', 1], ['READ', 9902], ['SNAPSHOT', 9902], ['LIST', 1]]);
});

it('补读前校验来源，换 Show 不覆盖已有检查点；落盘失败不报告已保存', async () => {
  const checkpoint = vi.fn().mockRejectedValue(new Error('磁盘已满'));
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValue(JSON.stringify(directory));
  await expect(readMa2Catalog({ request }, showStopped, undefined, undefined, undefined, { checkpoint, expectedSource: { ...directory, show: '其他 Show' } })).rejects.toThrow('Show');
  expect(checkpoint).not.toHaveBeenCalled();
  const progress = vi.fn();
  await expect(readMa2Catalog({ request }, showStopped, undefined, progress, undefined, { checkpoint })).rejects.toThrow('磁盘已满');
  expect(progress).not.toHaveBeenCalled();
});

it('目录扫描解析实际小数 Cue 编号，保留原始时间和执行器，只读且前后核对目录', async () => {
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify(directory)).mockResolvedValueOnce(tc).mockResolvedValueOnce(snapshot).mockResolvedValueOnce(JSON.stringify(directory));
  const result = await readMa2Catalog({ request }, showStopped);
  expect(result.entries[0]).toMatchObject({ target: 9902, eventCount: 2, error: null });
  expect(result.entries[0]?.events.map(event => event.cue)).toEqual(['9901 / 1.250', '9901 / 7.500']);
  expect(request.mock.calls.map(call => call[0])).toEqual(['LIST', 'READ', 'SNAPSHOT', 'LIST']);
  expect(result.entries[0]?.length).toBeNull();
});
it('读取控台节目长度（MA2 属性 lenght，30 Hz）', async () => {
  const sized = tc.replace('<Timecode index="9901"', '<Timecode lenght="6000" index="9901"');
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify(directory)).mockResolvedValueOnce(sized).mockResolvedValueOnce(sized.replace('</MA>', `${seq}</MA>`)).mockResolvedValueOnce(JSON.stringify(directory));
  expect((await readMa2Catalog({ request }, showStopped)).entries[0]?.length).toBe('6000');
});
it('对象读取失败仍列出，不把部分结果冒充完整成功，不自动重试', async () => {
  const request = vi.fn().mockResolvedValueOnce(JSON.stringify(directory)).mockRejectedValueOnce(new Error('对象被删除')).mockResolvedValueOnce(JSON.stringify(directory));
  const result = await readMa2Catalog({ request }, showStopped);
  expect(result.entries[0]).toMatchObject({ eventCount: null, error: '对象被删除' });
  expect(request).toHaveBeenCalledTimes(3);
});
it('换 Show 或开始播放使扫描失败，重复目录编号被拒绝', async () => {
  const request = vi.fn().mockResolvedValueOnce(JSON.stringify(directory)).mockResolvedValueOnce(tc).mockResolvedValueOnce(snapshot).mockResolvedValueOnce(JSON.stringify({ ...directory, show: '其他 Show' }));
  const partial = await readMa2Catalog({ request }, showStopped);
  expect(partial.incomplete).toContain('Show'); expect(partial.entries[0]?.sourceXml).toBe(tc);
  request.mockReset().mockResolvedValue(JSON.stringify(directory));
  await expect(readMa2Catalog({ request }, showRunning)).rejects.toThrow(SHOW_WAIT_CLOCK_MOVING);
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValue(JSON.stringify({ ...directory, entries: [...directory.entries, ...directory.entries] }));
  await expect(readMa2Catalog({ request }, showStopped)).rejects.toThrow('重复');
});
it.skipIf(!process.env.MA2_ONPC_CATALOG_ACCEPTANCE)('真实 onPC 扫描目录及已录制小数 Cue', async () => {
  const bridge = new Ma2OnpcBridge(process.env.MA2_ONPC_DATA_DIRECTORY ?? '', showStopped);
  const result = await readMa2Catalog(bridge, showStopped);
  const owned = result.entries.find(entry => entry.target === 9902);
  expect(owned?.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
  expect(owned?.error).toBeNull();
  expect(owned?.events.map(event => event.cue)).toEqual(['9901 / 1.250', '9901 / 7.500']);
  expect(result.entries.find(entry => entry.target === 9903)?.eventCount).toBe(0);
}, 180000);

it('网络扫描复用已核对的 Cue 目录，不下载完整灯具快照', async () => {
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify(directory)).mockResolvedValueOnce(tc).mockResolvedValueOnce(tc).mockResolvedValueOnce(JSON.stringify(directory));
  const metadata = inspectMa2SequenceXml(snapshot);
  const result = await readMa2Catalog({ request }, showStopped, metadata);
  expect(result.entries[0]?.events.map(event => event.cue)).toEqual(['9901 / 1.250', '9901 / 7.500']);
  expect(result.entries[0]?.error).toBeNull();
  expect(request.mock.calls.map(call => call[0])).toEqual(['LIST', 'READ', 'READ', 'LIST']);
});
it('时间线扫描只按真实对象完成数推进，目录复核后才到终点', async () => {
  const progress: { completed: number; total: number; detail: string }[] = [];
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify(directory)).mockResolvedValueOnce(tc).mockResolvedValueOnce(tc).mockResolvedValueOnce(JSON.stringify(directory));
  await readMa2Catalog({ request }, showStopped, inspectMa2SequenceXml(snapshot), update => progress.push(update));
  expect(progress.map(value => [value.completed, value.total])).toEqual([[0, 2], [1, 2], [1, 2], [2, 2]]);
  expect(progress.at(-1)?.detail).toBe('时间线目录检查完毕');
});

it('暂停时照常读完控台（2026-11-10 第 3 题）', async () => {
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify(directory)).mockResolvedValueOnce(tc).mockResolvedValueOnce(snapshot).mockResolvedValueOnce(JSON.stringify(directory));
  const result = await readMa2Catalog({ request }, showPaused);
  expect(result.incomplete).toBeUndefined();
  expect(result.entries[0]).toMatchObject({ target: 9902, error: null });
  expect(request.mock.calls.map(call => call[0])).toEqual(['LIST', 'READ', 'SNAPSHOT', 'LIST']);
});

it('读到一半节目开始走：读完的留在检查点，下一条之前停住，抛等待并写明做到哪了（02 §4.4）', async () => {
  const two = { ...directory, entries: [{ target: 9902, name: '小数 Cue' }, { target: 9903, name: '下一首' }] };
  let show: ShowState = idleShow;
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify(two)).mockResolvedValueOnce(tc).mockResolvedValueOnce(snapshot);
  const saved: number[] = [];
  const checkpoint = vi.fn((_catalog: unknown, entry?: { target: number }) => { if (entry) { saved.push(entry.target); show = runningShow; } return Promise.resolve(); });
  const reading = readMa2Catalog({ request }, showReader(() => show), undefined, undefined, undefined, { checkpoint });
  await expect(reading).rejects.toThrow(`${SHOW_WAIT_CLOCK_MOVING}暂停或停止后再读取控台。已读完 1/2 条时间线，接着读会从没读的开始。`);
  await reading.catch((error: unknown) => expect(isShowWait(error)).toBe(true));
  expect(saved).toEqual([9902]);
  expect(request.mock.calls.map(call => [call[0], call[1]])).toEqual([['LIST', 1], ['READ', 9902], ['SNAPSHOT', 9902]]);
});

it('时间线都读完、核对目录之前节目开始走：保留结果，标成没确认，不再发目录读取', async () => {
  let show: ShowState = idleShow;
  const request = vi.fn<Ma2OnpcBridge['request']>().mockResolvedValueOnce(JSON.stringify(directory)).mockResolvedValueOnce(tc).mockImplementationOnce(() => { show = runningShow; return Promise.resolve(snapshot); });
  const result = await readMa2Catalog({ request }, showReader(() => show));
  expect(result.sourceUnverified).toBe(true);
  expect(result.incomplete?.startsWith(SHOW_WAIT_CLOCK_MOVING)).toBe(true);
  expect(result.entries[0]).toMatchObject({ target: 9902, error: null });
  expect(request).toHaveBeenCalledTimes(3);
});

it('一组时间线共用一次引用读取，期间被改的对象单独报错，清理导出文件', async () => {
  const desk = new Ma2LuaConsole();
  const other = tc.replace('<Timecode index="9901"', '<Timecode index="9902"');
  desk.set('Timecode 9902', { xml: tc });
  desk.set('Timecode 9903', { xml: other });
  const request = vi.fn().mockResolvedValue(JSON.stringify({ ...directory, entries: [9902, 9903, 9904].map(target => ({ target, name: String(target) })) }));
  const prefetch = vi.fn(() => { desk.set('Timecode 9903', { xml: other.replace('<Timecode index="9902"', '<Timecode offset="3000" index="9902"') }); return Promise.resolve(); });
  const result = await readMa2Catalog({ request }, showStopped, inspectMa2SequenceXml(snapshot), undefined, undefined, { readPage: numbers => readMa2CatalogPage(desk, numbers, () => undefined, prefetch, () => undefined) });
  expect(prefetch).toHaveBeenCalledExactlyOnceWith([9901]);
  expect(desk.lines).toHaveLength(2);
  expect(result.entries[0]?.events.map(event => event.cue)).toEqual(['9901 / 1.250', '9901 / 7.500']);
  expect(result.entries[1]?.error).toContain('发生变化');
  expect(result.entries[2]?.error).toContain('9904');
  expect(desk.exportFiles()).toEqual([]);
});

it('连续扫描逐条重新导出，未变的时间线只回确认，改过的时间线和引用按本次读回', async () => {
  const desk = new Ma2LuaConsole();
  const other = tc.replace('<Timecode index="9901"', '<Timecode index="9902"');
  desk.set('Timecode 9902', { xml: tc });
  desk.set('Timecode 9903', { xml: other });
  const sizes: number[] = [];
  const prefetch = vi.fn(() => Promise.resolve());
  const scan = () => readMa2CatalogPage(desk, [9902, 9903], () => undefined, prefetch, bytes => sizes.push(bytes));
  const first = await scan();
  const next = await scan();
  expect(next).toEqual(first);
  expect(next.get(9902)).not.toBe(first.get(9902));
  expect(sizes[2]).toBe('9902,same/9903,same'.length);
  expect(sizes[2]).toBeLessThan(sizes[0]! / 100);
  desk.set('Timecode 9903', { xml: other.replace('<Timecode index="9902"', '<Timecode offset="3000" index="9902"') });
  const changed = await scan();
  expect(changed.get(9902)).toEqual(first.get(9902));
  const current = changed.get(9903);
  if (!current || current instanceof Error) throw new Error('改过的时间线未读回');
  expect(current.xml).toContain('offset="3000"');
  expect(current.verified).toContain('offset="3000"');
  expect(prefetch).toHaveBeenCalledTimes(3);
  expect(desk.commands().filter(cmd => cmd.startsWith('Export Timecode '))).toHaveLength(12);
  desk.lua("FAKE.vars.SHOWFILE='another_show'");
  await scan();
  expect(sizes[6]).toBeGreaterThan(sizes[2]!);
  expect(desk.exportFiles()).toEqual([]);
});
