import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Ma2ExecutorInputService } from './ma2-executor-input';
import { Ma2LiveService } from './ma2-live-service';
import { Ma2ConsoleBackups } from './ma2-console-backups';
import { Ma2NetworkManager } from './ma2-network-manager';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { bridgeSource, Ma2LuaConsole } from './fixtures/ma2-lua-console';
import { showStopped } from './fixtures/show-gates';
import { setSelectedConsole } from './fixtures/ma2-selected-console';
import { Ma2StageService } from './ma2-stage-service';
import { packMidiRequest, unpackMidiReply } from './ma2-midi-codec';
import { deleteMa2Timeline } from './ma2-timeline-edit';
import { ma2InventoryFingerprint } from './ma2-catalog';
import { inspectMa2TimecodeXml } from './ma2-timecode-xml';
import { usbMidiBundle } from './ma2-midi-install';
import { Ma2MidiLine } from './ma2-midi-line';
import { ma2MidiFiles, ma2MidiPlugin } from './ma2-midi-plugin';
import { Ma2OnpcBridge } from './ma2-onpc-bridge';
import { readMa2ShowSource } from './ma2-show-probe';
import { playMa2Cue } from './ma2-pool-playback';
import type { MidiPortBroker } from './midi-port-broker';

const midi = readFileSync(new URL('../../../../../tools/ma2/tblink_midi.lua', import.meta.url), 'utf8');
const timecode = readFileSync(new URL('./fixtures/ma2-timecode-fractional-3.3.xml', import.meta.url), 'utf8');
const sequence = readFileSync(new URL('./fixtures/ma2-sequence-fractional-3.3.xml', import.meta.url), 'utf8');

function lab(plugin = midi) {
  const desk = new Ma2LuaConsole(null);
  desk.lua("FAKE.vars.HOSTTYPE='onPC';FAKE.main=assert(load(SOURCE,'midi','t'))(); FAKE.main()", { SOURCE: ma2MidiPlugin(bridgeSource, plugin) });
  desk.set('Timecode 9902', { xml: timecode });
  desk.set('Sequence 9901', { xml: sequence, label: 'TBLINK_CUE_REFERENCE_ACCEPTANCE', cues: [{ number: '1.25', label: 'A' }, { number: '7.5', label: 'B' }] });
  const notes: number[] = [];
  let corrupt = false, closed = false;
  const broker: Pick<MidiPortBroker, 'openMa2'> = {
    openMa2: (_input, _output, listener) => Promise.resolve({
      close: () => { closed = true; return Promise.resolve(); },
      send: ([status, note]) => {
        if (status !== 0x9f) return Promise.resolve();
        notes.push(note!);
        if (note! < 112 && notes.length < 28) return Promise.resolve();
        if (corrupt && notes.length > 1) { notes[20] = notes[20]! ^ 1; corrupt = false; }
        const [out] = desk.lua('local old=gma.cmd;local t={};gma.cmd=function(s) local cc,v=s:match("^MidiControl 15%.(%d+) (%d+)$");if cc then t[#t+1]=string.char(tonumber(cc),tonumber(v)) else old(s) end end;for i=#NOTES,1,-1 do TBLINK_MIDI_RX(NOTES:byte(i)) end;gma.cmd=old;return table.concat(t)', { NOTES: Buffer.from(notes.splice(0)) });
        if (!out?.length) throw new Error('Lua did not reply');
        for (let i = 0; i < out.length; i += 2) listener.message({ bytes: [0xbe, out[i]!, out[i+1]!], at100ns: 0n });
        return Promise.resolve();
      }
    })
  };
  const line = new Ma2MidiLine(broker, { input: 'test', output: 'test' }, reason => { throw new Error(reason); });
  return { desk, line, broker, damage: () => { corrupt = true; }, closed: () => closed, bridge: new Ma2OnpcBridge(line, showStopped) };
}

it('连接到一半取消，等端口释放后才允许下一次连接，不发握手', async () => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const events: string[] = [];
  const line = new Ma2MidiLine({ openMa2: async () => {
    await gate;
    return {
      send: () => { events.push('send'); return Promise.resolve(); },
      close: () => { events.push('close'); return Promise.resolve(); }
    };
  } }, { input: 'test', output: 'test' }, reason => { throw new Error(reason); });
  const opening = line.connect();
  line.disconnect();
  const closed = line.closed.then(() => { events.push('released'); });
  await Promise.resolve();
  expect(events).toEqual([]);
  finish();
  await expect(opening).rejects.toThrow('已取消');
  await closed;
  expect(events).toEqual(['close', 'released']);
});

