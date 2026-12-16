import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bridgeSource, Ma2LuaConsole, singleRunBridgeSource } from './fixtures/ma2-lua-console';
import { Ma2NetworkWire } from './ma2-network-wire';
import { readMa2MtcRanges } from './ma2-timeline-edit';
import { ma2Lane, Ma2OnpcBridge, parseMa2Ping, type Ma2Lane, type Ma2Operation } from './ma2-onpc-bridge';
import { ensureMa2NetworkBridge } from './ma2-bridge-installer';
import { showStopped } from './fixtures/show-gates';
import { ma2ResponseLine } from './ma2-telnet';
import { ma2PoolRouteSchema, ma2ObjectDirectorySchema, ma2TimecodeRangesSchema } from '@tb/schema';

// The real tools/ma2/tblink_bridge.lua runs here in a Lua 5.3 interpreter against a fake console
// (fixtures/ma2-fake-console.lua). The baseline is the plugin as it was before it answered step by
// step (fixtures/tblink_bridge.single-run.lua): the same requests must give the same answers, run
// the same console commands in the same order and leave the same persistent files and objects.

const hex = (text: string): string => Buffer.from(text).toString('hex');
const requestId = (index: number): string => index.toString(16).padStart(32, 'c');

it('修改 MTC 时用真实连接组件读回全目录和同一个控台会话', async () => {
  const desk = new Ma2LuaConsole();
  show(desk);
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const directory = ma2ObjectDirectorySchema.parse(JSON.parse(await bridge.request('LIST', 1)));
  const ranges = await readMa2MtcRanges(bridge);
  const checked = await readMa2MtcRanges(bridge, undefined, [9902]);
  expect(checked).toMatchObject({ ...ranges, selectorReady: false });
  expect(ranges.generation).toBe(directory.generation);
  expect(ranges.show).toBe(directory.show);
  expect(ranges.entries.map(entry => entry.target)).toEqual(directory.entries.map(entry => entry.target));
});

it('缩短时间线预检后，刚写入时点播放或停止同步仍读回这一笔，原生 Import 只执行一次', async () => {
  const desk = new Ma2LuaConsole();
  show(desk);
  const abort = new AbortController();
  const wire = new Ma2NetworkWire({ command: async (line, match) => {
    const reply = await desk.command(line, match);
    if (desk.commands().some(command => command.startsWith('Import '))) abort.abort(new Error('开始播放'));
    return reply;
  } }, false, undefined, true);
  const baseline = await wire.exchange(requestId(1), 'SNAPSHOT', 9902, '', () => undefined);
  const desired = timecodeXml(9902, [[9901, 1]]);
  const reply = await wire.exchange(requestId(2), 'SYNC', 9902, syncBody(baseline, desired), () => undefined, abort.signal);
  expect(reply).toMatch(/^SNAPSHOT\n/);
  expect(reply).toContain('<Sequ index="9900"');
  expect(wire.hasSnapshot(9902, reply.slice('SNAPSHOT\n'.length))).toBe(true);
  expect(desk.commands().filter(command => command.startsWith('Import '))).toHaveLength(1);
});

it('第一轨补收回执时重新核对原生 Cue，前面插入 Cue 不影响确认，同号换内容不会误报成功', async () => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk);
  const owner = 'a'.repeat(64), key = 'b'.repeat(64);
  const [show, generation] = desk.lua("return gma.show.getvar('SHOWFILE'), TBLINK_BRIDGE_GENERATION");
  const request = [owner, show!.toString('hex'), generation!.toString('hex'), '1.101', '9', `${key} 0 0`].join('\n');
  desk.set('Timecode 7', { xml: '<MA><Timecode><Track index="0"><Object><No>30</No><No>1</No><No>1</No><No>101</No></Object></Track></Timecode></MA>' });
  desk.set('Executor 1.101', { xml: '<MA><Exec><Assignment name="Song"><No>25</No><No>1</No><No>9</No></Assignment></Exec></MA>' });
  desk.set('Sequence 9 Cue 7', { number: '7' });
  const setCue = (index: number, part: string) => {
    const cue = `<Cue index="${index}"><Number number="7" sub_number="0"/>${part}</Cue>`;
    desk.set('Sequence 9', { xml: `<MA major_vers="3"><Sequ index="8">${cue}</Sequ></MA>` });
    desk.set('Sequence 9 Cue 7', { number: '7', xml: `<MA major_vers="3">${cue}</MA>` });
  };
  const part = '<CuePart index="0"/>';
  setCue(1, part);
  desk.lua("FAKE.files[FAKE.vars.PATH .. '/importexport/tblink_first_' .. OWNER .. '_9.txt'] = KEY .. ' 7 pending\\n'", { OWNER: owner, KEY: key });
  const run = (id: number) => wire.exchange(requestId(id), 'FIRSTCUES', 7, request, () => undefined);
  expect(JSON.parse(await run(1))).toMatchObject({ cues: ['7'], backupFile: null });
  setCue(2, part);
  const before = desk.commands().length;
  expect(JSON.parse(await run(2))).toMatchObject({ cues: ['7'], backupFile: null });
  expect(desk.commands().slice(before).filter(line => line.startsWith('Export Sequence '))).toEqual([
    `Export Sequence 9 Cue 7 "tblink_first_${requestId(2)}_read" /o`
  ]);
  setCue(2, '<CuePart index="0" name="现场改过"/>');
  await expect(run(3)).rejects.toThrow('Cue 内容已经改变');
  expect(desk.commands().every(command => command.startsWith('Export '))).toBe(true);
});
const timecodeXml = (target: number, cues: Array<[number, number]>, name = `TC${target}`): string => `<?xml version="1.0" encoding="utf-8"?>
<MA major_vers="3" minor_vers="3" stream_vers="4">
\t<Info datetime="@EXPORT@" showfile="tblink_fake_show" />
\t<Timecode index="${target - 1}" name="${name}" offset="0" lenght="${30 * (cues.length + 1)}" slot="TC Slot 1" frame_format="30 FPS">
\t\t<Track index="0" active="true"><SubTrack index="0">${cues.map(([sequence, cue], index) => `<Event index="${index}" time="${15 * (index + 1)}" command="Goto" pressed="true" step="1"><Cue name="Cue ${cue}"><No>1</No><No>${sequence}</No><No>${cue}</No></Cue></Event>`).join('')}</SubTrack></Track>
\t</Timecode>
</MA>
`;
const sequenceXml = (number: number, color = '', extra = ''): string => `<?xml version="1.0" encoding="utf-8"?>
<MA major_vers="3" minor_vers="3" stream_vers="4">
\t<Info datetime="@EXPORT@" />
\t<Sequ index="${number - 1}" name="序列 ${number}">${color ? `<Appearance Color="${color}" />` : ''}
\t\t<Cue index="1"><Number number="1" sub_number="0" /><CuePart index="0" name="一"/><CueDatas><CueData value="1"/></CueDatas></Cue>
\t\t<Cue index="2"><Number number="2" sub_number="500" /><CuePart index="0" name="二"/><CueDatas><CueData value="2"/></CueDatas></Cue>${extra}
\t</Sequ>
</MA>
`;
it('大素材序列只传所选 Cue，时间线写前仍能发现其他 Cue 的灯具值变化', async () => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk);
  const original = sequenceXml(99).replace('<CueData value="1"/>', '<CueData value="1"/>'.repeat(16000));
  const timeline = timecodeXml(5, [[99, 2]]);
  desk.set('Timecode 5', { xml: timeline });
  desk.set('Sequence 99', { xml: original });
  const cue = await wire.exchange(requestId(1), 'SEQCUES', 99, '2.500', () => undefined);
  expect(cue).toContain('<CueData value="2"/>');
  expect(cue).not.toContain('<CueData value="1"/>');
  const snap = await wire.exchange(requestId(2), 'SNAPSHOT', 5, '', () => undefined);
  expect(snap.length).toBeLessThan(4096);
  expect(snap).toContain('sub_number="500"');
  desk.set('Sequence 99', { xml: original.replace('value="1"', 'value="9"') });
  await expect(wire.exchange(requestId(3), 'SYNC', 5, syncBody(snap, timeline), () => undefined)).rejects.toThrow('Timecode or Sequence changed after preview');
  expect(desk.commands().some(command => command.startsWith('Import '))).toBe(false);
  const fresh = await wire.exchange(requestId(4), 'SNAPSHOT', 5, '', () => undefined);
  await expect(wire.exchange(requestId(5), 'SYNC', 5, syncBody(fresh, timeline), () => undefined)).resolves.toContain('<Timecode');
});

it('整首序列按原生字节分段取回，只有收全后才保留请求的备份', async () => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk);
  const xml = sequenceXml(99).replace('<CueData value="1"/>', '<CueData value="现场"/>\r\n'.repeat(45000));
  desk.set('Sequence 99', { xml });
  const first = requestId(1);
  const file = (id: string): string => '/fake/importexport/tblink_library_' + id + '.xml';
  const saved = await wire.exchange(first, 'SEQUENCE', 99, 'keep', () => undefined);
  expect(desk.file(file(first))?.toString()).toBe(saved);
  expect(saved.replace(/<Info[^>]*\/>/, '')).toBe(xml.replace(/<Info[^>]*\/>/, ''));
  expect(desk.lines.some(line => line.includes("'readbatch'"))).toBe(true);
  const controller = new AbortController();
  await expect(wire.exchange(requestId(2), 'SEQUENCE', 99, 'keep', () => undefined, controller.signal, progress => {
    if (progress?.completed) controller.abort(new Error('用户取消'));
  })).rejects.toThrow('用户取消');
  expect(desk.file(file(requestId(2)))).toBeNull();
  expect(desk.file(file(first))?.toString()).toBe(saved);
});
it('只改指定灯具数值，保留其余灯具和层，控台改变原值时保留现场修改', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const { readCueValues, writeOriginalCueValues, readSelectedCue } = await import('./ma2-cue-attributes');
  const seq = readFileSync(new URL('./fixtures/ma2-cue-attributes-3.7.xml', import.meta.url), 'utf8');
  const native = seq.replace(/<Sequ[^>]+>\s*<Cue xsi:nil="true"\s*\/>/, '').replace('</Sequ>', '');
  desk.set('Sequence 9918', { xml: seq });
  desk.set('Sequence 9918 Cue 1.000', { xml: native });
  const [show, generation] = desk.lua("return gma.show.getvar('SHOWFILE'), _G.TBLINK_BRIDGE_GENERATION");
  const request = { dataDirectory: '', expectedSource: { show: show!.toString(), generation: generation!.toString(), version: '3.7.0.5' }, sequence: 9918, cue: '1', includeTracking: false };
  const before = await readCueValues(bridge, request);
  const original = before.find(r => r.fixture === '灯具 1' && r.attribute === 'DIM')!;
  const edit = { key: original.key, before: Number(original.value), value: 19.45 };
  const selected = await readSelectedCue(bridge, { ...request, valueEdits: [edit] }, request.expectedSource);
  expect(selected.xml).toContain('<Value>19.450001</Value>');
  expect(await readCueValues(bridge, request)).toEqual(before);
  await expect(writeOriginalCueValues(bridge, { ...request, edits: [edit] })).resolves.toMatch(/^tblink_backup_/);
  const after = await readCueValues(bridge, request);
  expect(after.filter(r => r.key !== edit.key)).toEqual(before.filter(r => r.key !== edit.key));
  expect(after.find(r => r.key === edit.key)?.value).toBe('19.450001');
  await expect(writeOriginalCueValues(bridge, { ...request, edits: [{ ...edit, value: 28 }] })).rejects.toThrow('控台数值已改变');
  expect(await readCueValues(bridge, request)).toEqual(after);
});
it('只读取指定 Cue 的属性名，选中属性的所有灯具和层原样传送', async () => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk);
  const native = readFileSync(new URL('./fixtures/ma2-cue-attributes-3.7.xml', import.meta.url), 'utf8');
  desk.set('Sequence 9918', {xml: native.replace('<CuePart index="0">', '<CuePart index="0" command="Go Macro 6">')});
  const [show, generation] = desk.lua("return gma.show.getvar('SHOWFILE'), _G.TBLINK_BRIDGE_GENERATION");
  const query = 'names:' + show!.toString('hex') + ':' + generation!.toString('hex') + ':1.000';
  const reply = await wire.exchange(requestId(1), 'SEQCUES', 9918, query, () => undefined);
  const names = reply.slice('attributes:'.length).split(',').map(hex => Buffer.from(hex, 'hex').toString());
  expect(names).toEqual(expect.arrayContaining(['DIM','PAN','TILT','COLOR1']));
  const token = requestId(2);
  const identity = show!.toString('hex') + '-' + generation!.toString('hex');
  const pick = await wire.exchange(token, 'SEQCUES', 9918, 'pick:' + token + ':44494d+50414e:' + identity + ':1.000', () => undefined);
  expect(pick).not.toContain('Macro');
  expect(pick).toContain('<CuePartPresetTiming>');
  expect(pick).toContain('<Value>70</Value>');
  expect(pick).toContain('attribute_name="PAN"');
  expect(pick).not.toContain('attribute_name="COLOR1"');
  expect(pick).not.toContain('attribute_name="TILT"');
  expect(desk.file('/fake/importexport/tblink_pick_' + token + '.xml')?.toString()).toBe(pick);
  await expect(wire.exchange(requestId(3), 'SEQCUES', 9918, 'pick:' + token + ':4141:' + identity + ':1.000', () => undefined)).rejects.toThrow();
  expect(desk.commands().every(command => command.startsWith('Export '))).toBe(true);
});
it('现场读取属性只导出所选 Cue 一次，保留重复灯具和跨块属性的唯一名称', async () => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk);
  const addr = 'Sequence 99 Cue 2.500';
  const row = '<CueData><Channel fixture_id="1" attribute_name="PAN"/><Value>12</Value></CueData>';
  const xml = '<MA><Cue index="2"><Number number="2" sub_number="500"/><CueDatas>' + row.repeat(420) +
    '<CueData><Channel fixture_id="2" attribute_name="TILT"/></CueData></CueDatas><CuePart index="0"/></Cue></MA>';
  desk.set('Sequence 99', { label: '灯光' });
  desk.set(addr, { xml });
  const [show, generation] = desk.lua("return gma.show.getvar('SHOWFILE'), _G.TBLINK_BRIDGE_GENERATION");
  const query = 'names:' + show!.toString('hex') + ':' + generation!.toString('hex') + ':2.500';
  await expect(wire.exchange(requestId(1), 'SEQCUES', 99, query, () => undefined)).resolves.toBe('attributes:50414e,54494c54');
  expect(desk.commands().filter(command => command.startsWith('Export '))).toHaveLength(1);
  desk.set(addr, { xml: xml.replace('sub_number="500"', 'sub_number="501"') });
  await expect(wire.exchange(requestId(2), 'SEQCUES', 99, query, () => undefined)).rejects.toThrow('Cue export number mismatch');
});
it('单个现场 Cue 独立导出并核对两次，大序列不参与传输，读到变动或错号就中止', async () => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk);
  const address = 'Sequence 99 Cue 2.500';
  const xml = '<MA major_vers="3"><Info datetime="@EXPORT@"/><Cue index="12"><Number number="2" sub_number="500"/><CuePart index="0" name="灯"/></Cue></MA>';
  desk.set('Sequence 99', { label: '颜色 & 位置' });
  desk.set(address, { xml });
  const result = await wire.exchange(requestId(1), 'SEQCUES', 99, '2.500', () => undefined);
  expect(result).toContain('<Sequ index="98" name="颜色 &amp; 位置">');
  expect(result).toContain('<CuePart index="0" name="灯"/>');
  expect(desk.commands().filter(line => line.startsWith('Export '))).toEqual([
    `Export ${address} "tblink_library_${requestId(1)}" /o`, `Export ${address} "tblink_library_${requestId(1)}_verify" /o`
  ]);
  desk.lua("FAKE.after[#FAKE.log+1]=function() local c=FAKE.objects['Sequence 99 Cue 2.500']; c.xml=c.xml:gsub('index=\"12\"','index=\"13\"') end");
  await expect(wire.exchange(requestId(2), 'SEQCUES', 99, '2.500', () => undefined)).rejects.toThrow('Cue changed during read');
  desk.set(address, { xml: xml.replace('sub_number="500"', 'sub_number="501"') });
  await expect(wire.exchange(requestId(3), 'SEQCUES', 99, '2.500', () => undefined)).rejects.toThrow('Cue export number mismatch');
});
it('Go 和 Off 所在的轨道失去执行器时只标记实际按下的动作', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const fixture = (object: string, command = 'Go', press = true, mute = false) => {
    const xml = `<MA><Timecode index="2" slot="TC Slot 2"><Track index="0" muted="${mute}">${object}<SubTrack index="0"><Event index="0" time="16" command="${command}" pressed="${press}" step="1" /></SubTrack></Track></Timecode></MA>`;
    desk.set('Timecode 3', { xml });
  };
  const read = () => readMa2MtcRanges(bridge, undefined, [3]).then(ranges => ranges.entries[0]?.missingExecutorTarget);
  for (const command of ['Go', 'Off']) {
    fixture('<Object />', command);
    expect(await read()).toEqual({ track: 1, event: 1, frame: 16 });
  }
  fixture('<Object />', 'Go', false);
  expect(await read()).toBeUndefined();
  fixture('<Object />', 'Go', true, true);
  expect(await read()).toBeUndefined();
  const address = '<Object><No>30</No><No>1</No><No>1</No><No>103</No></Object>';
  fixture(address);
  expect(await read()).toEqual({ track: 1, event: 1, frame: 16 });
  desk.set('Executor 1.103', { xml: '<MA><Exec><Assignment><No>23</No><No>1</No></Assignment></Exec></MA>' });
  expect(await read()).toBeUndefined();
});

