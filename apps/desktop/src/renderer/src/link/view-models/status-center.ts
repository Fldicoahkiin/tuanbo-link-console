import type { DeskObservation } from '../stores/desk-status-store';
import { deskPatchIssue, type PreflightCheck, groupDestination, projectPixelDemand, lightsStillRunningText, lightsUnconfirmedText, mtcOutputSettings, type ConsoleFollow, type LightingOffCheck, type LinkObsSnapshot } from '@tb/core/link';
import type { IntegrationProfile, LinkProject, Ma2NetworkStatus, ObsPictureFollow, ObsPictureItem, P1FollowPicture, P1FollowState } from '@tb/schema';
import type { ConnectionCheck } from '../stores/connection-check-store';
import type { Ma2ConnectionMethod } from '../stores/ma2-mode-store';
import { midiConnectionTargets, usesNativeMidiOutput } from './connection-targets';
import { lightingConnectionDestination, ma2EditingConnectionStatus, ma2NetworkWaitStatus, midiConnectionStatus, obsConnectionStatus, type ConnectionStatus } from './connection-status';

/** Where the settings for a status live. */
export type StatusDestination = { category: 'ma2' | 'pixel' | 'obs' | 'audio' | 'virtual' | 'source' | 'maintenance'; focus?: 'audio-output' | 'lighting-mtc' | 'obs-connection' | 'ma2-connection' };
export type StatusRow = ConnectionStatus & { id: string; name: string; destination: StatusDestination };
export type StatusOverview = { name: '音频' | '视频' | 'MIDI 触发' | '编辑灯光'; status: ConnectionStatus | undefined; destination: StatusDestination };

type Process = { status: string; error?: string | null | undefined };
type Port = { id: string; name: string; direction: 'input' | 'output'; state: string; connection?: string };
export type StatusCenterInput = {
  project: LinkProject | null;
  profile: IntegrationProfile | null;
  method: Ma2ConnectionMethod;
  local: { status: 'disconnected' | 'connecting' | 'ready' | 'error'; error: string | null };
  obs: LinkObsSnapshot;
  processes: { p1: Process; ma2: Process; ma3d: Process };
  midiPorts: readonly Port[];
  midiPortsObserved?: boolean;
  previewMtc?: { portName: string; error: string | null } | null;
  nativeDevices: { midiOutputs: readonly { name: string }[] } | null;
  nativeDeviceError: string | null;
  checks: Readonly<Record<string, ConnectionCheck>>;
  network: Ma2NetworkStatus | null;
  networkError: string | null;
  /** `pictureItems`: the playing song's picture, part by part, as the picture host lists them (R5). `pictureFollow`:
   * whether OBS shows what the timeline wants, as read back (R8). */
  player: { status: string; mtcSending: boolean; mtcConnectionFailed: boolean; pictureItems?: readonly ObsPictureItem[]; pictureFollow?: ObsPictureFollow | null };
  /** Whether the console runs with the playing song, as last read back. */
  follow: ConsoleFollow;
  /** The lights-off read-back (M8): absent or empty, nothing is shown. */
  lightingOff?: LightingOffCheck;
  /** The picture of the song a P1 follow holds (0.5.9): shown as the playing song's picture when the player has none. */
  p1Picture?: P1FollowPicture | null;
  p1Signal?: { portName: string | null; closedReason: string | null; receiving: boolean };
};
export type StatusCenter = { rows: StatusRow[]; overview: StatusOverview[]; midiTrigger: ConnectionStatus; midiTargets: ReturnType<typeof midiConnectionTargets> };
/** The details panel lists the rows by device, in the order of the top bar (音频, 视频, 灯光). */
export type StatusGroup = { id: 'audio' | 'obs' | 'ma2' | 'other'; name: string; rows: StatusRow[] };

