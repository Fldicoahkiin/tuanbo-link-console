import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import type { LinkDesktopApi, LinkProcessSnapshot } from '@tb/core/link';
import { connectDevices, type DeviceConnectionOptions } from './connect-devices';
import { useMa2NetworkStatusStore } from '../stores/ma2-network-status-store';
import { useShowStateStore } from '../stores/show-state-store';
import { createDefaultIntegrationProfile } from './local-integration-profile';
import { useConnectionCheckStore } from '../stores/connection-check-store';
import { useIntegrationStore } from '../stores/integration-store';
import { useDocumentStore } from '../stores/document-store';

const api = vi.hoisted(() => ({
  checkPixelOutput: vi.fn<LinkDesktopApi['checkPixelOutput']>(),
  detectLocalIntegrations: vi.fn<LinkDesktopApi['detectLocalIntegrations']>(),
  saveIntegrationProfile: vi.fn<LinkDesktopApi['saveIntegrationProfile']>(),
  loopMidi: vi.fn<LinkDesktopApi['loopMidi']>(),
  startExternalApplication: vi.fn<LinkDesktopApi['startExternalApplication']>(),
  refreshExternalApplication: vi.fn<LinkDesktopApi['refreshExternalApplication']>(),
  connectObs: vi.fn<LinkDesktopApi['connectObs']>(),
  connectLocalObs: vi.fn<LinkDesktopApi['connectLocalObs']>(),
  loadIntegrationProfile: vi.fn<LinkDesktopApi['loadIntegrationProfile']>(),
  readObsInventory: vi.fn<LinkDesktopApi['readObsInventory']>(),
  getObsLiveFrame: vi.fn<LinkDesktopApi['getObsLiveFrame']>(),
  closeObsLivePreview: vi.fn<LinkDesktopApi['closeObsLivePreview']>(),
  getMa2NetworkStatus: vi.fn<LinkDesktopApi['getMa2NetworkStatus']>(),
  connectMa2Network: vi.fn<LinkDesktopApi['connectMa2Network']>(),
  getMa2CurrentShow: vi.fn<LinkDesktopApi['getMa2CurrentShow']>(),
  recordLog: vi.fn<LinkDesktopApi['recordLog']>(),
  getNativePlaybackDevices: vi.fn<LinkDesktopApi['getNativePlaybackDevices']>(),
  checkNativeMidiOutput: vi.fn<LinkDesktopApi['checkNativeMidiOutput']>(),
  checkNetwork: vi.fn(() => Promise.resolve()),
  method: vi.fn<() => 'local' | 'network'>(() => 'network'),
  connectLocal: vi.fn<LinkDesktopApi['connectMa2Network']>(),
  prepareEditing: vi.fn<(connection: unknown, documentId: number) => Promise<string>>()
}));
vi.mock('./link-desktop-view-model', () => ({ linkDesktopViewModel: api }));
vi.mock('../stores/ma2-mode-store', () => ({ readMa2Method: api.method }));
vi.mock('../stores/ma2-connection-store', () => ({ checkNetworkMa2: api.checkNetwork, connectSavedMa2: () => api.connectMa2Network(), connectLocalMa2: api.connectLocal }));
vi.mock('../runtime/ma2-editing-session', () => ({ prepareMa2Editing: api.prepareEditing }));

function snapshot(id: LinkProcessSnapshot['id']): LinkProcessSnapshot {
  return { id, status: 'running', pid: 1, processName: id, executablePath: null, startTime: null, windowTitle: null, fileVersion: null, owned: false, error: null };
}
function nothingDetected(): Awaited<ReturnType<LinkDesktopApi['detectLocalIntegrations']>> {
  const none = (id: 'obs' | 'p1' | 'ma2' | 'ma3d') => ({ id, executablePath: null, workingDirectory: null, processName: null, windowTitle: null, version: null, running: false });
  return { detectedAt: new Date().toISOString(), applications: { obs: none('obs'), p1: none('p1'), ma2: none('ma2'), ma3d: none('ma3d') } };
}
function maProgram(path: string) {
  return { executablePath: path, workingDirectory: 'D:\\MA', arguments: [], startupTimeoutMs: 30000, shutdownTimeoutMs: 10000, connectOnDemand: true };
}

it('一键连接按顺序执行：OBS 在灯光之前，先打开并连接 onPC 再启动 MA 3D，避免抢占通信端口', async () => {
  const config = options();
  config.draft.ma2 = maProgram('D:\\MA\\gma2onpc.exe');
  config.draft.ma3d = maProgram('D:\\MA\\MA3D.exe');
  const order: string[] = [];
  api.startExternalApplication.mockImplementation(id => { order.push(id); return Promise.resolve(snapshot(id)); });
  api.connectMa2Network.mockImplementation(async () => {
    order.push('network');
    return { ...(await api.getMa2NetworkStatus()), state: 'connected' };
  });
  await connectDevices(config);
  expect(order.indexOf('obs')).toBeLessThan(order.indexOf('ma2'));
  expect(order.indexOf('ma2')).toBeLessThan(order.indexOf('network'));
  expect(order.indexOf('network')).toBeLessThan(order.indexOf('ma3d'));
  expect(useConnectionCheckStore.getState().checks['ma2-app']?.state).toBe('ready');
  expect(useConnectionCheckStore.getState().checks.ma3d?.state).toBe('ready');
});