const executorXml = (sequence: number): string => `<MA><Exec offset_from_first="0"><Assignment name="A"><No>25</No><No>1</No><No>${sequence}</No></Assignment><AssignmentExec><Button>12299</Button></AssignmentExec></Exec></MA>`;

it('一次复查中任何一个歌曲对象变化都要求重读，保留三份基线并清除临时导出', () => {
  const desk = new Ma2LuaConsole();
  const file = 'tblink_watch_0123456789abcdef';
  desk.set('Sequence 9', { xml: sequenceXml(9) });
  desk.set('Executor 1.103', { xml: executorXml(9) });
  desk.set('Timecode 9', { xml: timecodeXml(9, [[9, 1]]) });
  for (const [address, suffix] of [['Sequence 9', ''], ['Executor 1.103', '_exec'], ['Timecode 9', '_tc']]) {
    desk.lua(`gma.cmd('Export ${address} "${file}${suffix}" /o')`);
  }
  const compare = () => desk.lua(`return tostring(TBLINK_SONG_MATCH('${file}',9,'1.103',9,'0123456789abcdef01234567'))`)[0]!.toString();
  expect(compare()).toBe('true');
  desk.set('Timecode 9', { xml: timecodeXml(9, []) }); expect(compare()).toBe('false');
  desk.set('Timecode 9', { xml: timecodeXml(9, [[9, 1]]) });
  desk.set('Executor 1.103', { xml: executorXml(7) }); expect(compare()).toBe('false');
  desk.set('Executor 1.103', { xml: executorXml(9) });
  desk.set('Sequence 9', { xml: sequenceXml(9).replace('value="1"', 'value="2"') }); expect(compare()).toBe('false');
  expect(desk.exportFiles()).toHaveLength(3);
});

it('一次控台核对复用刚导出的选曲时间线，仅在两份原生对象仍一致时复用序列内容', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const timeline = timecodeXml(9, [[9, 1]]).replace('TC Slot 1', 'TC Slot 2').replace('<SubTrack', '<Object><No>30</No><No>1</No><No>1</No><No>103</No></Object><SubTrack');
  desk.set('Timecode 9', { xml: timeline });
  desk.set('Sequence 9', { xml: sequenceXml(9) });
  desk.set('Executor 1.103', { xml: executorXml(9) });
  const mark = () => desk.lua("for _,k in ipairs({'Timecode 9','Sequence 9'}) do FAKE.objects[k].properties={Info='TBLINK_MTC_SELECTOR_V1'} end");
  mark();
  const read = (previous?: string) => readMa2MtcRanges(bridge, undefined, [3], { previous });
  const first = (await read()).selectorProof;
  expect(first?.kind).toBe('read');
  if (first?.kind !== 'read') throw new Error('首次核对缺少选曲内容');
  expect(first.timeline).toContain('<Timecode ');
  expect(first.sequence).toContain('<Sequ ');
  const count = desk.commands().length;
  expect((await read(first.id)).selectorProof).toEqual({ kind: 'same', id: first.id });
  expect(desk.commands().slice(count).filter(cmd => cmd.startsWith('Export Timecode '))).toHaveLength(1);
  expect(desk.commands().slice(count).filter(cmd => cmd.startsWith('Export Sequence '))).toHaveLength(1);
  desk.set('Sequence 9', { xml: sequenceXml(9, 'ffffff') }); mark();
  const changed = (await read(first.id)).selectorProof;
  if (changed?.kind !== 'read') throw new Error('序列修改后缺少选曲内容');
  expect(changed.sequence).toContain('ffffff');
  desk.set('Timecode 9', { xml: timeline.replace('time="15"', 'time="16"') }); mark();
  const moved = (await read(changed.id)).selectorProof;
  expect(moved?.kind === 'read' && moved.timeline).toContain('time="16"');
});

it('再次检查仍看到其他节目的位移、新时间线和单独重新分配的执行器', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const current = timecodeXml(3, [[3, 1]]).replace('<SubTrack', '<Object><No>30</No><No>1</No><No>1</No><No>103</No></Object><SubTrack');
  desk.set('Timecode 3', { xml: current });
  desk.set('Executor 1.103', { xml: executorXml(3) });
  desk.set('Timecode 7', { xml: timecodeXml(7, [[9, 1]]) });
  const read = () => readMa2MtcRanges(bridge, undefined, [3], { previous: undefined });
  await read();
  expect((await read()).readTiming?.reused).toBe(2);
  desk.set('Timecode 7', { xml: timecodeXml(7, [[9, 1]]).replace('time="15"', 'time="45"') });
  desk.set('Timecode 5', { xml: timecodeXml(5, []) });
  desk.set('Executor 1.103', { xml: executorXml(9) });
  const checked = await read();
  expect(checked.readTiming?.reused).toBe(1);
  expect(checked.entries.find(entry => entry.target === 7)?.last).toBe('45');
  expect(checked.entries.some(entry => entry.target === 5)).toBe(true);
  expect(checked.entries.find(entry => entry.target === 3)?.routeMismatch?.assigned).toBe(9);
});


it('控台删掉 Cue 会留下无目标的 Goto，定位到原事件，同轨其他动作保持原样', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const original = timecodeXml(3, [[3, 1]]).replace('<SubTrack', '<Object><No>30</No><No>1</No><No>1</No><No>103</No></Object><SubTrack');
  const orphan = '<Event index="1" time="72" command="Goto" pressed="true" step="4294967295" />';
  const xml = original.replace('</SubTrack>', orphan + '</SubTrack>');
  desk.set('Executor 1.103', { xml: executorXml(3) });
  desk.set('Timecode 3', { xml });
  const read = async (target: number) => (await readMa2MtcRanges(bridge, undefined, [target])).entries[0]?.missingCueTarget;
  expect(await read(3)).toEqual({ track: 1, event: 2, frame: 72 });
  expect(await read(8)).toBeUndefined();
  desk.set('Timecode 3', { xml: xml.replace(orphan, orphan.replace('pressed="true"', 'pressed="false"')) });
  expect(await read(3)).toBeUndefined();
  desk.set('Timecode 3', { xml: original });
  expect(await read(3)).toBeUndefined();
});

it('手动同步按当前歌曲执行器的实际分配核对每个 Goto，包括旧序列仍存在的情况', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const object = '<Object><No>30</No><No>1</No><No>1</No><No>103</No></Object>';
  const timeline = (sequences: number[]) => timecodeXml(3, sequences.map((number, index) => [number, index + 1]))
    .replace('<SubTrack', object + '<SubTrack').replace(/step="1"><Cue name="Cue (\d+)"/g, 'step="$1"><Cue name="Cue $1"');
  desk.set('Executor 1.103', { xml: executorXml(9383) });
  desk.set('Timecode 3', { xml: timeline([9383, 9383, 3]) });
  const read = (target: number) => readMa2MtcRanges(bridge, undefined, [target]).then(ranges => ranges.entries[0]?.routeMismatch);
  expect(await read(2)).toBeUndefined();
  expect(desk.commands().filter(command => command.startsWith('Export Executor'))).toHaveLength(0);
  expect(await read(3)).toEqual({ track: 1, executor: '1.103', assigned: 9383, referenced: 3, step: 3 });
  expect(desk.commands().filter(command => command.startsWith('Export Executor'))).toHaveLength(1);
  desk.set('Timecode 3', { xml: timeline([9383, 9383, 3]).replace(' active="true"', '') });
  expect(await read(3)).toMatchObject({ track: 1, assigned: 9383, referenced: 3 });
  desk.set('Timecode 3', { xml: timeline([9383, 9383, 3]).replace(' active="true"', ' active="true" muted="true"') });
  expect(await read(3)).toBeUndefined();
  desk.set('Timecode 3', { xml: timeline([9383, 9383, 9383]) });
  expect(await read(3)).toBeUndefined();
  desk.set('Timecode 3', { xml: timeline([9383]).replace(object, '<Object />') });
  expect(await read(3)).toEqual({ track: 1, executor: null, assigned: null, referenced: 9383, step: 1 });
  const modified = timeline([9383]).replace('slot="TC Slot 1"', 'slot="TC Slot 2" no_status_call="true"');
  desk.set('Timecode 3', { xml: modified });
  expect((await readMa2MtcRanges(bridge, undefined, [3])).entries[0]?.playbackSettingsChanged).toBe(true);
  expect((await readMa2MtcRanges(bridge, undefined, [2])).entries[0]?.playbackSettingsChanged).toBeUndefined();
});

it('准备选曲时逐步核对 Cue 触发，两遍均为 Go 就不导出灯具数据，读不清则核对原生文件', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  desk.set('Sequence 9', { xml: sequenceXml(9), cues: [{ number: '1', label: '红' }, { number: '2.5', label: '蓝' }] });
  const source = ma2ObjectDirectorySchema.parse(JSON.parse(await bridge.request('LIST', 1)));
  const identity = hex(source.show) + '\n' + hex(source.generation);
  const check = () => bridge.request('SEQGO', 9, identity);
  desk.lua(`local seq=FAKE.objects['Sequence 9'];local o=gma.show.getobj;local amount,child=o.amount,o.child
    o.amount=function(h) if h==seq then return amount(h)+1 end;return amount(h) end
    o.child=function(h,i) if h==seq then if i==0 then return nil end;return child(h,i-1) end;return child(h,i) end`);
  desk.lua("local c=FAKE.objects['Sequence 9'].cues;c[1].properties={Trig='Go'};c[2].properties={Trig='Go'}");
  expect(JSON.parse(await check())).toEqual({ changed: false, cues: 0 });
  expect(desk.commands().filter(cmd => cmd.startsWith('Export Sequence'))).toHaveLength(0);
  desk.lua("FAKE.objects['Sequence 9'].cues[2].properties={}");
  expect(JSON.parse(await check())).toEqual({ changed: false, cues: 0 });
  expect(desk.commands().filter(cmd => cmd.startsWith('Export Sequence'))).toHaveLength(2);
});

