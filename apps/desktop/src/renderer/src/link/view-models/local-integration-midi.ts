import type { IntegrationProfile, LinkProject, LocalMidiWiring, MtcFrameRate, NativePlaybackDevices } from '@tb/schema';
import type { LinkLocalIntegrationDetection } from '@tb/core/link';
import { midiConnectionTargets } from './connection-targets';
import type { Ma2ConnectionMethod } from '../stores/ma2-mode-store';
import type { MidiPortSnapshot } from '../../registry/link-midi-adapter';

function pairedWindowsLoopback(name: string): string | null {
  if (name === 'Default App Loopback (A)') return 'Default App Loopback (B)';
  if (name === 'Default App Loopback (B)') return 'Default App Loopback (A)';
  return null;
}

export function isLocalMidiLoop(name: string, wiring: LocalMidiWiring): boolean {
  return wiring.loopPorts.includes(name) || pairedWindowsLoopback(name) !== null;
}

// A Windows loopback pair crosses A/B. A loopMIDI port returns on the same name.
export function outputForOnpcInput(wiring: LocalMidiWiring): string | null {
  const name = wiring.onpcInput;
  return name ? pairedWindowsLoopback(name) ?? (wiring.loopPorts.includes(name) ? name : null) : null;
}

export function applyDetectedLightingMidiPorts(profile: IntegrationProfile, ports: readonly MidiPortSnapshot[], internal: boolean, onpcOutput: string | null = null, wiring?: LocalMidiWiring): { profile: IntegrationProfile; issues: string[] } {
  let next = profile;
  const issues: string[] = [];
  const outputs = ports.filter(port => port.direction === 'output' && port.state === 'connected' && !/Microsoft GS Wavetable Synth/i.test(port.name));
  const mtcId = profile.internalPlayer?.mtcOutputPortProfileId ?? 'internal-mtc-output';
  const preferred = onpcOutput || portName(profile, mtcId) || portName(profile, 'lighting-events-output');
  // With several endpoints, exclude known software loops only when finding a first physical route.
  const external = wiring ? outputs.filter(port => !isLocalMidiLoop(port.name, wiring)) : [];
  const unconfigured = external.length === 1 ? external : outputs;
  const roles = internal ? [[mtcId, '灯光时间码'], ['lighting-events-output', '灯光 Cue']] as const : [['lighting-events-output', '灯光 Cue']] as const;
  for (const [id, label] of roles) {
    const configured = (internal && id === mtcId ? onpcOutput : null) ?? portName(profile, id);
    const candidates = configured ? outputs.filter(port => port.name === configured) : preferred ? outputs.filter(port => port.name === preferred) : unconfigured;
    if (candidates.length !== 1) {
      issues.push(`${label}：${configured ? `设置的端口 ${configured} 不可用，或有重名端口` : outputs.length ? `找到多个输出端口（${outputs.map(port => port.name).join('、')}），请在“音频与 MIDI”里选择接控台的端口` : '找不到可用的 MIDI 输出，请检查 USB-MIDI 接口和驱动'}`);
      continue;
    }
    next = updatePortProfile(next, id, 'output', candidates[0]!.name);
    if (internal && id === mtcId) next = { ...next, internalPlayer: { audioOutputDeviceId: 'default', ...next.internalPlayer, mtcOutputPortProfileId: mtcId } };
  }
  return { profile: next, issues };
}

export function internalMidiConnectionIssues(profile: IntegrationProfile, ports: readonly MidiPortSnapshot[]): string[] {
  const issues: string[] = [];
  for (const [id, direction, label] of [
    [profile.internalPlayer?.mtcOutputPortProfileId, 'output', '灯光 MIDI 时间码输出'],
    [profile.internalPlayer?.controlInputPortProfileId, 'input', '播放控制 MIDI 输入']
  ] as const) {
    if (!id) continue;
    const configured = profile.midiPortProfiles.find(port => port.id === id && port.direction === direction);
    if (!configured?.portName) { issues.push(`${label}：没有设置端口，请在“音频与 MIDI”里重新选择`); continue; }
    const matches = ports.filter(port => port.direction === direction && port.name === configured.portName && port.state === 'connected');
    if (matches.length !== 1) issues.push(`${label}：${configured.portName} ${matches.length === 0 ? '找不到' : '有重名'}，请在“音频与 MIDI”里刷新并检查端口`);
  }
  return issues;
}