it('系统 MIDI 未通过即停止：后续步骤全部标为未执行，不连接 OBS、不启动任何程序', async () => {
  const config = options();
  config.draft.ma2 = maProgram('D:\\MA\\gma2onpc.exe');
  config.readMidiPorts = vi.fn().mockRejectedValue(new Error('Windows MIDI 服务正在停止'));
  await connectDevices(config);
  const state = useConnectionCheckStore.getState();
  expect(state.checks.midi?.state).toBe('error');
  for (const id of ['profile', 'obs', 'obs-inventory', 'preview', 'audio', 'ma2-app', 'ma2', 'bridge', 'ma3d']) {
    expect(state.checks[id]?.state).toBe('blocked');
    expect(state.checks[id]?.detail).toBe('没有执行，因为“系统 MIDI”没通过');
  }
  expect(api.saveIntegrationProfile).not.toHaveBeenCalled(); expect(api.connectObs).not.toHaveBeenCalled();
  expect(api.startExternalApplication).not.toHaveBeenCalled(); expect(api.connectMa2Network).not.toHaveBeenCalled();
  expect(state.pending).toEqual([]); expect(state.completed).toBe(state.total); expect(state.running).toBe(false);
});

it('OBS 超时只停止画面检查，音乐和灯光继续检查', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  api.connectObs.mockImplementation(() => new Promise(() => undefined));
  const config = options();
  config.draft.obs.startupTimeoutMs = 20_000;
  const running = connectDevices(config);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(api.connectObs).toHaveBeenCalledOnce();
  expect(useConnectionCheckStore.getState().checks.obs?.state).toBe('checking');
  await vi.advanceTimersByTimeAsync(60_000); await running;
  const state = useConnectionCheckStore.getState();
  expect(state.checks.obs?.state).toBe('error');
  expect(state.checks.obs?.detail).toContain('OBS 控制超过 120 秒还没完成，可能仍在后台进行');
  expect(state.checks.preview?.detail).toBe('没有执行，因为“OBS 控制”没通过');
  expect(api.checkNetwork).not.toHaveBeenCalled(); expect(state.running).toBe(false);
  expect(state.checks.audio?.state).toBe('ready');
  vi.useRealTimers();
});

it('开始一键连接时，上一次的结果先重置为等待中，不冒充本次结果', () => {
  useConnectionCheckStore.getState().finish('ma3d', 'ready', '上次已运行');
  expect(useConnectionCheckStore.getState().begin(['ma3d'])).toBe(true);
  expect(useConnectionCheckStore.getState().checks.ma3d).toMatchObject({ state: 'waiting', detail: '等前面的步骤完成' });
  useConnectionCheckStore.getState().end();
});

it('保留用户选定路径和关闭选项；识别到的未登记程序只报告，不自动登记或启动', async () => {
  const config = options();
  config.draft.ma2 = { ...maProgram('D:\\MA\\chosen.exe'), connectOnDemand: false };
  api.detectLocalIntegrations.mockResolvedValue({ detectedAt: new Date().toISOString(), applications: {
    obs: { id: 'obs', executablePath: null, workingDirectory: null, processName: null, windowTitle: null, version: null, running: false },
    p1: { id: 'p1', executablePath: null, workingDirectory: null, processName: null, windowTitle: null, version: null, running: false },
    ma2: { id: 'ma2', executablePath: 'D:\\Other\\onpc.exe', workingDirectory: 'D:\\Other', processName: 'onpc.exe', windowTitle: 'MA2', version: '3.9', running: true },
    ma3d: { id: 'ma3d', executablePath: 'D:\\MA\\MA3D.exe', workingDirectory: 'D:\\MA', processName: 'MA3D.exe', windowTitle: 'MA 3D', version: '3.7', running: true }
  } });
  await connectDevices(config);
  expect(api.startExternalApplication).not.toHaveBeenCalledWith('ma2');
  expect(api.startExternalApplication).not.toHaveBeenCalledWith('ma3d');
  expect(useIntegrationStore.getState().profile?.ma2?.executablePath).toBe('D:\\MA\\chosen.exe');
  expect(useIntegrationStore.getState().profile?.ma3d).toBeUndefined();
  expect(useConnectionCheckStore.getState().checks.ma3d).toMatchObject({ state: 'skipped',
    detail: '已找到 D:\\MA\\MA3D.exe，但没有启用；在 MA2 设置里选择并启用后，一键连接才会启动它' });
});