it('手动同步识别其他歌曲中独立跟随同一时码槽的 Cue，保留它的内容', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const native = sequenceXml(9).replace('<Sequ ', '<Sequ timecode_slot="1" ')
    .replace('<CuePart index="0" name="二"/>', '<Trigger type="Timecode" data_f="62402" /><CuePart index="0" name="二"/>');
  desk.set('Timecode 2', { xml: timecodeXml(2, [[9, 2]]) });
  desk.set('Timecode 3', { xml: timecodeXml(3, [[5, 1]]) });
  desk.set('Sequence 9', { xml: native, cues: [{ number: '2.500', label: '蓝' }] });
  desk.lua("local s=FAKE.objects['Sequence 9'];s.propertyNames={'Timecode Slot'};s.properties={[0]='TC Slot 2'};s.cues[1].properties={Trig='Timecode'}");
  const read = (numbers: number[]) => readMa2MtcRanges(bridge, undefined, numbers);
  expect((await read([3])).otherTimedCues).toEqual([{ owner: 2, sequence: 9, cue: '2.500', seconds: 62402 }]);
  expect((await read([2])).otherTimedCues).toBeUndefined();
  expect(await bridge.request('TCRANGES', 1, 'sync:3')).not.toContain('otherTimedCues');
  expect((await readMa2MtcRanges(bridge)).otherTimedCues).toBeUndefined();
  desk.lua("FAKE.objects['Sequence 9'].properties[0]='TC Slot 1'");
  expect((await read([3])).otherTimedCues).toBeUndefined();
  expect(desk.commands().filter(cmd => cmd.startsWith('Export Sequence'))).toHaveLength(1);
  expect(desk.commands().filter(cmd => cmd.startsWith('Import '))).toEqual([]);
});

it('手动同步能区分同一首歌的自动跳步与原生 Go，只核对所选节目的序列', async () => {
  const desk = new Ma2LuaConsole();
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(desk), showStopped);
  const xml = timecodeXml(3, [[3, 1], [3, 2]]).replace('TC Slot 1', 'TC Slot 2')
    .replace('<SubTrack', '<Object><No>30</No><No>1</No><No>1</No><No>103</No></Object><SubTrack');
  desk.set('Executor 1.103', { xml: executorXml(3) });
  desk.set('Timecode 3', { xml });
  desk.set('Sequence 3', { cues: [{ number: '1', label: '红' }, { number: '2', label: '蓝' }] });
  desk.lua("local c=FAKE.objects['Sequence 3'].cues;c[1].properties={Trig='Go'};c[2].properties={Trig='Follow'}");
  const check = async (target: number) => (await readMa2MtcRanges(bridge, undefined, [target])).entries[0]?.automaticCueTriggers;
  expect(await check(2)).toBeUndefined();
  expect(await check(3)).toBe(true);
  desk.lua("FAKE.objects['Sequence 3'].cues[2].properties.Trig='Go'");
  expect(await check(3)).toBeUndefined();
  expect(desk.commands().some(command => command.startsWith('Export Sequence'))).toBe(false);
});

it('内部选曲对象保留占位标记，第零帧的事件计入时间范围', async () => {
  const ma2 = new Ma2LuaConsole(bridgeSource);
  ma2.set('Timecode 9900', { name: 'TBLINK_MTC_SELECTION', xml: '<MA><Timecode index="9899" slot="TC Slot 2"><Track><SubTrack><Event index="0" command="Goto" /></SubTrack></Track></Timecode></MA>' });
  ma2.lua("FAKE.objects['Timecode 9900'].properties = { Info = 'TBLINK_MTC_SELECTOR_V1' }");
  const wire = new Ma2NetworkWire(ma2);
  expect(JSON.parse(await wire.exchange(requestId(1), 'LIST', 1, '', () => undefined))).toMatchObject({ entries: [{ target: 9900, internal: true }] });
  expect(JSON.parse(await wire.exchange(requestId(2), 'TCRANGES', 1, '', () => undefined))).toMatchObject({ entries: [{ target: 9900, internal: true, last: '0' }] });
});

it.each(['LIST', 'LISTSEQ', 'TCRANGES'] as const)('复查 %s 原生目录时相同内容不重传，改名和换 Show 当场可见', async op => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const type = op === 'LISTSEQ' ? 'Sequence' : 'Timecode';
  const assign = (n: number, name: string) => desk.set(`${type} ${n}`, { name, xml: timecodeXml(n, [[7, n]], name) });
  for (let i = 1; i <= 96; i++) assign(i, '控台素材'.repeat(15) + i);
  const read = async (n: number) => {
    const at = desk.lines.length;
    const value = await wire.exchange(requestId(n), op, 1, '', () => undefined);
    const chunks = desk.lines.slice(at).filter(line => line.includes("'readbatch'") || line.includes("'read'")).length;
    return { value, chunks };
  };
  const before = await read(1);
  expect(before.chunks).toBeGreaterThan(0);
  expect(await read(2)).toEqual({ value: before.value, chunks: 0 });
  assign(74, '现场改名');
  const changed = await read(3);
  expect(changed.value).toContain('现场改名');
  expect(changed.chunks).toBeGreaterThan(0);
  desk.lua("FAKE.vars.SHOWFILE='another_show'");
  expect((await read(4)).value).toContain('another_show');
  expect(wire.unreleasedRequests).toEqual([]);
});

it('复查当前歌曲时仍导出序列，新时间戳和新的 Cue 名都来自本次读回', async () => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const xml = timecodeXml(9902, [[3, 1]], '现场节目'.repeat(1500));
  desk.set('Timecode 9902', { xml }); desk.set('Sequence 3', { xml: sequenceXml(3) });
  const read = (n: number) => wire.exchange(requestId(n), 'SCOPE', 9902, 'edit:', () => undefined);
  const first = await read(1);
  const at = desk.lines.length;
  const second = await read(2);
  expect(second).not.toBe(first);
  expect(second.slice(second.indexOf('<Timecode '))).toBe(first.slice(first.indexOf('<Timecode ')));
  expect(desk.lines.slice(at)).toHaveLength(1);
  expect(desk.commands().filter(c => c.startsWith('Export Sequence 3 '))).toHaveLength(2);
  desk.set('Sequence 3', { xml: sequenceXml(3).replace('name="一"', 'name="已核对"') });
  expect(await read(3)).toContain('name="已核对"');
});

it('50 条时间线分散到 9999：跨空号和分步边界，范围、编号和每个 Cue 都读全', async () => {
  const ma2 = new Ma2LuaConsole();
  const numbers = Array.from({ length: 50 }, (_, index) => index === 49 ? 9999 : index * 203 + 1);
  for (const n of numbers) ma2.set(`Timecode ${n}`, { name: `TC${n}`, xml: timecodeXml(n, [[7, n]]).replace('@EXPORT@', 'fixed') });
  // This native pool's amount is its span. It costs time even to look at an empty slot.
  ma2.lua(`local o=gma.show.getobj;local handle,amount,child=o.handle,o.amount,o.child
    o.handle=function(a) if a=='Timecode' then return {sparse=true} end;return handle(a) end
    o.amount=function(h) if h.sparse then return 9999 end;return amount(h) end
    o.child=function(h,i) if h.sparse then FAKE.now=FAKE.now+0.00002;return FAKE.objects['Timecode '..(i+1)] end;return child(h,i) end`);
  const wire = new Ma2NetworkWire(ma2);
  const directory = ma2ObjectDirectorySchema.parse(JSON.parse(await wire.exchange(requestId(1), 'LIST', 1, '', () => undefined)));
  expect(directory.entries.map(entry => entry.target)).toEqual(numbers);
  expect(ma2.lines.some(line => line.includes("'step'"))).toBe(true);
  const ranges = ma2TimecodeRangesSchema.parse(JSON.parse(await wire.exchange(requestId(2), 'TCRANGES', 1, '', () => undefined)));
  expect(ranges.entries.map(entry => [entry.target, entry.last])).toEqual(numbers.map(n => [n, '15']));
  for (const n of numbers) {
    expect(await wire.exchange(requestId(100 + n), 'READ', n, '', () => undefined)).toBe(timecodeXml(n, [[7, n]]).replace('@EXPORT@', 'fixed'));
  }
  expect(wire.unreleasedRequests).toEqual([]);
  expect(ma2.exportFiles()).toEqual([]);
});

it('跨步枚举遇到换 Show 拒绝半份目录，已占用的请求能释放', async () => {
  const ma2 = new Ma2LuaConsole();
  ma2.lua(`local o=gma.show.getobj;o.amount=function() return 9999 end
    o.child=function() FAKE.now=FAKE.now+0.0002;return nil end`);
  const wire = new Ma2NetworkWire(ma2);
  ma2.beforeLine = line => { if (line.includes("'step'")) ma2.lua("FAKE.vars.SHOWFILE='other'"); };
  await expect(wire.exchange(requestId(1), 'LISTSEQ', 1, '', () => undefined)).rejects.toThrow('Show or session changed');
  expect(wire.unreleasedRequests).toEqual([]);
});

it('首次扫描和同步读回都用本次控台导出，短时间线一次网络往返即可读全并释放，长时间线逐字一致', async () => {
  const ma2 = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(ma2);
  for (const [index, length] of [100, 2500, 3000].entries()) {
    const xml = timecodeXml(9902, [[1, 1]], '灯'.repeat(length)).replace('@EXPORT@', '固定');
    ma2.set('Timecode 9902', { xml });
    const before = ma2.lines.length;
    const actual = await wire.exchange(requestId(index + 1), 'READ', 9902, '', () => undefined);
    expect(actual).toBe(xml);
    if (length < 3000) expect(ma2.lines.length - before).toBe(1);
    else expect(ma2.lines.length - before).toBeGreaterThan(2);
    expect(wire.unreleasedRequests).toEqual([]);
  }
});

it('单次读取仍在发送前检查播放状态，旧组件先确认再导出，写入不能借用此入口', async () => {
  const current = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(current);
  await expect(wire.exchange(requestId(1), 'READ', 9999, '', () => undefined, undefined, undefined, () => { throw new Error('播放开始'); })).rejects.toThrow('播放开始');
  expect(current.lines).toEqual([]);
  expect(await rpc(current, 'begin', requestId(2), ",'APPLY',9999,0,'bg',nil,'read'")).toMatch(/^ERR:/);
  expect(current.commands()).toEqual([]);
  const old = new Ma2LuaConsole(singleRunBridgeSource);
  const xml = timecodeXml(9999, [[5, 2]]).replace('@EXPORT@', 'fixed');
  old.set('Timecode 9999', { xml });
  expect(await new Ma2NetworkWire(old).exchange(requestId(3), 'READ', 9999, '', () => undefined)).toBe(xml);
  expect(old.commands().filter(command => command.startsWith('Export Timecode 9999 '))).toHaveLength(1);
});

it('再次导出长时间线时只回传变化的文件头，返回本次的完整字节；改过的 Cue 使用实际新内容', async () => {
  const ma2 = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(ma2);
  const base = timecodeXml(9902, [[3, 2]], '歌曲'.repeat(1800));
  ma2.set('Timecode 9902', { xml: base });
  const first = await wire.exchange(requestId(1), 'READ', 9902, '', () => undefined);
  const start = ma2.lines.length;
  const second = await wire.exchange(requestId(2), 'READ', 9902, '', () => undefined);
  expect(first).toBe(base.replace('@EXPORT@', '1'));
  expect(second).toBe(base.replace('@EXPORT@', '2'));
  expect(ma2.lines.length - start).toBe(1);
  ma2.set('Timecode 9902', { xml: base.replace('time="15"', 'time="21"') });
  expect(await wire.exchange(requestId(3), 'READ', 9902, '', () => undefined)).toBe(base.replace('@EXPORT@', '3').replace('time="15"', 'time="21"'));
  expect(ma2.commands().filter(cmd => cmd.startsWith('Export Timecode 9902 '))).toHaveLength(3);
});

it.each([3700, 6200])('已核对的插件按实际大小返回时间线和序列，较大回复分批接收 %i', async count => {
  const desk = new Ma2LuaConsole();
  const xml = timecodeXml(9902, [[3, 1]], '灯'.repeat(count));
  desk.set('Timecode 9902', { xml }); desk.set('Sequence 3', { xml: sequenceXml(3) });
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const snapshot = await wire.exchange(requestId(1), 'SCOPE', 9902, '3', () => undefined);
  expect(snapshot).toContain('灯'.repeat(count));
  expect(snapshot).toContain('<Sequ index="2"');
  expect(desk.lines.some(line => line.includes("'readbatch'"))).toBe(count === 6200);
});

it.each([false, true])('控台确认写入后，完整还原本次重新导出的序列，控台同时改过序列名 %s', async changed => {
  const desk = new Ma2LuaConsole();
  const timecode = timecodeXml(9902, [[3, 1]], '节目');
  const sequence = sequenceXml(3).replace('<Sequ ', '<Sequ comment="' + '色'.repeat(6000) + '" ');
  desk.set('Timecode 9902', { xml: timecode });
  desk.set('Sequence 3', { xml: sequence });
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const base = await wire.exchange(requestId(1), 'SCOPE', 9902, '3', () => undefined);
  const start = desk.lines.length;
  if (changed) desk.beforeLine = () => {
    if (desk.commands().some(line => line.startsWith('Import '))) {
      desk.set('Sequence 3', { xml: sequence.replace('色', '灯') });
      desk.beforeLine = null;
    }
  };
  const confirmed = await wire.exchange(requestId(2), 'SYNC', 9902, syncBody(base, timecode.replace('time="15"', 'time="25"')), () => undefined);
  expect(desk.lines.slice(start).some(line => line.includes("'readbatch'"))).toBe(changed);
  expect(confirmed).toContain('time="25"');
  const after = await wire.exchange(requestId(3), 'SNAPSHOT', 9902, '', () => undefined);
  const normalize = (xml: string) => xml.replace(/datetime="\d+"/, 'datetime=""');
  expect(normalize(confirmed)).toBe('SNAPSHOT\n' + normalize(after));
});

