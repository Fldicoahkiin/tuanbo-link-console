import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, type Ma2ApplyRequest } from '@tb/schema';
import { MA2_BRIDGE_BUSY_BEFORE_REQUEST, bindMa2TrackCommand, LightingRecorder, ma2MtcRange, ma2MtcSelections, ma2MtcSelectionCommand } from '@tb/core/link';
import { convertMa2Timecode } from './ma2-timecode-conversion';
import { Ma2NetworkWire } from './ma2-network-wire';
import { Ma2ApplyService } from './ma2-apply-service';
import { Ma2BridgeFailure, Ma2OnpcBridge } from './ma2-onpc-bridge';
import { editMa2TimecodeEvents, inspectMa2TimecodeXml } from './ma2-timecode-xml';
import { removeMa2Tracks } from './ma2-track-write';
import { showMovingWhen, showStopped } from './fixtures/show-gates';

const xml = await readFile(new URL('./fixtures/ma2-timecode-fractional-3.3.xml', import.meta.url), 'utf8');
const sequence = await readFile(new URL('./fixtures/ma2-sequence-fractional-3.3.xml', import.meta.url), 'utf8');
const master = await readFile(new URL('./fixtures/ma2-timecode-master-3.3.xml', import.meta.url), 'utf8');
function snapshot(timecode: string, source = sequence): string {
  const object = source.match(/<Sequ\s[\s\S]*<\/Sequ>/)?.[0];
  if (!object) throw new Error('测试序列缺失');
  return timecode.replace('</MA>', `${object}</MA>`);
}
function setup(source = xml) {
  const readback = convertMa2Timecode(source, [sequence], 9902);
  const document = structuredClone(readback.document);
  document.ma2Bindings = [{ id: 'binding', timecode: 9902, name: readback.name, readAt: readback.readAt, sourceXml: source, baselineTracks: structuredClone(document.tracks), mappings: structuredClone(readback.mappings) }];
  const request: Ma2ApplyRequest = { dataDirectory: 'C:/ma2', document, bindingId: 'binding', readback, conflicts: [] };
  let native = source;
  const bridge = {
    request: vi.fn((): Promise<string> => Promise.resolve(snapshot(native))),
    exchange: vi.fn((_operation: string, _target: number, _expected?: string, desired?: string): Promise<{ response: string; requestId: string }> => {
      native = desired ?? ''; return Promise.resolve({ response: native, requestId: 'a'.repeat(32) });
    })
  };
  return { request, bridge };
}

function songClock(original: string, length: string, last: string, nextStart?: number) {
  const { request, bridge } = setup(original);
  request.document.ma2Bindings![0]!.nativeEvents = request.readback.unconverted;
  const source = { show: '现场', version: '3.3.4.3', generation: '本次' };
  const entry = { target: 9902, name: request.readback.name, slot: 'TC Slot 2', frame: '30 FPS', offset: '0', length, last };
  const entries = nextStart === undefined ? [entry] : [entry, { ...entry, target: 9903, offset: String(nextStart) }];
  const service = new Ma2ApplyService({
    ...bridge,
    request: op => op === 'TCRANGES'
      ? Promise.resolve(JSON.stringify({ show: source.show, generation: source.generation, entries }))
      : bridge.request()
  }, showStopped, { source: () => Promise.resolve(source), verify: vi.fn(), prepare: () => Promise.resolve(false) });
  request.songEndTick = 900;
  return { request, entry, service, bridge };
}

it.each([
  { atMs: 15000, pressTick: 450, releaseTick: 455 },
  { atMs: 1600, pressTick: 48, releaseTick: 53 }
])('录自控台的末步 Goto 移到 $atMs 毫秒，按下或松开达到旧结尾时仅在曲尾选曲 Off', async ({ atMs, pressTick, releaseTick }) => {
  const release = '<Event index="2" time="50" command="Goto" pressed="false" step="2"><Cue name="Cue 7.5"><No>1</No><No>9901</No><No>2</No></Cue></Event>';
  const original = xml.replace('slot="TC Slot 1"', 'slot="TC Slot 2" lenght="51"').replace('</SubTrack>', release + '</SubTrack>');
  const { request, service, entry } = songClock(original, '51', '50');
  const clip = request.document.tracks[0]!.clips[0]!;
  clip.duration = 30000;
  clip.events[1]!.at = atMs;
  const result = await service.apply(request);
  if (result.status !== 'verified') throw new Error(result.message);
  const timeline = inspectMa2TimecodeXml(result.confirmed.sourceXml).timecodes[0]!;
  const events = timeline.tracks[0]!.subtracks[0]!.events;
  expect(events.map(event => [Number(event.attributes.time ?? 0), event.attributes.pressed])).toEqual([[0, 'true'], [pressTick, 'true'], [releaseTick, 'false']]);
  const range = ma2MtcRange({ ...entry, length: timeline.attributes.lenght!, last: events.at(-1)!.attributes.time! });
  expect(ma2MtcSelections([range]).map(point => [point.at, ma2MtcSelectionCommand([9902], point.timecode)]))
    .toEqual([[0, 'Go Timecode 9902'], [900, 'Off Timecode 9902']]);
});