it('onPC 启动失败即停止：不登录控台、不启动 MA 3D，之前的 OBS 已完成', async () => {
  const config = options();
  config.draft.ma2 = maProgram('D:\\MA\\missing.exe');
  config.draft.ma3d = maProgram('D:\\MA\\MA3D.exe');
  api.startExternalApplication.mockImplementation(id => {
    if (id === 'ma2') return Promise.reject(new Error('所选控台程序不存在'));
    return Promise.resolve(snapshot(id));
  });
  await connectDevices(config);
  expect(api.connectMa2Network).not.toHaveBeenCalled();
  expect(api.connectObs).toHaveBeenCalled();
  expect(useConnectionCheckStore.getState().checks['ma2-app']?.detail).toContain('所选控台程序不存在');
  expect(useConnectionCheckStore.getState().checks.ma3d).toMatchObject({ state: 'blocked', detail: '没有执行，因为“MA2 onPC”没通过' });
  expect(api.startExternalApplication).not.toHaveBeenCalledWith('ma3d');
});
beforeEach(() => {
  vi.resetAllMocks();
  api.method.mockReturnValue('network');
  useMa2NetworkStatusStore.setState({ status: null, error: null });
  api.prepareEditing.mockResolvedValue('2 条已关联，节目 Cue 已读取');
  useDocumentStore.setState({ project: null });
  api.checkNativeMidiOutput.mockResolvedValue();
  // Profiles without an engine choice play with Windows native audio.
  api.getNativePlaybackDevices.mockResolvedValue({ protocol: 4, audio: [{ id: 'native-default', name: '默认播放设备', isDefault: true }], midiOutputs: [], midiInputs: [] });
  useIntegrationStore.getState().setNativeDevices(null, null);
  useConnectionCheckStore.setState({ running: false, checks: {}, pending: [], completed: 0, total: 0 });
  useShowStateStore.setState({ show: { phase: 'idle', program: null } });
  useIntegrationStore.getState().setObs({ status: 'disconnected', obsVersion: null, webSocketVersion: null, error: null });
  vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: () => Promise.resolve([{ kind: 'audiooutput', deviceId: 'default' }]) } });
  api.detectLocalIntegrations.mockResolvedValue(nothingDetected());
  api.saveIntegrationProfile.mockResolvedValue(); api.recordLog.mockImplementation(entry => Promise.resolve({ ...entry, id: 'log', sessionId: 'test', timestamp: new Date().toISOString(), monotonicMs: 0 }));
  api.loopMidi.mockImplementation(action => Promise.resolve({ state: action === 'start' ? 'running' : 'installed', executablePath: 'C:\\loopMIDI.exe', pid: action === 'start' ? 2 : null, startTime: null }));
  api.startExternalApplication.mockImplementation(id => Promise.resolve(snapshot(id)));
  api.connectObs.mockResolvedValue({ status: 'connected', obsVersion: '32.2.2', webSocketVersion: '5', error: null });
  api.readObsInventory.mockResolvedValue({ scenes: [], inputs: [], inputKinds: {}, inputAudioStates: {}, sceneItems: {}, filters: {}, transitions: [], sourceSizes: {} });
  api.getObsLiveFrame.mockResolvedValue({ width: 1, height: 1, rgba: new Uint8Array(4), sequence: 1, timestampNs: '1' });
  api.closeObsLivePreview.mockResolvedValue();
  const network = { settings: { host: '192.168.1.2', port: 30000, monitorPort: 30001, username: 'administrator', autoConnect: false }, state: 'connected' as const, passwordSaved: true, version: '3.3.4.3', error: null };
  api.getMa2NetworkStatus.mockResolvedValue({ ...network, state: 'disconnected' });
  api.connectMa2Network.mockResolvedValue(network); api.checkNetwork.mockResolvedValue();
});
afterEach(() => vi.unstubAllGlobals());

it.each(['local', 'network'] as const)('%s 一键连接只登录，不自动读取工程或安装插件', async method => {
  const config = options();
  useDocumentStore.getState().setProject(config.project, 'test.tblink');
  api.method.mockReturnValue(method);
  api.connectLocal.mockResolvedValue({ ...(await api.connectMa2Network()), settings: { host: '127.0.0.1', port: 30000, monitorPort: 30001, username: 'operator', autoConnect: false } });
  await connectDevices(config);
  expect(api.prepareEditing).not.toHaveBeenCalled();
  expect(api.checkNetwork).not.toHaveBeenCalled();
  expect(useConnectionCheckStore.getState().checks['ma2-read']?.state).toBe('skipped');
});