export function isMtcSignalReady(input: {
  portConnected: boolean;
  stable: boolean;
  lastMtcAt: number | null;
  now: number;
  detectedFrameRate: MtcFrameRate | null;
  expectedFrameRate: MtcFrameRate;
}): boolean {
  return input.portConnected && input.stable && input.lastMtcAt !== null
    && input.now >= input.lastMtcAt && input.now - input.lastMtcAt <= 500
    && input.detectedFrameRate === input.expectedFrameRate;
}

export function portName(profile: IntegrationProfile, profileId: string): string {
  return profile.midiPortProfiles.find((port) => port.id === profileId)?.portName ?? '';
}

export function updatePortProfile(
  profile: IntegrationProfile,
  profileId: string,
  direction: 'input' | 'output',
  portNameValue: string
): IntegrationProfile {
  const existing = profile.midiPortProfiles.some((port) => port.id === profileId);
  const midiPortProfiles = existing
    ? profile.midiPortProfiles.map((port) => port.id === profileId ? { ...port, direction, portName: portNameValue } : port)
    : [...profile.midiPortProfiles, { id: profileId, direction, portName: portNameValue }];
  return { ...profile, midiPortProfiles };
}

export function applyDetectedP1MidiPorts(
  profile: IntegrationProfile,
  ports: readonly MidiPortSnapshot[],
  options?: { sharedOnpcInput: string | null; needsControlOutput: boolean }
): { profile: IntegrationProfile; issues: string[] } {
  let next = profile;
  const issues: string[] = [];
  const inputId = profile.p1.mtcInputPortProfileId;
  const outputId = profile.p1.controlOutputPortProfileId;
  const configuredInputName = portName(next, inputId);
  const inputMatch = resolveConfiguredOrNamedP1Port(next, ports, inputId, 'input', options?.sharedOnpcInput);
  if (inputMatch) next = updatePortProfile(next, inputId, 'input', inputMatch.name);
  else if (configuredInputName !== '') issues.push(`P1：设置的 MTC 输入端口现在不可用：${configuredInputName}`);
  else issues.push('P1：找不到可用的 MTC 输入端口。请先接好输入；如果用软件环回时 P1 仍显示“未发送”，需要用实体 USB-MIDI 的 OUT 接到 IN');

  if (options && !options.needsControlOutput) return { profile: next, issues };
  const configuredOutputName = portName(next, outputId);
  const outputMatch = resolveConfiguredOrNamedP1Port(next, ports, outputId, 'output');
  if (outputMatch) next = updatePortProfile(next, outputId, 'output', outputMatch.name);
  else if (configuredOutputName !== '') issues.push(`P1：设置的控制输出端口现在不可用：${configuredOutputName}`);

  return { profile: next, issues };
}

function resolveConfiguredOrNamedP1Port(
  profile: IntegrationProfile,
  ports: readonly MidiPortSnapshot[],
  profileId: string,
  direction: MidiPortSnapshot['direction'],
  expected?: string | null
): MidiPortSnapshot | null {
  const configuredName = expected || portName(profile, profileId);
  if (configuredName) {
    const configured = ports.filter((port) => port.direction === direction && port.state === 'connected' && port.name === configuredName);
    return configured.length === 1 ? configured[0] ?? null : null;
  }
  const namedMatches = ports.filter((port) => port.direction === direction && port.state === 'connected' && /hirender|\bp1\b/i.test(port.name));
  if (namedMatches.length === 1) return namedMatches[0] ?? null;
  const connected = ports.filter((port) => port.direction === direction && port.state === 'connected');
  return connected.length === 1 ? connected[0] ?? null : null;
}

