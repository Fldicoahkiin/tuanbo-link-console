import { readFileSync } from 'node:fs';
import { ma2NetworkTargetSchema } from '@tb/schema';
import { convertMa2Timecode } from './ma2-timecode-conversion';
import { ma2MtcPlaybackSettings } from './ma2-timecode-xml';
import { beforeEach, expect, it, vi } from 'vitest';
import { Ma2NetworkManager } from './ma2-network-manager';
import * as showProbe from './ma2-show-probe';
import * as timelineEdit from './ma2-timeline-edit';
import { meiNanXml, meiNanCues } from './fixtures/ma2-mei-nan-reconstruction';
import { SHOW_WAIT_SHOW_ON, type ShowState } from '@tb/core/link';
import { idleShow, pausedShow, runningShow, showReader, showStopped } from './fixtures/show-gates';

const memory = vi.hoisted(() => ({ file: null as string | null, localAddress: undefined as string | undefined, connects: 0, closes: 0, version: '3.3.4.3', capabilities: 'Lua 5.3:true:true:true:TC Slot 2', show: '', pause: null as Promise<void> | null, drop: () => undefined, rpc: [] as string[], dropOnRun: false, priorities: [] as (string | undefined)[] }));
const journals = vi.hoisted(() => new Map<string, Set<string>>());
beforeEach(() => journals.clear());
vi.mock('./ma2-request-journal', () => ({ Ma2RequestJournal: class {
  constructor(private readonly path: string) {}
  pending(): string[] { return [...(journals.get(this.path) ?? [])]; }
  begin(id: string): void { journals.set(this.path, new Set([...this.pending(), id])); }
  released(id: string): void { journals.get(this.path)?.delete(id); }
} }));
vi.mock('node:fs/promises', () => ({ readFile: () => memory.file === null ? Promise.reject(Object.assign(new Error('Missing'), { code: 'ENOENT' })) : Promise.resolve(memory.file) }));
vi.mock('./atomic-file', () => ({ writeFileAtomically: (_path: string, value: string) => { memory.file = value; return Promise.resolve(); } }));
vi.mock('./ma2-telnet', async (importOriginal) => ({ ...await importOriginal<typeof import('./ma2-telnet')>(), Ma2Telnet: class {
  state = 'disconnected';
  readTraffic() { return { wireCommands: 0, sentBytes: 0, receivedBytes: 0, queueMs: 0 }; }
  constructor(address: { localAddress?: string }, onState: (state: 'disconnected') => void) {
    memory.localAddress = address.localAddress;
    memory.drop = () => { this.state = 'disconnected'; onState('disconnected'); };
  }
  async connect(): Promise<string> { memory.connects += 1; await memory.pause; this.state = 'connected'; return memory.version; }
  async command(line: string, match: (text: string) => string | null, beforeSend?: (wait: { waitedMs: number; runningKind: string | null; sentBefore: number }) => void, priority?: string): Promise<string> {
    memory.priorities.push(priority); await memory.pause; beforeSend?.({ waitedMs: 2400, runningKind: 'plugin:run', sentBefore: 0 });
    const identity = /TBLINK_SHOWCHECK_[a-f0-9]{32}/.exec(line)?.[0];
    if (identity) return match(`${identity}:H53,H67,H${Buffer.from(memory.version).toString('hex')}\r\n`)!;
    const cuePrefix = /TBLINK_CUES_[a-f0-9]{32}:/.exec(line)?.[0];
    if (cuePrefix) {
      const row = `12;${Buffer.from('截图重建序列').toString('hex')};${meiNanCues.map((cue, index) => `${index + 1},${cue},${Buffer.from(`Cue ${cue}`).toString('hex')}`).join(';')}`;
      const chunks: string[] = [];
      for (let index = 0; index < row.length; index += 700) chunks.push(`${cuePrefix}${index + 1}:${row.slice(index, index + 700)}`);
      const response = match(`${chunks.join('\r\n')}\r\n${cuePrefix}END:${row.length}\r\n`);
      if (!response) throw new Error('No cue response'); return response;
    }
    const rpc = /TBLINK_NET\('([a-f0-9]{32})','(\w+)','([a-f0-9]{32})'/.exec(line);
    if (rpc) {
      memory.rpc.push(`${rpc[2]}:${rpc[3]}`);
      if (rpc[2] === 'run' && memory.dropOnRun) { memory.dropOnRun = false; memory.drop(); throw new Error('MA2 网络连接断开了，没确认的操作不会自动重试'); }
      return match(`TBLINK_RPC_${rpc[1]}:ACK\r\n`) ?? Promise.reject(new Error('No rpc response'));
    }
    const show = /TBLINK_SHOW_[a-f0-9]{32}/.exec(line)?.[0];
    if (show) return match(`${show}:H${Buffer.from(memory.show).toString('hex')}\r\n`) ?? Promise.reject(new Error('No show response'));
    const token = /TBLINK_(?:CAP|PLAY)_[a-f0-9]{32}/.exec(line)?.[0];
    const result = match(`${token}:${token?.includes('_PLAY_') ? 'SENT' : memory.capabilities}\r\n`);
    if (!result) throw new Error('No response'); return result;
  }
  disconnect(): void { memory.closes += 1; this.state = 'disconnected'; }
} }));
beforeEach(() => { memory.file = null; memory.connects = 0; memory.closes = 0; memory.pause = null; memory.version = '3.3.4.3'; memory.capabilities = 'Lua 5.3:true:true:true:TC Slot 2'; memory.show = ''; memory.rpc = []; memory.dropOnRun = false; memory.priorities = []; });
const settings = { host: '127.0.0.1', port: 30000, monitorPort: 30001, username: 'lighting', autoConnect: true };

it('3.3.4.3 首次连接和重复点连接只登录，读取前不向控台发送工程命令', async () => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings });
  try {
    await manager.connect(); await manager.connect();
    expect(memory.connects).toBe(1);
    expect(memory.priorities).toEqual([]);
    expect(() => manager.get(settings)).toThrow('读取控台');
  } finally { manager.disconnect(); }
});