it('OBS 场景清单失败只跳过预览，继续检查音乐和灯光', async () => {
  api.readObsInventory.mockRejectedValue(new Error('显示器采集尺寸不可用'));
  await connectDevices(options());
  expect(useIntegrationStore.getState().obs.status).toBe('connected');
  expect(useConnectionCheckStore.getState().checks.obs?.state).toBe('ready');
  expect(useConnectionCheckStore.getState().checks['obs-inventory']?.state).toBe('error');
  expect(useConnectionCheckStore.getState().checks.preview?.detail).toBe('没有执行，因为“OBS 场景清单”没通过');
  expect(api.getObsLiveFrame).not.toHaveBeenCalled(); expect(api.checkNetwork).not.toHaveBeenCalled();
});

it('原生 MTC 端口不被浏览器一键连接提前占用，浏览器漏枚举不误报 USB 未连接', async () => {
  const config = options();
  config.draft.internalPlayer = { audioEngine: 'native', audioOutputDeviceId: 'default', mtcOutputPortProfileId: 'internal-mtc-output' };
  config.draft.midiPortProfiles.push({ id: 'internal-mtc-output', direction: 'output', portName: 'USB MIDI Interface' });
  const native = { protocol: 4 as const, audio: [{ id: 'audio', name: '测试输出', isDefault: true }], midiOutputs: [{ id: 1, name: 'USB MIDI Interface' }], midiInputs: [] };
  useIntegrationStore.getState().setNativeDevices(native, null);
  api.getNativePlaybackDevices.mockResolvedValue(native);
  await connectDevices(config);
  expect(useConnectionCheckStore.getState().checks['port:internal-mtc-output']?.state).toBe('ready');
  expect(useConnectionCheckStore.getState().checks['port:internal-mtc-output']?.detail).toContain('Windows 接口检查通过');
  expect(api.checkNativeMidiOutput).toHaveBeenCalledExactlyOnceWith({ version: 1, portName: 'USB MIDI Interface' });
  expect(config.openMidiPorts).not.toHaveBeenCalledWith(['internal-mtc-output'], 'output');
  expect(config.openMidiPorts).not.toHaveBeenCalledWith(['lighting-events-output'], 'output');
  expect(config.openMidiPorts).toHaveBeenCalledWith(['custom-input'], 'input');
});

it('USB 打开失败不重复检查、不换成 Babyface，保留用户选定接口并报告具体原因', async () => {
  const config = options();
  config.draft.internalPlayer = { audioEngine: 'native', audioOutputDeviceId: 'default', mtcOutputPortProfileId: 'internal-mtc-output' };
  config.draft.midiPortProfiles.push({ id: 'internal-mtc-output', direction: 'output', portName: 'USB MIDI Interface' });
  const native = { protocol: 4 as const, audio: [{ id: 'audio', name: '测试输出', isDefault: true }], midiOutputs: [{ id: 0, name: 'Babyface Midi Port 1' }, { id: 1, name: 'USB MIDI Interface' }], midiInputs: [] };
  useIntegrationStore.getState().setNativeDevices(native, null);
  api.getNativePlaybackDevices.mockResolvedValue(native);
  api.checkNativeMidiOutput.mockRejectedValue(new Error('MIDI 接口 USB MIDI Interface：Windows 错误 4'));
  await connectDevices(config);
  expect(api.checkNativeMidiOutput).toHaveBeenCalledExactlyOnceWith({ version: 1, portName: 'USB MIDI Interface' });
  expect(useConnectionCheckStore.getState().checks['port:internal-mtc-output']?.state).toBe('error');
  expect(useConnectionCheckStore.getState().checks['port:internal-mtc-output']?.detail).toContain('Windows 错误 4');
  expect(useIntegrationStore.getState().profile?.midiPortProfiles.find(port => port.id === 'internal-mtc-output')?.portName).toBe('USB MIDI Interface');
});
it('本机 onPC 的实际输入决定 MTC 线路，纠正可打开但接错的线，独立动作输出保持原选项', async () => {
  const config = options();
  api.method.mockReturnValue('local');
  const inputName = '团播联动台 P1 MTC';
  api.detectLocalIntegrations.mockResolvedValue({ ...nothingDetected(), midiWiring: { onpcInput: inputName, loopPorts: [inputName] } });
  config.draft.internalPlayer = { audioOutputDeviceId: 'default', mtcOutputPortProfileId: 'mtc' };
  config.draft.midiPortProfiles.push({ id: 'mtc', direction: 'output', portName: 'Default App Loopback (A)' },
    { id: 'lighting-events-output', direction: 'output', portName: '动作口' });
  const native = { protocol: 4 as const, audio: [], midiInputs: [], midiOutputs: [inputName, 'Default App Loopback (A)', '动作口'].map((name, id) => ({ id, name })) };
  useIntegrationStore.getState().setNativeDevices(native, null);
  await connectDevices(config);
  const saved = api.saveIntegrationProfile.mock.calls[0]?.[0].profile;
  expect(saved?.midiPortProfiles.find(port => port.id === 'mtc')?.portName).toBe(inputName);
  expect(saved?.midiPortProfiles.find(port => port.id === 'lighting-events-output')?.portName).toBe('动作口');
});

