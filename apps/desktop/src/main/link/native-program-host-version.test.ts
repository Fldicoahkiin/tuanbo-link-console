import { expect, it, vi } from 'vitest';
import { clockFromNativeStatus } from '@tb/core/link';
import { createEmptyLinkProject, parseLinkProject, type LinkProject, type NativeObsPrepare, type NativeObsRetarget, type NativeObsStatus, type NativePlayerPrepare, type NativePlayerStatus } from '@tb/schema';
import { createDefaultIntegrationProfile } from '../../renderer/src/link/view-models/local-integration-profile';
import { NativeProgramHost } from './native-program-host';
import { PixelProgramOutput } from './pixel-program-output';

// Release builds omit the pixel desk. Exercise that configuration and the pixel-test build separately.
const build = vi.hoisted(() => ({ pixels: false }));
vi.mock('@tb/core/link', async importOriginal => ({
  ...await importOriginal<typeof import('@tb/core/link')>(),
  get includesPixelDesk() { return build.pixels; }
}));

/** The projects action MIDI was prepared with (NativeMidiHost.prepare), in order. */
const prepared = vi.hoisted(() => [] as LinkProject[]);
vi.mock('./native-midi-host', () => ({
  NativeMidiHost: class {
    prepare(project: LinkProject): Promise<void> { prepared.push(project); return Promise.resolve(); }
    stop(): Promise<void> { return Promise.resolve(); }
    observe(): void { /* no MIDI device in this test */ }
    interrupt(): void { /* no MIDI device in this test */ }
  }
}));

it.each([false, true])('灯箱开关 %s：节目接管等实灯清场，只送最新有效帧；找回试调只等灯箱，不会卡在旧节目的其他输出上', async pixels => {
  build.pixels = pixels;
  const project = parseLinkProject({ ...createEmptyLinkProject('试调交接'), schemaVersion: 5, rundown: [{ id: 'song', title: '歌曲',
    pixelTrack: { width: 1, height: 1, cues: [{ id: 'lamp', name: '红色', effect: 'solid', startMs: 0, durationMs: 6000, periodMs: 900,
      color: '#ff0000', secondColor: '#000000' }] } }] });
  const lightingProfile = createDefaultIntegrationProfile();
  lightingProfile.pixelDestination = { address: '127.0.0.1', universe: 1, universes: 1, cid: crypto.randomUUID() };
  let releaseWall = (): void => { throw new Error('尚未关试调'); };
  const handoff = new Promise<void>(resolve => { releaseWall = resolve; });
  const host = new NativeProgramHost(project, 'C:/test/show.tblink', 1, {
    executable: 'engine.exe', audio: () => null, midiOutputs: vi.fn(), authorize: vi.fn(), preciseSeeking: () => false,
    configuration: () => ({ outputDeviceId: 'default', audioSampleRate: 48000, mtcPortName: null, preload: false, lightingProfile }),
    releasePixelAudition: () => handoff, changed: vi.fn(), notice: vi.fn(), midiChanged: vi.fn(), midiRecovered: vi.fn(), closedFault: vi.fn(),
    api: { prepareNativePlayback: vi.fn(), controlNativePlayback: vi.fn(), getNativePlaybackDevices: vi.fn(), prepareNativeObs: vi.fn(),
      stopNativeObs: vi.fn(), onNativeObsStatus: () => () => undefined, preloadNativeObs: vi.fn(), prepareNextNativePlayback: vi.fn(),
      prepareNextNativeObs: vi.fn(), cancelNativeObsPreload: vi.fn() },
    lighting: { change: vi.fn(), stop: vi.fn(), widen: vi.fn() }
  });
  const lookup = vi.spyOn(host.controller, 'pixelProgram').mockImplementation((_session, generation) => generation === 5 ? project : null);
  const draw = vi.spyOn(PixelProgramOutput.prototype, 'draw').mockImplementation(() => undefined);
  const observe = (generation: number, positionMs: number): void => {
    const status: NativePlayerStatus = { version: 1, sessionId: host.controller.sessionId, generation, itemId: 'song', status: 'playing',
      positionMs, offsetMs: 0, sampleRate: 48000, enginePid: 1, engineTitle: 'engine', mtcPortName: null, mtcSent: 0, audioError: null,
      mtcError: null, underruns: 0, mtcInterruptions: 0, gain: 1, analysis: null };
    host.observe(status, clockFromNativeStatus(status, null));
  };
  let finishSong = (): void => { throw new Error('还没有关闭节目'); };
  vi.spyOn(host.controller, 'dispose').mockImplementation(() => new Promise(resolve => { finishSong = resolve; }));
  try {
    observe(5, 34); observe(5, 68); observe(4, 500);
    expect(draw).not.toHaveBeenCalled();
    releaseWall(); await handoff;
    if (pixels) {
      expect(draw).toHaveBeenCalledTimes(1);
      expect(draw.mock.calls[0]![0].ms).toBe(68);
    } else {
      expect(lookup).not.toHaveBeenCalled();
      expect(draw).not.toHaveBeenCalled();
    }
    const closing = host.close();
    await host.releasePixelsForAudition();
    finishSong(); await closing;
  } finally { build.pixels = false; draw.mockRestore(); }
});