it('重新登录后旧试听退出，不向旧连接或新控台发送试听命令', async () => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  try {
    await manager.save({ settings });
    await manager.connect();
    const old = manager.stageConnection('selection');
    manager.disconnect();
    await manager.connect();
    const before = memory.priorities.length;
    await expect(old.release("return 'released'")).resolves.toBe('ended');
    expect(() => old.run("return 'active'")).toThrow('连接已经结束');
    expect(memory.priorities).toHaveLength(before);
    expect(manager.stageConnection('selection').generation).not.toBe(old.generation);
  } finally { manager.disconnect(); }
});

it('修改歌曲起点后，排队准备选曲仍要求原 Show；保留已经完成的写入回执', async () => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  const expectedSource = { show: '原 Show', generation: 'original', version: '3.7.0.5' };
  const receipt = { name: '节目', startMs: 10000, backupFile: 'original_backup' };
  const write = vi.spyOn(timelineEdit, 'editMa2Timeline').mockResolvedValue(receipt);
  const prepare = vi.spyOn(manager, 'prepareMtcPlayback').mockRejectedValue(new Error('控台 Show 已切换'));
  try {
    await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
    const { host, port, monitorPort, username } = settings;
    const target = { host, port, monitorPort, username };
    const result = await manager.editTimeline({ dataDirectory: '', network: target, target: 3, name: '节目', startMs: 10000,
      expectedOffset: 0, expectedName: '节目', expectedSource });
    expect(prepare).toHaveBeenCalledWith(target, false, [3], undefined, undefined, { expectedSource });
    expect(result).toEqual({ ...receipt, selectionWarning: '控台 Show 已切换' });
  } finally { write.mockRestore(); prepare.mockRestore(); manager.disconnect(); }
});