it('只有本机回环时指出没有直连远端的线，网络控台仍能登录', async () => {
  const config = options();
  const network = await api.getMa2NetworkStatus();
  useMa2NetworkStatusStore.setState({ status: network });
  const name = 'Default App Loopback (A)';
  config.draft.internalPlayer = { audioOutputDeviceId: 'default', mtcOutputPortProfileId: 'mtc' };
  config.draft.midiPortProfiles.push({ id: 'mtc', direction: 'output', portName: name });
  api.detectLocalIntegrations.mockResolvedValue({ ...nothingDetected(), midiWiring: { onpcInput: 'P1 MTC', loopPorts: ['P1 MTC'] } });
  useIntegrationStore.getState().setNativeDevices({ protocol: 4, audio: [], midiInputs: [], midiOutputs: [{ id: 1, name }] }, null);
  await connectDevices(config);
  expect(useConnectionCheckStore.getState().checks['port:mtc']?.detail).toContain('没有找到可直连控台');
  expect(api.checkNativeMidiOutput).not.toHaveBeenCalled();
  expect(useConnectionCheckStore.getState().checks.ma2?.state).toBe('ready');
  expect(config.onIssues).toHaveBeenLastCalledWith([expect.stringContaining('USB-MIDI')]);
});

function options(): DeviceConnectionOptions {
  const draft = createDefaultIntegrationProfile();
  draft.obs.connectionMethod = 'manual';
  draft.midiPortProfiles.push({ id: 'custom-input', direction: 'input', portName: '遥控键盘' });
  return { draft, password: '', project: parseLinkProject({ ...createEmptyLinkProject('连接检查'), playbackSource: 'internal' }),
    readMidiPorts: vi.fn(() => Promise.resolve([{ id: 'input', name: '遥控键盘', manufacturer: '', direction: 'input' as const, state: 'connected' as const, connection: 'closed' as const }])),
    openMidiPorts: vi.fn(() => Promise.resolve([])), listenToP1: vi.fn(() => Promise.resolve()), onProfile: vi.fn(), onDetection: vi.fn(), onIssues: vi.fn() };
}

it('原生引擎的灯光 Cue 使用独立 USB 端口时，也按 Windows 原生路径检测，不被 Web MIDI 漏枚举阻断', async () => {
  const config = options();
  config.draft.internalPlayer = { audioEngine: 'native', audioOutputDeviceId: 'default', mtcOutputPortProfileId: 'internal-mtc-output' };
  config.draft.midiPortProfiles.push({ id: 'internal-mtc-output', direction: 'output', portName: '时间码口' }, { id: 'lighting-events-output', direction: 'output', portName: '声光 MIDI' });
  const native = { protocol: 4 as const, audio: [{ id: 'audio', name: '测试输出', isDefault: true }], midiOutputs: [{ id: 0, name: '时间码口' }, { id: 1, name: '声光 MIDI' }], midiInputs: [] };
  useIntegrationStore.getState().setNativeDevices(native, null);
  api.getNativePlaybackDevices.mockResolvedValue(native);
  // Web MIDI lists only the remote keyboard; the USB outputs are checked through the native path.
  await connectDevices(config);
  expect(api.checkNativeMidiOutput).toHaveBeenCalledWith({ version: 1, portName: '声光 MIDI' });
  expect(useConnectionCheckStore.getState().checks['port:lighting-events-output']?.state).toBe('ready');
  expect(useConnectionCheckStore.getState().checks['port:internal-mtc-output']?.state).toBe('ready');
  expect(useConnectionCheckStore.getState().checks['port:custom-input']?.state).toBe('ready');
  expect(config.openMidiPorts).toHaveBeenCalledExactlyOnceWith(['custom-input'], 'input');
});

it('自动连接不使用误填的地址和旧密码，读取 OBS 当前配置后更新显示', async () => {
  const config = options(); config.draft.obs.connectionMethod = 'automatic';
  const detection = nothingDetected(); detection.applications.obs.running = true;
  api.detectLocalIntegrations.mockResolvedValue(detection);
  config.draft.obs.webSocketUrl = 'ws://wrong-target';
  config.password = 'outdated';
  config.onObsPassword = vi.fn();
  const saved = createDefaultIntegrationProfile(); saved.obs.webSocketUrl = 'ws://127.0.0.1:4567';
  api.connectLocalObs.mockResolvedValue({ version: 1, address: saved.obs.webSocketUrl, password: 'from-obs', snapshot: { status: 'connected', obsVersion: '32.1.1', webSocketVersion: '5', error: null, connection: 2, autoReconnect: null } });
  api.loadIntegrationProfile.mockResolvedValue(saved);
  await connectDevices(config);
  expect(api.connectLocalObs).toHaveBeenCalledOnce();
  expect(api.connectObs).not.toHaveBeenCalled();
  expect(config.onObsPassword).toHaveBeenCalledWith('from-obs');
  expect(useIntegrationStore.getState().profile?.obs.webSocketUrl).toBe('ws://127.0.0.1:4567');
});