const row = (id: string, name: string, destination: StatusDestination, status: ConnectionStatus): StatusRow => ({ id, name, destination, ...status });
const checkLabel = { checking: '连接中', ready: '已就绪', error: '待处理', skipped: '未启用' };
export function originalVideoNotice(obs: LinkObsSnapshot): string | null {
  if (obsConnectionStatus(obs).state !== 'ready') return null;
  if (obs.videoPositioning === 'collection') return '当前场景集合里的视频可以升级原片定位。请在节目停止后点“检查并修复组件”，联动台会保留原集合并打开升级后的副本。';
  return null;
}
/** A one-click connection result stands for the row until the live state says otherwise. */
function checked(row: StatusRow, check: ConnectionCheck | undefined): StatusRow {
  if (check?.state === 'waiting' || check?.state === 'blocked') return { ...row, state: 'idle', value: check.state === 'waiting' ? '等待中' : '未执行', detail: check.detail };
  return check ? { ...row, state: check.state, value: checkLabel[check.state], detail: check.detail } : row;
}

export function deskOutputStatus(project: LinkProject | null, last: DeskObservation | null): ConnectionStatus | null {
  if (last?.phase === 'unknown') return { state: 'error', value: '待确认', detail: '无法确认输出是否已停止。' + last.output.error };
  if (last?.phase === 'stopping') return { state: 'checking', value: '停止中', detail: '正在发送黑场并关闭接口。' };
  if (!project?.desk && !last?.output.active) return null;
  if (last?.output.error) return { state: 'error', value: '请检查', detail: last.output.error };
  if (last?.output.active) {
    if (last.output.blackout) return { state: 'warning', value: '黑场', detail: '黑场已开启，输出接口仍在运行。请现场确认灯具响应。' };
    return last.output.sent > 0
      ? { state: 'ready', value: '本机已发', detail: '本机已发送 ' + last.output.sent + ' 帧，灯具响应需现场确认。离开软件控台将停止直出。' }
      : { state: 'checking', value: '待发送', detail: '接口已打开，等待本机发送第一帧。' };
  }
  if (!project?.desk) return null;
  if (project.playbackSource !== 'internal') return { state: 'skipped', value: '仅预演', detail: '跟随 P1 时不启用软件控台直出，原有时间码照常工作。' };
  if (last?.phase === 'opening' || last?.phase === 'checking') return { state: 'checking', value: last.phase === 'opening' ? '开启中' : '自检中', detail: '正在检查配接和本机接口。' };
  const issue = deskPatchIssue(project.desk);
  if (issue) return { state: 'idle', value: '离线', detail: '当前仅预演。如需直出，' + issue + '。' };
  if (last?.phase === 'checked') return { state: 'ready', value: '已自检', detail: '本次配灯与本机接口自检通过，未开启实灯。请现场确认接线和灯具响应。' };
  return { state: 'idle', value: '离线', detail: '未开启实灯。如需直出，请到软件控台的「输出」做自检，确认后手动开启。' };
}

export function deskPreflight(status: ConnectionStatus | null): PreflightCheck | null {
  if (!status) return null;
  return { id: 'lighting-desk', label: '软件控台', detail: status.detail,
    status: status.state === 'ready' || status.state === 'skipped' ? 'passed' : 'warning' };
}

export function pixelOutputStatus(destination: IntegrationProfile['pixelDestination'], check?: ConnectionCheck, project?: LinkProject | null): StatusRow {
  const demand = projectPixelDemand(project ?? null, destination?.channels?.length);
  if (destination && project?.pixelStage && demand?.usesStage) {
    try { for (const group of project.pixelStage.groups) groupDestination(group, destination); }
    catch (reason) { return { id: 'pixel', name: '灯箱输出', destination: { category: 'pixel' }, state: 'error', value: '请检查舞台接线', detail: String(reason instanceof Error ? reason.message : reason) }; }
  }
  if (destination && demand && demand.universes > destination.universes) return {
    id: 'pixel', name: '灯箱输出', destination: { category: 'pixel' }, state: 'error', value: '输出域不足',
    detail: `「${demand.title}」需要 ${demand.universes} 个域，接收器只分配了 ${destination.universes} 个。`
  };
  const status = checked(row('pixel', '灯箱输出', { category: 'pixel' }, { state: destination ? 'idle' : 'skipped',
    value: destination ? '待检查' : '已关闭', detail: destination ? `接收器 ${destination.address}，可用域 ${destination.artNetAddress ?? destination.universe}–${(destination.artNetAddress ?? destination.universe) + destination.universes - 1}` : '在设备设置中启用灯箱单播输出' }), destination ? check : undefined);
  return status.state === 'ready' ? { ...status, value: destination?.viaRelay ? '灯箱电脑已回应' : '本机路由可用' } : status;
}