it('长请求按块压缩，跨窗口、重复字节和中文均可无损往返，拒绝非法回指', () => {
  const desk = new Ma2LuaConsole(null);
  const decoder = 'local cat=table.concat;' + midi.slice(midi.indexOf('  local function expand_request'), midi.indexOf('  local function dispatch'));
  const raw = Buffer.from('A'.repeat(4100) + '调光\0灯光'.repeat(710) + 'x'.repeat(134));
  const packed = packMidiRequest(raw);
  expect(packed.length).toBeLessThan(raw.length / 8);
  expect(desk.lua(decoder + 'return expand_request(DATA)', { DATA: packed })[0]).toEqual(raw);
  expect(() => desk.lua(decoder + 'return expand_request(DATA)', { DATA: Buffer.from([90,0,0,0,10,128,0,1]) })).toThrow();
  const record = '<CueData value_multipart_index="0">\r\n<Channel fixture_id="123" subfixture_id="3" attribute_name="DIM" />\n<Value>0.001</Value>\n</CueData>\r\n';
  const xml = Buffer.from('<MA>\n' + record.repeat(600) + '</MA>');
  const encoder = midi.slice(midi.indexOf('  local pack, byte, cat'), midi.indexOf('  local function answer'));
  const [payload] = desk.lua('local coroutine={yield=function() end};' + encoder + 'return compress(DATA)', { DATA: xml });
  expect(payload!.length).toBeLessThan(xml.length / 10);
  expect(unpackMidiReply(payload!)).toEqual(xml);
});

it.each([['\n', '3.3.4.3'], ['\r\n', '3.7.0.5']] as const)('MIDI 逐组倒序到达仍可识别 Show、读回、写入并还原，修改只导入一次，换行 %j，版本 %s', async (newline, version) => {
  const { line, desk, bridge, closed } = lab();
  desk.set('Timecode 9902', { xml: timecode.replace(/\r?\n/g, newline) });
  desk.lua("FAKE.vars.VERSION=VERSION;FAKE.vars.HOSTTYPE='Console'", { VERSION: version });
  expect(await line.connect()).toBe(version);
  const sent = line.readTraffic().sentBytes;
  expect(await readMa2ShowSource(line)).toMatchObject({ show: 'tblink_fake_show' });
  expect(line.readTraffic().sentBytes - sent).toBe(6);
  const before = await bridge.request('READ', 9902);
  const afterFirst = line.readTraffic().sentBytes;
  const first = line.readTraffic().receivedBytes;
  expect(await bridge.request('READ', 9902)).toContain('time="45"');
  expect(line.readTraffic().sentBytes - afterFirst).toBe(28 * 6);
  expect(line.readTraffic().receivedBytes - first).toBeLessThan(first);
  const initial = await bridge.request('SNAPSHOT', 9902);
  const readStart = line.readTraffic().receivedBytes;
  const original = await bridge.request('SNAPSHOT', 9902);
  expect(original).toBe(initial);
  expect(line.readTraffic().receivedBytes - readStart).toBeLessThan(Buffer.byteLength(initial));
  const desired = before.replace('time="45"', 'time="75"');
  const start = line.readTraffic();
  const moved = await bridge.exchange('SYNC', 9902, original, desired);
  const end = line.readTraffic();
  expect(end.sentBytes - start.sentBytes).toBeLessThanOrEqual(1008);
  expect(end.receivedBytes - start.receivedBytes).toBeLessThanOrEqual(522);
  expect(moved.response).toContain('time="75"');
  expect(desk.lua("return FAKE.objects['Timecode 9902'].xml")[0]?.toString()).toBe(desired);
  expect(desk.commands().filter(cmd => cmd.startsWith('Import '))).toHaveLength(1);
  expect(moved.snapshot).toBeDefined();
  expect(await bridge.request('SYNC', 9902, moved.snapshot, before)).toContain('time="45"');
  expect(desk.commands().filter(cmd => cmd.startsWith('Import '))).toHaveLength(2);
  line.disconnect();
  await line.closed;
  expect(closed()).toBe(true);
});