it.each([
  ['SEQUENCE', 9901, 'keep'], ['SEQCUES', 9901, '2.500'], ['EXECUTOR', 99, '219']
] as const)('%s 两次导出之间切换到内容相同的 Show 时中止，不能把另一份数据记为已核对', async (operation, target, body) => {
  const desk = new Ma2LuaConsole();
  show(desk);
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  desk.beforeLine = line => { if (line.includes("'step'")) desk.lua("FAKE.vars.SHOWFILE='other'"); };
  await expect(wire.exchange(requestId(1), operation, target, body, () => undefined)).rejects.toThrow('Show or session changed');
  expect(wire.unreleasedRequests).toEqual([]);
  const base = '/fake/importexport/tblink_' + (operation === 'EXECUTOR' ? 'executor_' : 'library_') + requestId(1);
  expect(desk.file(base + '.xml')).toBeNull();
  expect(desk.file(base + '_verify.xml')).toBeNull();
  expect(desk.commands().some(line => line.startsWith('Import '))).toBe(false);
});

it('核对前取消读取会清理临时导出，同一对象上次已确认的备份仍保留', async () => {
  const desk = new Ma2LuaConsole(); show(desk);
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const saved = await wire.exchange(requestId(1), 'SEQUENCE', 9901, 'keep', () => undefined);
  const id = requestId(2);
  const path = '/fake/importexport/tblink_library_';
  await rpc(desk, 'begin', id, ",'SEQUENCE',9901,0,'bg'");
  expect(await rpc(desk, 'run', id, ",'steps'")).toMatch(/^STEP:/);
  expect(desk.file(path + id + '.xml')).not.toBeNull();
  expect(await rpc(desk, 'release', id)).toBe('ACK');
  expect(desk.file(path + id + '.xml')).toBeNull();
  expect(desk.file(path + requestId(1) + '.xml')?.toString()).toBe(saved);
  expect(desk.file(path + requestId(1) + '_verify.xml')).toBeNull();
});

it.each(['edit:3', 'edit:'])('新增或移动 Cue 的预览只导出一次序列，写入前核对其他灯具的修改（%s）', async scope => {
  const desk = new Ma2LuaConsole();
  const xml = timecodeXml(9902, [[3, 1]]).replace('<MA ', '<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA" ');
  desk.set('Timecode 9902', { xml }); desk.set('Sequence 3', { xml: sequenceXml(3) });
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const bridge = new Ma2OnpcBridge(wire, showStopped);
  const snapshot = await bridge.request('SCOPE', 9902, scope);
  expect(desk.commands().filter(cmd => cmd.startsWith('Export Sequence 3 '))).toHaveLength(1);
  desk.set('Sequence 3', { xml: sequenceXml(3).replace('<CueData value="1"/>', '<CueData value="7"/>') });
  const desired = xml.replace('@EXPORT@', '1').replace('time="15"', 'time="25"');
  await expect(wire.exchange(requestId(2), 'SYNC', 9902, syncBody(snapshot, desired), () => undefined)).rejects.toThrow('changed after preview');
  expect(desk.commands().some(cmd => cmd.startsWith('Import '))).toBe(false);
});

function previousDeltaBridge(desk: Ma2LuaConsole): void {
  // Previous builds accepted through inline_limit and ignored extra arguments.
  desk.lua('local old=TBLINK_NET;TBLINK_NET=function(...) local args=table.pack(...);return old(table.unpack(args,1,15)) end');
}

it.each([false, true])('短改动只预约一次，写前核对与回读都保留，旧版连接组件 %s', async previous => {
  const desk = new Ma2LuaConsole();
  if (previous) previousDeltaBridge(desk);
  const xml = timecodeXml(9902, [[3, 1]]);
  desk.set('Timecode 9902', { xml }); desk.set('Sequence 3', { xml: sequenceXml(3) });
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const snap = await wire.exchange(requestId(1), 'SCOPE', 9902, 'edit:', () => undefined);
  const from = desk.lines.length;
  let gated = false;
  const after = await wire.exchange(requestId(2), 'SYNC', 9902, syncBody(snap, xml.replace('time="15"', 'time="27"')), () => undefined,
    undefined, undefined, (_done, beforeImport) => {
      if (!beforeImport) return;
      expect(desk.commands().some(c => c.startsWith('Import '))).toBe(false);
      gated = true;
    });
  expect(gated).toBe(true);
  expect(after).toContain('time="27"');
  expect(after).toContain('<Sequ index="2"');
  const actions = desk.lines.slice(from).map(line => /','([a-z]+)','/.exec(line)?.[1]);
  expect(actions.slice(0, -2)).toEqual(previous ? ['beginsync', 'chunk', 'run'] : ['beginsync']);
  expect(actions.slice(-2)).toEqual(['step', 'step']);
  expect(desk.commands().filter(c => c.startsWith('Import '))).toHaveLength(1);
  expect(wire.unreleasedRequests).toEqual([]);
});

it('短改动在预检后开始播放，放弃写入并释放预约', async () => {
  const desk = new Ma2LuaConsole();
  const xml = timecodeXml(9902, [[3, 1]]);
  desk.set('Timecode 9902', { xml }); desk.set('Sequence 3', { xml: sequenceXml(3) });
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const snap = await wire.exchange(requestId(1), 'SCOPE', 9902, 'edit:', () => undefined);
  await expect(wire.exchange(requestId(2), 'SYNC', 9902, syncBody(snap, xml.replace('time="15"', 'time="27"')), () => undefined,
    undefined, undefined, (_done, beforeImport) => {
      if (beforeImport) throw new Error('开始播放');
    })).rejects.toMatchObject({ message: '开始播放', sent: false });
  expect(desk.commands().some(c => c.startsWith('Import '))).toBe(false);
  expect(wire.unreleasedRequests).toEqual([]);
});

it.each(['beginsync', 'run', 'step'])('两个 Show 的编号和内容相同，在 %s 前切换也不能覆盖另一个 Show', async action => {
  const desk = new Ma2LuaConsole();
  if (action === 'run') previousDeltaBridge(desk);
  const xml = timecodeXml(9902, [[3, 1]]);
  desk.set('Timecode 9902', { xml }); desk.set('Sequence 3', { xml: sequenceXml(3) });
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const snapshot = await wire.exchange(requestId(1), 'SCOPE', 9902, '3', () => undefined);
  desk.beforeLine = line => { if (line.includes(`'${action}'`)) desk.lua("FAKE.vars.SHOWFILE='other'"); };
  const desired = xml.replace('@EXPORT@', '1').replace('time="15"', 'time="25"');
  const payload = `${Buffer.byteLength(snapshot)}\n${snapshot}${desired}`;
  await expect(wire.exchange(requestId(2), 'SYNC', 9902, payload, () => undefined)).rejects.toThrow('Show or session changed');
  expect(desk.commands().filter(command => command.startsWith('Import '))).toEqual([]);
  expect(wire.unreleasedRequests).toEqual([]);
});

it('引用快照传中文时间线的改动，损坏的复制范围在原生写入之前拒绝', async () => {
  const ma2 = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(ma2);
  const xml = timecodeXml(9902, [[3, 1]], '灯光'.repeat(260));
  ma2.set('Timecode 9902', { xml });
  ma2.set('Sequence 3', { xml: sequenceXml(3) });
  const snap = await wire.exchange(requestId(1), 'SNAPSHOT', 9902, '', () => undefined);
  const desired = xml.replace('time="15"', 'time="27"').replace('灯光灯光', '开场灯光');
  const bad = 'C9000000,20\n';
  const id = requestId(2);
  expect(await rpc(ma2, 'beginsync', id, `,'${requestId(1)}',9902,${Buffer.byteLength(desired)},'bg',nil,nil,${bad.length}`)).toBe('ACK:lanes:delta');
  expect(await rpc(ma2, 'chunk', id, `,1,'${hex(bad)}'`)).toBe('ACK');
  expect(rpcError(await rpc(ma2, 'run', id, ",'steps'"))).toContain('Invalid snapshot range');
  expect(await rpc(ma2, 'release', id)).toBe('ACK');
  expect(ma2.commands().some(cmd => cmd.startsWith('Import'))).toBe(false);
  const start = ma2.lines.length;
  const after = await wire.exchange(requestId(3), 'SYNC', 9902, Buffer.byteLength(snap) + '\n' + snap + desired, () => undefined);
  expect(after).toContain('time="27"');
  expect(after).toContain('开场灯光');
  expect(ma2.lines.slice(start).filter(line => line.includes("'chunk'")).length).toBeLessThan(Math.ceil(Buffer.byteLength(desired) / 256));
  expect(ma2.commands().filter(cmd => cmd.startsWith('Import'))).toHaveLength(1);
});

it.each([1, -1])('增删一个触发使其他事件编号偏移 %i，原生插件按字节还原整条时间线，再按原样备份和读回', async shift => {
  const desk = new Ma2LuaConsole();
  const row = (i: number) => `<Event index="${i}" time="${i * 30}" command="Go" pressed="true"><!--保留现场动作 ${i}--></Event>`;
  const events = Array.from({ length: 58 }, (_, i) => row(i)).join('\n');
  const xml = timecodeXml(9902, []).replace('<SubTrack index="0"></SubTrack>', `<SubTrack index="0">${events}</SubTrack>`);
  const inserted = xml.replace(events, row(0).replace('保留现场动作 0', '新点') + '\n' + events.replace(/<Event index="(\d+)"/g, (_whole, n: string) => `<Event index="${Number(n) + 1}"`));
  const [base, desired] = shift === 1 ? [xml, inserted] : [inserted, xml];
  desk.set('Timecode 9902', { xml: base });
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const snapshot = await wire.exchange(requestId(1), 'SNAPSHOT', 9902, '', () => undefined);
  const reply = await wire.exchange(requestId(2), 'SYNC', 9902, syncBody(snapshot, desired), () => undefined);
  expect(reply).toContain(desired.match(/<Timecode\s[\s\S]*?<\/Timecode>/)![0]);
  expect(desk.lines.filter(line => line.includes("'chunk'")).length).toBeLessThanOrEqual(2);
  expect(desk.commands().filter(line => line.startsWith('Import '))).toHaveLength(1);
});

it('旧组件忽略差量参数时，同一次预约发送完整时间线，控台只写一次', async () => {
  const ma2 = new Ma2LuaConsole();
  ma2.lua('local net=TBLINK_NET;TBLINK_NET=function(token,action,id,a,b,c,lane,transport,read_now) return net(token,action,id,a,b,c,lane,transport,read_now) end');
  const wire = new Ma2NetworkWire(ma2);
  const xml = timecodeXml(9902, [[3, 1]], '灯光'.repeat(180));
  ma2.set('Timecode 9902', { xml });
  ma2.set('Sequence 3', { xml: sequenceXml(3) });
  const snap = await wire.exchange(requestId(1), 'SNAPSHOT', 9902, '', () => undefined);
  const desired = xml.replace('time="15"', 'time="27"');
  const after = await wire.exchange(requestId(2), 'SYNC', 9902, Buffer.byteLength(snap) + '\n' + snap + desired, () => undefined);
  expect(after).toContain('time="27"');
  expect(ma2.lines.filter(line => line.includes("'beginsync'"))).toHaveLength(1);
  expect(ma2.commands().filter(cmd => cmd.startsWith('Import'))).toHaveLength(1);
});

it('连续编辑分段上传时核对长度、序号和转义，每行符合控台输入限制', async () => {
  const desk = new Ma2LuaConsole();
  const wire = new Ma2NetworkWire(desk, false, undefined, true);
  const xml = timecodeXml(9902, [[3, 1]], '保留'.repeat(900));
  desk.set('Timecode 9902', { xml }); desk.set('Sequence 3', { xml: sequenceXml(3) });
  const before = await wire.exchange(requestId(1), 'SNAPSHOT', 9902, '', () => undefined);
  const name = Array.from({ length: 300 }, (_, i) => 'Sequence-' + i + '席~').join('');
  const desired = xml.replace('保留', name);
  const badId = requestId(2);
  expect(await rpc(desk, 'beginsync', badId, `,'${requestId(1)}',9902,800,'bg',nil,nil,2,nil,nil,nil,nil,'text'`)).toBe('ACK:lanes:delta:text');
  for (const invalid of ['a~', '~1', '~gg', '~~00', 'a|b']) {
    expect(rpcError(await rpc(desk, 'chunktext', badId, `,1,'${invalid}'`))).toContain('Invalid chunk');
  }
  expect(rpcError(await rpc(desk, 'chunktext', badId, ",2,'~00'"))).toContain('Invalid chunk order');
  expect(await rpc(desk, 'release', badId)).toBe('ACK');
  const start = desk.lines.length;
  const result = await wire.exchange(requestId(3), 'SYNC', 9902, syncBody(before, desired), () => undefined);
  const uploads = desk.lines.slice(start).filter(line => line.includes("'chunktext'"));
  expect(uploads.length).toBeGreaterThan(1);
  expect(uploads.every(line => Buffer.byteLength(line) <= 1024)).toBe(true);
  expect(result).toContain(name);
  expect(desk.commands().filter(line => line.startsWith('Import '))).toHaveLength(1);
});