it('本机 OBS 33.0.3 已连上后，刷新设置失败仍检查画面，并单独说明原因', async () => {
  const config = options(); config.draft.obs.connectionMethod = 'automatic';
  const detection = nothingDetected(); detection.applications.obs.running = true;
  api.detectLocalIntegrations.mockResolvedValue(detection);
  const snapshot = { status: 'connected' as const, obsVersion: '33.0.3', webSocketVersion: '5', error: null, connection: 7 };
  api.connectLocalObs.mockResolvedValue({ version: 1, address: 'ws://127.0.0.1:4455', password: '', snapshot });
  api.loadIntegrationProfile.mockRejectedValueOnce(new Error('磁盘读取失败'));
  await connectDevices(config);
  expect(useIntegrationStore.getState().obs).toEqual(snapshot);
  expect(useConnectionCheckStore.getState().checks.obs?.state).toBe('ready');
  expect(api.readObsInventory).toHaveBeenCalled();
  expect(api.getObsLiveFrame).toHaveBeenCalled();
  expect(config.onIssues).toHaveBeenCalledWith([expect.stringContaining('OBS 已连接，但刷新连接设置失败')]);
});

it('全部步骤通过时依次完成 OBS、真实预览、音频、MIDI 接口与控台，并完成所有进度项', async () => {
  const config = options();
  await connectDevices(config);
  expect(api.connectObs).toHaveBeenCalledOnce(); expect(api.getObsLiveFrame).toHaveBeenCalledOnce(); expect(api.checkNetwork).not.toHaveBeenCalled();
  expect(api.closeObsLivePreview).toHaveBeenCalledOnce();
  const state = useConnectionCheckStore.getState();
  for (const id of ['midi', 'profile', 'obs', 'preview', 'audio', 'port:custom-input', 'ma2']) expect(state.checks[id]?.state).toBe('ready');
  expect(state.pending).toEqual([]); expect(state.completed).toBe(state.total); expect(state.running).toBe(false);
  expect(config.openMidiPorts).toHaveBeenCalledWith(['custom-input'], 'input');
  expect(api.loopMidi).toHaveBeenCalledWith('start');
});
it('OBS 连接失败时预览不误报就绪，控台与 MIDI 接口继续检查', async () => {
  api.connectObs.mockRejectedValueOnce(new Error('OBS 无法连接'));
  const config = options(); await connectDevices(config);
  expect(api.getObsLiveFrame).not.toHaveBeenCalled(); expect(api.checkNetwork).not.toHaveBeenCalled();
  expect(config.openMidiPorts).toHaveBeenCalledWith(['custom-input'], 'input');
  expect(useConnectionCheckStore.getState().checks.preview).toMatchObject({ state: 'blocked', detail: '没有执行，因为“OBS 控制”没通过' });
  expect(useConnectionCheckStore.getState().checks['port:custom-input']?.state).toBe('ready');
});

it.each(['control', 'inventory', 'preview'] as const)('OBS %s 失败后，原生 MIDI MTC 仍真正检查并通过', async failure => {
  const config = options();
  config.draft.internalPlayer = { audioEngine: 'native', audioOutputDeviceId: 'default', mtcOutputPortProfileId: 'lights' };
  config.draft.midiPortProfiles.push({ id: 'lights', direction: 'output', portName: 'USB MIDI' });
  api.getNativePlaybackDevices.mockResolvedValue({ protocol: 4, audio: [{ id: 'default', name: '声音', isDefault: true }], midiOutputs: [{ id: 0, name: 'USB MIDI' }], midiInputs: [] });
  useIntegrationStore.getState().setNativeDevices(await api.getNativePlaybackDevices(), null);
  const error = new Error('OBS 测试故障');
  if (failure === 'control') api.connectObs.mockRejectedValue(error);
  if (failure === 'inventory') api.readObsInventory.mockRejectedValue(error);
  if (failure === 'preview') api.getObsLiveFrame.mockRejectedValue(error);
  await connectDevices(config);
  expect(api.checkNativeMidiOutput).toHaveBeenCalledExactlyOnceWith({ version: 1, portName: 'USB MIDI' });
  const state = useConnectionCheckStore.getState();
  for (const id of ['audio', 'port:lights', 'ma2']) expect(state.checks[id]?.state).toBe('ready');
  expect(Object.values(state.checks).some(check => check.state === 'error' && check.detail.includes('OBS 测试故障'))).toBe(true);
  expect(state.pending).toEqual([]);
});