/** The lighting status while the song's timecode goes out: whether the console follows it, when that can be read. */
export function consoleFollowStatus(follow: ConsoleFollow): ConnectionStatus {
  switch (follow.state) {
    case 'following': return { state: 'ready', value: '控台在跟', detail: `时间码已发出。最近一次控台读回：${follow.detail}` };
    case 'not-following': return { state: 'error', value: '灯光未按节目触发', detail: `音乐照常播放。控台显示：${follow.detail}。请查看控台的时间码槽。时间码没走时检查 MIDI 线，时间码在走时检查这首歌的灯光时间线。` };
    case 'checking': return { state: 'ready', value: '时间码已发出', detail: `正在核对控台在不在跟：${follow.detail}` };
    case 'past-end': return { state: 'ready', value: '已过灯光结尾', detail: follow.detail };
    case 'unknown': return { state: 'warning', value: '灯光无法确认', detail: `时间码已发出，控台有没有跟着跑无法确认：${follow.detail}` };
  }
}

function midiTriggerStatus(input: StatusCenterInput, port: StatusRow | undefined): ConnectionStatus {
  if (input.player.status === 'playing' && input.player.mtcConnectionFailed) return { state: 'error', value: '没发出', detail: '音乐照常播放，但灯光时间码没有发出去' };
  const { portName } = mtcOutputSettings(input.profile);
  if (portName && input.midiPortsObserved) {
    const matches = input.midiPorts.filter(entry => entry.direction === 'output' && entry.name === portName && entry.state === 'connected');
    if (matches.length !== 1) return { state: 'error', value: '未连接', detail: matches.length ? `有多个接口叫「${portName}」，请检查 MIDI 设置` : `找不到 MIDI 接口「${portName}」，请检查连接` };
  }
  if (input.player.status === 'playing' && input.player.mtcSending) return consoleFollowStatus(input.follow);
  if (!portName && port?.state === 'error') return port;
  if (!portName) return { state: 'error', value: '未连接', detail: '还没选择 MIDI 时间码输出。请到「设置 → 音频与 MIDI」选择接口' };
  if (input.previewMtc?.portName === portName) return input.previewMtc.error
    ? { state: 'error', value: '没发出', detail: input.previewMtc.error }
    : { state: 'ready', value: '时间码已发出', detail: `正在通过「${portName}」发送工作台试听时间码` };
  return port ?? { state: 'idle', value: '待检查', detail: '请到「设置 → 音频与 MIDI」检查时间码输出' };
}

/**
 * Every device and output status the windows show, in one place (root cause 5–7 of the 2026-10-29
 * review): the top bar, its details and the settings read these rows, so one state has one word and
 * one colour everywhere.
 */
