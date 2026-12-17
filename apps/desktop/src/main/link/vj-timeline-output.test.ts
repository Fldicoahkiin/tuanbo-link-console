import { describe, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, DEFAULT_VJ_CONFIGURATION, FULL_VJ_SLICE, parseLinkProject, type LinkCue, type LinkProject, type VjGroupLaunch, type VjLaunch } from '@tb/schema';
import type { ProgramClock } from '@tb/core/link';
import { VjStageControl, VjTimelineOutput } from './vj-timeline-output';

function cue(id: string, seconds: number, enabled = true, layerId = 'visible'): LinkCue {
  return { id: `cue-${id}`, name: id, enabled, layerId, notes: '', timecode: { hours: 0, minutes: 0, seconds, frames: 0 },
    actions: [{ id: `action-${id}`, kind: 'vj.launch', label: id, assetId: id, deck: 'A', loop: true, take: true }] };
}

function fixture(cues: LinkCue[], config?: LinkProject['vj'], control?: VjStageControl) {
  const empty = createEmptyLinkProject('VJ');
  const project: LinkProject = parseLinkProject({ ...empty, schemaVersion: 24, ...(config ? { vj: config } : {}),
    mediaAssets: ['start', 'later', 'hidden', 'off'].map(id => ({
    id, name: id, kind: id === 'off' ? 'video' : 'image', durationMs: id === 'off' ? 1000 : undefined,
    relativePath: `assets/reference-media/${id}.png`, width: 640, height: 360, byteLength: 1, sha256: '1'.repeat(64)
  })), rundown: [{ id: 'song', title: '歌曲', enabled: true, visualLayers: [
    { id: 'visible', name: '时间线' }, { id: 'muted', name: '隐藏轨', visible: false }
  ], cues }, { id: 'next', title: '下一首', enabled: true, cues: [] }] });
  const launch = vi.fn<(payload: VjLaunch | VjGroupLaunch, current: () => boolean, editing?: boolean) => Promise<void>>().mockResolvedValue(undefined);
  const failed = vi.fn();
  const column = vi.fn<(index: number, current: () => boolean, layer?: string) => Promise<void>>().mockResolvedValue(undefined);
  const host = new VjTimelineOutput(clock => clock.sessionId === 'session' ? project : null, 'C:/show.tblink', launch, failed, control, undefined, column);
  const clock = (positionMs: number, state: ProgramClock['state'] = 'running', generation = 1, source: ProgramClock['source'] = 'internal'): ProgramClock =>
    ({ sessionId: 'session', source, itemId: 'song', generation, positionMs, state, observedAtMs: positionMs, reason: null });
  return { launch, failed, host, clock, column, project };
}