it('无画面工程在未安装 OBS 的电脑自动连接，跳过 OBS 并继续音乐和灯光', async () => {
  const config = options(); config.draft.obs.connectionMethod = 'automatic';
  await connectDevices(config);
  expect(api.connectLocalObs).not.toHaveBeenCalled();
  expect(api.startExternalApplication).not.toHaveBeenCalledWith('obs');
  expect(api.readObsInventory).not.toHaveBeenCalled();
  const checks = useConnectionCheckStore.getState().checks;
  for (const id of ['obs', 'obs-inventory', 'preview']) expect(checks[id]?.state).toBe('skipped');
  for (const id of ['audio', 'port:custom-input', 'ma2']) expect(checks[id]?.state).toBe('ready');
});
it('一键登录不会核对 Show 或把读写通信标为就绪', async () => {
  await connectDevices(options());
  expect(api.getMa2CurrentShow).not.toHaveBeenCalled();
  expect(useConnectionCheckStore.getState().checks.bridge?.state).toBe('skipped');
});
it.each(['discovery', 'loop', 'midi'] as const)('顶部一键连接：%s 故障时仍单独连接本机 OBS 并实际读取场景', async step => {
  const config = options();
  config.draft.obs.connectionMethod = 'automatic';
  const detection = nothingDetected();
  detection.applications.obs.running = true;
  api.detectLocalIntegrations.mockResolvedValue(detection);
  const failure = new Error('本机 MIDI 检查失败');
  if (step === 'discovery') api.detectLocalIntegrations.mockRejectedValueOnce(failure);
  if (step === 'loop') api.loopMidi.mockRejectedValueOnce(failure);
  if (step === 'midi') config.readMidiPorts = vi.fn().mockRejectedValueOnce(failure);
  const snapshot = { status: 'connected' as const, obsVersion: '33.0.3', webSocketVersion: '5.7.6', error: null, connection: 1 };
  api.connectLocalObs.mockResolvedValue({ version: 1, address: 'ws://127.0.0.1:4455', password: '', snapshot });
  api.loadIntegrationProfile.mockResolvedValue(config.draft);
  await connectDevices(config);
  expect(api.connectLocalObs).toHaveBeenCalledOnce();
  expect(api.readObsInventory).toHaveBeenCalledOnce();
  expect(api.saveIntegrationProfile).not.toHaveBeenCalled();
  const checks = useConnectionCheckStore.getState().checks;
  expect(checks[step]?.state).toBe('error');
  expect(checks.obs?.state).toBe('ready');
  expect(checks.preview?.state).toBe('ready');
});
it('手动连接时程序识别未通过即停止，不再保存配置或连接设备', async () => {
  api.detectLocalIntegrations.mockRejectedValueOnce(new Error('系统命令组件暂不可用'));
  await connectDevices(options());
  expect(useConnectionCheckStore.getState().checks.discovery?.state).toBe('error');
  expect(useConnectionCheckStore.getState().checks.obs?.detail).toBe('没有执行，因为“程序识别”没通过');
  expect(api.saveIntegrationProfile).not.toHaveBeenCalled(); expect(api.connectObs).not.toHaveBeenCalled();
});
it('首次检查挂起时连续点击不重复启动连接', async () => {
  let release = (): void => { throw new Error('尚未开始检测'); };
  api.detectLocalIntegrations.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(nothingDetected()); }));
  const config = options(); const first = connectDevices(config);
  await connectDevices(config); expect(api.detectLocalIntegrations).toHaveBeenCalledOnce();
  release(); await first; expect(api.connectObs).toHaveBeenCalledOnce();
});
it.each([false, true])('P1 模式在 OBS 故障=%s 时仍启动播放器并建立时间码监听', async obsFailed => {
  const config = options(); config.project = createEmptyLinkProject('P1 跟随');
  if (obsFailed) api.connectObs.mockRejectedValue(new Error('OBS 无法连接'));
  config.readMidiPorts = vi.fn(() => Promise.resolve((['input', 'output'] as const).flatMap(direction => [
    { id: `p1-${direction}`, name: 'HirenderP1', manufacturer: '', direction, state: 'connected' as const, connection: 'closed' as const },
    ...direction === 'input' ? [{ id: 'keyboard', name: '遥控键盘', manufacturer: '', direction, state: 'connected' as const, connection: 'closed' as const }] : []])));
  await connectDevices(config);
  const errors = Object.values(useConnectionCheckStore.getState().checks).filter(check => check.state === 'error');
  expect(errors).toHaveLength(obsFailed ? 1 : 0);
  expect(api.startExternalApplication).toHaveBeenCalledWith('p1'); expect(config.listenToP1).toHaveBeenCalledOnce();
  expect(useConnectionCheckStore.getState().checks.p1?.detail).toContain('等待 P1 开始播放');
});
it('P1 的时间码输入口只检查不在界面打开：由后台跟随 P1 接收（0.5.9 P4）', async () => {
  const config = options(); config.project = createEmptyLinkProject('P1 跟随');
  config.draft.midiPortProfiles = config.draft.midiPortProfiles.map(port => port.id === config.draft.p1.mtcInputPortProfileId ? { ...port, portName: 'HirenderP1' } : port);
  config.readMidiPorts = vi.fn(() => Promise.resolve([{ id: 'p1', name: 'HirenderP1', manufacturer: '', direction: 'input' as const, state: 'connected' as const, connection: 'closed' as const },
    { id: 'keyboard', name: '遥控键盘', manufacturer: '', direction: 'input' as const, state: 'connected' as const, connection: 'closed' as const }]));
  await connectDevices(config);
  expect(useConnectionCheckStore.getState().checks[`port:${config.draft.p1.mtcInputPortProfileId}`]).toMatchObject({ state: 'ready', detail: '接口可用；跟随 P1 时由联动台在后台接收时间码' });
  expect(config.openMidiPorts).not.toHaveBeenCalledWith([config.draft.p1.mtcInputPortProfileId], 'input');
});
it('配置保存失败即停止：不连接旧目标，后续步骤均未执行', async () => {
  api.saveIntegrationProfile.mockRejectedValueOnce(new Error('配置无法保存'));
  await connectDevices(options());
  expect(api.connectObs).not.toHaveBeenCalled(); expect(api.checkNetwork).not.toHaveBeenCalled();
  expect(useConnectionCheckStore.getState().checks.profile?.state).toBe('error');
  expect(useConnectionCheckStore.getState().checks.audio).toMatchObject({ state: 'blocked', detail: '没有执行，因为“连接配置”没通过' });
});