// 0.5.9 S7：节目不再随修改重建，动作 MIDI 准备时读的是播放器现在的那一版，不是建宿主时的那一版。
it('动作 MIDI 按播放器现在的那一版工程准备：停着时换上的新一版，下一首就用它', async () => {
  const project = parseLinkProject({ ...createEmptyLinkProject('动作 MIDI 版本'), playbackSource: 'internal',
    rundown: [{ id: 'song', title: '歌', referenceAudio: { assetId: 'a', relativePath: 'a.wav', sha256: 'a'.repeat(64), durationMs: 10000 },
      playback: { startMs: 0, endMs: 9000, mtcOffsetMs: 0, volume: 80, endAction: 'pause', shortcut: '' } }] });
  let status: NativePlayerStatus | null = null;
  const prepare = (request: NativePlayerPrepare): Promise<NativePlayerStatus> => {
    const s = request.snapshot;
    status = { version: 1, sessionId: request.sessionId, generation: request.generation, itemId: s.itemId, status: 'ready', positionMs: s.positionMs,
      offsetMs: s.offsetMs, sampleRate: s.sampleRate, enginePid: 1, engineTitle: 'engine', mtcPortName: null, mtcSent: 0, audioError: null, mtcError: null,
      underruns: 0, mtcInterruptions: 0, gain: s.volume, analysis: null };
    return Promise.resolve(status);
  };
  const host = new NativeProgramHost(project, 'C:/test/show.tblink', 1, {
    executable: 'engine.exe', audio: () => status, midiOutputs: () => Promise.resolve([]), authorize: () => Promise.resolve(), preciseSeeking: () => false,
    configuration: () => ({ outputDeviceId: 'default', audioSampleRate: 48000, mtcPortName: null, preload: false }),
    changed: () => undefined, midiChanged: () => undefined, midiRecovered: () => undefined, notice: () => undefined, closedFault: () => undefined,
    api: { prepareNativePlayback: prepare, controlNativePlayback: request => Promise.resolve({ ...status!, generation: request.generation,
      status: request.kind === 'play' ? 'playing' : request.kind === 'stop' ? 'stopped' : status!.status }),
    getNativePlaybackDevices: () => Promise.resolve({ protocol: 4 as const, audio: [], midiOutputs: [], midiInputs: [] }),
    prepareNativeObs: () => Promise.reject(new Error('没有 OBS')), stopNativeObs: () => Promise.resolve(), onNativeObsStatus: () => () => undefined,
    preloadNativeObs: () => Promise.reject(new Error('没有 OBS')), prepareNextNativePlayback: () => Promise.resolve(), prepareNextNativeObs: () => Promise.resolve(), cancelNativeObsPreload: () => Promise.resolve() },
    lighting: { change: () => Promise.resolve({ failed: [] }), stop: () => Promise.resolve({ failed: [] }), widen: () => undefined }
  });
  try {
    await host.controller.play('song');
    expect(prepared).toEqual([project]);
    await host.controller.stop();
    const next = { ...structuredClone(project), name: '新的一版' };
    host.controller.updateProject(next, 2, 'C:/test/show.tblink');
    await host.controller.play('song');
    expect(prepared.at(-1)).toBe(next);
  } finally { await host.close(); }
});