it('首次登录核对 Show 时断线，保留失败原因，重新点击可以恢复', async () => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  const probe = vi.spyOn(showProbe, 'readMa2ShowSource').mockImplementationOnce(() => {
    memory.drop();
    return Promise.reject(new Error('读取 Show 时控台连接中断'));
  });
  try {
    await manager.save({ settings });
    expect(await manager.connect()).toMatchObject({ state: 'connected' });
    await expect(manager.startReading(settings)).rejects.toThrow('读取 Show 时控台连接中断');
    expect(await manager.connect()).toMatchObject({ state: 'connected', error: null });
  } finally { probe.mockRestore(); manager.disconnect(); }
});
it('意外断线会恢复原控台连接，主动断开则停止恢复且不重放操作', async () => {
  vi.useFakeTimers();
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  try {
    await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
    memory.drop();
    expect(manager.status().state).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(1000);
    expect(manager.status().state).toBe('connected'); expect(memory.connects).toBe(2);
    memory.drop();
    await manager.disconnectByOperator();
    await vi.advanceTimersByTimeAsync(60000);
    expect(manager.status().state).toBe('disconnected'); expect(memory.connects).toBe(2);
  } finally { manager.disconnect(); vi.useRealTimers(); }
});
it('请求中途断线后重连，先按原请求编号释放控台插件的占用，只发一次并记录结果', async () => {
  const notices: string[] = [];
  const manager = new Ma2NetworkManager(process.cwd(), secretStore(), showStopped, undefined, undefined, undefined, undefined, (_level, message) => notices.push(message));
  try {
    await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
    memory.dropOnRun = true;
    await expect(manager.listExecutorPages({ network: { host: settings.host, port: settings.port, monitorPort: settings.monitorPort, username: settings.username }, expectedSource: { show: 'S', generation: 'g', version: '3.7.0.5' } })).rejects.toThrow('断开');
    const begun = memory.rpc.find(value => value.startsWith('begin:'))!.slice(6);
    memory.rpc = [];
    await manager.connect(); await manager.startReading(settings);
    expect(memory.rpc).toEqual([`release:${begun}`]);
    expect(notices.join('')).toContain('已释放');
    memory.rpc = []; manager.disconnect(); await manager.connect();
    expect(memory.rpc).toEqual([]);
  } finally { manager.disconnect(); }
});
it('100 条混合时间线共享序列只取一次元数据；最终只复核目录，不再读全部 XML', async () => {
  memory.version = '3.7.0.5';
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
  const directory = { show: '构造规模测试，非现场性能', generation: 'scale', version: memory.version, entries: Array.from({ length: 100 }, (_, index) => ({ target: index + 1, name: `TC ${index + 1}` })) };
  const sequenceDirectory = { ...directory, entries: [{ target: 36, name: '截图重建序列' }] };
  const request = vi.spyOn(manager.get(settings).bridge, 'request').mockImplementation((operation, target) => Promise.resolve(operation === 'LIST' ? JSON.stringify(directory) : operation === 'LISTSEQ' ? JSON.stringify(sequenceDirectory) : meiNanXml.replace('<Timecode index="1"', `<Timecode index="${target - 1}"`)));
  const catalog = await manager.readCatalog(settings);
  expect(catalog.entries).toHaveLength(100);
  expect(catalog.entries[0]?.error).toBeNull();
  expect(catalog.entries[0]?.preview?.unconverted).toHaveLength(13);
  expect(catalog.entries.every(entry => !entry.error && entry.preview?.unconverted.length === 13)).toBe(true);
  // Each XML is compared immediately around metadata resolution; no third full pass.
  expect(request.mock.calls.filter(call => call[0] === 'READ')).toHaveLength(200);
  for (let target = 1; target <= 100; target++) expect(request.mock.calls.filter(call => call[0] === 'READ' && call[1] === target)).toHaveLength(2);
  expect(request.mock.calls.filter(call => call[0] === 'LIST')).toHaveLength(2);
  expect(request.mock.calls.filter(call => call[0] === 'LISTSEQ')).toHaveLength(2);
  expect(catalog.metrics?.requests).toBe(206);
  expect(catalog.metrics?.bytes).toBeGreaterThan(100000);
  request.mockClear();
  await manager.readCatalog(settings, undefined, undefined, [55]);
  expect(request.mock.calls.filter(call => call[0] === 'READ').map(call => call[1])).toEqual([55, 55]);
  manager.disconnect();
});
it('连接传入已校验的电脑地址，地址解析失败不建立 TCP 连接', async () => {
  const resolve = vi.fn().mockResolvedValue('2.0.0.97');
  const manager = new Ma2NetworkManager(process.cwd(), secretStore(), showStopped, undefined, resolve);
  await manager.save({ settings: { ...settings, host: '2.0.0.98' } });
  await manager.connect();
  expect(resolve).toHaveBeenCalledWith('2.0.0.98'); expect(memory.localAddress).toBe('2.0.0.97');
  manager.disconnect();
  resolve.mockRejectedValue(new Error('专用地址已不可用'));
  expect((await manager.connect()).error).toBe('专用地址已不可用'); expect(memory.connects).toBe(1);
});
it('读取控台当前 show 原名，中文名不经 telnet 编码损坏；未加载 show 时明确报错', async () => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings });
  await expect(manager.currentShow()).rejects.toThrow('请先连接 MA2 控台');
  await manager.connect();
  await expect(manager.currentShow()).rejects.toThrow('请先读取控台');
  await manager.startReading(settings);
  memory.show = '2号厅·正式演出';
  await expect(manager.currentShow()).resolves.toBe('2号厅·正式演出');
  memory.show = '';
  await expect(manager.currentShow()).rejects.toThrow('控台没有加载 Show');
});
it('本机 onPC 未就绪时不建立 TCP 连接、不发送登录，状态给出具体原因', async () => {
  const awaitListener = vi.fn().mockRejectedValue(new Error('本机 MA2 onPC 没有运行，没有尝试登录 127.0.0.1:30000'));
  const manager = new Ma2NetworkManager(process.cwd(), secretStore(), showStopped, undefined, undefined, undefined, awaitListener);
  await manager.save({ settings: { ...settings, host: '127.0.0.1' } });
  const connects = memory.connects;
  expect((await manager.connect()).error).toBe('本机 MA2 onPC 没有运行，没有尝试登录 127.0.0.1:30000');
  expect(awaitListener).toHaveBeenCalledWith('127.0.0.1', settings.port); expect(memory.connects).toBe(connects);
});
it('网络播放拒绝过期、换目标和停止后排队的指令', async () => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
  const { host, port, monitorPort, username } = settings;
  const request = { network: { host, port, monitorPort, username }, sessionId: crypto.randomUUID(), deadlineAt: Date.now() + 1000, action: { target: 'sequence' as const, sequence: 168, cue: '1.250', action: 'goto' as const } };
  await expect(manager.playCue(request)).resolves.toEqual({ waitedMs: 2400, runningKind: 'plugin:run', sentBefore: 0 });
  await expect(manager.playCue({ ...request, deadlineAt: Date.now() - 1 })).rejects.toThrow('控台正忙（比如在同步或读取歌曲），这条灯光指令等了 1 秒没发出去，已经取消，不会再发。请稍后再点一次');
  await expect(manager.playCue({ ...request, deadlineAt: Date.now() - 1, action: { target: 'executor', executor: '1.101', action: 'off' } })).rejects.toThrow('执行器可能还亮着');
  await expect(manager.playCue({ ...request, network: { ...request.network, host: '127.0.0.2' } })).rejects.toThrow('目标已改变');
  let release: (() => void) | undefined;
  memory.pause = new Promise<void>(resolve => { release = resolve; });
  const queued = manager.playCue(request); manager.cancelPlayback(request.sessionId); release?.();
  await expect(queued).rejects.toThrow('灯光播放已经停了');
  manager.disconnect();
});
it('关灯指令插到同步读写前面发，点 Cue 照常按播放顺序排队', async () => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
  const { host, port, monitorPort, username } = settings;
  const network = { host, port, monitorPort, username };
  memory.priorities = [];
  // The Off reports how long it waited for the console line and what was on it, for the run log (M1).
  await expect(manager.playCue({ network, sessionId: crypto.randomUUID(), deadlineAt: Date.now() + 1000, action: { target: 'executor', executor: '1.101', action: 'off' } }))
    .resolves.toEqual({ waitedMs: 2400, runningKind: 'plugin:run', sentBefore: 0 });
  await manager.playCue({ network, sessionId: crypto.randomUUID(), deadlineAt: Date.now() + 1000, action: { target: 'sequence', sequence: 168, cue: '1', action: 'goto' } });
  expect(memory.priorities).toEqual(['stop', 'playback']);
  manager.disconnect();
});
function secretStore() {
  const values = new Map<string, string>();
  return { values, hasCredential: (id: string) => Promise.resolve(values.has(id)), saveCredential: (id: string, value: string) => { values.set(id, value); return Promise.resolve(); }, loadCredential: (id: string) => { const value = values.get(id); return value === undefined ? Promise.reject(new Error('Credential missing')) : Promise.resolve(value); } };
}
it('密码仅进入安全存储，机器设置与状态不包含密码，重启只连接一次', async () => {
  const secrets = secretStore(); const manager = new Ma2NetworkManager(process.cwd(), secrets);
  await manager.initialize();
  await manager.save({ settings, password: 'private-test-value' });
  expect(memory.file).not.toContain('private-test-value'); expect(JSON.stringify(manager.status())).not.toContain('private-test-value');
  const restored = new Ma2NetworkManager(process.cwd(), secrets); await restored.initialize();
  expect(memory.connects).toBe(1); expect(restored.status().state).toBe('connected');
  await restored.startReading(settings);
  expect(restored.get(settings).bridge).toBeDefined();
  expect(() => restored.get({ ...settings, host: '127.0.0.2' })).toThrow('目标已改变');
  restored.disconnect(); expect(() => restored.get(settings)).toThrow('请先连接');
});
it('连接未完成时断开不会在迟到的登录返回后恢复连接', async () => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings });
  let release: () => void = () => { throw new Error('No pending connection'); };
  memory.pause = new Promise<void>((resolve) => { release = resolve; });
  const pending = manager.connect();
  await expect(manager.save({ settings })).rejects.toThrow('正在连接');
  manager.disconnect(); release(); await pending;
  expect(manager.status()).toMatchObject({ state: 'disconnected', version: null });
  expect(() => manager.get(settings)).toThrow('请先连接');
});
it('修改控台或用户不会沿用另一目标的密码', async () => {
  const secrets = secretStore(); const manager = new Ma2NetworkManager(process.cwd(), secrets);
  await manager.save({ settings, password: 'private-test-value' });
  expect(manager.status().passwordSaved).toBe(true);
  await manager.save({ settings: { ...settings, host: '127.0.0.2' } });
  expect(manager.status().passwordSaved).toBe(false); expect(secrets.values.size).toBe(1);
});
it('损坏的机器设置不猜测目标、不自动连接', async () => {
  memory.file = '{broken'; const manager = new Ma2NetworkManager(process.cwd(), secretStore()); await manager.initialize();
  expect(manager.status().error).toContain('读取失败'); expect(memory.connects).toBe(0);
});