it('本机上传文件完整后才执行，大小错误不执行并可释放', async () => {
  const ma2 = new Ma2LuaConsole(bridgeSource); const id = requestId(1);
  const call = async (action: string, args = ''): Promise<string> => await ma2.command(`Lua "TBLINK_NET('${id}','${action}','${id}'${args})"`, text => ma2ResponseLine(text, `TBLINK_RPC_${id}:`));
  const body = '灯具数据'.repeat(1000); const size = Buffer.byteLength(body);
  const path = `/fake/temp/tblink_network_${id}.input.bin`;
  expect(await call('begin', `,'PING',1,${size},'bg','file'`)).toBe(`ACK:lanes:file:${hex(path)}`);
  ma2.lua('FAKE.files[PATH] = BODY', { PATH: path, BODY: 'short' });
  expect(await call('run')).toMatch(/^ERR:/); expect(ma2.commands()).toEqual([]);
  await call('release'); expect(ma2.file(path)).toBeNull();
  await call('begin', `,'PING',1,${size},'bg','file'`);
  ma2.lua('FAKE.files[PATH] = BODY', { PATH: path, BODY: body });
  expect(await call('run')).toMatch(/^DONE:/); expect(ma2.file(path)).toBeNull();
  await call('release');
});
it('本机大响应写入本次请求文件，释放后移除，过期请求在复用通道时清理', async () => {
  const ma2 = new Ma2LuaConsole(bridgeSource);
  const xml = sequenceXml(9901).replace('<CueData value="1"/>', '<CueData value="1"/>'.repeat(1000));
  ma2.set('Sequence 9901', { xml, name: '序列 9901' });
  const id = requestId(1); const next = requestId(2);
  const call = async (action: string, identity = id, args = ''): Promise<string> => await ma2.command(`Lua "TBLINK_NET('${id}','${action}','${identity}'${args})"`, text => ma2ResponseLine(text, `TBLINK_RPC_${id}:`));
  await call('begin', id, ",'SEQUENCE',9901,0,'bg','file'");
  const receipt = await call('run');
  expect(receipt).toMatch(/^FILE:\d+:/);
  const path = `/fake/temp/tblink_network_${id}.bin`;
  expect(ma2.file(path)?.toString()).toContain(xml.replace('@EXPORT@', '1'));
  await call('release'); expect(ma2.file(path)).toBeNull();
  await call('begin', next, ",'SEQUENCE',9901,0,'bg','file'"); await call('run', next);
  ma2.lua('FAKE.now = FAKE.now + 121');
  await call('begin', requestId(3), ",'PING',1,0,'bg','file'");
  expect(ma2.file(`/fake/temp/tblink_network_${next}.bin`)).toBeNull();
});
it('大序列用字节查表传输，完整灯具数据与中文名称逐字保留', async () => {
  const ma2 = new Ma2LuaConsole(bridgeSource);
    const xml = sequenceXml(9901).replace('<CueData value="1"/>', '<CueData value="1" fixture="灯具一"/>'.repeat(10000));
    ma2.set('Sequence 9901', { xml, name: '序列 9901' });
    let downloaded = 0;
    const wire = new Ma2NetworkWire(ma2);
    const result = await wire.exchange(requestId(1), 'SEQCUES', 9901, '1.000,2.500', () => undefined, undefined, value => { if (value) downloaded = value.total; });
    expect(result).toContain('<CueData value="1" fixture="灯具一"/>'.repeat(10000));
    expect(downloaded).toBeGreaterThan(Buffer.byteLength(xml) - 100);
    expect(ma2.lines.some(line => line.includes("'readbatch'"))).toBe(true);
});
const pageXml = `<MA major_vers="3"><Page index="7"><Exec xsi:nil="true" /><Exec offset_from_first="0"><Assignment name="A"><No>25</No><No>1</No><No>9901</No></Assignment></Exec><Exec offset_from_first="0"><Assignment name="B"><No>25</No><No>1</No><No>9903</No></Assignment></Exec><Exec offset_from_first="0"><Assignment name="C"><No>25</No><No>1</No><No>9901</No></Assignment></Exec></Page></MA>`;

/** A small show: Timecodes 9902 (one Sequence) and 9910 (three), Sequences 9901 and 9903–9905, page 7. */
function show(ma2: Ma2LuaConsole): void {
  ma2.set('Timecode 9902', { xml: timecodeXml(9902, [[9901, 1], [9901, 2]]), name: 'TC9902' });
  ma2.set('Timecode 9910', { xml: timecodeXml(9910, [[9905, 1], [9903, 2], [9904, 1], [9903, 1]]), name: '多序列' });
  for (const [number, color] of [[9901, 'ff8800'], [9903, ''], [9904, '00ff00'], [9905, '']] as const) {
    ma2.set(`Sequence ${number}`, { xml: sequenceXml(number, color), name: `序列 ${number}`, label: `序列 ${number}`, cues: [{ number: '0', label: '零' }, { number: '1', label: '一' }, { number: '2.5', label: '二' }] });
  }
  ma2.set('Sequence 9901 Cue 1', { label: '旧名' });
  ma2.set('Page 7', { label: '第七页' });
  ma2.set('Page 1000', { label: 'TBLINK' });
  ma2.set('Executor 7.2', { label: '主光', xml: executorXml(9901) });
  ma2.set('Executor 7.3', { label: '', xml: executorXml(9903) });
  ma2.set('Executor 7.4', { label: '副\n光', xml: executorXml(9901) });
  ma2.lua(`FAKE.objects['Page 7'].xml = PAGE`, { PAGE: pageXml });
  ma2.set('Executor 99.219', { name: '"执行器" <219>', label: '执行器', xml: executorXml(9901) });
}

it('翻页的前台读取一次 Page 就返回所有执行器，颜色导出留给后台', async () => {
  const ma2 = new Ma2LuaConsole(bridgeSource);
  show(ma2);
  const wire = new Ma2NetworkWire(ma2);
  const xml = await wire.exchange(requestId(1), 'PAGE', 7, 'surface', () => undefined, undefined, undefined, undefined, 'fg');
  expect(xml).toContain('tblink_label="主光"');
  expect(xml).not.toContain('<tblink_sequences>');
  expect(ma2.commands().filter(command => command.startsWith('Export '))).toEqual([expect.stringMatching(/^Export Page 7 /)]);
});

type Request = { operation: Ma2Operation; target: number; body?: string; ids?: number };
type Scenario = { name: string; setup?: (ma2: Ma2LuaConsole) => void; requests: Request[] };
const syncBody = (expected: string, desired: string): string => `${Buffer.byteLength(expected)}\n${expected}${desired}`;
const label = (kind: string, cue: string, old: string, name: string, session = '1000'): string => [kind, cue, hex('tblink_fake_show'), hex(session), hex(old), hex(name)].join('\n');
const assign = (owner = 'ab'.repeat(12)): string => [owner, hex('tblink_fake_show'), hex('1000')].join('\n');
/** Changes Sequence `number` right after the console's n-th command. */
const changeSequenceAfter = (command: number, number: number) => (ma2: Ma2LuaConsole): void => {
  ma2.lua(`FAKE.after[${command}] = function() FAKE.objects['Sequence ${number}'].xml = CHANGED end`, { CHANGED: sequenceXml(number, '', '<Cue index="3"><Number number="3" sub_number="0" /></Cue>') });
};
const changeTimecodeAfter = (command: number, target: number) => (ma2: Ma2LuaConsole): void => {
  ma2.lua(`FAKE.after[${command}] = function() FAKE.objects['Timecode ${target}'].xml = CHANGED end`, { CHANGED: timecodeXml(target, [[9901, 2]]) });
};

// Each scenario's requests run on one wire, so SYNC after SNAPSHOT goes through beginsync as in the app.
const scenarios: Scenario[] = [
  { name: 'DISCARD', setup: ma2 => ma2.lua(`FAKE.files['/fake/importexport/tblink_backup_${'a'.repeat(32)}.xml'] = 'x'`), requests: [{ operation: 'DISCARD', target: 1, body: `tblink_backup_${'a'.repeat(32)},tblink_label_${'b'.repeat(32)}` }, { operation: 'DISCARD', target: 1, body: '../show' }] },
  { name: 'PAGES', requests: [{ operation: 'PAGES', target: 1 }] },
  { name: 'PAGE', requests: [{ operation: 'PAGE', target: 7 }, { operation: 'PAGE', target: 7 }, { operation: 'PAGE', target: 8 }] },
  { name: 'LABEL', requests: [{ operation: 'LABEL', target: 9901, body: label('single', '1', '旧名', 'New name') }, { operation: 'LABEL', target: 9901, body: label('sequence', '1', '序列 9901', 'Renamed') }, { operation: 'LABEL', target: 9901, body: label('single', '1', 'other', 'X') }, { operation: 'LABEL', target: 9901, body: label('single', '1', '旧名', 'X', '999') }] },
  { name: 'ASSIGNSEQ new page', requests: [{ operation: 'ASSIGNSEQ', target: 9901, body: assign() }, { operation: 'ASSIGNSEQ', target: 9901, body: assign() }, { operation: 'ASSIGNSEQ', target: 9903, body: assign() }] },
  { name: 'ASSIGNSEQ owned page', setup: ma2 => { ma2.set('Page 999', { label: `TBLINK_${'ab'.repeat(12)}` }); ma2.set('Executor 999.101', { label: '', xml: executorXml(9905) }); ma2.set('Executor 999.103', { label: '', xml: executorXml(9904) }); }, requests: [{ operation: 'ASSIGNSEQ', target: 9904, body: assign() }, { operation: 'ASSIGNSEQ', target: 9901, body: assign() }, { operation: 'ASSIGNSEQ', target: 9999, body: assign() }] },
  { name: 'LIST LISTSEQ', requests: [{ operation: 'LIST', target: 1 }, { operation: 'LISTSEQ', target: 1 }] },
  { name: 'TCRANGES', requests: [{ operation: 'TCRANGES', target: 1 }] },
  { name: 'SEQUENCE', requests: [{ operation: 'SEQUENCE', target: 9901 }, { operation: 'SEQUENCE', target: 9903, body: 'keep' }, { operation: 'SEQUENCE', target: 9999 }] },
  { name: 'SEQUENCE changed during read', setup: changeSequenceAfter(1, 9901), requests: [{ operation: 'SEQUENCE', target: 9901 }] },
  { name: 'SEQCUES', requests: [{ operation: 'SEQCUES', target: 9901, body: '2.500,7.000' }, { operation: 'SEQCUES', target: 9901, body: '2.5' }] },
  { name: 'EXECUTOR', requests: [{ operation: 'EXECUTOR', target: 99, body: '219' }, { operation: 'EXECUTOR', target: 99, body: '220' }] },
  { name: 'EXECUTOR changed during read', setup: ma2 => ma2.lua(`FAKE.after[1] = function() FAKE.objects['Executor 99.219'].xml = CHANGED end`, { CHANGED: executorXml(9903) }), requests: [{ operation: 'EXECUTOR', target: 99, body: '219' }] },
  { name: 'CREATE', requests: [{ operation: 'CREATE', target: 9920, body: `0\n<MA><Timecode index="9919" name="新建" /></MA>` }, { operation: 'CREATE', target: 9920, body: `0\n<MA><Timecode index="9919" name="again" /></MA>` }, { operation: 'CREATE', target: 9921, body: `0\n<MA><Timecode index="9919" name="wrong" /></MA>` }] },
  { name: 'READ', requests: [{ operation: 'READ', target: 9902 }, { operation: 'READ', target: 9999 }, { operation: 'READ', target: 100000 }] },
  { name: 'SNAPSHOT', requests: [{ operation: 'SNAPSHOT', target: 9910 }, { operation: 'SNAPSHOT', target: 9902 }] },
  { name: 'SNAPSHOT Sequence changed between its two exports', setup: changeSequenceAfter(2, 9903), requests: [{ operation: 'SNAPSHOT', target: 9910 }] },
  // Not caught, before or after: a Sequence changed after its own check. Same window as before steps.
  { name: 'SNAPSHOT Sequence changed after its check', setup: changeSequenceAfter(4, 9903), requests: [{ operation: 'SNAPSHOT', target: 9910 }] },
  { name: 'SNAPSHOT Timecode changed', setup: changeTimecodeAfter(3, 9902), requests: [{ operation: 'SNAPSHOT', target: 9902 }] },
  { name: 'SNAPSHOT missing Sequence', setup: ma2 => ma2.remove('Sequence 9904'), requests: [{ operation: 'SNAPSHOT', target: 9910 }] },
  { name: 'SCOPE', requests: [{ operation: 'SCOPE', target: 9902, body: '9905,9903' }, { operation: 'SCOPE', target: 9902, body: '9901,9901' }] }
];