it.each([
  { muted: true, activeAt: 15000, secondAction: 'off' as const, end: 900 },
  { muted: false, activeAt: 15000, secondAction: 'off' as const, end: 541 },
  { muted: true, activeAt: 1500, secondAction: 'goto' as const, end: 541 },
  { muted: true, activeAt: 15000, secondAction: 'off' as const, end: null }
])('第二轨静音=$muted 时，核对曲尾和下一首的间隔（$activeAt / $secondAction / $end）', async ({ muted, activeAt, secondAction, end }) => {
  const originalTrack = xml.match(/<Track\s[\s\S]*?<\/Track>/)![0];
  const second = originalTrack.replace('Track index="0"', 'Track index="1"').replaceAll('99.219', '99.218').replace('<No>219</No>', '<No>218</No>');
  const original = xml.replace('slot="TC Slot 1"', 'slot="TC Slot 2" lenght="46"').replace('</Timecode>', second + '</Timecode>');
  // A 16-second song would fit before 18.5 s, but a stored muted event at 18 s leaves too little room.
  const { request, service, entry, bridge } = songClock(original, '46', '45', end === null ? 555 : undefined);
  if (end === null) request.songEndTick = 480;
  const [first, other] = request.document.tracks;
  const clip = other!.clips[0]!;
  clip.duration = 30000;
  first!.clips[0]!.duration = 30000;
  first!.clips[0]!.events[1]!.at = activeAt;
  other!.muted = muted;
  const cue = clip.events[1]!;
  if (cue.kind !== 'ma2') throw new Error('样例事件无效');
  clip.events[1] = secondAction === 'off' ? { ...cue, at: 18000, action: 'off', sequence: undefined, cue: undefined } : { ...cue, at: 18000 };
  const result = await service.apply(request);
  if (end === null) {
    if (result.status !== 'incomplete') throw new Error('检查间隔时意外写入了控台');
    expect(result.mayHaveWritten).toBe(false);
    expect(result.message).toContain('间隔不足');
    expect(bridge.exchange).not.toHaveBeenCalled();
    return;
  }
  if (result.status !== 'verified') throw new Error(result.message);
  const timeline = inspectMa2TimecodeXml(result.confirmed.sourceXml).timecodes[0]!;
  const track = timeline.tracks[1]!;
  expect(track.attributes.muted === 'true').toBe(muted);
  expect(track.subtracks[0]!.events.at(-1)?.attributes).toMatchObject({ time: '540', command: secondAction === 'off' ? 'Off' : 'Goto' });
  const range = ma2MtcRange({ ...entry, length: timeline.attributes.lenght!, last: '540' });
  expect(ma2MtcSelections([range]).map(point => [point.at, ma2MtcSelectionCommand([9902], point.timecode)]))
    .toEqual([[0, 'Go Timecode 9902'], [end, 'Off Timecode 9902']]);
});

it('写入已被控台确认后的序列读取冲突保留备份，只核对结果', async () => {
  const { bridge, request } = setup();
  request.document.tracks[0]!.clips[0]!.events[0]!.at += 100;
  const id = 'a'.repeat(32);
  const backupFile = `tblink_backup_${id}.xml`;
  bridge.exchange.mockRejectedValueOnce(new Ma2BridgeFailure('Sequence changed during snapshot', id, true, {}, backupFile, true));
  const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
  expect(result).toMatchObject({ status: 'incomplete', stage: 'verify', mayHaveWritten: true, backupFile });
  expect(bridge.exchange).toHaveBeenCalledTimes(1);
});

it.each(['读取恢复', '换了 Show', '读取结果未知'] as const)('控台写成后核对通道被占用时保留同一笔写入：%s', async outcome => {
  const { bridge, request } = setup();
  request.document.tracks[0]!.clips[0]!.events[0]!.at += 100;
  const source = { show: '现场', version: '3.7.0.5', generation: '本次' };
  const verify = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const backupFile = `tblink_backup_${'a'.repeat(32)}.xml`;
  const service = new Ma2ApplyService(bridge, showStopped, {
    source: () => Promise.resolve(source), verify, prepare: () => Promise.resolve(false)
  });
  bridge.request.mockResolvedValueOnce(snapshot(xml)).mockRejectedValueOnce(
    new Ma2BridgeFailure(MA2_BRIDGE_BUSY_BEFORE_REQUEST, 'b'.repeat(32), outcome === '读取结果未知', {})
  );
  if (outcome === '换了 Show') verify.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Show 已切换'));
  const result = await service.apply(request);
  if (outcome === '读取恢复') {
    expect(result).toMatchObject({ status: 'verified', backupFile });
    expect(bridge.request).toHaveBeenCalledTimes(3);
  } else {
    expect(result).toMatchObject({ status: 'incomplete', stage: 'verify', mayHaveWritten: true, backupFile });
    expect(bridge.request).toHaveBeenCalledTimes(2);
  }
  expect(bridge.exchange).toHaveBeenCalledTimes(1);
});