it('单台旧配置迁移后保存多台，切换再启动仅连接当前控台，密码不串台', async () => {
  memory.file = JSON.stringify(settings);
  const secrets = secretStore(); const manager = new Ma2NetworkManager(process.cwd(), secrets);
  await manager.initialize();
  await manager.save({ settings, password: 'first-secret' });
  const second = { ...settings, host: '127.0.0.2', username: 'second' };
  await manager.save({ settings: second, password: 'second-secret' });
  expect(manager.status().profiles).toHaveLength(2);
  await manager.save({ settings });
  expect(manager.status().profiles).toHaveLength(2);
  const restored = new Ma2NetworkManager(process.cwd(), secrets); await restored.initialize();
  expect(restored.status().settings?.host).toBe('127.0.0.1');
  expect(restored.status().profiles).toHaveLength(2);
  expect(restored.status().passwordSaved).toBe(true);
  expect(memory.connects).toBe(2);
  expect(memory.file).not.toContain('first-secret'); expect(memory.file).not.toContain('second-secret');
});
it('演出没停时拒绝更换或连接控台，暂停也一样，保留原配置', async () => {
  let show: ShowState = idleShow;
  const manager = new Ma2NetworkManager(process.cwd(), secretStore(), showReader(() => show));
  await manager.save({ settings });
  for (const state of [runningShow, pausedShow]) {
    show = state;
    await expect(manager.save({ settings: { ...settings, host: '127.0.0.2' } })).rejects.toThrow(SHOW_WAIT_SHOW_ON);
    await expect(manager.connect()).rejects.toThrow(SHOW_WAIT_SHOW_ON);
  }
  expect(manager.status().settings?.host).toBe(settings.host);
});
it('重复连接和保存相同目标复用会话，不制造旧连接试听记录',async()=>{
  const manager=new Ma2NetworkManager(process.cwd(),secretStore());
  await manager.save({settings});await manager.connect();
  const generation=manager.connectionGeneration;
  const guard=vi.fn(()=>Promise.reject(new Error('不应停止试听')));
  manager.setBeforeConnectionChange(guard);
  await manager.save({settings:{...settings,autoConnect:false}});await manager.connect();
  expect(memory.connects).toBe(1);expect(manager.connectionGeneration).toBe(generation);
  expect(manager.status().state).toBe('connected');expect(guard).not.toHaveBeenCalled();
});
it('更换目标或主动断开须先成功停止；失败不保存新设置，不断开原连接',async()=>{
  const manager=new Ma2NetworkManager(process.cwd(),secretStore());
  await manager.save({settings});await manager.connect();
  const originalFile=memory.file;const generation=manager.connectionGeneration;
  const release=vi.fn();const guard=vi.fn<()=>Promise<()=>void>>(()=>Promise.reject(new Error('停止失败')));
  manager.setBeforeConnectionChange(guard);
  await expect(manager.save({settings:{...settings,host:'127.0.0.2'}})).rejects.toThrow('停止失败');
  await expect(manager.disconnectByOperator()).rejects.toThrow('停止失败');
  expect(memory.file).toBe(originalFile);expect(manager.connectionGeneration).toBe(generation);
  expect(manager.status().state).toBe('connected');
  guard.mockImplementation(()=>Promise.resolve(release));
  await manager.disconnectByOperator();expect(manager.status().state).toBe('disconnected');
  expect(release).toHaveBeenCalledOnce();
});