it('M7 的常见行和动态行混用，字典校验错误不能读成另一份 XML', () => {
  const desk = new Ma2LuaConsole(null);
  const plugin = ma2MidiPlugin(bridgeSource, midi);
  const start = plugin.indexOf('  local pack, byte, cat');
  const encoder = plugin.slice(start, plugin.indexOf('  local function answer', start));
  const xml = Buffer.from(timecode.replace('TBLINK_FRACTIONAL_TIMECODE', '动感灯光 001'));
  const [legacy, packed] = desk.lua(encoder + 'local old=compress(DATA);seeded=true;return old,compress(DATA)', { DATA: xml });
  expect(packed![0]).toBe(3);
  expect(packed!.length).toBeLessThan(legacy!.length / 2);
  expect(unpackMidiReply(legacy!)).toEqual(xml);
  expect(unpackMidiReply(packed!)).toEqual(xml);
  packed![5] = packed![5]! ^ 1;
  expect(() => unpackMidiReply(packed!)).toThrow('回传不完整');
});

it('复读只缩短有变动的 Info 字段，时间线修改也必须读到', async () => {
  const { line, desk, bridge } = lab();
  const xml = timecode.replace('<Timecode', '<Info datetime="2026-12-14T10:20:30" showfile="测试" />\n\t<Timecode');
  const later = xml.replace('10:20:30', '10:20:31');
  try {
    await line.connect();
    desk.set('Timecode 9902', { xml });
    await bridge.request('READ', 9902);
    desk.set('Timecode 9902', { xml: later });
    const start = line.readTraffic();
    expect(await bridge.request('READ', 9902)).toContain('10:20:31');
    expect(line.readTraffic().receivedBytes - start.receivedBytes).toBeLessThan(120);
    desk.set('Timecode 9902', { xml: later.replace('time="45"', 'time="51"') });
    expect(await bridge.request('READ', 9902)).toContain('time="51"');
  } finally { line.disconnect(); await line.closed; }
});

it('M6 插件仍使用 Windows 短消息并完整读回', async () => {
  const { line, desk, bridge } = lab(midi.replace("seeded=data=='7'", 'seeded=false'));
  desk.set('Timecode 9902', { xml: timecode.replace(/\r?\n/g, '\r\n') });
  try {
    await line.connect();
    const desired = (await bridge.request('READ', 9902)).replace('time="45"', 'time="75"');
    const original = await bridge.request('SNAPSHOT', 9902);
    const start = line.readTraffic().sentBytes;
    await bridge.exchange('SYNC', 9902, original, desired);
    expect(line.readTraffic().sentBytes - start).toBeLessThanOrEqual(1008);
    expect(desk.lua("return FAKE.objects['Timecode 9902'].xml")[0]?.toString()).toBe(desired);
  } finally { line.disconnect(); await line.closed; }
});

it('旧 M5 不支持 Windows 短消息时仍逐字节同步，保留 CRLF', async () => {
  const { line, desk, bridge } = lab(midi.replace("seeded=data=='7'", 'seeded=false').replace("data=='6' and", 'false and'));
  desk.set('Timecode 9902', { xml: timecode.replace(/\r?\n/g, '\r\n') });
  try {
    await line.connect();
    const desired = (await bridge.request('READ', 9902)).replace('time="45"', 'time="75"');
    const original = await bridge.request('SNAPSHOT', 9902);
    const start = line.readTraffic().sentBytes;
    await bridge.exchange('SYNC', 9902, original, desired);
    expect(line.readTraffic().sentBytes - start).toBeGreaterThan(1008);
    expect(desk.lua("return FAKE.objects['Timecode 9902'].xml")[0]?.toString()).toBe(desired);
  } finally { line.disconnect(); await line.closed; }
});

it('短写入校验原始目标，控台拒绝破损包，未重发或导入', async () => {
  const { line, bridge, desk, damage } = lab();
  await line.connect();
  const source = await readMa2ShowSource(line);
  const before = await bridge.request('READ', 9902);
  damage();
  await expect(bridge.request('APPLY', 9902, before, before.replace('time="45"', 'time="53"'), undefined, undefined, undefined, source)).rejects.toThrow('checksum');
  expect(desk.commands().filter(cmd => cmd.startsWith('Import '))).toHaveLength(0);
  expect(await bridge.request('READ', 9902)).toContain('time="45"');
  line.disconnect();
});