export function statusCenter(input: StatusCenterInput): StatusCenter {
  const { project, profile, method, local, obs, processes, checks, network, networkError } = input;
  const internal = project?.playbackSource === 'internal';
  // Logging in again on its own during the show, or a plugin waiting for the stop (M5): the live state, not the last check.
  const obsStatus = obsConnectionStatus(obs);
  const midiEditor = method === 'network' && Boolean(network?.settings?.midi);
  const ma2Wait = method === 'network' ? ma2NetworkWaitStatus(network) : null;
  const rows: StatusRow[] = [
    checked(row('ma2-app', 'MA2 onPC 程序', { category: 'ma2' }, { value: processes.ma2.status === 'running' ? '运行中' : '未运行', state: processes.ma2.status === 'running' ? 'ready' : 'idle', detail: processes.ma2.error ?? '一键连接会启动选好的本机 onPC；网络通信另外检查' }), checks['ma2-app']),
    checked(row('ma3d', 'MA 3D 预演', { category: 'ma2' }, { value: processes.ma3d.status === 'running' ? '运行中' : '未运行', state: processes.ma3d.status === 'running' ? 'ready' : 'idle', detail: processes.ma3d.error ?? '一键连接会启动选好的 MA 3D；请在 MA 3D 里加入对应控台的 Session' }), checks.ma3d),
    row('obs', 'OBS 控制', { category: 'obs' }, obsStatus),
    checked(row('preview', 'OBS 预览', { category: 'obs' }, { value: obsStatus.state === 'ready' ? '未检查' : '待 OBS 连接', state: 'idle', detail: '一键连接会检查内置组件，并接收 OBS 预览画面' }), obsStatus.state === 'ready' ? checks.preview : undefined),
    checked(row('audio', '音频输出', { category: 'audio' }, { value: '检测中', state: 'idle', detail: '检查选好的声音输出设备' }), checks.audio),
    checked(row('midi', '系统 MIDI', { category: 'audio' }, { value: '检测中', state: 'idle', detail: '检查系统 MIDI 服务与驱动' }), checks.midi),
    checked(row('loop', '虚拟 MIDI', { category: 'virtual' }, { value: '未检查', state: 'idle', detail: '软件之间传 MIDI 用；实体 MIDI 接口不受影响' }), checks.loop),
    checked(row('p1', 'P1 播放器', { category: 'source' }, { value: internal || !project ? '未启用' : processes.p1.status === 'running' ? '运行中' : '未运行', state: internal || !project ? 'skipped' : processes.p1.status === 'running' ? 'ready' : 'idle', detail: internal ? '当前由联动台播放，不需要启动 P1' : processes.p1.error ?? '跟随 P1 时会启动 P1，并接收它发来的时间码' }), internal || !project ? undefined : checks.p1),
    ma2Wait ? row('ma2', 'MA2 网络', { category: 'ma2' }, ma2Wait) : checked(row('ma2', midiEditor ? 'MA2 双向 MIDI' : 'MA2 网络', { category: 'ma2' }, { value: method !== 'network' ? '未启用' : network?.state === 'connected' ? '已连接' : checks.ma2?.state === 'checking' ? '连接中' : '未连接', state: method !== 'network' ? 'skipped' : network?.state === 'connected' ? 'ready' : checks.ma2?.state === 'checking' ? 'checking' : networkError || network?.error || checks.ma2?.state === 'error' ? 'error' : 'idle', detail: method !== 'network' ? '当前使用 ' + (method === 'local' ? '本机 onPC' : 'MIDI') : networkError ?? network?.error ?? checks.ma2?.detail ?? (midiEditor ? '一键连接会使用已保存的 MIDI 编辑接口' : '一键连接会连接已保存的控台；没保存过时，会自动找局域网里唯一的一台控台') }), method === 'network' && checks.ma2?.state !== 'ready' ? checks.ma2 : undefined),
    checked(row('bridge', 'MA2 工程通信', { category: 'ma2' }, { value: method === 'midi' ? '未启用' : method === 'local' && local.status === 'ready' ? '已响应' : method === 'network' && network?.state !== 'connected' ? (midiEditor ? '待 MIDI 连接' : '待网络连接') : '未检查', state: method === 'midi' ? 'skipped' : method === 'local' && local.status === 'ready' ? 'ready' : 'idle', detail: method === 'midi' ? '仅 MIDI 时不读写控台工程' : midiEditor ? '连接后可单独检查 MIDI 读写通信' : local.error ?? '另外检查能否读写控台，网络登录成功不代表这一项已就绪' }), method === 'midi' || method === 'network' && network?.state !== 'connected' ? undefined : checks.bridge)
  ];
  // M8: an Off read back still running is yellow; one that could not be confirmed is one plain sentence, as before M8.
  const offRunning: ConnectionStatus | null = input.lightingOff?.running.length
    ? { state: 'warning', value: '还在运行', detail: lightsStillRunningText(input.lightingOff.running) } : null;
  const offUnconfirmed = input.lightingOff?.unconfirmed;
  if (offRunning) rows.push(row('lighting-off', '关灯读回', { category: 'ma2' }, offRunning));
  else if (offUnconfirmed?.length) rows.push(row('lighting-off', '关灯读回', { category: 'ma2' }, { state: 'idle', value: '无法确认', detail: lightsUnconfirmedText(offUnconfirmed) }));
  for (const [id, name] of [['discovery', '程序识别'], ['profile', '连接配置'], ['obs-inventory', 'OBS 场景清单']] as const) {
    if (checks[id]?.state === 'error') rows.unshift(checked(row(id, name, { category: id === 'obs-inventory' ? 'obs' : 'maintenance' }, { value: '待处理', state: 'error', detail: '' }), checks[id]));
  }
  const midiTargets = midiConnectionTargets(profile, project);
  for (const target of midiTargets) {
    const mapped = profile?.midiPortProfiles.find(port => port.id === target.id && port.direction === target.direction);
    const matching = input.midiPorts.filter(port => port.name === mapped?.portName && port.direction === target.direction && port.state === 'connected');
    const native = usesNativeMidiOutput(project, target.direction);
    const available = native ? input.nativeDevices?.midiOutputs.filter(port => port.name === mapped?.portName).length === 1 : matching.length === 1;
    const open = !native && available && matching[0]?.connection === 'open';
    const id = 'port:' + target.id;
    rows.push(row(id, target.name, { category: 'audio' }, midiConnectionStatus({ required: target.required, portName: mapped?.portName, available, open, native, check: checks[id], timecodeOutput: target.id === profile?.internalPlayer?.mtcOutputPortProfileId,
      inventoryPending: native && input.nativeDevices === null && input.nativeDeviceError === null, systemError: checks.midi?.state === 'error' ? checks.midi.detail : undefined })));
  }
  const picture = pictureStatus(input.player) ?? p1PictureStatus(input.p1Picture);
  const notice = originalVideoNotice(obs);
  const videoUpgrade: ConnectionStatus | undefined = notice && project?.mediaAssets.some(asset => asset.kind === 'video')
    ? { state: 'warning', value: '定位可升级', detail: notice } : undefined;
  if (videoUpgrade) rows.push(row('video-positioning', '原片定位', { category: 'obs', focus: 'obs-connection' }, videoUpgrade));
  if (picture) rows.push(row('picture', '这首歌的画面', { category: 'obs' }, picture));
  const find = (id: string): StatusRow | undefined => rows.find(entry => entry.id === id);
  const playing = input.player.status === 'playing';
  const lightingPort = find(`port:${profile?.internalPlayer?.mtcOutputPortProfileId ?? 'internal-mtc-output'}`);
  const midiTrigger = midiTriggerStatus(input, lightingPort);
  let trigger = midiTrigger;
  if (project && !internal && !playing && !input.previewMtc) {
    const id = profile?.p1.mtcInputPortProfileId ?? 'p1-mtc';
    const inputName = profile?.midiPortProfiles.find(port => port.id === id && port.direction === 'input')?.portName;
    const signal = input.p1Signal?.portName === inputName ? input.p1Signal : null;
    const inputRow = find(`port:${id}`);
    if (signal?.closedReason) trigger = { state: 'error', value: '输入已断开', detail: signal.closedReason };
    else if (signal?.receiving) trigger = { state: 'ready', value: '已收到 P1', detail: `「${inputName}」已收到 P1 的时间码。控台是否触发灯光，请看控台上的 Cue。` };
    else if (inputRow?.state === 'error') trigger = inputRow;
    else if (!inputName) trigger = { state: 'error', value: '未连接', detail: '点“一键连接”选择来自 P1 的 MIDI 输入。' };
    else trigger = { state: 'idle', value: '等 P1 发码', detail: `等「${inputName}」收到时间码。如果 P1 已在播放，请检查 P1 的 MIDI 输出和“发送 MTC”。` };
  }
  const lighting = !playing && offRunning && trigger.state !== 'error' ? offRunning : trigger;
  const audio = internal && playing ? { state: 'ready' as const, value: '播放中', detail: '联动台正在播放音乐' } : internal || !project ? find('audio') : find('p1');
  const overview: StatusOverview[] = [
    { name: '音频', status: audio, destination: internal || !project ? { category: 'audio', focus: 'audio-output' } : { category: 'source' } },
    // A connected OBS whose song picture has parts in red shows those; a lost connection is the OBS row's own.
    { name: '视频', status: picture && find('obs')?.state === 'ready' ? picture : videoUpgrade ?? find('obs'), destination: { category: 'obs', focus: 'obs-connection' } },
    { name: 'MIDI 触发', status: lighting, destination: lightingConnectionDestination },
    { name: '编辑灯光', status: ma2EditingConnectionStatus({ method, network, midiEditor, networkError, local, bridge: checks.bridge }), destination: { category: 'ma2', focus: 'ma2-connection' } }
  ];
  return { rows, overview, midiTrigger, midiTargets };
}