it.each(['TC Slot 2', 'TC Slot 1'])('歌曲选曲只交给本次核实的 Show，歌曲留在或移出 MIDI 槽都更新选曲，当前 %s', async slot => {
  const source = { show: '现场', version: '3.3.4.3', generation: '本次' };
  const { bridge, request } = setup(xml.replace('TC Slot 1', slot));
  request.document.ma2Bindings![0]!.sourceXml = xml.replace('TC Slot 1', 'TC Slot 2');
  const event = request.document.tracks[0]!.clips[0]!.events[0]!;
  event.at += 100;
  const prepare = vi.fn().mockResolvedValue(false);
  const verify = vi.fn().mockRejectedValueOnce(new Error('Show 已切换')).mockResolvedValue(undefined);
  const service = new Ma2ApplyService(bridge, showStopped, { source: () => Promise.resolve(source), verify, prepare });
  expect(await service.apply(request)).toMatchObject({ status: 'incomplete', mayHaveWritten: false });
  expect(bridge.exchange).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(await service.apply(request)).toMatchObject({ status: 'verified' });
  expect(bridge.exchange).toHaveBeenCalledTimes(1);
  expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ ...source, number: 9902, goSequences: [9901] }), expect.any(Function));
});

function setupEmpty() {
  const result = setup();
  const report = inspectMa2TimecodeXml(xml);
  const empty = editMa2TimecodeEvents(xml, report.sha256, 9902, report.timecodes[0]!.tracks[0]!.subtracks[0]!.events.map((event) => ({ kind: 'delete', path: event.path })));
  const preview = convertMa2Timecode(empty, [], 9902);
  const document = structuredClone(preview.document);
  document.ma2Bindings = [{ id: 'binding', timecode: 9902, name: preview.name, readAt: preview.readAt, sourceXml: empty, baselineTracks: structuredClone(document.tracks), mappings: preview.mappings, trackMappings: preview.trackMappings }];
  document.tracks[0]!.clips[0]!.duration = 2000;
  document.tracks[0]!.clips[0]!.events.push({ id: 'added', kind: 'ma2', action: 'goto', at: 500, sequence: 9901, cue: '1.250', executor: '99.219', label: 'Cue 1.25' });
  result.request.document = document; result.request.readback = preview;
  return { ...result, empty };
}