/** APPLY and SYNC need what an earlier request returned, so they are written as steps of their own. */
type Flow = { name: string; setup?: (ma2: Ma2LuaConsole) => void; run: (exchange: (request: Request) => Promise<string>, ma2: Ma2LuaConsole) => Promise<void> };
const flows: Flow[] = [
  { name: 'APPLY', run: async exchange => {
    const current = await exchange({ operation: 'READ', target: 9902 });
    await exchange({ operation: 'APPLY', target: 9902, body: syncBody(current, timecodeXml(9902, [[9901, 2]], '改')) });
    await exchange({ operation: 'APPLY', target: 9902, body: syncBody(current, timecodeXml(9902, [[9901, 1]], '旧快照')) });
  } },
  { name: 'APPLY Timecode changed before write', run: async (exchange, ma2) => {
    const current = await exchange({ operation: 'READ', target: 9902 });
    changeTimecodeAfter(ma2.commands().length + 1, 9902)(ma2);
    await exchange({ operation: 'READ', target: 9902 });
    await exchange({ operation: 'APPLY', target: 9902, body: syncBody(current, timecodeXml(9902, [[9901, 2]])) });
  } },
  { name: 'SYNC after SNAPSHOT', run: async exchange => {
    const snapshot = await exchange({ operation: 'SNAPSHOT', target: 9910 });
    await exchange({ operation: 'SYNC', target: 9910, body: syncBody(snapshot, timecodeXml(9910, [[9903, 1], [9904, 2]], '写入')) });
    const again = await exchange({ operation: 'SCOPE', target: 9910, body: '9901' });
    await exchange({ operation: 'SYNC', target: 9910, body: syncBody(again, timecodeXml(9910, [[9901, 1]], '再写')) });
  } },
  { name: 'SYNC with an outdated snapshot', run: async exchange => {
    const snapshot = await exchange({ operation: 'SNAPSHOT', target: 9910 });
    await exchange({ operation: 'SYNC', target: 9910, body: syncBody(snapshot.replace('序列 9903', '序列 X'), timecodeXml(9910, [[9903, 1]])) });
  } },
  { name: 'SYNC Sequence changed during preflight', run: async (exchange, ma2) => {
    const snapshot = await exchange({ operation: 'SNAPSHOT', target: 9910 });
    changeSequenceAfter(ma2.commands().length + 2, 9903)(ma2);
    await exchange({ operation: 'SYNC', target: 9910, body: syncBody(snapshot, timecodeXml(9910, [[9903, 1]])) });
  } },
  // Not caught, before or after: a Sequence changed after its own check in the preflight (only the
  // Timecode is compared again in the write step). Kept here so the window stays visible.
  { name: 'SYNC Sequence changed after its check', run: async (exchange, ma2) => {
    const snapshot = await exchange({ operation: 'SNAPSHOT', target: 9910 });
    changeSequenceAfter(ma2.commands().length + 3, 9903)(ma2);
    await exchange({ operation: 'SYNC', target: 9910, body: syncBody(snapshot, timecodeXml(9910, [[9903, 1]])) });
  } },
  { name: 'SYNC Timecode changed after preflight', run: async (exchange, ma2) => {
    const snapshot = await exchange({ operation: 'SNAPSHOT', target: 9902 });
    changeTimecodeAfter(ma2.commands().length + 4, 9902)(ma2);
    await exchange({ operation: 'SYNC', target: 9902, body: syncBody(snapshot, timecodeXml(9902, [[9901, 1]])) });
  } }
];

/** What the single-run plugin answers; the stepped plugin must answer the same (checked above it). */
const baseline: Record<string, string[]> = {
  DISCARD: ['OK', 'MA2：Invalid backup name'],
  PAGES: ['OK'],
  PAGE: ['OK', 'OK', 'MA2：Executor Page does not exist'],
  LABEL: ['OK', 'OK', 'MA2：Console name changed; read console before retrying', 'MA2：Show or session changed; name not written'],
  'ASSIGNSEQ new page': ['OK', 'OK', 'OK'],
  'ASSIGNSEQ owned page': ['OK', 'OK', 'MA2：Sequence missing'],
  'LIST LISTSEQ': ['OK', 'OK'],
  TCRANGES: ['OK'],
  SEQUENCE: ['OK', 'OK', 'MA2：Sequence missing'],
  'SEQUENCE changed during read': ['MA2：Sequence changed during read'],
  SEQCUES: ['OK', 'MA2：Invalid Cue number'],
  EXECUTOR: ['OK', 'MA2：Executor does not exist'],
  'EXECUTOR changed during read': ['MA2：Executor changed during read'],
  CREATE: ['OK', 'MA2：Timecode already exists; creation refused', 'MA2：Creation target mismatch'],
  READ: ['OK', 'MA2：Timecode does not exist', '无效的 MA2 网络请求'],
  SNAPSHOT: ['OK', 'OK'],
  'SNAPSHOT Sequence changed between its two exports': ['MA2：Sequence changed during snapshot'],
  'SNAPSHOT Sequence changed after its check': ['OK'],
  'SNAPSHOT Timecode changed': ['MA2：Timecode changed during snapshot'],
  'SNAPSHOT missing Sequence': ['MA2：Referenced Sequence is missing'],
  SCOPE: ['OK', 'MA2：Invalid Sequence scope'],
  APPLY: ['OK', 'OK', 'MA2：Timecode changed after preview'],
  'APPLY Timecode changed before write': ['OK', 'OK', 'MA2：Timecode changed after preview'],
  'SYNC after SNAPSHOT': ['OK', 'OK', 'OK', 'OK'],
  'SYNC with an outdated snapshot': ['OK', 'MA2：Timecode or Sequence changed after preview'],
  'SYNC Sequence changed during preflight': ['OK', 'MA2：Sequence changed during snapshot'],
  'SYNC Sequence changed after its check': ['OK', 'OK'],
  'SYNC Timecode changed after preflight': ['OK', 'MA2：Timecode changed before write']
};

/** The stepping plugin does at most one Export or Import per Telnet line; the write is its backup
 * export and Import together. A plugin from before steps answers the program's 'run' in one line. */
function checkSteps(ma2: Ma2LuaConsole, stepped: boolean): void {
  const lines = ma2.perLine.filter(entry => /','(?:run|step)','/.test(entry.line));
  if (!stepped) { expect(lines.every(entry => entry.line.includes("','run','"))).toBe(true); return; }
  for (const { commands } of lines) {
    const exports = commands.filter(command => command.startsWith('Export '));
    const imports = commands.filter(command => command.startsWith('Import '));
    if (imports.length === 0) expect(exports.length).toBeLessThanOrEqual(1);
    else {
      expect(imports).toHaveLength(1);
      // CREATE imports a new, empty Timecode with no backup; APPLY and SYNC back up first.
      expect(exports.every(command => command.includes('"tblink_backup_'))).toBe(true);
      expect(exports.length).toBeLessThanOrEqual(1);
      expect(commands.at(-1)).toBe(imports[0]);
    }
  }
}

type Outcome = { results: string[]; commands: string[]; state: Buffer };
// Positions in Lua's own error messages move with the source; the message itself must not.
const normalize = (message: string): string => message.replace(/\[string "tblink_bridge"\]:\d+: /g, '');
async function record(source: string, setup: ((ma2: Ma2LuaConsole) => void) | undefined, run: Flow['run'], lane: Ma2Lane = 'bg'): Promise<Outcome> {
  const ma2 = new Ma2LuaConsole(source);
  show(ma2); setup?.(ma2);
  const wire = new Ma2NetworkWire(ma2);
  const results: string[] = [];
  let index = 0;
  const exchange = async (request: Request): Promise<string> => {
    const id = requestId(index++);
    try {
      const value = await wire.exchange(id, request.operation, request.target, request.body ?? '', () => undefined, undefined, undefined, undefined, lane);
      results.push(`OK ${value}`); return value;
    } catch (error) {
      const reason = normalize(error instanceof Error ? error.message : String(error));
      // The frozen bridge left these two comparison exports behind on a mismatch.
      // Check that exact historical difference before comparing all remaining files.
      if (source === singleRunBridgeSource && (reason === 'MA2：Sequence changed during read' || reason === 'MA2：Executor changed during read')) {
        const prefix = request.operation === 'EXECUTOR' ? 'executor' : 'library';
        const base = `/fake/importexport/tblink_${prefix}_${id}`;
        ma2.lua("assert(os.remove(BASE .. '.xml')); assert(os.remove(BASE .. '_verify.xml'))", { BASE: base });
      }
      results.push(`ERROR ${reason}`); return '';
    }
  };
  await run(exchange, ma2);
  checkSteps(ma2, source === bridgeSource);
  // Every request released its transaction: the next one can begin.
  await expect(wire.exchange(requestId(999), 'LIST', 1, '', () => undefined)).resolves.toContain('"entries"');
  return { results, commands: ma2.commands(), state: ma2.state() };
}
const flow = (name: string): Flow['run'] => { const found = flows.find(entry => entry.name === name); if (!found) throw new Error(name); return found.run; };
const sequential = (requests: Request[]): Flow['run'] => async exchange => { for (const request of requests) await exchange(request); };

it('分配素材序列后读回实际执行器名称，重试复用同一位置', async () => {
  const ma2 = new Ma2LuaConsole(bridgeSource); show(ma2);
  const bridge = new Ma2OnpcBridge(new Ma2NetworkWire(ma2, false, undefined, true), showStopped);
  const body = assign() + '\nname';
  const first = ma2PoolRouteSchema.parse(JSON.parse(await bridge.request('ASSIGNSEQ', 9901, body)));
  expect(first).toMatchObject({ sequence: 9901, executor: '999.101', executorName: 'Executor 999.101' });
  expect(JSON.parse(await bridge.request('ASSIGNSEQ', 9901, body))).toEqual(first);
  expect(ma2.commands().filter(command => command.startsWith('Assign Sequence 9901 '))).toHaveLength(1);
});

it('复用已核对的快照仍逐个导出当前序列；控台并发修改会阻止写入', async () => {
  const ma2 = new Ma2LuaConsole(bridgeSource); show(ma2);
  const wire = new Ma2NetworkWire(ma2, false, undefined, true);
  const first = await wire.exchange(requestId(1), 'SNAPSHOT', 9910, '', () => undefined);
  const count = ma2.commands().length;
  const second = await wire.exchange(requestId(2), 'SNAPSHOT', 9910, '', () => undefined);
  expect(ma2.commands().slice(count).filter(command => command.startsWith('Export Sequence '))).toHaveLength(3);
  expect(second).toContain('<Sequ index="9902"');
  ma2.set('Sequence 9903', { name: 'Changed', xml: sequenceXml(9903).replace('序列 9903', 'Changed') });
  await expect(wire.exchange(requestId(3), 'SYNC', 9910, syncBody(second, timecodeXml(9910, [[9903, 1]])), () => undefined)).rejects.toThrow('changed');
  expect(first).toContain('<Timecode');
  expect(ma2.commands().some(command => command.startsWith('Import '))).toBe(false);
});

it('一次导出分散的时间线后仍按原编号逐条核对范围', async () => {
  const single = await record(bridgeSource, undefined, sequential([{ operation: 'TCRANGES', target: 1 }]));
  const grouped = await record(bridgeSource, undefined, sequential([{ operation: 'TCRANGES', target: 1, body: 'editing' }]));
  const entries = (result: string) => ma2TimecodeRangesSchema.parse(JSON.parse(result.slice(3))).entries;
  expect(entries(grouped.results[0]!)).toEqual(entries(single.results[0]!));
  expect(grouped.commands.filter(command => command.startsWith('Export Timecode '))).toEqual([`Export Timecode 9902 + 9910 "tblink_tcrange_${requestId(0)}" /o`]);
});

it('控台选了外部盘且只生成单条导出文件时仍读回每条时间线', async () => {
  const extra = Array.from({ length: 63 }, (_, i) => i + 1);
  const records = await record(bridgeSource, desk => {
    desk.lua('FAKE.external_drive=true; FAKE.single_export=true');
    for (const n of extra) desk.set(`Timecode ${n}`, { name: `TC${n}`, xml: timecodeXml(n, []) });
  }, sequential([{ operation: 'TCRANGES', target: 1, body: 'editing' }, { operation: 'READ', target: 15 }]));
  const ranges = ma2TimecodeRangesSchema.parse(JSON.parse(records.results[0]!.slice(3)));
  expect(ranges.entries.map(entry => entry.target)).toEqual([...extra, 9902, 9910]);
  expect(records.results[1]).toContain('<Timecode index="14"');
  expect(records.commands.filter(command => command.startsWith('Export Timecode '))).toHaveLength(67);
});

it('TCRANGES 给控台原生 amount 只传一个句柄，不把 assert 的错误文字作为第二个参数', async () => {
  const result = await record(bridgeSource, ma2 => {
    ma2.lua("local amount = gma.show.getobj.amount; gma.show.getobj.amount = function(...) if select('#', ...) ~= 1 then return nil end; return amount(...) end");
  }, sequential([{ operation: 'TCRANGES', target: 1 }]));
  expect(result.results[0]).toMatch(/^OK /);
  expect(result.results[0]).toContain('"entries"');
});

describe('插件真实代码：和一次做完的旧插件结果逐字节一样', () => {
  it.each(scenarios)('$name', async scenario => {
    const before = await record(singleRunBridgeSource, scenario.setup, sequential(scenario.requests));
    expect(before.results.map(result => result.startsWith('OK ') ? 'OK' : result.slice(6))).toEqual(baseline[scenario.name]);
    expect(await record(bridgeSource, scenario.setup, sequential(scenario.requests))).toEqual(before);
  });
  it.each(flows)('$name', async flow => {
    const before = await record(singleRunBridgeSource, flow.setup, flow.run);
    expect(before.results.map(result => result.startsWith('OK ') ? 'OK' : result.slice(6))).toEqual(baseline[flow.name]);
    expect(await record(bridgeSource, flow.setup, flow.run)).toEqual(before);
  });
});

// M4: a read on the foreground lane runs the same console commands in the same order and answers the same as on
// the one lane before lanes; only what the foreground lane takes is tried there.
describe('前台道上的只读请求：和一次做完的旧插件结果逐字节一样（M4）', () => {
  const foreground = scenarios.filter(scenario => scenario.requests.every(request => ma2Lane(request.operation) === 'fg'));
  it('前台道的场景都在：页面、页面目录、目录、执行器', () => {
    expect(foreground.map(scenario => scenario.name)).toEqual(['PAGES', 'PAGE', 'LIST LISTSEQ', 'EXECUTOR', 'EXECUTOR changed during read']);
  });
  it.each(foreground)('$name', async scenario => {
    const before = await record(singleRunBridgeSource, scenario.setup, sequential(scenario.requests));
    expect(before.results.map(result => result.startsWith('OK ') ? 'OK' : result.slice(6))).toEqual(baseline[scenario.name]);
    expect(await record(bridgeSource, scenario.setup, sequential(scenario.requests), 'fg')).toEqual(before);
  });
});