it('损坏的 MIDI 消息不会执行，后续请求可用，过期的副本拒绝覆盖', async () => {
  const { line, damage, bridge, desk } = lab();
  await line.connect();
  damage();
  await expect(bridge.request('READ', 9902)).rejects.toThrow(/checksum/);
  const original = await bridge.request('SNAPSHOT', 9902);
  desk.set('Timecode 9902', { xml: timecode.replace('time="45"', 'time="30"') });
  await expect(bridge.request('SYNC', 9902, original, timecode.replace('time="45"', 'time="60"'))).rejects.toThrow(/changed/i);
  expect(desk.commands().filter(cmd => cmd.startsWith('Import '))).toHaveLength(0);
});

it('控台更换 Show 后旧请求不能触发，未支持的命令不会改走网络', async () => {
  const { line, desk } = lab();
  await line.connect();
  await playMa2Cue(line, { target: 'sequence', sequence: 9901, action: 'go' }, () => undefined);
  expect(desk.commands()).toContain('Go Sequence 9901');
  await expect(line.command()).rejects.toThrow('网络');
  desk.lua("FAKE.vars.SHOWFILE='other'");
  await expect(readMa2ShowSource(line)).rejects.toThrow();
  expect(line.state).toBe('disconnected');
});

it('主进程通过保存的 MIDI 口连接，手动读取前不扫描，也不请求网卡、密码或 Telnet', async () => {
  const { broker, closed, desk } = lab();
  const unused = (): Promise<never> => Promise.reject(new Error('不应走网络'));
  const dir = await mkdtemp(join(tmpdir(), 'ma2-midi-'));
  const manager = new Ma2NetworkManager(dir, { hasCredential: unused, saveCredential: unused, loadCredential: unused },
    showStopped, bridgeSource, unused, unused, unused, undefined, undefined, broker);
  const target = { host: 'midi', port: 30000, monitorPort: 30001, username: randomUUID() };
  try {
    await manager.save({ settings: { ...target, autoConnect: false, midi: { input: 'in', output: 'out' } } });
    await manager.initialize();
    expect(manager.status()).toMatchObject({ state: 'disconnected', passwordSaved: false, error: null });
    expect(await manager.connect()).toMatchObject({ state: 'connected', awaitingRead: true });
    expect(() => manager.get(target)).toThrow('读取控台');
    await manager.startReading(target);
    expect(await manager.currentShow()).toBe('tblink_fake_show');
    expect(await manager.get(target).bridge.request('READ', 9902)).toContain('time="45"');
    const directory = await manager.readCatalog(target, undefined, undefined, []);
    expect(directory.directory.entries.map(entry => entry.target)).toContain(9902);
    const library = await manager.readLibrary(target, undefined, 'library', undefined, [9901]);
    expect(library.errors).toEqual([]);
    expect(library.sequences.map(item => item.sequence)).toEqual([9901]);
    expect(library.sequences[0]?.cues).toHaveLength(2);
    const catalog = await manager.readCatalog(target, undefined, undefined, [9902]);
    expect(catalog.entries).toMatchObject([{ target: 9902, error: null }]);
    manager.setConsoleBackups(new Ma2ConsoleBackups(join(dir, 'backups.json'), showStopped, message => Promise.reject(new Error(message))));
    addSongObjects(desk);
    const { show, generation, version } = directory.directory;
    const expectedSource = { show, generation, version };
    const song = { network: target, expectedSource, projectId: randomUUID(), itemId: 'song', requestId: randomUUID(),
      settings: { layout: 999, name: 'Song', nextSequence: 9000, columns: 8, executorPage: 1000 }, name: 'Song', points: [{ id: 'first', name: 'First', atMs: 100, cues: [] }] };
    const created = await manager.syncSong(song);
    expect(created.binding).toMatchObject({ sequence: 9000, executor: '1000.101' });
    const check = { network: target, expectedSource, sequence: 9000, executor: '1000.101', revision: created.remoteRevision! };
    expect(await manager.checkSong(check)).toBe(false);
    const again = await manager.syncSong({ ...song, binding: created.binding, requestId: randomUUID(),
      points: song.points.map(point => ({ ...point, cues: [{ sequence: 9000, cue: '1.000', delayMs: 0 }] })) });
    expect(again.changed).toBe(false);
    desk.lua("FAKE.objects['Sequence 9000'].xml=FAKE.objects['Sequence 9000'].xml:gsub('Song','Edited')");
    expect(await manager.checkSong(check)).toBe(true);
  } finally {
    manager.disconnect();
    await rm(dir, { recursive: true, force: true });
  }
  expect(closed()).toBe(true);
});