/** The playing song's picture, from its parts (R5): each failed, unknown or used-up part is red on its own, one being
 * repaired or out of step with the music is yellow; one failing part never fails the rest. None while nothing plays. */
/** Whether the picture follows, as read back (R8), with the same rules as 控台在不在跟: following only on a reading
 * that agreed; one that could not be read is 无法确认 with the reason, never fine; taken over by hand is waiting. */
export function pictureFollowStatus(follow: ObsPictureFollow): ConnectionStatus {
  switch (follow.state) {
    case 'following': return { state: 'ready', value: '画面在跟', detail: follow.detail };
    case 'not-following': return { state: 'error', value: '画面没在跟', detail: `OBS 的画面和时间线对不上：${follow.detail}。音乐照常播放；请看 OBS 现在播的场景和素材` };
    case 'checking': return { state: 'ready', value: '正在核对画面', detail: follow.detail };
    case 'unknown': return { state: 'idle', value: '无法确认', detail: `无法确认画面在不在跟：${follow.detail}` };
    case 'taken-over': return { state: 'warning', value: '画面被手动接管', detail: follow.detail };
  }
}

export function pictureStatus(player: StatusCenterInput['player']): ConnectionStatus | undefined {
  if (!['playing', 'paused', 'preparing'].includes(player.status)) return undefined;
  const parts = (player.pictureItems ?? []).filter(item => item.scope !== 'channel' && item.state !== 'waiting');
  const follow = player.pictureFollow ? pictureFollowStatus(player.pictureFollow) : undefined;
  const red = parts.filter(item => item.state === 'failed' || item.state === 'uncertain' || item.state === 'limit');
  const detail = parts.map(item => item.detail).join('；');
  // Red parts first, then not following, taken over, the yellow parts, cannot confirm, following.
  if (red.length) return { state: 'error', value: `${red.length} 项出错`, detail: follow?.state === 'error' ? `${detail}；${follow.detail}` : detail };
  if (follow?.state === 'error') return follow;
  if (follow?.state === 'warning') return parts.length ? { ...follow, detail: `${follow.detail}；${detail}` } : follow;
  if (parts.length) return { state: 'warning', value: parts.some(item => item.state === 'repairing') ? '补了一次' : '没对齐', detail };
  return follow;
}