it.each(['2.9.1', '3.0.0.5', '3.1.2.5', '3.3.4.3', '3.9.60.74'])('版本 %s 不使用白名单冒充兼容，按返回接口检测（模拟）', async (version) => {
  memory.version = version;
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
  expect((await manager.checkCapabilities({ kind: 'allow' })).capabilities).toMatchObject({ version, objects: true, files: true, plugin: true, midiInputSlot: 2 });
  memory.capabilities = 'Lua 5.1:false:false:true:?';
  const unavailable = (await manager.checkCapabilities({ kind: 'allow' })).capabilities;
  expect(unavailable).toMatchObject({ objects: false, midiInputSlot: null });
  expect(unavailable?.message).toContain('没有读到这台控台的 MIDI 时码槽');
  expect(() => manager.get(settings)).toThrow();
  manager.disconnect(); expect(manager.status().capabilities).toBeNull();
});

it.each([0, 4])('检查版本时读回 MIDI TC 槽 %d，给出接收站点的具体设置', async slot => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  try {
    await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
    memory.capabilities = `Lua 5.3:true:true:true:${slot ? `TC Slot ${slot}` : 'Off'}`;
    const checked = (await manager.checkCapabilities({ kind: 'allow' })).capabilities;
    expect(checked?.midiInputSlot).toBe(slot);
    expect(checked?.message).toContain(slot ? '接到 TC Slot 4' : '已关闭');
    expect(checked?.message).toContain('如果 MIDI 接在这台控台');
  } finally { manager.disconnect(); }
});