function addSongObjects(desk: Ma2LuaConsole) {
  desk.lua(`
    local root='<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" major_vers="3" minor_vers="3" stream_vers="4">'
    local page={number='1000',label='Page',xml=root..'<Page index="999"/></MA>'}
    FAKE.objects['Page 1000']=page
    local old=gma.cmd
    gma.cmd=function(s)
      local where=s:match('^Store (Sequence 9000 Cue [%d.]+) /values=false')
      if where then
        FAKE.objects['Sequence 9000']={number='9000',name='Song',label='',cues={}}
        FAKE.objects[where]={number='1',label=''}
      end
      old(s)
      local seq=FAKE.objects['Sequence 9000']
      if seq and s:match('^Label Sequence 9000 ') then
        local c=FAKE.objects['Sequence 9000 Cue 1.000'] or FAKE.objects['Sequence 9000 Cue 1']
        seq.cues={c}
        seq.xml=root..'<Sequ index="8999" name="'..seq.label..'"><Cue xsi:nil="true"/><Cue index="1" name="'..c.label..'"><Number number="1" sub_number="0"/><CuePart index="0"/></Cue></Sequ></MA>'
      end
      if s:match('^Assign Sequence 9000 At Executor 1000.101') then
        page.xml=root..'<Page index="999">'..string.rep('<Exec xsi:nil="true"/>',100)..'<Exec offset_from_first="0"><Assignment><No>25</No><No>1</No><No>9000</No></Assignment></Exec></Page></MA>'
      end
    end
  `);
}

it('推杆只按控台回传的百分比开放，发送后不猜位置，过期拖动不重发', async () => {
  const { line, desk, damage } = lab();
  await line.connect();
  const expectedSource = await readMa2ShowSource(line);
  const unused = (): never => { throw new Error('不能使用网页遥控或保存密码'); };
  const live = new Ma2LiveService('unused', { saveCredential: unused, loadCredential: unused }, () => line, unused, unused);
  const network = { host: 'midi', port: 30000, monitorPort: 30001, username: randomUUID() };
  const request = { network, expectedSource, page: 1, start: 1 };
  desk.lua(`
    local t=FAKE.objects
    for i=1,2 do
      t['Executor 1.'..i]={label='Spot'}
      t['Executor 1.'..i..' Cue']={kind='CMD_SEQUENCE'}
      t['Fader 1.'..i]={propertyNames={'Position'},properties={[0]=i==1 and '30.5%' or '16384'}}
    end
    gma.show.getobj.class=function(h) return h.kind end
  `);
  const first = await live.connect({ ...request, username: 'midi', password: '' });
  expect(first.items.map(i => i.blocks[0]?.fader?.value)).toEqual([30.5, undefined]);
  const move = { ...request, slot: 1, deadlineAt: Date.now() + 1000, action: { kind: 'fader' as const, value: 52.25 } };
  const sent = line.readTraffic().sentBytes;
  await live.input(move);
  expect((await live.read(request)).items[0]?.blocks[0]?.fader?.value).toBe(30.5);
  expect(line.readTraffic().sentBytes - sent).toBe(2 * 28 * 6);
  await expect(live.input({ ...move, deadlineAt: 1 })).rejects.toThrow('过期');
  await live.connect({ ...request, username: 'midi', password: '' });
  damage();
  await expect(live.input({ ...move, deadlineAt: Date.now() + 500 })).rejects.toThrow('checksum');
  expect(desk.commands().filter(s => s.startsWith('Fader '))).toEqual(['Fader 1.1 At 52.25']);
  live.close();
  line.disconnect();
});