/** The picture of the song a P1 follow holds (0.5.9), with the program's rules (`pictureStatus`): the same parts and
 * read-back; one that was not prepared (another program had OBS's picture, or it failed) is red with why, as is the
 * song's last picture fault. None for a song without picture work, and once it stopped. */
export function p1PictureStatus(picture: P1FollowPicture | null | undefined): ConnectionStatus | undefined {
  if (!picture || picture.state === 'stopped') return undefined;
  if (picture.state === 'failed') return { state: 'error', value: '画面没联动', detail: picture.reason ?? '这首歌的画面没有准备好，音乐、动作 MIDI 和灯光照常' };
  const status = pictureStatus({ status: picture.state === 'running' ? 'playing' : picture.state === 'paused' ? 'paused' : 'preparing', mtcSending: false,
    mtcConnectionFailed: false, pictureItems: picture.items, pictureFollow: picture.follow });
  if (picture.fault && status?.state !== 'error') return { state: 'error', value: '画面出错', detail: picture.fault };
  if (status) return status;
  return picture.state === 'preparing' || picture.state === 'ready'
    ? { state: 'checking', value: '画面准备中', detail: '这首歌的画面在准备，好了就按 P1 那时放到的位置接上；音乐、动作 MIDI 和灯光不等它' } : undefined;
}