it('检查控台连接听演出状态：节目在走时等，写明原因，不发命令；每次重新连接换一个连接编号', async () => {
  memory.version = '3.3.4.3';
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings }); await manager.connect(); await manager.startReading(settings);
  const first = manager.status().connection;
  await expect(manager.checkCapabilities({ kind: 'wait', until: 'clock-stopped', message: '节目在走，暂停或停止后再检查控台连接。' }))
    .rejects.toThrow('节目在走，暂停或停止后再检查控台连接。');
  expect(manager.status().capabilities).toBeNull();
  manager.disconnect(); await manager.connect();
  expect(manager.status()).toMatchObject({ state: 'connected' });
  expect(manager.status().connection).not.toBe(first);
});

it.each([false, true])('绑定时间线同步完成选曲核对，只传本次连接目标，启动自动连接=%s', async autoConnect => {
  const manager = new Ma2NetworkManager(process.cwd(), secretStore());
  await manager.save({ settings: { ...settings, autoConnect } });
  await manager.connect();
  try {
    await manager.startReading(settings);
    const { service, bridge } = manager.get(settings);
    const prepare = vi.spyOn(manager, 'prepareMtcPlayback').mockImplementation(network => {
      expect(ma2NetworkTargetSchema.parse(network)).toMatchObject({ host: settings.host });
      return Promise.resolve(false);
    });
    const original = ma2MtcPlaybackSettings(readFileSync(new URL('./fixtures/ma2-timecode-fractional-3.3.xml', import.meta.url), 'utf8').replace('TC Slot 1', 'TC Slot 2'), false);
    const sequence = readFileSync(new URL('./fixtures/ma2-sequence-fractional-3.3.xml', import.meta.url), 'utf8');
    let xml = original;
    vi.spyOn(bridge, 'request').mockImplementation(() => Promise.resolve(xml.replace('</MA>', sequence.match(/<Sequ\s[\s\S]*<\/Sequ>/)![0] + '</MA>')));
    const write = vi.spyOn(bridge, 'exchange').mockImplementation((_op, _tc, _expected, desired) => {
      xml = desired!;
      return Promise.resolve({ requestId: 'a'.repeat(32), response: xml });
    });
    const readback = convertMa2Timecode(xml, [sequence], 9902);
    const document = structuredClone(readback.document);
    document.ma2Bindings = [{ id: 'bound', timecode: 9902, name: readback.name, readAt: readback.readAt, sourceXml: xml,
      baselineTracks: structuredClone(document.tracks), mappings: readback.mappings }];
    const apply = () => service.apply({ dataDirectory: '', document, bindingId: 'bound', readback, conflicts: [] });
    expect(await apply()).toMatchObject({ status: 'verified' });
    expect(write).not.toHaveBeenCalled();
    document.tracks[0]!.clips[0]!.events[0]!.at = 500;
    expect(await apply()).toMatchObject({ status: 'verified' });
    expect(write).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenCalledTimes(2);
  } finally { manager.disconnect(); }
});