it('选灯、效果预览、读取、保存和停止只用 MIDI，未选中的灯具不计入', async () => {
  const { line, desk } = lab();
  const version = await line.connect();
  const source = await readMa2ShowSource(line);
  setSelectedConsole(desk);
  const stage = new Ma2StageService(() => ({
    version, generation: 1, run: () => line.command(), release: () => line.command(),
    directory: () => Promise.reject(new Error('不应读取本机文件')),
    edit: fields => line.work(source, fields, () => undefined)
  }), '');
  await stage.prepareSelected();
  expect(await stage.selectedCoverage([['DIM'], ['PAN']])).toEqual({ total: 1, counts: [1, 0] });
  const { id, count } = await stage.previewSelected({ effect: 'Bar_LastFrame', beats: 4, bpm: 120, destination: 'preview' });
  expect(count).toBe(1);
  expect(await stage.readIdentification(id)).toBe('active');
  expect(await stage.saveSelected({ id, page: 1, slot: 104 })).toMatchObject({ page: 1, slot: 104 });
  expect(await stage.stopIdentification(id)).toBe('released');
  desk.lua(`FAKE.objects['Form "Ramp 50"']={number=9}
    FAKE.objects['Fixture 1.1 Attribute DIM']={}
    table.insert(FAKE.objects['Fixture 1.1'].children,{properties={Attribute='PAN'}})
    local command=gma.cmd
    gma.cmd=function(s)
      local name=s:match('^Import ([%w_]+)%.xml At Sequence')
      if name then FAKE.cue=FAKE.files['/fake/importexport/'..name..'.xml'] end
      command(s)
    end`);
  const layered=await stage.previewSelected({effect:'Pos_CrossRelease',bpm:120,destination:'programmer',keepDimmer:true});
  const xml=desk.lua('return FAKE.cue')[0]!.toString();
  expect(xml).toContain('attribute_name="PAN"');
  expect(xml).not.toContain('attribute_name="DIM"');
  expect(await stage.stopIdentification({stopEffect:layered.id})).toBe('released');
  line.disconnect();
});

it('MIDI 走色只在预设库一致时发编号，与完整传输生成同样的 Cue，微调后仍传实际参数', async () => {
  const { line, desk } = lab();
  const version = await line.connect();
  const source = await readMa2ShowSource(line);
  setSelectedConsole(desk);
  desk.lua(`local children=FAKE.objects['Fixture 1.1'].children
    for _,attr in ipairs({'COLORRGB1','COLORRGB2','COLORRGB3'}) do
      table.insert(children,{properties={Attribute=attr}})
    end
    local command=gma.cmd
    gma.cmd=function(s)
      local name=s:match('^Import ([%w_]+)%.xml At Sequence')
      if name then FAKE.cue=FAKE.files['/fake/importexport/'..name..'.xml'] end
      command(s)
    end`);
  async function capture(bank: 'same' | 'different' | 'absent', size: number) {
    const operations: string[] = [];
    const stage = new Ma2StageService(() => ({
      version, generation: 1, run: () => line.command(), release: () => line.command(),
      directory: () => Promise.reject(new Error('不应读取本机文件')),
      edit: async fields => {
        const op = String(fields[0]);
        operations.push(op);
        if (op === 'selectedready' && bank === 'absent') return line.work(source, [op], () => undefined);
        const result = await line.work(source, fields, () => undefined);
        return op === 'selectedready' && bank === 'different' ? result.replace(/[a-f0-9]{24}/, '0'.repeat(24)) : result;
      },
    }), '');
    await stage.prepareSelected();
    const before = line.readTraffic().sentBytes;
    const preview = await stage.previewSelected({ effect: 'Col_StepReply', bpm: 127.5, size,
      keepDimmer: true, destination: 'programmer' });
    const sent = line.readTraffic().sentBytes - before;
    const op = operations.at(-1);
    const xml = desk.lua('return FAKE.cue')[0]!.toString().replaceAll('tbl_ident_' + preview.id.replaceAll('-', ''), 'TEST');
    await stage.stopIdentification(preview.id);
    return { xml, op, sent };
  }
  const fast = await capture('same', 100);
  const full = await capture('different', 100);
  const edited = await capture('same', 85);
  const legacy = await capture('absent', 100);
  expect(fast.sent).toBe(5 * 28 * 6);
  expect(fast.op).toBe('fx');
  expect(fast.sent).toBeLessThan(full.sent / 2);
  expect(fast.xml).toBe(full.xml);
  expect(legacy.xml).toBe(full.xml);
  expect([legacy.op, full.op, edited.op]).toEqual(['selectedlayer', 'selectedlayer', 'selectedlayer']);
  expect(edited.xml).not.toBe(full.xml);
  line.disconnect();
});