describe('旧插件上录下的基线本身是对的', () => {
  it('SYNC：预检快照逐个序列导出两次、写入前备份、Import、写后导出，顺序固定', async () => {
    const outcome = await record(singleRunBridgeSource, undefined, flow('SYNC after SNAPSHOT'));
    expect(outcome.results.slice(0, 2).every(result => result.startsWith('OK '))).toBe(true);
    const id = requestId(1);
    const write = outcome.commands.slice(outcome.commands.findIndex(command => command.includes(`tblink_snapshot_${id}_preflight`)));
    expect(write.slice(0, 12)).toEqual([
      `Export Timecode 9910 "tblink_snapshot_${id}_preflight" /o`,
      `Export Sequence 9903 "tblink_sequence_${id}_preflight_9903" /o`, `Export Sequence 9903 "tblink_sequence_${id}_preflight_9903_verify" /o`,
      `Export Sequence 9904 "tblink_sequence_${id}_preflight_9904" /o`, `Export Sequence 9904 "tblink_sequence_${id}_preflight_9904_verify" /o`,
      `Export Sequence 9905 "tblink_sequence_${id}_preflight_9905" /o`, `Export Sequence 9905 "tblink_sequence_${id}_preflight_9905_verify" /o`,
      `Export Timecode 9910 "tblink_snapshot_verify_${id}_preflight" /o`,
      `Export Timecode 9910 "tblink_backup_${id}" /o`,
      `Import "tblink_write_${id}.xml" At Timecode 9910 /o /nc`,
      `Export Timecode 9910 "tblink_verify_${id}" /o`,
      `Export Timecode 9910 "tblink_snapshot_${requestId(2)}" /o`
    ]);
    // Only write backups stay on the console.
    expect(outcome.state.toString()).toContain(`tblink_backup_${id}.xml`);
    expect(outcome.state.toString()).not.toContain(`tblink_write_${id}.xml`);
  });
  it('控台在预检中途被改：拦住，不写', async () => {
    const outcome = await record(singleRunBridgeSource, undefined, flow('SYNC Sequence changed during preflight'));
    expect(outcome.results[1]).toBe('ERROR MA2：Sequence changed during snapshot');
    expect(outcome.commands.some(command => command.startsWith('Import'))).toBe(false);
  });
  it('预检之后、写入之前时间码被改：拦住，不写', async () => {
    const outcome = await record(singleRunBridgeSource, undefined, flow('SYNC Timecode changed after preflight'));
    expect(outcome.results[1]).toBe('ERROR MA2：Timecode changed before write');
    expect(outcome.commands.some(command => command.startsWith('Import'))).toBe(false);
  });
  it('本机文件桥：一个请求文件，一次答完', () => {
    for (const source of [singleRunBridgeSource, bridgeSource]) {
      const ma2 = new Ma2LuaConsole(source, 'file');
      show(ma2);
      const id = requestId(5);
      expect(ma2.poll(`${id}\nREAD\n9902\n0\n`)).toMatch(new RegExp(`^${id}\\nOK\\n\\d+\\n<\\?xml`));
      expect(ma2.poll(`${requestId(6)}\nSNAPSHOT\n9910\n0\n`)).toContain('<Sequ index="9902"');
    }
  });
});

// The plugin protocol itself, line by line, as a Telnet client sends it.
async function rpc(ma2: Ma2LuaConsole, action: string, id: string, args = ''): Promise<string> {
  const token = randomBytes(16).toString('hex');
  return ma2.command(`Lua "TBLINK_NET('${token}','${action}','${id}'${args})"`, text => ma2ResponseLine(text, `TBLINK_RPC_${token}:`));
}
const rpcError = (reply: string): string => reply.startsWith('ERR:') ? Buffer.from(reply.slice(4), 'hex').toString() : `not an error: ${reply}`;
// SYNC refers to the plugin's own copy of the last SNAPSHOT (beginsync), as the program does: the
// snapshot that crosses the network has no CueDatas. `body` is then only the desired Timecode.
async function upload(ma2: Ma2LuaConsole, id: string, operation: Ma2Operation, target: number, body: string, snapshotId?: string): Promise<void> {
  const data = Buffer.from(body);
  expect(await rpc(ma2, snapshotId ? 'beginsync' : 'begin', id, `,'${snapshotId ?? operation}',${target},${data.length}`)).toBe('ACK');
  for (let offset = 0; offset < data.length; offset += 256) expect(await rpc(ma2, 'chunk', id, `,${offset / 256 + 1},'${data.subarray(offset, offset + 256).toString('hex')}'`)).toBe('ACK');
}
async function download(ma2: Ma2LuaConsole, id: string, receipt: string): Promise<string> {
  const size = Number(/^DONE:(\d+)$/.exec(receipt)?.[1]);
  const parts: Buffer[] = [];
  for (let offset = 0; offset < size; offset += 256) parts.push(Buffer.from((await rpc(ma2, 'read', id, `,${offset}`)).slice(5), 'hex'));
  expect(await rpc(ma2, 'release', id)).toBe('ACK');
  return Buffer.concat(parts).toString('utf8');
}
/** Old program: one 'run' does the whole request. */
async function runAtOnce(ma2: Ma2LuaConsole, id: string, operation: Ma2Operation, target: number, body = '', snapshotId?: string): Promise<string> {
  await upload(ma2, id, operation, target, body, snapshotId);
  return download(ma2, id, await rpc(ma2, 'run', id));
}
/** New program: 'run' with 'steps', then one 'step' per line; `between` runs before each 'step'. */
async function runInSteps(ma2: Ma2LuaConsole, id: string, operation: Ma2Operation, target: number, body = '', between: (done: number) => Promise<void> | void = () => undefined, snapshotId?: string): Promise<{ response: string; steps: number }> {
  await upload(ma2, id, operation, target, body, snapshotId);
  let reply = await rpc(ma2, 'run', id, ",'steps'");
  let steps = 1;
  for (let step = /^STEP:(\d+)$/.exec(reply); step; step = /^STEP:(\d+)$/.exec(reply)) {
    expect(Number(step[1])).toBe(steps);
    await between(steps);
    reply = await rpc(ma2, 'step', id);
    steps += 1;
  }
  return { response: await download(ma2, id, reply), steps };
}
const stepLines = (ma2: Ma2LuaConsole): string[][] => ma2.perLine.filter(entry => /','(?:run|step)','/.test(entry.line)).map(entry => entry.commands);
const responseBody = (response: string): string => normalize(/^[a-f0-9]{32}\n(?:OK|ERROR)\n\d+\n([\s\S]*)$/.exec(response)?.[1] ?? 'unparsed');
/** The whole answer with Lua's source positions taken out (fengari's assert adds them; the console's does not). */
const answer = (response: string): string => normalize(response).replace(/^([a-f0-9]{32}\n(?:OK|ERROR)\n)\d+\n/, '$1');
const lightsOff = (ma2: Ma2LuaConsole) => async (): Promise<void> => { await ma2.command(`Lua "gma.cmd('Off Executor 1000.101'); gma.echo('OFF_SENT:ok')"`, text => ma2ResponseLine(text, 'OFF_SENT:')); };

describe('插件分步', () => {
  it('快速读回先单独确认 Import，后续步骤只读取已写入的内容', async () => {
    const ma2 = new Ma2LuaConsole(); show(ma2);
    const id = requestId(2);
    const snapshotId = requestId(1);
    await runAtOnce(ma2, snapshotId, 'SNAPSHOT', 9910);
    await upload(ma2, id, 'SYNC', 9910, timecodeXml(9910, [[9903, 1], [9904, 2]]), snapshotId);
    ma2.perLine.length = 0;
    let reply = await rpc(ma2, 'run', id, ",'steps','checked','confirm','snapshot',16384");
    let acknowledged = false;
    for (let step = 1; reply.startsWith('STEP:') && step < 30; step++) {
      const commands = stepLines(ma2).at(-1) ?? [];
      const imported = commands.some(command => command.startsWith('Import '));
      if (imported) {
        expect(acknowledged).toBe(false);
        expect(commands.at(-1)).toMatch(/^Import /);
        acknowledged = true;
      } else if (acknowledged) {
        expect(commands.every(command => command.startsWith('Export '))).toBe(true);
      }
      expect(reply).toBe(`STEP:${step}:${acknowledged ? 'verify' : 'before'}`);
      reply = await rpc(ma2, 'step', id);
    }
    expect(reply).toMatch(/^INLINE:\d+$/);
    expect(acknowledged).toBe(true);
    expect(stepLines(ma2).flat().filter(command => command.startsWith('Import '))).toHaveLength(1);
    expect(stepLines(ma2).flat().filter(command => command.startsWith('Export Timecode 9910 '))).toEqual([
      `Export Timecode 9910 "tblink_backup_${id}" /o`, `Export Timecode 9910 "tblink_verify_${id}" /o`
    ]);
    expect(stepLines(ma2).at(-1)?.every(command => command.startsWith('Export '))).toBe(true);
  });

  it('写入后在控台切换到另一个序列并移除原序列，读回实际引用的序列', async () => {
    const desk = new Ma2LuaConsole(); show(desk);
    const wire = new Ma2NetworkWire(desk, false, undefined, true);
    const baseline = await wire.exchange(requestId(1), 'SNAPSHOT', 9910, '', () => undefined);
    desk.beforeLine = () => {
      if (!desk.commands().some(command => command.startsWith('Import '))) return;
      desk.beforeLine = null;
      desk.set('Timecode 9910', { xml: timecodeXml(9910, [[9904, 2]], '现场改动') });
      desk.remove('Sequence 9903');
    };
    const desired = timecodeXml(9910, [[9903, 1]]);
    const reply = await wire.exchange(requestId(2), 'SYNC', 9910, syncBody(baseline, desired), () => undefined);
    expect(reply).toMatch(/^SNAPSHOT\n/);
    expect(reply).toContain('现场改动');
    expect(reply).toContain('<Sequ index="9903"');
    expect(reply).not.toContain('<Sequ index="9902"');
    expect(desk.commands().filter(command => command.startsWith('Import '))).toHaveLength(1);
  });

  it('控台已确认 Import 后发生读取错误，保留备份并标明已经写入', async () => {
    const desk = new Ma2LuaConsole(); show(desk);
    const wire = new Ma2NetworkWire(desk, false, undefined, true);
    const baseline = await wire.exchange(requestId(1), 'SNAPSHOT', 9910, '', () => undefined);
    desk.beforeLine = line => {
      if (!line.includes("'step'") || !desk.commands().some(command => command.startsWith('Import '))) return;
      desk.beforeLine = null;
      throw new Error('Sequence changed during snapshot');
    };
    const id = requestId(2);
    await expect(wire.exchange(id, 'SYNC', 9910, syncBody(baseline, timecodeXml(9910, [[9903, 1]])), () => undefined))
      .rejects.toMatchObject({ sent: true, writeAcknowledged: true, backupFile: `tblink_backup_${id}.xml` });
    expect(desk.commands().filter(command => command.startsWith('Import '))).toHaveLength(1);
  });

  it('PING 回答带 steps=1，旧插件只回版本', async () => {
    expect(responseBody(await runAtOnce(new Ma2LuaConsole(), requestId(1), 'PING', 1))).toBe('3.3.4.3\nsteps=1');
    expect(responseBody(await runAtOnce(new Ma2LuaConsole(singleRunBridgeSource), requestId(1), 'PING', 1))).toBe('3.3.4.3');
  });

  it('SYNC：每步最多一次导出，写入那一步是备份导出加 Import，步之间插进来的关灯照常执行', async () => {
    const single = new Ma2LuaConsole(singleRunBridgeSource); show(single);
    const ma2 = new Ma2LuaConsole(); show(ma2);
    const desired = timecodeXml(9910, [[9903, 1], [9904, 2]], '写入');
    const snapshot = responseBody(await runAtOnce(ma2, requestId(1), 'SNAPSHOT', 9910));
    expect(responseBody(await runAtOnce(single, requestId(1), 'SNAPSHOT', 9910))).toBe(snapshot);
    ma2.perLine.length = 0;
    const { response, steps } = await runInSteps(ma2, requestId(2), 'SYNC', 9910, desired, lightsOff(ma2), requestId(1));
    // Three Sequences: preflight 1 + 2×3 + 1, then the write and the readback.
    expect(steps).toBe(10);
    const id = requestId(2);
    expect(stepLines(ma2)).toEqual([
      [`Export Timecode 9910 "tblink_snapshot_${id}_preflight" /o`],
      [`Export Sequence 9903 "tblink_sequence_${id}_preflight_9903" /o`], [`Export Sequence 9903 "tblink_sequence_${id}_preflight_9903_verify" /o`],
      [`Export Sequence 9904 "tblink_sequence_${id}_preflight_9904" /o`], [`Export Sequence 9904 "tblink_sequence_${id}_preflight_9904_verify" /o`],
      [`Export Sequence 9905 "tblink_sequence_${id}_preflight_9905" /o`], [`Export Sequence 9905 "tblink_sequence_${id}_preflight_9905_verify" /o`],
      [`Export Timecode 9910 "tblink_snapshot_verify_${id}_preflight" /o`],
      [`Export Timecode 9910 "tblink_backup_${id}" /o`, `Import "tblink_write_${id}.xml" At Timecode 9910 /o /nc`],
      [`Export Timecode 9910 "tblink_verify_${id}" /o`]
    ]);
    // The lights-off went out between every two steps, never inside one.
    const commands = ma2.commands();
    const offs = commands.flatMap((command, index) => command === 'Off Executor 1000.101' ? [index] : []);
    expect(offs).toHaveLength(9);
    expect(commands[offs[7]! - 1]).toContain('tblink_snapshot_verify_');
    expect(commands[offs[8]! - 1]).toMatch(/^Import /);
    expect(responseBody(response)).toContain('name="写入"');
    // Same answer as the single run; only the export time in <Info> moved with the extra commands.
    const exportTime = (text: string): string => answer(text).replace(/datetime="\d+"/, 'datetime=""');
    expect(exportTime(response)).toBe(exportTime(await runAtOnce(single, requestId(2), 'SYNC', 9910, desired, requestId(1))));
  });

  it('老流程（不带 steps 的 run）一条命令做完，回答和旧插件一样', async () => {
    const single = new Ma2LuaConsole(singleRunBridgeSource); show(single);
    const ma2 = new Ma2LuaConsole(); show(ma2);
    await runAtOnce(ma2, requestId(1), 'SNAPSHOT', 9910);
    await runAtOnce(single, requestId(1), 'SNAPSHOT', 9910);
    ma2.perLine.length = 0;
    const desired = timecodeXml(9910, [[9903, 1]]);
    const response = await runAtOnce(ma2, requestId(2), 'SYNC', 9910, desired, requestId(1));
    expect(responseBody(response)).toContain('<Timecode index="9909"');
    expect(response).toBe(await runAtOnce(single, requestId(2), 'SYNC', 9910, desired, requestId(1)));
    expect(stepLines(ma2)).toHaveLength(1);
    expect(stepLines(ma2)[0]).toHaveLength(11);
  });

  it('一步里出错：回答和一次做完时一样，事务清掉，下一次 begin 照常开始', async () => {
    const single = new Ma2LuaConsole(singleRunBridgeSource); show(single);
    const ma2 = new Ma2LuaConsole(); show(ma2);
    const snapshot = responseBody(await runAtOnce(ma2, requestId(1), 'SNAPSHOT', 9910));
    await runAtOnce(single, requestId(1), 'SNAPSHOT', 9910);
    // A preview the console no longer matches (here: the compact one, sent in full instead of by reference).
    const body = syncBody(snapshot, timecodeXml(9910, [[9903, 1]]));
    const { response, steps } = await runInSteps(ma2, requestId(2), 'SYNC', 9910, body);
    expect(steps).toBe(8);
    expect(responseBody(response)).toBe('Timecode or Sequence changed after preview');
    expect(answer(response)).toBe(answer(await runAtOnce(single, requestId(2), 'SYNC', 9910, body)));
    expect(ma2.commands().some(command => command.startsWith('Import'))).toBe(false);
    expect(responseBody(await runAtOnce(ma2, requestId(3), 'READ', 9902))).toContain('<Timecode index="9901"');
  });

  it('步与步之间控台被改：“写入中控台被改”照样拦住，不写', async () => {
    for (const [after, change, message] of [
      [1, 'Sequence 9903', 'Timecode or Sequence changed after preview'],
      [2, 'Sequence 9903', 'Sequence changed during snapshot'],
      [7, 'Timecode 9910', 'Timecode changed during snapshot'],
      [8, 'Timecode 9910', 'Timecode changed before write']
    ] as const) {
      const ma2 = new Ma2LuaConsole(); show(ma2);
      await runAtOnce(ma2, requestId(1), 'SNAPSHOT', 9910);
      const changed = change.startsWith('Sequence') ? sequenceXml(9903, '', '<Cue index="3"><Number number="3" sub_number="0" /></Cue>') : timecodeXml(9910, [[9903, 2]]);
      const { response } = await runInSteps(ma2, requestId(2), 'SYNC', 9910, timecodeXml(9910, [[9903, 1]]), done => {
        if (done === after) ma2.lua(`FAKE.objects[ADDRESS].xml = CHANGED`, { ADDRESS: change, CHANGED: changed });
      }, requestId(1));
      expect(responseBody(response)).toBe(message);
      expect(ma2.commands().some(command => command.startsWith('Import'))).toBe(false);
    }
  });

  it('事务 120 秒过期的规则不变：每一步都续期，停在半路 120 秒后别人能开始', async () => {
    const ma2 = new Ma2LuaConsole(); show(ma2);
    const id = requestId(1);
    await upload(ma2, id, 'SNAPSHOT', 9910, '');
    expect(await rpc(ma2, 'run', id, ",'steps'")).toBe('STEP:1');
    ma2.lua('FAKE.now = FAKE.now + 119');
    expect(await rpc(ma2, 'step', id)).toBe('STEP:2');
    ma2.lua('FAKE.now = FAKE.now + 119');
    expect(await rpc(ma2, 'step', id)).toBe('STEP:3');
    expect(rpcError(await rpc(ma2, 'begin', requestId(2), ",'READ',9902,0"))).toContain('Another network request is pending');
    ma2.lua('FAKE.now = FAKE.now + 121');
    expect(rpcError(await rpc(ma2, 'step', id))).toContain('Network request expired or mismatched');
    expect(await rpc(ma2, 'begin', requestId(2), ",'READ',9902,0")).toBe('ACK');
  });

  it('没有在等的步时 step 报错，不执行任何东西', async () => {
    const ma2 = new Ma2LuaConsole(); show(ma2);
    const id = requestId(1);
    await upload(ma2, id, 'READ', 9902, '');
    expect(rpcError(await rpc(ma2, 'step', id))).toContain('No step pending');
    const done = await rpc(ma2, 'run', id, ",'steps'");
    expect(done).toMatch(/^DONE:\d+$/);
    expect(rpcError(await rpc(ma2, 'step', id))).toContain('No step pending');
    expect(ma2.commands()).toHaveLength(1);
    await download(ma2, id, done);
  });
});