it('实时同步沿用工程核实过的 Show，相同编号和内容也不能写入切换后的另一个 Show', async () => {
  const { bridge, request } = setup();
  request.expectedSource = { show: '原 Show', version: '3.7.0.5', generation: '1' };
  request.document.tracks[0]!.clips[0]!.events[0]!.at += 100;
  const source = vi.fn().mockResolvedValue({ ...request.expectedSource, show: '另一个 Show' });
  const verify = vi.fn().mockRejectedValue(new Error('Show 已切换'));
  const prepare = vi.fn();
  const result = await new Ma2ApplyService(bridge, showStopped, { source, verify, prepare }).apply(request);
  expect(result).toMatchObject({ status: 'incomplete', mayHaveWritten: false });
  expect(verify).toHaveBeenCalledWith(request.expectedSource);
  expect(source).not.toHaveBeenCalled();
  expect(bridge.exchange).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
});
it('编辑其他时码槽的原时间线，保留自动起播、状态调用及停止设置', async () => {
  const original = xml.replace('slot="TC Slot 1"', 'slot="TC Slot 1" m_autostart="true" no_status_call="true" no_switch_off="true"');
  const { request, bridge } = setup(original);
  request.document.tracks[0]!.clips[0]!.events[0]!.at += 100;
  const source = { show: '现场', version: '3.3.4.3', generation: '本次' };
  const prepare = vi.fn().mockResolvedValue(false);
  const verify = vi.fn().mockResolvedValue(undefined);
  const service = new Ma2ApplyService(bridge, showStopped, { source: () => Promise.resolve(source), verify, prepare });
  const result = await service.apply(request);
  expect(result.status).toBe('verified');
  expect(verify).toHaveBeenCalledWith(source);
  expect(prepare).not.toHaveBeenCalled();
  const written = inspectMa2TimecodeXml(bridge.exchange.mock.calls[0]![3]!).timecodes[0]!;
  expect(written.attributes).toMatchObject({ slot: 'TC Slot 1', m_autostart: 'true', no_status_call: 'true', no_switch_off: 'true' });
});
it('写入回执包含这次控台导出的完整时间线和序列时，直接核对这一份；控台读回旧点不会报成功', async () => {
  for (const stale of [false, true]) {
    const { request, bridge } = setup();
    request.document.tracks[0]!.clips[0]!.events[0]!.at += 100;
    bridge.exchange.mockImplementationOnce((_op, _target, _expected, desired) => Promise.resolve({
      requestId: 'a'.repeat(32), response: desired!, snapshot: snapshot(stale ? xml : desired!)
    }));
    const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
    expect(result.status).toBe(stale ? 'incomplete' : 'verified');
    expect(bridge.request).toHaveBeenCalledTimes(1);
  }
});
describe('本机 MA2 同步服务', () => {
  it('录制关闭执行器反馈后可同步回读，不伪造 Cue 引用', async () => {
    const { request, bridge } = setup();
    const recorder = new LightingRecorder(1, 10000, [{ executor: '99.219', sequence: 9901 }]);
    recorder.receive([0xf0, 0x7f, 0x7f, 2, 1, 0x0b, ...[...'0.000\0' + '219.99'].map((char) => char.charCodeAt(0)), 0xf7], 1000);
    const events = recorder.finish(1500);
    request.document.tracks[0]!.clips[0]!.events.push(...events);
    const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
    if (result.status !== 'verified') throw new Error(result.message);
    const recorded = result.confirmed.document.tracks[0]!.clips[0]!.events.find((event) => event.id === events[0]?.id);
    expect(recorded).toMatchObject({ kind: 'ma2', action: 'off', at: 1000, executor: '99.219' });
    expect(recorded).not.toHaveProperty('cue');
    expect(recorded).not.toHaveProperty('sequence');
    const nativeEvent = inspectMa2TimecodeXml(result.confirmed.sourceXml).timecodes[0]!.tracks[0]!.subtracks[0]!.events.find((event) => event.attributes.command === 'Off');
    expect(nativeEvent?.cueAddress).toEqual([]);
  });
  it.skipIf(!process.env.MA2_ONPC_LENGTH_ACCEPTANCE)('拖到原结尾之外的 Cue 延长原生播放长度并完整回读', async () => {
    const bridge = new Ma2OnpcBridge(process.env.MA2_ONPC_DATA_DIRECTORY ?? '', showStopped);
    const original = await bridge.request('READ', 9902);
    const before = inspectMa2TimecodeXml(original);
    expect(before.timecodes[0]?.attributes.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
    try {
      const { request } = setup(original);
      const clip = request.document.tracks[0]!.clips[0]!;
      const event = clip.events[clip.events.length - 1]!;
      const originalLength = Number(before.timecodes[0]?.attributes.lenght ?? 0);
      const targetTick = Math.max(originalLength + 30, 1800);
      event.at = targetTick * 1000 / 30; clip.duration = event.at + 1000;
      const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
      if (result.status !== 'verified') throw new Error(result.message);
      expect(inspectMa2TimecodeXml(result.confirmed.sourceXml).timecodes[0]?.attributes.lenght).toBe(String(targetTick + 1));
      expect(result.confirmed.document.tracks[0]!.clips[0]!.events.find((entry) => entry.id === event.id)?.at).toBe(event.at);
    } finally {
      const current = await bridge.request('READ', 9902);
      expect(inspectMa2TimecodeXml(current).timecodes[0]?.attributes.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
      expect(inspectMa2TimecodeXml(await bridge.request('APPLY', 9902, current, original)).timecodes).toEqual(before.timecodes);
    }
  }, 60000);
  it.skipIf(!process.env.MA2_ONPC_RECORDED_OFF_ACCEPTANCE)('录制 Off 数据写入 onPC 原生动作并回读，还原专用对象', async () => {
    const bridge = new Ma2OnpcBridge(process.env.MA2_ONPC_DATA_DIRECTORY ?? '', showStopped);
    const original = await bridge.request('READ', 9902);
    const before = inspectMa2TimecodeXml(original);
    expect(before.timecodes[0]?.attributes.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
    try {
      const { request } = setup(original);
      const recorder = new LightingRecorder(1, 10000, [{ executor: '99.219', sequence: 9901 }]);
      recorder.receive([0xf0, 0x7f, 0x7f, 2, 1, 0x0b, ...[...'0.000\0' + '219.99'].map((char) => char.charCodeAt(0)), 0xf7], 1000);
      const events = recorder.finish(1500);
      request.document.tracks[0]!.clips[0]!.events.push(...events);
      const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
      if (result.status !== 'verified') throw new Error(result.message);
      const event = result.confirmed.document.tracks[0]!.clips[0]!.events.find((entry) => entry.id === events[0]?.id);
      expect(event).toMatchObject({ kind: 'ma2', action: 'off', at: 1000, executor: '99.219' });
      expect(event).not.toHaveProperty('cue'); expect(event).not.toHaveProperty('sequence');
    } finally {
      const current = await bridge.request('READ', 9902);
      expect(inspectMa2TimecodeXml(current).timecodes[0]?.attributes.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
      expect(inspectMa2TimecodeXml(await bridge.request('APPLY', 9902, current, original)).timecodes).toEqual(before.timecodes);
    }
  }, 60000);
  it.skipIf(!process.env.MA2_ONPC_FADER_CREATE_ACCEPTANCE)('空 Timecode 从节目生成 Master 轨道并由本机 onPC 确认', async () => {
    const bridge = new Ma2OnpcBridge(process.env.MA2_ONPC_DATA_DIRECTORY ?? '', showStopped);
    const original = await bridge.request('READ', 9902);
    const before = inspectMa2TimecodeXml(original);
    expect(before.timecodes[0]?.attributes.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
    try {
      const empty = removeMa2Tracks(original, 9902, before.timecodes[0]!.tracks.map((track) => `Timecode:9901/Track:${track.index}`)).xml;
      const seeded = await bridge.request('APPLY', 9902, original, empty);
      const { request } = setup(seeded);
      const track = setup(original).request.document.tracks[0]!;
      track.clips[0]!.events = [{ id: 'first-master', at: 500, kind: 'ma2-fader', executor: '99.219', fader: 'Master', level: 0.625, label: '主推杆' }];
      track.clips[0]!.duration = 1000;
      request.document.tracks = [track];
      const project = createEmptyLinkProject('Master 从零编排'); project.schemaVersion = 2;
      project.rundown.push({ id: 'item', title: '节目', enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], lighting: request.document });
      request.document = bindMa2TrackCommand('item', 'binding', track.id, '99.219', track.name).execute(project).rundown[0]!.lighting!;
      const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
      if (result.status !== 'verified') throw new Error(result.message);
      expect(result.confirmed.document.tracks[0]!.clips[0]!.events).toEqual([{ id: 'first-master', at: 500, kind: 'ma2-fader', executor: '99.219', fader: 'Master', level: 0.625, label: '主推杆' }]);
      expect(result.backupFile).toMatch(/^tblink_backup_[a-f0-9]{32}\.xml$/);
    } finally {
      const current = await bridge.request('READ', 9902);
      expect(inspectMa2TimecodeXml(current).timecodes[0]?.attributes.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
      expect(inspectMa2TimecodeXml(await bridge.request('APPLY', 9902, current, original)).timecodes).toEqual(before.timecodes);
    }
  }, 60000);
  it('Master 修改通过完整同步服务，回读数值不一致时不能确认成功', async () => {
    const { request, bridge } = setup(master);
    const fader = request.document.tracks[0]!.clips[0]!.events.find((event) => event.kind === 'ma2-fader' && event.level === 0.755);
    if (fader?.kind !== 'ma2-fader') throw new Error('缺少 Master 样例');
    fader.level = 0.625; fader.at = 1000;
    const service = new Ma2ApplyService(bridge, showStopped);
    const verified = await service.apply(request);
    if (verified.status !== 'verified') throw new Error(verified.message);
    expect(verified.confirmed.document.tracks[0]!.clips[0]!.events.find((event) => event.id === fader.id)).toMatchObject({ level: 0.625, at: 1000 });
    expect(bridge.exchange).toHaveBeenCalledWith('SYNC', 9902, snapshot(master), expect.stringContaining('fader_level="0.625"'));
    bridge.request.mockResolvedValueOnce(snapshot(master)).mockResolvedValueOnce(snapshot(master));
    expect(await service.apply(request)).toMatchObject({ status: 'incomplete', stage: 'verify', mayHaveWritten: true });
  });
  it.skipIf(!process.env.MA2_ONPC_FADER_SERVICE_ACCEPTANCE).each([0, 0.00001, 0.001, 0.33333, 0.333, 0.625, 1])('Master 数值 %s 在 onPC 精度核对、同步回读后还原测试对象', async (level) => {
    const bridge = new Ma2OnpcBridge(process.env.MA2_ONPC_DATA_DIRECTORY ?? '', showStopped);
    const original = await bridge.request('READ', 9902);
    const before = inspectMa2TimecodeXml(original);
    expect(before.timecodes[0]?.attributes.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
    try {
      const seeded = await bridge.request('APPLY', 9902, original, master);
      const { request } = setup(seeded);
      const fader = request.document.tracks[0]!.clips[0]!.events.find((event) => event.kind === 'ma2-fader' && event.level === 0.755);
      if (fader?.kind !== 'ma2-fader') throw new Error('缺少 Master 样例');
      fader.level = level; fader.at = 1000;
      const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
      if (level === 0.00001 || level === 0.33333) {
        expect(result).toMatchObject({ status: 'incomplete', stage: 'preflight', mayHaveWritten: false });
        if (result.status !== 'incomplete') throw new Error('高精度推杆未拦截');
        expect(result.message).toContain('0.1%');
        expect(inspectMa2TimecodeXml(await bridge.request('READ', 9902)).timecodes).toEqual(inspectMa2TimecodeXml(seeded).timecodes);
        return;
      }
      if (result.status !== 'verified') throw new Error(result.message);
      expect(result.backupFile).toMatch(/^tblink_backup_[a-f0-9]{32}\.xml$/);
      expect(result.confirmed.document.tracks[0]!.clips[0]!.events.find((event) => event.id === fader.id)).toMatchObject({ level, at: 1000 });
    } finally {
      const current = await bridge.request('READ', 9902);
      expect(inspectMa2TimecodeXml(current).timecodes[0]?.attributes.name).toBe('TBLINK_FRACTIONAL_TIMECODE');
      expect(inspectMa2TimecodeXml(await bridge.request('APPLY', 9902, current, original)).timecodes).toEqual(before.timecodes);
    }
  }, 60000);
  it.each([0.00001, 0.33333])('高于控台精度的推杆值 %s 在发送前明确拒绝，不改变节目数据', async (level) => {
    const { request, bridge } = setup(master);
    const fader = request.document.tracks[0]!.clips[0]!.events.find((event) => event.kind === 'ma2-fader');
    if (fader?.kind !== 'ma2-fader') throw new Error('缺少推杆样例');
    fader.level = level;
    const before = structuredClone(request.document);
    const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
    expect(result).toMatchObject({ status: 'incomplete', stage: 'preflight', mayHaveWritten: false });
    if (result.status !== 'incomplete') throw new Error('高精度推杆未拦截');
    expect(result.message).toContain('0.1%');
    expect(bridge.exchange).not.toHaveBeenCalled();
    expect(request.document).toEqual(before);
  });
  it('空轨道新增指定 Cue 自动补读所需序列，并把额外序列交给写前核对', async () => {
    const { request, bridge, empty } = setupEmpty();
    bridge.request.mockResolvedValueOnce(snapshot(empty));
    const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
    if (result.status !== 'verified') throw new Error(result.message);
    expect(bridge.request).toHaveBeenNthCalledWith(1, 'SCOPE', 9902, '9901');
    expect(bridge.exchange).toHaveBeenCalledWith('SYNC', 9902, snapshot(empty), expect.stringContaining('Cue 1.25'));
    expect(result.confirmed.document.tracks[0]?.clips[0]?.events[0]).toMatchObject({ id: 'added', cue: '1.250', sequence: 9901, at: 500 });
  });
  it('补读期间轨道变化、序列缺失或 Cue 被重新编号时不写入', async () => {
    for (const failure of ['timecode', 'missing', 'renumbered'] as const) {
      const { request, bridge, empty } = setupEmpty();
      const scoped = failure === 'timecode' ? snapshot(empty.replace('TBLINK_FRACTIONAL_TIMECODE', 'CHANGED')) : failure === 'missing' ? empty : snapshot(empty, sequence.replace('sub_number="250"', 'sub_number="251"'));
      bridge.request.mockResolvedValueOnce(scoped);
      expect(await new Ma2ApplyService(bridge, showStopped).apply(request)).toMatchObject({ status: 'incomplete', mayHaveWritten: false });
      expect(bridge.exchange).not.toHaveBeenCalled();
      expect(bridge.request).toHaveBeenCalledTimes(1);
    }
  });
  it('完成新快照复核、写入、再次回读并返回稳定身份与备份名称', async () => {
    const { request, bridge } = setup(); request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
    expect(result.status).toBe('verified');
    if (result.status !== 'verified') throw new Error(result.message);
    expect(result.backupFile).toBe(`tblink_backup_${'a'.repeat(32)}.xml`);
    expect(result.confirmed.document.tracks[0]?.clips[0]?.events[0]).toMatchObject({ id: request.document.tracks[0]!.clips[0]!.events[0]!.id, at: 500 });
    expect(bridge.request).toHaveBeenCalledTimes(2);
    expect(bridge.exchange).toHaveBeenCalledWith('SYNC', 9902, expect.stringContaining('<Sequ '), expect.stringContaining('time="15"'));
  });
  it('编辑预览复用原生快照，只有控台通过写前比较并回读才确认', async () => {
    const { bridge, request } = setup();
    const service = new Ma2ApplyService(bridge, showStopped);
    request.readback = await service.previewEdit(9902, undefined, []);
    request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    const applied = await service.apply(request);
    expect(applied.status).toBe('verified');
    expect(bridge.request).toHaveBeenCalledTimes(2);
    expect(bridge.exchange).toHaveBeenCalledExactlyOnceWith('SYNC', 9902, expect.stringContaining('<Sequ'), expect.stringContaining('time="15"'));
  });
  it('网线连续改点用一次最新快照，仍能读到控台刚改的 Cue 和写前冲突', async () => {
    const { bridge, request } = setup();
    const wire = new Ma2NetworkWire({ command: vi.fn() }, false, undefined, true);
    const service = new Ma2ApplyService({ ...bridge, hasSnapshot: () => true, preferEditSnapshot: xml => wire.preferEditSnapshot(xml) }, showStopped);
    request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    const first = await service.apply(request);
    if (first.status !== 'verified') throw new Error(first.message);
    const live = vi.fn(() => Promise.resolve(first.confirmed));
    bridge.request.mockClear();
    bridge.request.mockResolvedValueOnce(snapshot(first.confirmed.sourceXml.replace('time="15"', 'time="21"')));
    const fresh = await service.previewEdit(9902, undefined, [], live, true);
    expect(fresh.sourceXml).toContain('time="21"');
    expect(live).not.toHaveBeenCalled();
    expect(bridge.request.mock.calls).toEqual([['SCOPE', 9902, 'edit:']]);
    expect(wire.preferEditSnapshot('光'.repeat(6000))).toBe(false);
    expect(new Ma2NetworkWire({ command: vi.fn() }).preferEditSnapshot(xml)).toBe(false);
    bridge.exchange.mockRejectedValueOnce(new Error('Timecode or Sequence changed after preview'));
    request.document.tracks[0]!.clips[0]!.events[0]!.at = 1000;
    const conflicts: Ma2ApplyRequest['conflicts'] = [[request.document.tracks[0]!.clips[0]!.events[0]!.id, 'local']];
    const result = await service.apply({ ...request, readback: fresh, conflicts });
    expect(result).toMatchObject({ status: 'incomplete', mayHaveWritten: false });
    expect(bridge.exchange).toHaveBeenCalledTimes(2);
  });
  it('同一时间线和执行器新增了未触发过的 Cue，重新取实际序列供写入使用', async () => {
    const { bridge, request } = setup();
    const service = new Ma2ApplyService({ ...bridge, hasSnapshot: () => true }, showStopped);
    request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    const first = await service.apply(request);
    if (first.status !== 'verified') throw new Error(first.message);
    const fresh = structuredClone(first.confirmed);
    const catalog = fresh.cueCatalog![0]!;
    catalog.cues.push({ ...catalog.cues[0]!, number: '99.000', index: 99 });
    bridge.request.mockClear();
    await service.previewEdit(9902, undefined, [], () => Promise.resolve(fresh));
    expect(bridge.request).toHaveBeenCalledWith('SNAPSHOT', 9902);
  });
  it('再次编辑只复用仍在同一连接的快照；控台写前拒绝后重新读实物', async () => {
    const { bridge, request } = setup();
    const service = new Ma2ApplyService({ ...bridge, hasSnapshot: () => true }, showStopped);
    request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    const first = await service.apply(request);
    if (first.status !== 'verified') throw new Error(first.message);
    const live = vi.fn(() => Promise.resolve(first.confirmed));
    bridge.request.mockClear();
    const again = await service.previewEdit(9902, undefined, [], live);
    expect(live).toHaveBeenCalledOnce();
    expect(bridge.request).not.toHaveBeenCalled();
    bridge.exchange.mockRejectedValueOnce(new Error('Timecode or Sequence changed after preview'));
    request.document.tracks[0]!.clips[0]!.events[0]!.at = 1000;
    const rejected = await service.apply({ ...request, readback: again, conflicts: [[request.document.tracks[0]!.clips[0]!.events[0]!.id, 'local']] });
    if (rejected.status !== 'incomplete') throw new Error('控台同时修改时应重新核对');
    expect(rejected.mayHaveWritten).toBe(false); expect(rejected.message).toContain('控台同时在改');
    await service.previewEdit(9902, undefined, [], live);
    expect(bridge.request).toHaveBeenCalledOnce();
  });
  it('内容不变仅核对并返回基线，不写入控台', async () => {
    const { request, bridge } = setup();
    const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
    expect(result).toMatchObject({ status: 'verified', backupFile: null }); expect(bridge.exchange).not.toHaveBeenCalled();
  });
  it('显式最近帧模式将毫秒打点写成已预览的帧时间', async () => {
    const { request, bridge } = setup(); request.document.tracks[0]!.clips[0]!.events[0]!.at = 517;
    request.timeAlignment = 'nearest-frame';
    const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
    if (result.status !== 'verified') throw new Error(result.message);
    expect(result.confirmed.document.tracks[0]?.clips[0]?.events[0]?.at).toBe(16000 / 30);
  });
  it('Timecode 或序列 Cue 编号在预览后变化，写前拒绝', async () => {
    for (const current of [snapshot(xml.replace('time="45"', 'time="60"')), snapshot(xml, sequence.replace('sub_number="250"', 'sub_number="251"'))]) {
      const { request, bridge } = setup(); bridge.request.mockResolvedValue(current);
      const result = await new Ma2ApplyService(bridge, showStopped).apply(request);
      expect(result).toMatchObject({ status: 'incomplete', stage: 'read', mayHaveWritten: false });
      if (result.status !== 'incomplete') throw new Error('过期预览未拒绝');
      expect(result.message).toContain('控台同时在改：预览之后');
      expect(bridge.exchange).not.toHaveBeenCalled();
    }
  });
  it('读取期间开始播放，写前拒绝；同步并发不发送第二个请求', async () => {
    const { request, bridge } = setup(); request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    let playing = false;
    bridge.request.mockImplementation(() => { playing = true; return Promise.resolve(snapshot(xml)); });
    expect(await new Ma2ApplyService(bridge, showMovingWhen(() => playing)).apply(request)).toMatchObject({ status: 'incomplete', stage: 'preflight', mayHaveWritten: false });
    expect(bridge.exchange).not.toHaveBeenCalled();
    let complete: ((xml: string) => void) | undefined;
    bridge.request.mockImplementation(() => new Promise<string>((resolve) => { complete = resolve; }));
    const service = new Ma2ApplyService(bridge, showStopped);
    request.document.tracks[0]!.clips[0]!.events[0]!.at = 0;
    const pending = service.apply(request);
    expect(await service.apply(request)).toMatchObject({ status: 'incomplete', message: MA2_BRIDGE_BUSY_BEFORE_REQUEST });
    if (!complete) throw new Error('读取未开始'); complete(snapshot(xml));
    expect((await pending).status).toBe('verified');
  });
  it('未发送和已发送失败明确区分，不重试', async () => {
    for (const sent of [false, true]) {
      const { request, bridge } = setup(); request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
      bridge.exchange.mockRejectedValue(new Ma2BridgeFailure('传输失败', 'a'.repeat(32), sent, {}));
      expect(await new Ma2ApplyService(bridge, showStopped).apply(request)).toMatchObject({ status: 'incomplete', stage: 'write', mayHaveWritten: sent });
      expect(bridge.exchange).toHaveBeenCalledTimes(1);
    }
  });
  it('写后回读不一致保留备份信息，不返回新基线', async () => {
    const { request, bridge } = setup(); request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    bridge.request.mockResolvedValue(snapshot(xml));
    expect(await new Ma2ApplyService(bridge, showStopped).apply(request)).toMatchObject({ status: 'incomplete', stage: 'verify', mayHaveWritten: true, backupFile: `tblink_backup_${'a'.repeat(32)}.xml` });
  });
  it('桥接写入回读失败仍将已核对备份交给界面，不重试或返回成功', async () => {
    const { request, bridge } = setup(); request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    const backupFile = `tblink_backup_${'b'.repeat(32)}.xml`;
    bridge.exchange.mockRejectedValue(new Ma2BridgeFailure('回读不一致', 'b'.repeat(32), true, {}, backupFile));
    expect(await new Ma2ApplyService(bridge, showStopped).apply(request)).toMatchObject({ status: 'incomplete', stage: 'write', mayHaveWritten: true, backupFile });
    expect(bridge.exchange).toHaveBeenCalledTimes(1);
    expect(bridge.request).toHaveBeenCalledTimes(1);
  });
});

it.each(['ready', 'overlap'] as const)('本次时段已确认 %s，原区间内改点不重复扫描全场，也不改选曲表', async state => {
  const original = xml.replace('slot="TC Slot 1"', 'slot="TC Slot 2" lenght="900"');
  const { request, bridge } = setup(original);
  const source = { show: '现场', version: '3.3.4.3', generation: '本次' };
  const prepare = vi.fn(() => Promise.resolve(false));
  const service = new Ma2ApplyService(bridge, showStopped, { source: () => Promise.resolve(source), verify: vi.fn(), prepare });
  service.recordSongClock(source, { target: 9902, name: '灯光', slot: 'TC Slot 2', frame: '30 FPS', offset: '0', length: '900', last: '45' }, request.readback.readAt, state);
  request.clockReadAt = request.readback.readAt;
  request.document.tracks[0]!.clips[0]!.events[0]!.at = 500;
  const result = await service.apply(request);
  if (result.status !== 'verified') throw new Error(result.message);
  expect(bridge.exchange).toHaveBeenCalledOnce();
  expect(prepare).not.toHaveBeenCalled();
  expect(result.confirmed.document.tracks[0]!.clips[0]!.events[0]!.at).toBe(500);
});

it.each([false, true])('已重叠时曲尾 Cue 也能写回并读回，不改起点，手动检查 %s', async checked => {
  const original = xml.replace('slot="TC Slot 1"', 'slot="TC Slot 2" lenght="300"');
  const { request, service, entry, bridge } = songClock(original, '300', '45', 200);
  if (checked) {
    request.clockReadAt = request.readback.readAt;
    service.recordSongClock({ show: '现场', version: '3.3.4.3', generation: '本次' }, entry, request.clockReadAt, 'overlap');
  }
  const clip = request.document.tracks[0]!.clips[0]!;
  clip.duration = 30000;
  clip.events[1]!.at = 15000;
  const result = await service.apply(request);
  if (result.status !== 'verified') throw new Error(result.message);
  expect(bridge.exchange).toHaveBeenCalledOnce();
  expect(result.confirmed.document.tracks[0]!.clips[0]!.events[1]!.at).toBe(15000);
  expect(result.playbackClockNote).toContain('重叠');
});