it('MIDI 清理空 Cue 必须有原序列备份，拒绝改用其他路径和夹带命令', async () => {
  const { line, desk } = lab();
  await line.connect();
  const source = await readMa2ShowSource(line);
  const remove = (file: string, cue: string) => line.work(source, ['deleteempty', 9901, file, cue], () => undefined);
  await expect(remove('../other', '1.25')).rejects.toThrow('Invalid reference');
  const file = 'tblink_library_' + randomUUID().replaceAll('-', '');
  await expect(remove(file, '1.25; Go Sequence 3')).rejects.toThrow('Invalid Cue');
  await expect(remove(file, '1.25')).rejects.toThrow();
  expect(desk.commands().some(s => /^(Delete|Go) /.test(s))).toBe(false);
  line.disconnect();
});

it('MIDI 选曲只允许时间码动作，先验临时序列再确认目标', async () => {
  const { line, bridge, desk } = lab();
  await line.connect();
  const source = await readMa2ShowSource(line);
  const write = (command: string) => line.work(source, ['selectwrite', 9900, randomUUID().replaceAll('-', ''), '', command], () => undefined);
  await expect(write('Off Timecode 1; Off Executor 1.1')).rejects.toThrow('Invalid selector');
  expect(desk.commands()).toHaveLength(0);
  expect(await write('Off Timecode 1 + 2; Go Timecode 3')).toBe('written');
  expect(await bridge.request('SEQUENCE', 9900)).toContain('Off Timecode 1 + 2; Go Timecode 3');
  await expect(write('Go Timecode 3')).rejects.toThrow('occupied');
  line.disconnect();
});

it('APPLY 保留来源校验，只上传变化片段，单击 Cue 只登记一次', async () => {
  const { line, bridge, desk } = lab();
  await line.connect();
  const source = await readMa2ShowSource(line);
  const before = await bridge.request('READ', 9902);
  const start = line.readTraffic().sentBytes;
  const desired = before.replace('time="45"', 'time="75"');
  expect(await bridge.request('APPLY', 9902, before, desired, undefined, undefined, undefined, source)).toContain('time="75"');
  expect(line.readTraffic().sentBytes - start).toBeLessThanOrEqual(6 * 28 * 6);
  await expect(bridge.request('APPLY', 9902, desired, before, undefined, undefined, undefined, { ...source, show: 'stale' })).rejects.toThrow('切换');
  expect(desk.commands().filter(cmd => cmd.startsWith('Import '))).toHaveLength(1);
  let called = 0;
  await playMa2Cue(line, { target: 'sequence', sequence: 9901, action: 'go' }, () => { called++; });
  expect(called).toBe(1);
  line.disconnect();
});

it('按键保留原生 Flash 及松开动作，旧 Show 的按下不发送', async () => {
  const { line, desk } = lab();
  await line.connect();
  const expectedSource = await readMa2ShowSource(line);
  const service = new Ma2ExecutorInputService();
  const input = {
    network: { host: 'midi', port: 30000, monitorPort: 30001, username: randomUUID() },
    expectedSource, page: 1000, slot: 101, button: 0, sessionId: randomUUID(), pressed: true,
    expectedItem: { slot: 101, width: 1, kind: 'sequence' as const, sequence: 9901, name: '灯', button: 12302, reference: ['25', '1', '9901'] },
    channel: 'plugin' as const, deadlineAt: Date.now() + 5000
  };
  desk.set('Executor 1000.101', { label: '灯', xml: '<MA><Exec><Assignment id="1"><No>25</No><No>1</No><No>9901</No></Assignment><Button>12302</Button></Exec></MA>' });
  await service.input(line, input, () => undefined);
  await service.input(line, input, () => undefined);
  await service.release();
  expect(desk.commands().filter(s => s.startsWith('Flash '))).toEqual(['Flash On Executor 1000.101', 'Flash Off Executor 1000.101']);
  await expect(line.button({ ...input, expectedSource: { ...expectedSource, generation: 'old' } }, 12302, () => undefined)).rejects.toThrow('重新读取');
  await playMa2Cue(line, { target: 'executor', executor: '1000.101', action: 'goto', cue: '1.5' }, () => undefined);
  await playMa2Cue(line, { target: 'executor', executor: '1000.101', action: 'off' }, () => undefined, 'stop', { immediateOff: true });
  expect(desk.commands().slice(-2)).toEqual(['Goto Cue 1.5 Executor 1000.101', 'Off Executor 1000.101 Fade 0']);
  line.disconnect();
});