/** Resolve the primary line once, from this connection attempt's inventory and the intended receiver. */
export function selectConnectionMidiPorts(profile: IntegrationProfile, project: LinkProject | null, ports: readonly MidiPortSnapshot[],
  native: NativePlaybackDevices | null, detected: LinkLocalIntegrationDetection | undefined, method: Ma2ConnectionMethod, host: string | undefined, edit?: { input: string; output: string }) {
  if (method === 'network' && edit) {
    ports = ports.filter(port => port.name !== edit[port.direction]);
    if (native) native = { ...native, midiOutputs: native.midiOutputs.filter(port => port.name !== edit.output) };
  }
  const internal = !project || project.playbackSource === 'internal';
  const primaryId = internal ? profile.internalPlayer?.mtcOutputPortProfileId ?? 'internal-mtc-output' : profile.p1.mtcInputPortProfileId;
  const previous = portName(profile, primaryId);
  const wiring = detected?.midiWiring;
  const outputs = native?.midiOutputs ?? ports.filter(port => port.direction === 'output' && port.state === 'connected');
  const softwareOnly = wiring && outputs.length > 0 && outputs.every(port => isLocalMidiLoop(port.name, wiring) || /Microsoft GS Wavetable Synth/i.test(port.name));
  const localConsole = method === 'local' || (method === 'network' && host === '127.0.0.1')
    || (method === 'midi' && detected?.applications.ma2?.running && softwareOnly);
  const pairedOutput = localConsole && wiring ? outputForOnpcInput(wiring) : null;
  let next = profile;
  let problem: string | null = null;
  let matchedOnpc = false;
  if (internal && native) {
    const available = native.midiOutputs.map(port => ({ id: String(port.id), name: port.name,
      manufacturer: '', direction: 'output' as const, state: 'connected' as const, connection: 'closed' as const }));
    let preferredOutput = pairedOutput;
    if (method === 'network' && host && host !== 'midi' && !localConsole && wiring && (!previous || isLocalMidiLoop(previous, wiring))) {
      const external = available.filter(port => !isLocalMidiLoop(port.name, wiring) && !/Microsoft GS Wavetable Synth/i.test(port.name));
      if (external.length === 1) preferredOutput = external[0]!.name;
      else if (external.length > 1) problem = `找到多个可能通往控台 ${host} 的 MIDI 输出。请在「音频与 MIDI」选择实际接到控台的线。`;
      else problem = `没有找到可直连控台 ${host} 的 MIDI 输出。请把 USB-MIDI 的 OUT 接到控台的 IN，再点“一键连接”。使用本机转发时，请在控台时间码槽确认是否收到。`;
    }
    if (!problem) next = applyDetectedLightingMidiPorts(profile, available, true, preferredOutput, wiring).profile;
    if (pairedOutput) {
      matchedOnpc = available.filter(port => port.name === pairedOutput).length === 1;
      if (!matchedOnpc) problem = `本机 onPC 的 MIDI 输入是「${wiring?.onpcInput}」，找不到唯一对应的输出「${pairedOutput}」。请检查这根线后再点“一键连接”。`;
    }
  } else if (project && !internal) {
    const targets = midiConnectionTargets(profile, project);
    const needsControlOutput = targets.some(target => target.id === profile.p1.controlOutputPortProfileId && target.required);
    // P1 may feed the console and the app on separate lines. Prefer the explicitly configured input in that case.
    const hasSavedInput = ports.some(port => port.direction === 'input' && port.state === 'connected' && port.name === previous);
    const sharedOnpcInput = !hasSavedInput && pairedOutput ? wiring?.onpcInput ?? null : null;
    const result = applyDetectedP1MidiPorts(profile, ports, { sharedOnpcInput, needsControlOutput });
    next = result.profile;
    if (targets.some(target => target.id === 'lighting-events-output' && target.required)) next = applyDetectedLightingMidiPorts(next, ports, false).profile;
    if (sharedOnpcInput) {
      matchedOnpc = portName(next, primaryId) === sharedOnpcInput;
      if (!matchedOnpc) problem = `本机 onPC 接收「${sharedOnpcInput}」，联动台找不到唯一对应的 MIDI 输入，请检查这根线。`;
    }
  }
  const selected = portName(next, primaryId);
  const detail = selected ? `MIDI ${internal ? '输出' : '输入'}已选「${selected}」${matchedOnpc ? '，对应本机 onPC 的接收设置' : ''}` : '已保存本机设置';
  return { profile: next, primaryId, changed: previous !== selected, detail, problem };
}