describe('独立 VJ 跟歌触发', () => {
  it('旧会话的位置晚到，不撤掉当前歌曲正在发送的换场', () => {
    const { host, launch, clock } = fixture([cue('start', 0)], undefined, new VjStageControl(vi.fn()));
    host.observe(clock(0));
    const current = launch.mock.calls[0]![1];
    host.observe({ ...clock(1000, 'held'), sessionId: 'obsolete' });
    expect(current()).toBe(true);
    host.observe(clock(10, 'held'));
    expect(current()).toBe(false);
  });

  it.each(['internal', 'p1'] as const)('%s 跑过整列点只触发一次，暂停和定位不补发', source => {
    const make = (id: string, second: number, index: number, enabled = true, layer = 'visible'): LinkCue => ({
      ...cue(id, second, enabled, layer), actions: [{ id, kind: 'vj.phosphorColumn', column: index, label: id }]
    });
    const { host, clock, column, launch } = fixture([make('开场', 1, 1), make('副歌', 2, 2),
      make('隐藏', 1, 3, true, 'muted'), make('禁用', 1, 4, false)]);
    host.observe(clock(0, 'ready', 1, source));
    for (const t of [0, 999, 1000, 1001]) host.observe(clock(t, 'running', 1, source));
    expect(column.mock.calls.map(([n]) => n)).toEqual([1]);
    host.observe(clock(1001, 'held', 1, source));
    expect(column.mock.calls[0]![1]()).toBe(false);
    host.reconcileAt(clock(2500, 'running', 2, source), true);
    host.observe(clock(2600, 'running', 2, source));
    expect(column).toHaveBeenCalledTimes(1);
    expect(launch).not.toHaveBeenCalled();
  });

  it.each(['internal', 'p1'] as const)('%s 进入空档立即清掉本歌的画面，跨过相邻片段没有中间黑帧', source => {
    const locate = vi.fn<NonNullable<ConstructorParameters<typeof VjStageControl>[2]>>().mockResolvedValue(undefined);
    const control = new VjStageControl(vi.fn(), undefined, locate);
    const effect = (at: number, column: number): LinkCue => ({ ...cue('层' + column, at), durationMs: 1000,
      actions: [{ kind: 'vj.phosphorColumn', id: '特效' + column, column, layer: '54', label: '画面' + column }] });
    const { host, clock, failed } = fixture([effect(1, 1), effect(2, 2), effect(4, 3)], undefined, control);
    for (const t of [0, 900, 1000, 1999, 2000, 2600, 3000, 3500, 4000, 5010]) host.observe(clock(t, 'running', 1, source));
    expect(locate.mock.calls.map(([targets]) => targets)).toEqual([
      [], [{ column: 1, layer: '54', offsetMs: 0 }], [{ column: 2, layer: '54', offsetMs: 0 }], [], [{ column: 3, layer: '54', offsetMs: 0 }], []
    ]);
    expect(locate.mock.calls[0]![3]).toHaveLength(3);
    expect(failed).not.toHaveBeenCalled();
  });

  it('拖动定位独立大屏，OBS 手动接管只管 OBS，其他节目和 P1 不被拖动打断', async () => {
    const locate = vi.fn<NonNullable<ConstructorParameters<typeof VjStageControl>[2]>>().mockResolvedValue(undefined);
    const control = new VjStageControl(vi.fn(), undefined, locate);
    const { host, clock, project } = fixture([{ ...cue('单片', 2), durationMs: 3000,
      actions: [{ id: 's', kind: 'vj.phosphorColumn', column: 3, layer: '54', label: '粒子' }] }], undefined, control);
    host.observe(clock(0));
    await control.scrub(project.projectId, 'song', 3333);
    expect(locate.mock.calls.at(-1)?.[0]).toEqual([{ column: 3, layer: '54', offsetMs: 1333 }]);
    expect(locate.mock.calls.at(-1)?.slice(-2)).toEqual([3333, true]);
    host.observe(clock(2123));
    expect(locate.mock.calls.at(-1)?.[0]).toEqual([{ column: 3, layer: '54', offsetMs: 1333 }]);
    await control.finishDrag(project.projectId, 'song');
    expect(locate.mock.calls.at(-1)?.slice(-2)).toEqual([2123, false]);
    await control.scrub(project.projectId, 'song', 5000);
    expect(locate.mock.calls.at(-1)?.[0]).toEqual([]);
    locate.mockClear();
    await control.scrub(project.projectId, 'other', 2100);
    await control.scrub('other', 'song', 2100);
    expect(locate).not.toHaveBeenCalled();
    control.take();
    await control.scrub(project.projectId, 'song', 2100);
    expect(locate.mock.calls.at(-1)?.[0]).toEqual([{ column: 3, layer: '54', offsetMs: 100 }]);
    await control.resume();
    expect(locate).toHaveBeenCalledTimes(1);
    host.observe(clock(2500, 'running', 2, 'p1'));
    locate.mockClear();
    await control.scrub(project.projectId, 'song', 5000);
    expect(locate).not.toHaveBeenCalled();
  });

  it.each(['internal', 'p1'] as const)('%s 切到没有 VJ 的节目，开始才撤上一首的限时画面，待命和丢码不撤', async source => {
    const locate = vi.fn<NonNullable<ConstructorParameters<typeof VjStageControl>[2]>>().mockResolvedValue(undefined);
    const control = new VjStageControl(vi.fn(), undefined, locate);
    const { host, launch, clock, project, failed } = fixture([
      { ...cue('start', 0), durationMs: 5000 },
      { ...cue('特效', 0), durationMs: 5000, actions: [{ id: 'fx', kind: 'vj.phosphorColumn', label: '光', column: 2 }] }
    ], undefined, control);
    host.observe(clock(0, 'running', 1, source));
    await Promise.resolve();
    host.hold();
    const next = new VjTimelineOutput(() => project, 'C:/show.tblink', launch, failed, control);
    const tick = (state: ProgramClock['state'], ms = 0) => next.observe({ ...clock(ms, state, 2, source), itemId: 'next' });
    tick('ready');
    expect(locate).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledTimes(1);
    tick('running');
    tick('running', 100);
    await Promise.resolve();
    expect(locate).toHaveBeenCalledTimes(2);
    expect(locate).toHaveBeenLastCalledWith([], expect.any(Function), project.projectId, [], 0, false);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(launch).toHaveBeenLastCalledWith(expect.objectContaining({ clips: [] }), expect.any(Function), false);
    expect(failed).not.toHaveBeenCalled();
  });

  it('手动接管后切到空节目再交回，不清手动画面', async () => {
    const control = new VjStageControl(vi.fn());
    const { host, launch, clock } = fixture([{ ...cue('start', 0), durationMs: 5000 }], undefined, control);
    host.observe(clock(0));
    await Promise.resolve();
    control.take();
    host.observe({ ...clock(0, 'running', 2), itemId: 'next' });
    await control.resume();
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it.each(['internal', 'p1'] as const)('%s 两路片段交错时只切换到达边界的那一路，不中断另一条在途指令', source => {
    const locate = vi.fn<NonNullable<ConstructorParameters<typeof VjStageControl>[2]>>().mockResolvedValue(undefined);
    const control = new VjStageControl(vi.fn(), undefined, locate);
    const { host, launch, clock } = fixture([
      { ...cue('start', 0), durationMs: 3000 },
      { ...cue('特效', 1), durationMs: 3000, actions: [{ id: 'fx', kind: 'vj.phosphorColumn', label: '光', column: 2 }] }
    ], undefined, control);
    const tick = (ms: number) => host.observe(clock(ms, 'running', 1, source));
    tick(0);
    tick(1000);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]![1]()).toBe(true);
    tick(3000);
    expect(locate).toHaveBeenCalledTimes(2);
    expect(locate.mock.calls[1]![1]()).toBe(true);
    tick(4000);
    expect(locate.mock.calls.map(call => call[4])).toEqual([0, 1000, 4000]);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(launch.mock.calls[1]![1]()).toBe(true);
    expect(locate.mock.calls[1]![1]()).toBe(false);
  });

  it('OBS 混合退出片段后只撤下自有图层，重复时钟不重复切换', () => {
    const { host, clock, launch } = fixture([{ ...cue('start', 0), durationMs: 1500 }], undefined, new VjStageControl(vi.fn()));
    for (const t of [0, 500, 1499, 1500, 1800]) host.observe(clock(t));
    expect(launch.mock.calls.map(([payload]) => 'clips' in payload ? payload.clips.length : -1)).toEqual([1, 0]);
  });

  it('单个 Phosphor 片段只触发对应图层', () => {
    const { host, clock, column, project } = fixture([{ ...cue('单片', 1), actions: [
      { id: 's', kind: 'vj.phosphorColumn', column: 3, layer: '54', label: '粒子' }] }]);
    host.observe(clock(0));
    host.observe(clock(1000));
    expect(column).toHaveBeenCalledWith(3, expect.any(Function), '54', project.projectId);
  });

  it('暂停定位使用当前歌曲画面和段内时间，恢复时继续，单层只取最后一次切换', () => {
    const locate = vi.fn().mockResolvedValue(undefined);
    const control = new VjStageControl(vi.fn(), undefined, locate);
    const effect = (at: number, column: number): LinkCue => ({ ...cue('层' + column, at),
      actions: [{ kind: 'vj.phosphorColumn', id: '特效' + column, column, layer: '54', label: '画面' + column }] });
    const { host, launch, clock, project, column } = fixture([cue('off', 1), effect(2, 1), effect(3, 2)], undefined, control);
    host.observe(clock(0));
    host.observe(clock(3450, 'held', 2));
    host.observe(clock(3450, 'held', 2));
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]![2]).toBe(true);
    expect(launch.mock.calls[0]![0]).toMatchObject({ clips: [{ offsetMs: 450 }] });
    expect(locate).toHaveBeenCalledWith([{ column: 2, layer: '54' }], expect.any(Function), project.projectId, [], 3450, true);
    expect(column).not.toHaveBeenCalled();
    host.observe(clock(3490, 'running', 2));
    expect(launch.mock.calls[1]![2]).toBe(false);
    expect(launch.mock.calls[1]![0]).toMatchObject({ clips: [{ offsetMs: 490 }] });
    control.take();
    host.observe(clock(2200, 'held', 3));
    expect(locate).toHaveBeenCalledTimes(3);
    expect(locate.mock.calls.at(-1)?.[0]).toEqual([{ column: 1, layer: '54' }]);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('手动接管使在途触发失效，交回只应用一组当前画面，循环视频从段内位置继续', async () => {
    const changed = vi.fn();
    const control = new VjStageControl(changed);
    const { launch, host, clock } = fixture([cue('start', 0), cue('later', 1), cue('off', 2)], undefined, control);
    host.observe(clock(0));
    const obsolete = launch.mock.calls[0]![1];
    const first = control.take();
    const last = control.take();
    expect(first()).toBe(false);
    expect(last()).toBe(true);
    expect(obsolete()).toBe(false);
    host.observe(clock(3450));
    expect(launch).toHaveBeenCalledTimes(1);
    await control.resume();
    expect(last()).toBe(false);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(launch.mock.calls[1]![0]).toMatchObject({ clips: [{ label: 'off', offsetMs: 450 }] });
    expect(changed).toHaveBeenLastCalledWith(false);
  });

  it('接管时切歌或丢码不重放旧画面，没有触发点时交回保持当前输出', async () => {
    const control = new VjStageControl(vi.fn());
    const { launch, host, clock } = fixture([cue('later', 2)], undefined, control);
    host.observe(clock(100));
    control.take();
    await control.resume();
    expect(launch).not.toHaveBeenCalled();
    host.hold();
    control.take();
    await control.resume();
    expect(launch).not.toHaveBeenCalled();
  });

  it('按声音位置跨过触发点只发一次，隐藏轨、停用点和暂停均不触发', () => {
    const { launch, host, clock } = fixture([cue('start', 0), cue('later', 2), cue('hidden', 1, true, 'muted'), cue('off', 1, false)]);
    host.observe(clock(0, 'ready'));
    expect(launch).not.toHaveBeenCalled();
    host.observe(clock(24));
    host.observe(clock(24));
    host.observe(clock(1700));
    host.hold();
    expect(launch.mock.calls[0]?.[1]()).toBe(false);
    host.observe(clock(2020));
    host.observe(clock(1750, 'held'));
    host.observe(clock(2010));
    expect(launch.mock.calls.map(([payload]) => payload)).toEqual([
      expect.objectContaining({ label: 'start', deck: 'A', take: true }),
      expect.objectContaining({ label: 'later', kind: 'image', relativePath: 'assets/reference-media/later.png' })
    ]);
    expect(launch.mock.calls[1]?.[1]()).toBe(true);
  });

  it('P1 丢码和时钟定位取消排队的触发，补对位置时跳过中间的触发', () => {
    const { launch, host, clock } = fixture([cue('start', 0), cue('later', 2)]);
    host.observe(clock(0, 'running', 1, 'p1'));
    host.hold();
    expect(launch.mock.calls[0]?.[1]()).toBe(false);
    host.reconcileAt(clock(2500, 'running', 2, 'p1'), true);
    host.observe(clock(2600, 'running', 2, 'p1'));
    expect(launch).toHaveBeenCalledTimes(2);
    expect(launch.mock.calls[1]![0]).toMatchObject({ clips: [{ label: 'later' }] });
    host.observe(clock(1000, 'ready', 3, 'p1'));
    host.observe(clock(2100, 'running', 3, 'p1'));
    expect(launch).toHaveBeenCalledTimes(3);
  });

  it('读不到素材时报告失败，下一点仍正常触发', () => {
    const { launch, failed, host, clock } = fixture([cue('missing', 0), cue('later', 2)]);
    host.observe(clock(0));
    host.observe(clock(2100));
    expect(failed).toHaveBeenCalledWith(expect.any(Error), 'song');
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('跟拍把整组对到同一小节，并把片段原速换算成节目速度', () => {
    const config = { ...DEFAULT_VJ_CONFIGURATION, clips: [{ assetId: 'off', sourceBpm: 100, start: 'bar' as const }],
      groups: [{ id: '328e199c-5de1-4137-90a6-3bc14a9ce3bc', name: '副歌', slots: [
        { deck: 'A' as const, assetId: 'later', loop: false }, { deck: 'B' as const, assetId: 'off', loop: true }
      ] }] };
    const action = { id: 'group-cue-action', kind: 'vj.group' as const, label: '副歌', groupId: config.groups[0]!.id };
    const { host, clock, launch } = fixture([{ ...cue('later', 1), actions: [action] }], config);
    host.observe(clock(0, 'ready'));
    host.observe(clock(1500));
    expect(launch).not.toHaveBeenCalled();
    host.observe(clock(2005));
    expect(launch).toHaveBeenCalledOnce();
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ clips: [{ deck: 'A' }, { deck: 'B', speed: 120 }] });
  });

  it('只切分区的换场跟随区域视频的拍点，回到当前段落时定位分区素材', async () => {
    const control = new VjStageControl(vi.fn());
    const region = { id: '7ca44580-67b5-41d0-9800-342bc978a0d9', name: '进场主屏', slice: FULL_VJ_SLICE,
      destination: { left: 0, top: 0, right: 100, bottom: 100 }, source: { kind: 'asset' as const, assetId: 'off', loop: true } };
    const group = { id: 'ef10b575-df79-44df-8566-be3f4dee22aa', name: '进场', slots: [], screens: [{ index: 1, regions: [region] }] };
    const { host, clock, launch } = fixture([{ ...cue('later', 1), actions: [{ kind: 'vj.group', id: 'group', label: group.name, groupId: group.id }] }], {
      ...DEFAULT_VJ_CONFIGURATION, clips: [{ assetId: 'off', sourceBpm: 100, start: 'bar' }], groups: [group]
    }, control);
    host.observe(clock(1500));
    expect(launch).not.toHaveBeenCalled();
    host.observe(clock(2000));
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ clips: [], screens: group.screens,
      assets: [{ assetId: 'off', kind: 'video', speed: 120 }] });
    control.take();
    host.observe(clock(3250));
    await control.resume();
    expect(launch.mock.calls.at(-1)?.[0]).toMatchObject({ regionOffsets: [{ screen: 1, region: region.id, offsetMs: 500 }] });
  });
});