describe('新旧联动台和新旧插件', () => {
  it('新联动台配旧插件：旧插件不认 steps，run 直接回 DONE，结果照常', async () => {
    const ma2 = new Ma2LuaConsole(singleRunBridgeSource); show(ma2);
    const wire = new Ma2NetworkWire(ma2);
    let asked = 0;
    const snapshot = await wire.exchange(requestId(1), 'SNAPSHOT', 9910, '', () => undefined, undefined, undefined, () => { asked += 1; });
    expect(snapshot).toContain('<Sequ index="9904"');
    expect(asked).toBe(1);
    await expect(wire.exchange(requestId(2), 'SYNC', 9910, syncBody(snapshot, timecodeXml(9910, [[9903, 1]])), () => undefined)).resolves.toContain('<Timecode index="9909"');
    expect(ma2.lines.filter(line => line.includes("','step','"))).toEqual([]);
    expect(await new Ma2OnpcBridge(wire, showStopped).request('PING', 1)).toBe('3.3.4.3');
  });
  it('新联动台配新插件：一步一步走，PING 只把版本交给调用方', async () => {
    const ma2 = new Ma2LuaConsole(); show(ma2);
    const wire = new Ma2NetworkWire(ma2);
    let asked = 0;
    await wire.exchange(requestId(1), 'SNAPSHOT', 9910, '', () => undefined, undefined, undefined, () => { asked += 1; });
    expect(asked).toBe(8);
    expect(ma2.lines.filter(line => line.includes("','step','"))).toHaveLength(7);
    expect(parseMa2Ping(await wire.exchange(requestId(2), 'PING', 1, '', () => undefined))).toEqual({ version: '3.3.4.3', steps: true });
    expect(await new Ma2OnpcBridge(wire, showStopped).request('PING', 1)).toBe('3.3.4.3');
  });
  // The program before steps: 'run' with no argument, expects DONE. Same requests as the wire above.
  it('旧联动台配新插件：不带 steps 的 run 一次做完，和旧插件的回答一样', async () => {
    for (const source of [singleRunBridgeSource, bridgeSource]) {
      const ma2 = new Ma2LuaConsole(source); show(ma2);
      const snapshot = responseBody(await runAtOnce(ma2, requestId(1), 'SNAPSHOT', 9910));
      expect(snapshot).toContain('<Sequ index="9904"');
      expect(responseBody(await runAtOnce(ma2, requestId(2), 'SYNC', 9910, timecodeXml(9910, [[9903, 1]]), requestId(1)))).toContain('<Timecode index="9909"');
      expect(ma2.lines.filter(line => line.includes("','step','"))).toEqual([]);
      // Old program's version text: the first line is still the console version, so `3.3.4` reads as before.
      expect(responseBody(await runAtOnce(ma2, requestId(3), 'PING', 1)).split('\n')[0]!.split('.').slice(0, 3)).toEqual(['3', '3', '4']);
    }
  });
});

describe('联动台装插件', () => {
  const digest = (source: string): string => createHash('sha256').update(Buffer.from(source, 'utf8')).digest('hex');
  it('另一份联动台在读时等它读完并释放，然后才升级旧组件', async () => {
    const desk = new Ma2LuaConsole(singleRunBridgeSource);
    const source = digest(singleRunBridgeSource), id = requestId(21);
    desk.lua('TBLINK_BRIDGE_SOURCE=DIGEST', { DIGEST: source });
    expect(await rpc(desk, 'begin', id, ",'PING',1,0")).toBe('ACK');
    let finishedRead = false;
    await ensureMa2NetworkBridge(desk, bridgeSource, async waiting => {
      if (!waiting || finishedRead) return;
      expect(desk.lua('return TBLINK_BRIDGE_SOURCE')[0]?.toString()).toBe(source);
      expect(await rpc(desk, 'run', id)).toMatch(/^DONE:/);
      expect(await rpc(desk, 'release', id)).toBe('ACK');
      finishedRead = true;
    });
    expect(finishedRead).toBe(true);
    expect(desk.lua('return TBLINK_BRIDGE_SOURCE')[0]?.toString()).toBe(digest(bridgeSource));
  });
  it('等候升级时切换 Show 不会在新的 Show 上安装，也不会替别人释放事务', async () => {
    const desk = new Ma2LuaConsole(singleRunBridgeSource), id = requestId(22);
    desk.lua('TBLINK_BRIDGE_SOURCE=DIGEST', { DIGEST: digest(singleRunBridgeSource) });
    expect(await rpc(desk, 'begin', id, ",'PING',1,0")).toBe('ACK');
    await expect(ensureMa2NetworkBridge(desk, bridgeSource, waiting => {
      if (waiting) desk.lua("FAKE.vars.SHOWFILE='other'");
      return Promise.resolve();
    })).rejects.toThrow('等待期间控台或 Show 已更换');
    expect(desk.lines.some(line => line.includes('parts={}'))).toBe(false);
    expect(await rpc(desk, 'release', id)).toBe('ACK');
  });
  it('控台上没有插件：装上新插件，接着一步一步同步', async () => {
    const ma2 = new Ma2LuaConsole(null); show(ma2);
    await ensureMa2NetworkBridge(ma2, bridgeSource);
    expect(ma2.lua('return TBLINK_BRIDGE_SOURCE')[0]?.toString()).toBe(digest(bridgeSource));
    const wire = new Ma2NetworkWire(ma2);
    expect(parseMa2Ping(await wire.exchange(requestId(1), 'PING', 1, '', () => undefined)).steps).toBe(true);
    await expect(wire.exchange(requestId(2), 'SNAPSHOT', 9902, '', () => undefined)).resolves.toContain('<Sequ index="9900"');
    expect(ma2.lines.filter(line => line.includes("','step','")).length).toBeGreaterThan(0);
  });
  it('大组件分段传输后交给 Lua 的 UTF-8 原文逐字节一致，每行仍在控台上限内', async () => {
    const ma2 = new Ma2LuaConsole(null);
    ma2.lua("local original=load;load=function(src,name,...) if name=='tblink_bridge' then TEST_BRIDGE_TEXT=src end;return original(src,name,...) end");
    const source = '-- ' + '现场灯光：'.repeat(1200) + '\n' + bridgeSource;
    await ensureMa2NetworkBridge(ma2, source);
    expect(ma2.lua('return TEST_BRIDGE_TEXT')[0]).toEqual(Buffer.from(source));
    expect(ma2.lines.filter(line => line.includes("local h='")).length).toBeLessThan(Math.ceil(Buffer.byteLength(source) / 350));
    expect(ma2.lines.every(line => Buffer.byteLength(line) <= 1024)).toBe(true);
  });
  it('控台上是分步以前的插件：用旧插件自己的锁核对后换成新插件', async () => {
    const ma2 = new Ma2LuaConsole(singleRunBridgeSource); show(ma2);
    ma2.lua(`TBLINK_BRIDGE_SOURCE = DIGEST`, { DIGEST: digest(singleRunBridgeSource) });
    await ensureMa2NetworkBridge(ma2, bridgeSource);
    expect(ma2.lua('return TBLINK_BRIDGE_SOURCE')[0]?.toString()).toBe(digest(bridgeSource));
    // The upgrade check is a plain 'run' of PING on the old plugin: answered DONE in one line.
    expect(ma2.lines.filter(line => line.includes("','run','"))).toHaveLength(1);
    expect(parseMa2Ping(await new Ma2NetworkWire(ma2).exchange(requestId(1), 'PING', 1, '', () => undefined)).steps).toBe(true);
    // And back: an older program installs its own plugin over the new one the same way.
    await ensureMa2NetworkBridge(ma2, singleRunBridgeSource);
    expect(parseMa2Ping(await new Ma2NetworkWire(ma2).exchange(requestId(2), 'PING', 1, '', () => undefined))).toEqual({ version: '3.3.4.3', steps: false });
  });
});