// 0.5.9 R9：画面那边拒绝了这一版，播放器要知道（不能一直等着回音），下一次改照常交过去。
it('画面拒绝了送去的一版：播放器听到原因、不再等它；下一次改照常交给画面', async () => {
  const camera = (sceneName: string) => ({ id: 'cam', name: '机位', timecode: { hours: 0, minutes: 0, seconds: 2, frames: 0 },
    actions: [{ id: 'cam-scene', kind: 'obs.setProgramScene' as const, label: '切机位', sceneName }] });
  const song = (sceneName: string): LinkProject => parseLinkProject({ ...createEmptyLinkProject('画面版本'), projectId: '0f2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5f',
    playbackSource: 'internal', obsOutputMode: 'scenes',
    rundown: [{ id: 'song', title: '歌', cues: [camera(sceneName)], referenceAudio: { assetId: 'a', relativePath: 'a.wav', sha256: 'a'.repeat(64), durationMs: 10000 },
      playback: { startMs: 0, endMs: 9000, mtcOffsetMs: 0, volume: 80, endAction: 'pause', shortcut: '' } }] });
  let status: NativePlayerStatus | null = null;
  const prepare = (request: NativePlayerPrepare): Promise<NativePlayerStatus> => {
    const s = request.snapshot;
    status = { version: 1, sessionId: request.sessionId, generation: request.generation, itemId: s.itemId, status: 'ready', positionMs: s.positionMs,
      offsetMs: s.offsetMs, sampleRate: s.sampleRate, enginePid: 1, engineTitle: 'engine', mtcPortName: null, mtcSent: 0, audioError: null, mtcError: null,
      underruns: 0, mtcInterruptions: 0, gain: s.volume, analysis: null };
    return Promise.resolve(status);
  };
  const ready = (request: NativeObsPrepare): Promise<NativeObsStatus> => Promise.resolve({ version: 1, sessionId: request.sessionId, generation: request.generation,
    itemId: request.snapshot.item.id, revision: request.snapshot.revision, state: 'ready', reason: null, currentCueId: null, nextCueId: null, pendingCount: 0, positionMs: 0 });
  const sent: number[] = [], notices: string[] = [];
  const retargetPicture = vi.fn((request: NativeObsRetarget) => { sent.push(request.revision); if (sent.length === 1) throw new Error('这一版画面来晚了，这首歌的画面已经换了或停了，没有用上'); });
  const opened = song('机位一');
  const host = new NativeProgramHost(opened, 'C:/test/show.tblink', 1, {
    executable: 'engine.exe', audio: () => status, midiOutputs: () => Promise.resolve([]), authorize: () => Promise.resolve(), preciseSeeking: () => false,
    configuration: () => ({ outputDeviceId: 'default', audioSampleRate: 48000, mtcPortName: null, preload: false }),
    changed: state => { if (state.notice) notices.push(state.notice); }, midiChanged: () => undefined, midiRecovered: () => undefined, notice: () => undefined, closedFault: () => undefined,
    retargetPicture,
    api: { prepareNativePlayback: prepare, controlNativePlayback: request => Promise.resolve({ ...status!, generation: request.generation,
      status: request.kind === 'play' ? 'playing' : request.kind === 'stop' ? 'stopped' : status!.status }),
    getNativePlaybackDevices: () => Promise.resolve({ protocol: 4 as const, audio: [], midiOutputs: [], midiInputs: [] }),
    prepareNativeObs: ready, stopNativeObs: () => Promise.resolve(), onNativeObsStatus: () => () => undefined,
    preloadNativeObs: () => Promise.reject(new Error('没有 OBS')), prepareNextNativePlayback: () => Promise.resolve(), prepareNextNativeObs: () => Promise.resolve(), cancelNativeObsPreload: () => Promise.resolve() },
    lighting: { change: () => Promise.resolve({ failed: [] }), stop: () => Promise.resolve({ failed: [] }), widen: () => undefined }
  });
  try {
    await host.controller.play('song');
    host.controller.updateProject(song('机位二'), 2, 'C:/test/show.tblink');
    expect(sent).toEqual([2]);
    expect(notices.at(-1)).toBe('这次修改的画面没能用上，画面照原来的播：这一版画面来晚了，这首歌的画面已经换了或停了，没有用上');
    host.controller.updateProject(song('机位三'), 3, 'C:/test/show.tblink');
    expect(sent).toEqual([2, 3]);
  } finally { await host.close(); }
});