it('导出的安装插件先核对时码和空表，确认后写 115 项并读回，已有设置不覆盖', () => {
  const setup = readFileSync(new URL('../../../../../tools/ma2/tblink_midi_setup.lua', import.meta.url), 'utf8');
  const xml = readFileSync(new URL('../../../../../tools/ma2/tblink_bridge.xml', import.meta.url), 'utf8');
  const all = ma2MidiFiles(bridgeSource, xml, midi, setup);
  const files = new Map(all);
  const usb = usbMidiBundle(all);
  expect(usb.files[1]!.body).toContain('luafile="' + usb.base + '.lua"');
  expect(files.get('tblink_midi_setup.xml')).toContain('luafile="tblink_midi_setup.lua"');
  const desk = new Ma2LuaConsole(null);
  const summary = desk.lua(`
    local entries,clock={},{}
    local sender,ok,box='10.0.0.1',true,''
    gma.gui={confirm=function() return ok end,msgbox=function(title,msg) box=title end}
    local o=gma.show.getobj
    o.handle=function(s)
      if s=='Remote 2' then return entries end
      if s:match('^Root') then return clock end
      return entries[tonumber(s:match('^Remote 2%.(%d+)$'))]
    end
    o.amount=function(t) return #t end
    o.class=function() return 'CMD_REMOTE_MIDI' end
    gma.show.property.get=function(t,k) if t==clock then return sender end return t[k] end
    gma.cmd=function(s)
      if s:match('^Store') then entries[#entries+1]={Type='None',CMD=''};return end
      local n=s:match('/Note=(%d+)')
      entries[#entries]={Type='CMD',Channel=16,Note=n,CMD=s:match('/CMD="(.-)"'):gsub('Lua','LUA')}
    end
    local run=assert(load(SOURCE,'setup','t'))()
    run();assert(#entries==0)
    sender='0.0.0.0';ok=false;run();assert(#entries==0)
    ok=true;run()
    local first=box
    run()
    local start=assert(load(USB,'usb','t'))()
    assert(not TBLINK_MIDI_RX)
    entries[1].CMD="Lua 'TBLINK_MIDI_RX(4)'"
    start();assert(not TBLINK_MIDI_RX)
    entries[1].CMD='Lua "TBLINK_MIDI_RX(0)"'
    entries[115]=nil
    start();assert(TBLINK_MIDI_RX and #entries==115)
    start();assert(not TBLINK_MIDI_RX)
    ok=false;start();assert(TBLINK_MIDI_RX)
    start();assert(not TBLINK_MIDI_RX)
    return first,box,tostring(#entries),entries[112].Note,entries[113].Note,entries[115].Note
  `, { SOURCE: files.get('tblink_midi_setup.lua')!, USB: usb.files[0]!.body });
  expect(summary.map(b => b.toString())).toEqual(['TBLINK MIDI', 'TBLINK MIDI stopped', '115', '111', '125', '127']);
});

it('MIDI 版也能在备份后删除已核对的时间线，不删除执行器和序列', async () => {
  const { desk, bridge, line } = lab();
  await line.connect();
  try {
    desk.lua(`local cmd=gma.cmd; gma.cmd=function(s)
      cmd(s)
      if s=='Delete Timecode 9902 /nc' then FAKE.objects['Timecode 9902']=nil end
    end`);
    const backup = await deleteMa2Timeline(bridge, {
      dataDirectory: '', network: { host: 'midi', port: 30000, monitorPort: 30001, username: 'test' },
      target: 9902, expectedSource: await readMa2ShowSource(line),
      fingerprint: ma2InventoryFingerprint(inspectMa2TimecodeXml(timecode).timecodes[0]!)
    });
    expect(backup).toMatch(/^tblink_backup_/);
    expect(desk.commands().filter(command => command.startsWith('Delete'))).toEqual(['Delete Timecode 9902 /nc']);
  } finally { line.disconnect(); await line.closed; }
});