/**
 * The main process's P1 follow (0.5.9 P4), as the home page's P1 panel shows it: waiting and a frozen timecode are yellow
 * with their reason; red only for what failed (the input, the song that could not start, the song's action MIDI or picture).
 */
export function p1FollowStatus(follow: P1FollowState | null): ConnectionStatus {
  if (!follow || follow.phase === 'closed') return { state: 'idle', value: 'P1 跟随', detail: '还没接收 P1 的时间码。点「启动并待命」或一键连接后开始接收' };
  if (follow.ownerId === null) return { state: 'warning', value: '还在跟随', detail: `联动台重新打开之前开始的跟随还在继续（工程「${follow.projectName ?? ''}」）` };
  if (follow.input?.state === 'closed') return { state: 'error', value: '收不到时间码', detail: follow.input.reason ?? 'P1 的时间码接口停了，请检查 MIDI 线和接口，再点「启动并待命」' };
  const base = followPhaseStatus(follow);
  const midi = follow.outputs.actionMidi;
  const midiProblem = midi?.state === 'failed' ? midi.reason ?? '动作 MIDI 没准备好' : midi?.fault ?? null;
  if (midiProblem && base.state !== 'error') return { state: 'error', value: '动作 MIDI 出错', detail: `${midiProblem}；${base.detail}` };
  // The picture's red, as the program's (its yellow parts and read-back are in the row 「这首歌的画面」).
  const picture = p1PictureStatus(follow.outputs.picture);
  return picture?.state === 'error' && base.state !== 'error' ? { state: 'error', value: picture.value, detail: `${picture.detail}；${base.detail}` } : base;
}

function followPhaseStatus(follow: P1FollowState): ConnectionStatus {
  const reason = follow.reason;
  switch (follow.phase) {
    case 'closed': case 'standby': return { state: 'idle', value: '正在接收', detail: reason ?? '正在接收 P1 的时间码，还没跟随哪首歌' };
    case 'waiting': return follow.itemId === null
      ? { state: 'warning', value: '等 P1 点歌', detail: reason ?? '在 P1 里点歌，联动台就跟着这首歌' }
      : { state: 'warning', value: '等 P1 播放', detail: reason ?? '等 P1 从头播放这首歌' };
    case 'preparing': return { state: 'checking', value: '准备中', detail: reason ?? 'P1 开始播放了，正在准备这首歌的输出' };
    case 'running': return { state: 'ready', value: '在跟', detail: '跟着 P1 的时间码' };
    case 'frozen': return { state: 'warning', value: '时间码停了', detail: `${reason ?? '收不到连续的时间码，自动 Cue 先停下'}。${follow.mode === 'manual' ? '时间码恢复后点「重新同步」接着跟' : 'P1 继续播放或重新点歌就接着跟'}` };
    case 'takeover': return { state: 'warning', value: '手动接管', detail: reason ?? '不再跟着时间码，Cue 由人来触发' };
    case 'failed': return { state: 'error', value: '没开始', detail: reason ?? '这首歌没有开始，P1 从头播放一首歌时再试' };
  }
}

function statusGroupOf(row: StatusRow): StatusGroup['id'] {
  switch (row.destination.category) {
    case 'audio': case 'virtual': return 'audio';
    case 'obs': return 'obs';
    case 'ma2': return 'ma2';
    case 'pixel': case 'source': case 'maintenance': return 'other';
  }
}

/** The rows grouped by the device they belong to, which is where their settings live; empty groups are left out. */
export function statusGroups(rows: readonly StatusRow[]): StatusGroup[] {
  const names: Record<StatusGroup['id'], string> = { audio: '音频与 MIDI', obs: '画面（OBS）', ma2: '灯光（MA2）', other: '其他' };
  return (['audio', 'obs', 'ma2', 'other'] as const)
    .map(id => ({ id, name: names[id], rows: rows.filter(row => statusGroupOf(row) === id) }))
    .filter(group => group.rows.length > 0);
}