it('配置失败保留诊断原文并脱敏密码，不只记录通用提示', async () => {
  const config = options(); config.password = 'private-obs-password';
  api.saveIntegrationProfile.mockRejectedValueOnce(new Error('DataCloneError private-obs-password field invalid'));
  await connectDevices(config);
  const entry = api.recordLog.mock.calls.map(([value]) => value).find(value => value.details?.step === 'profile');
  expect(entry?.details?.technicalError).toBe('DataCloneError [REDACTED] field invalid');
  expect(JSON.stringify(entry)).not.toContain(config.password);
  expect(useConnectionCheckStore.getState().checks.profile?.detail).toContain('DataCloneError');
});

it('MA 3D 已从另一安装目录运行时复核并复用，保留启动配置且不重复拉起', async () => {
  const config = options();
  config.draft.ma3d = maProgram('D:/MA/MA3D.exe');
  const detected = nothingDetected();
  detected.applications.ma3d = { id: 'ma3d', executablePath: 'C:/MA/MA3D.exe', workingDirectory: 'C:/MA', processName: 'MA3D.exe', windowTitle: 'MA 3D', version: '3.7.0.5', running: true };
  api.detectLocalIntegrations.mockResolvedValue(detected);
  api.refreshExternalApplication.mockResolvedValue({ ...snapshot('ma3d'), pid: 40524, executablePath: 'C:/MA/MA3D.exe', windowTitle: 'MA 3D', startTime: '2026-11-16T10:00:00Z' });
  await connectDevices(config);
  expect(api.refreshExternalApplication).toHaveBeenCalledWith('ma3d');
  expect(api.startExternalApplication).not.toHaveBeenCalledWith('ma3d');
  expect(useIntegrationStore.getState().processes.ma3d.pid).toBe(40524);
  expect(useIntegrationStore.getState().profile?.ma3d?.executablePath).toBe('D:/MA/MA3D.exe');
  expect(useConnectionCheckStore.getState().checks.ma3d?.state).toBe('ready');
});

it('旧设备设置里的灯箱接收器不参与联动检查，音频和控台仍照常检查', async () => {
  const config = options();
  config.draft.pixelDestination = { address: '127.0.0.1', universe: 42, universes: 2, cid: crypto.randomUUID() };
  api.checkPixelOutput.mockRejectedValueOnce(new Error('找不到发送网卡'));
  await connectDevices(config);
  const checks = useConnectionCheckStore.getState().checks;
  expect(api.checkPixelOutput).not.toHaveBeenCalled();
  expect(checks.pixel).toBeUndefined();
  expect(config.draft.pixelDestination?.universe).toBe(42);
  expect(checks.audio?.state).toBe('ready');
  expect(api.detectLocalIntegrations).toHaveBeenCalled();
});
