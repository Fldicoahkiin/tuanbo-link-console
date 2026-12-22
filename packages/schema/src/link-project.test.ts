import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, latestSchemaVersion, legacyReadableSchemaVersion, linkActionSchema, linkProjectSchema, p1StartTriggerSchema, parseLinkProject, requiredSchemaVersion, schemaVersion3Reasons, serializeLinkProject } from './link-project';
import { createLightingDocument, lightingEventSchema, lightingMa2EventMappingSchema } from './lighting';
import { DEFAULT_VJ_CONFIGURATION, DEFAULT_VJ_SOURCE_LOOK, FULL_VJ_SLICE, type VjConfiguration } from './vj-configuration';

describe('link project schema', () => {
  it('执行器动作无需伪造 Cue 并可保存重开，指定 Cue 仍严格要求引用', () => {
    const action = { id: 'go', at: 0, kind: 'ma2' as const, action: 'go' as const, executor: '99.219', label: '下一步' };
    expect(lightingEventSchema.parse(action)).toEqual(action);
    expect(lightingEventSchema.safeParse({ ...action, action: 'goto' }).success).toBe(false);
    const lighting = createLightingDocument();
    lighting.tracks.push({ id: 'track', name: '灯光', kind: 'ma2', color: '#abcdef', group: '', muted: false, solo: false, locked: false, channel: 1, portProfileId: '', controller: 7, noteNames: {}, clips: [{ id: 'clip', name: '片段', start: 0, duration: 2000, timeLock: 'time', muted: false, events: [action, { ...action, id: 'off', at: 1000, action: 'off' }] }] });
    const project = createEmptyLinkProject('动作工程'); project.schemaVersion = 2;
    project.rundown.push({ id: 'item', title: '节目', enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], lighting });
    expect(parseLinkProject(JSON.parse(serializeLinkProject(project))).rundown[0]?.lighting).toEqual(lighting);
    const mapping = { eventId: 'go', trackId: 'track', clipId: 'clip', path: 'Event:0', action: 'go', executor: '99.219', sequence: null, cueIndex: null };
    expect(lightingMa2EventMappingSchema.safeParse(mapping).success).toBe(true);
    expect(lightingMa2EventMappingSchema.safeParse({ ...mapping, cueIndex: 1 }).success).toBe(false);
    expect(lightingMa2EventMappingSchema.safeParse({ ...mapping, action: 'goto' }).success).toBe(false);
  });
  it('creates and round-trips a v1 project', () => {
    const project = createEmptyLinkProject('首场测试', new Date('2026-08-26T00:00:00.000Z'));
    expect(project.schemaVersion).toBe(1);
    expect(project.outputCanvas).toEqual({ width: 1080, height: 1920 });
    expect(parseLinkProject(JSON.parse(serializeLinkProject(project)))).toEqual(project);
  });

  it('读取第 1 至 26 版，拒绝未知版本和低于内容要求的版本', () => {
    const empty = createEmptyLinkProject('版本');
    const lit = { ...empty, rundown: [{ id: 'item', title: '节目', enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], lighting: createLightingDocument() }] };
    const structure = { version: 1, algorithm: 'music-structure-1', sourceSha256: 'a'.repeat(64), durationMs: 4000, taskId: 'task', state: 'ready', bpm: 120, beatsPerBar: 4,
      beats: [{ id: 'beat:0', atMs: 0, strong: true }, { id: 'beat:500', atMs: 500, strong: false }], segments: [], removedBeatMs: [], removedRanges: [] } as const;
    const music = { version: 1, sourceSha256: 'a'.repeat(64), sourceDurationMs: 4000, method: 'automatic', structure } as const;
    const audio = { assetId: 'audio', relativePath: 'song.wav', sha256: 'a'.repeat(64), durationMs: 4000 };
    const beat = parseLinkProject({ ...empty, schemaVersion: 3, rundown: [{ id: 'item', title: '节目', referenceAudio: audio, music }] });
    expect(requiredSchemaVersion(empty)).toBe(1);
    expect(requiredSchemaVersion(lit)).toBe(2);
    expect(requiredSchemaVersion(beat)).toBe(3);
    expect(latestSchemaVersion).toBe(26);
    const deskTrack = { bpm: 120, delay: 0, cues: [] };
    const withTrack = { ...beat, rundown: [{ ...beat.rundown[0]!, deskTrack }] };
    expect(requiredSchemaVersion(withTrack)).toBe(23);
    expect(linkProjectSchema.safeParse({ ...withTrack, schemaVersion: 19 }).success).toBe(false);
    const legacyDesk = parseLinkProject({ ...withTrack, schemaVersion: 20 });
    expect(legacyDesk.rundown[0]?.deskTrack).toEqual(deskTrack);
    expect(legacyDesk.schemaVersion).toBe(23);
    const picture = { ...beat, rundown: [{ ...beat.rundown[0]!, visualLayers: [{ id: 'v', name: '画面', muted: true }] }] };
    expect(parseLinkProject({ ...picture, schemaVersion: 20 }).schemaVersion).toBe(20);
    const combined = { ...picture, rundown: [{ ...picture.rundown[0]!, pixelTrack: { width: 32, height: 8, cues: [] } }] };
    expect(requiredSchemaVersion(parseLinkProject({ ...combined, schemaVersion: 23 }))).toBe(23);
    expect(linkProjectSchema.safeParse({ ...combined, schemaVersion: 20 }).success).toBe(false);
    expect(legacyReadableSchemaVersion).toBe(2);
    expect(parseLinkProject({ ...empty, schemaVersion: 3 }).schemaVersion).toBe(3);
    expect(beat.rundown[0]?.music).toEqual(music);
    expect(() => parseLinkProject({ ...beat, schemaVersion: 2 })).toThrow('必须使用 schema 3');
    expect(linkProjectSchema.safeParse({ ...empty, schemaVersion: latestSchemaVersion + 1 }).success).toBe(false);
    expect(linkProjectSchema.safeParse({ ...lit, schemaVersion: 1 }).success).toBe(false);
    for (const schemaVersion of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26] as const) {
      expect(parseLinkProject(JSON.parse(serializeLinkProject({ ...empty, schemaVersion }))).schemaVersion).toBe(schemaVersion);
    }
  });

  it('只有内嵌画面的工程需要 24 版，原始图层编号完整保留', () => {
    const empty = createEmptyLinkProject('演出');
    const phosphorScene = '{"version":1,"layers":[{"id":97304452777112233}]}';
    expect(requiredSchemaVersion({ ...empty, phosphorScene })).toBe(24);
    expect(() => parseLinkProject({ ...empty, schemaVersion: 23, phosphorScene })).toThrow('必须使用 schema 24');
    const project = parseLinkProject({ ...empty, schemaVersion: 24, phosphorScene });
    expect(parseLinkProject(JSON.parse(serializeLinkProject(project))).phosphorScene).toBe(phosphorScene);
    expect(() => parseLinkProject({ ...project, phosphorScene: '{}' })).toThrow('VJ');
  });

  it('VJ 工程使用 10 版保护混合设置和屏幕配置', () => {
    const empty = createEmptyLinkProject('VJ 演出');
    const config = { ...DEFAULT_VJ_CONFIGURATION, tempo: 127 };
    expect(requiredSchemaVersion({ ...empty, vj: config })).toBe(10);
    expect(() => parseLinkProject({ ...empty, schemaVersion: 9, vj: config })).toThrow('必须使用 schema 10');
    const project = parseLinkProject({ ...empty, schemaVersion: 10, vj: config });
    expect(parseLinkProject(JSON.parse(serializeLinkProject(project))).vj).toEqual(config);
  });

  it('VJ 画布图层位置和缩放在工程往返后保留', () => {
    const mix = { ...DEFAULT_VJ_CONFIGURATION.mix, B: { ...DEFAULT_VJ_CONFIGURATION.mix.B, placement: { x: -12, y: 16, scale: 75 } } };
    const project = parseLinkProject({ ...createEmptyLinkProject('VJ 画布'), schemaVersion: 14, vj: { ...DEFAULT_VJ_CONFIGURATION, mix } });
    expect(parseLinkProject(JSON.parse(serializeLinkProject(project))).vj?.mix.B.placement).toEqual(mix.B.placement);
    expect(() => parseLinkProject({ ...project, schemaVersion: 13 })).toThrow('必须使用 schema 14');
  });

  it('按节目保存 Phosphor 列，旧版拒绝打开，停用点仍保留列号', () => {
    const action = { id: 'open', kind: 'vj.phosphorColumn', label: '开场', column: 2 };
    const cue = { id: 'one', name: '开场', enabled: false, timecode: { hours: 0, minutes: 0, seconds: 1, frames: 0 }, actions: [action] };
    const project = parseLinkProject({ ...createEmptyLinkProject('列触发'), schemaVersion: 15, rundown: [{ id: 'song', title: '节目', cues: [cue] }] });
    expect(parseLinkProject(JSON.parse(serializeLinkProject(project))).rundown[0]?.cues[0]?.actions).toEqual([action]);
    expect(() => parseLinkProject({ ...project, schemaVersion: 14 })).toThrow('必须使用 schema 15');
    expect(linkActionSchema.safeParse({ ...action, column: 0 }).success).toBe(false);
    const single = { ...project, rundown: [{ ...project.rundown[0], cues: [{ ...cue, actions: [{ ...action, layer: '54' }] }] }] };
    expect(() => parseLinkProject(single)).toThrow('必须使用 schema 18');
    expect(parseLinkProject({ ...single, schemaVersion: 18 }).rundown[0]?.cues[0]?.actions[0]).toEqual({ ...action, layer: '54' });
  });

  it('矩阵列号随换场保存，旧版拒绝覆盖固定列的工程', () => {
    const group = { id: '212afa32-db4b-49ea-a952-f4d3804a4aaf', name: '副歌', column: 5, slots: [{ deck: 'B', assetId: 'clip', loop: true }] };
    const project = parseLinkProject({ ...createEmptyLinkProject('矩阵'), schemaVersion: 13, vj: { ...DEFAULT_VJ_CONFIGURATION, groups: [group] },
      mediaAssets: [{ id: 'clip', kind: 'image', name: '副歌', relativePath: 'assets/still.png', sha256: 'a'.repeat(64), byteLength: 48, width: 1280, height: 720 }] });
    expect(parseLinkProject(JSON.parse(serializeLinkProject(project))).vj?.groups[0]).toEqual(group);
    expect(() => parseLinkProject({ ...project, schemaVersion: 12 })).toThrow('必须使用 schema 13');
  });

  it('换场区域独立保留素材、轴向镜像和坐标，缺失素材拒绝保存', () => {
    const empty = createEmptyLinkProject('VJ 区域');
    const screen = { index: 0, regions: [{ id: '9449010c-b08b-4d03-8e31-7abbf52eb0ea', name: '左区', slice: FULL_VJ_SLICE,
      destination: { left: 0, top: 0, right: 100, bottom: 100 }, source: { kind: 'asset' as const, assetId: 'still', loop: false },
      look: { ...DEFAULT_VJ_SOURCE_LOOK, flipX: true, x: -20, scaleY: 150, rotation: 45 } }] };
    const vj: VjConfiguration = { ...DEFAULT_VJ_CONFIGURATION, groups: [{ id: '212afa32-db4b-49ea-a952-f4d3804a4aaf', name: '入场', slots: [], screens: [screen] }] };
    const mediaAssets = [{ id: 'still', kind: 'image', name: '入场.png', relativePath: 'assets/intro.png', sha256: 'a'.repeat(64), byteLength: 48, width: 1280, height: 720 }];
    const project = parseLinkProject({ ...empty, schemaVersion: 11, mediaAssets, vj });
    expect(requiredSchemaVersion(project)).toBe(11);
    expect(parseLinkProject(JSON.parse(serializeLinkProject(project))).vj?.groups[0]?.screens?.[0]?.regions[0]?.look)
      .toEqual(screen.regions[0]!.look);
    expect(() => parseLinkProject({ ...project, schemaVersion: 10 })).toThrow('必须使用 schema 11');
    expect(() => parseLinkProject({ ...project, mediaAssets: [] })).toThrow('大屏区域「左区」的素材已移除');
  });

  it('3 版里节拍只存一份：旧格式的节拍字段只在 1、2 版里认', () => {
    const empty = createEmptyLinkProject('版本');
    const audio = { assetId: 'audio', relativePath: 'song.wav', sha256: 'a'.repeat(64), durationMs: 4000, beats: { sourceSha256: 'a'.repeat(64), level: 'standard', pointsMs: [0, 500] } };
    const old = { ...empty, rundown: [{ id: 'item', title: '节目', enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], referenceAudio: audio }] };
    expect(parseLinkProject(old).rundown[0]?.referenceAudio?.beats?.pointsMs).toEqual([0, 500]);
    expect(() => parseLinkProject({ ...old, schemaVersion: 3 })).toThrow('节拍存了两份');
  });

  describe('音乐后面的空白：timeline.durationMs（0.5.9 E13）', () => {
    const source = { assetId: 'source', relativePath: 'source.wav', sha256: 'b'.repeat(64), durationMs: 4000 };
    const rendered = { assetId: 'mix', relativePath: 'mix.wav', sha256: 'c'.repeat(64) };
    const tracks = [{ id: 'track', title: '歌曲音频', source, segments: [{ id: 'music', startMs: 1000, sourceOffsetMs: 0, durationMs: 3000 }] }];
    const padded = (durationMs: number, songMs: number) => ({ ...rendered, durationMs,
      timeline: { source: { ...rendered, durationMs }, segments: [{ id: 'mix', startMs: 0, sourceOffsetMs: 0, durationMs }], tracks, durationMs: songMs } });
    const song = (referenceAudio: object, schemaVersion: 1 | 2 | 3) => ({ ...createEmptyLinkProject('空白'), schemaVersion,
      rundown: [{ id: 'item', title: '节目', enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], referenceAudio }] });

    it('总长不小于最晚片段结尾，并且等于渲染出的音频长度', () => {
      expect(parseLinkProject(song(padded(6000, 6000), 3)).rundown[0]?.referenceAudio?.timeline?.durationMs).toBe(6000);
      expect(parseLinkProject(song(padded(4000, 4000), 3)).rundown[0]?.referenceAudio?.timeline?.durationMs).toBe(4000);
      expect(() => parseLinkProject(song(padded(3500, 3500), 3))).toThrow('歌曲总长比最后一段音频还短');
      expect(() => parseLinkProject(song(padded(6000, 5000), 3))).toThrow('歌曲总长和渲染出的音频长度不一致');
    });

    it('带它的工程要 3 版，2 版里有它不打开；不带的照旧按 1、2 版存', () => {
      const project = parseLinkProject(song(padded(6000, 6000), 3));
      expect(requiredSchemaVersion(project)).toBe(3);
      expect(schemaVersion3Reasons(project)).toEqual(['blank']);
      expect(() => parseLinkProject(song(padded(6000, 6000), 2))).toThrow('必须使用 schema 3');
      const plain = { ...rendered, durationMs: 4000, timeline: { source: { ...rendered, durationMs: 4000 }, segments: [{ id: 'mix', startMs: 0, sourceOffsetMs: 0, durationMs: 4000 }], tracks } };
      for (const schemaVersion of [1, 2] as const) {
        const opened = parseLinkProject(song(plain, schemaVersion));
        expect(opened.schemaVersion).toBe(schemaVersion);
        expect(requiredSchemaVersion(opened)).toBe(1);
        expect(schemaVersion3Reasons(opened)).toEqual([]);
        expect(opened.rundown[0]?.referenceAudio?.timeline).not.toHaveProperty('durationMs');
        expect(parseLinkProject(JSON.parse(serializeLinkProject(opened)))).toEqual(opened);
      }
    });

    it('原因按固定顺序给：节拍在前、空白在后', () => {
      const structure = { version: 1, algorithm: 'music-structure-1', sourceSha256: 'b'.repeat(64), durationMs: 4000, taskId: 'task', state: 'ready', bpm: 120, beatsPerBar: 4,
        beats: [{ id: 'beat:0', atMs: 0, strong: true }], segments: [], removedBeatMs: [], removedRanges: [] } as const;
      const music = { version: 1, sourceSha256: 'b'.repeat(64), sourceDurationMs: 4000, method: 'automatic', structure } as const;
      const both = song(padded(6000, 6000), 3);
      expect(schemaVersion3Reasons(parseLinkProject({ ...both, rundown: [{ ...both.rundown[0]!, music }] }))).toEqual(['beats', 'blank']);
    });
  });

  it('rejects duplicate ids across rundown, cues and actions', () => {
    const project = createEmptyLinkProject('重复 ID');
    const invalid = {
      ...project,
      rundown: [{
        id: 'duplicate',
        title: '节目',
        notes: '',
        cues: [{
          id: 'duplicate',
          name: 'Cue',
          timecode: { hours: 0, minutes: 0, seconds: 1, frames: 0 },
          enabled: true,
          notes: '',
          actions: []
        }]
      }]
    };
    expect(() => parseLinkProject(invalid)).toThrow(/ID 重复/);
  });

  it('拒绝素材片段和 Cue 引用不存在的视觉图层', () => {
    const project = createEmptyLinkProject('图层引用');
    expect(() => parseLinkProject({
      ...project,
      mediaAssets: [{ id: 'asset', name: '图片', kind: 'image', folderId: null, relativePath: 'assets/media/a.png', sha256: 'a'.repeat(64), byteLength: 1, width: 100, height: 100 }],
      rundown: [{
        id: 'item',
        title: '节目',
        enabled: true,
        notes: '',
        visualLayers: [{ id: 'layer', name: '图层 1', visible: true, locked: false }],
        referenceMediaClips: [{ id: 'clip', assetId: 'asset', startTimecode: { hours: 0, minutes: 0, seconds: 0, frames: 0 }, durationMs: 1_000, label: '图片', layerId: 'missing' }],
        cues: []
      }]
    })).toThrow(/不存在的图层/);
  });

  it('rejects out-of-range frames and external asset paths', () => {
    const project = createEmptyLinkProject('非法字段');
    const invalid = {
      ...project,
      timebase: { frameRate: '24', mode: 'per-item-reset' },
      rundown: [{
        id: 'item',
        title: '节目',
        notes: '',
        referenceAudio: {
          assetId: 'audio',
          relativePath: 'C:\\music\\song.wav',
          sha256: 'a'.repeat(64),
          durationMs: 1000
        },
        cues: [{
          id: 'cue',
          name: 'Cue',
          timecode: { hours: 0, minutes: 0, seconds: 1, frames: 24 },
          enabled: true,
          notes: '',
          actions: []
        }]
      }]
    };
    expect(() => parseLinkProject(invalid)).toThrow();
  });

  it('拒绝 29.97 drop-frame 被跳过的 00 和 01 帧号', () => {
    const project = createEmptyLinkProject('Drop Frame');
    expect(() => parseLinkProject({
      ...project,
      timebase: { frameRate: '29.97df', mode: 'per-item-reset' },
      rundown: [{
        id: 'item',
        title: '节目',
        notes: '',
        cues: [{
          id: 'cue',
          name: '非法帧',
          timecode: { hours: 0, minutes: 1, seconds: 0, frames: 0 },
          enabled: true,
          notes: '',
          actions: []
        }]
      }]
    })).toThrow(/drop-frame/);
  });

  it('MSC 要求显式 Command Format 且拒绝缺少参数定义的命令', () => {
    const base = {
      id: 'msc',
      label: 'MSC',
      kind: 'midi.showControl',
      portProfileId: 'p1-output',
      deviceId: 0x7f,
      commandFormat: 0x7f
    };
    expect(linkActionSchema.parse({ ...base, command: 'go' })).toMatchObject({ commandFormat: 0x7f, command: 'go' });
    expect(() => linkActionSchema.parse({ ...base, commandFormat: undefined, command: 'go' })).toThrow();
    expect(() => linkActionSchema.parse({ ...base, command: 'timedGo' })).toThrow();
    expect(() => linkActionSchema.parse({ ...base, command: 'set' })).toThrow();
  });

  it('P1 一键播放使用显式 MIDI 触发且 Note 必须定义释放时长', () => {
    const trigger = {
      id: 'p1-start', label: 'P1 播放', kind: 'p1.midiNotePulse', portProfileId: 'p1-output',
      channel: 1, note: 60, velocity: 127, durationMs: 80
    };
    expect(p1StartTriggerSchema.parse(trigger)).toEqual(trigger);
    expect(() => p1StartTriggerSchema.parse({ ...trigger, durationMs: 0 })).toThrow();
    expect(() => p1StartTriggerSchema.parse({ ...trigger, kind: 'obs.setProgramScene' })).toThrow();
  });

  it('OBS 显示 Cue 必须有明确时长且只能管理一个显示来源', () => {
    const project = createEmptyLinkProject('OBS 时间片段');
    const cue = {
      id: 'obs', name: '机位', timecode: { hours: 0, minutes: 0, seconds: 0, frames: 0 },
      enabled: true, notes: '', layerId: 'layer', actions: [
        { id: 'show-a', label: '显示 A', kind: 'obs.setSceneItemEnabled' as const, sceneName: '输出', sourceName: 'A', enabled: true }
      ]
    };
    const item = { id: 'item', title: '节目', enabled: true, notes: '', visualLayers: [{ id: 'layer', name: '图层', visible: true, locked: false }], referenceMediaClips: [], cues: [cue] };
    expect(() => parseLinkProject({ ...project, rundown: [item] })).toThrow(/缺少 durationMs/);
    expect(() => parseLinkProject({
      ...project,
      rundown: [{ ...item, cues: [{ ...cue, durationMs: 1_000, actions: [...cue.actions, { ...cue.actions[0], id: 'show-b', sourceName: 'B' }] }] }]
    })).toThrow(/只能包含一个/);
    expect(() => parseLinkProject({
      ...project,
      rundown: [{ ...item, cues: [{ ...cue, layerId: undefined, durationMs: 1_000 }] }]
    })).toThrow(/还没分配视觉图层/);
    expect(() => parseLinkProject({
      ...project,
      rundown: [{
        ...item,
        visualLayers: [...item.visualLayers, { id: 'layer-2', name: '图层 2', visible: true, locked: false }],
        cues: [
          { ...cue, durationMs: 1_000 },
          { ...cue, id: 'obs-2', layerId: 'layer-2', durationMs: 1_000, actions: [{ ...cue.actions[0], id: 'show-c' }] }
        ]
      }]
    })).toThrow(/同一 OBS 来源不能.*同时显示/);
  });

  it('媒体素材和参考片段必须使用工程内资源并保持引用完整', () => {
    const project = createEmptyLinkProject('素材工程');
    const asset = {
      id: 'asset-video',
      name: '开场参考画面',
      kind: 'video' as const,
      relativePath: 'assets/reference-media/video.mp4',
      sha256: 'b'.repeat(64),
      byteLength: 1024,
      durationMs: 5_000,
      width: 1920,
      height: 1080
    };
    const valid = parseLinkProject({
      ...project,
      mediaAssets: [asset],
      rundown: [{
        id: 'item',
        title: '节目',
        notes: '',
        referenceMediaClips: [{
          id: 'clip',
          assetId: asset.id,
          label: asset.name,
          startTimecode: { hours: 0, minutes: 0, seconds: 2, frames: 0 },
          durationMs: asset.durationMs
        }],
        cues: []
      }]
    });
    expect(valid.rundown[0]?.referenceMediaClips[0]?.assetId).toBe(asset.id);
    expect(valid.rundown[0]?.referenceMediaClips[0]?.sourceOffsetMs).toBeUndefined();
    expect(valid.rundown[0]?.referenceMediaClips[0]?.embeddedAudioEnabled).toBeUndefined();
    expect(valid.rundown[0]?.referenceMediaClips[0]?.canvasTransform).toEqual({ x: 0.5, y: 0.5, scale: 1, scaleX: 1, scaleY: 1, rotation: 0 });
    expect(() => parseLinkProject({
      ...valid,
      mediaAssets: []
    })).toThrow(/引用不存在的素材/);
    expect(() => parseLinkProject({
      ...valid,
      rundown: [{ ...valid.rundown[0], visualLayers: [{ id: 'layer', name: '画面', visible: true, locked: false }] }]
    })).toThrow(/还没分配视觉图层/);
  });

  it('资源文件夹必须保持父级、素材引用和无环层级完整', () => {
    const project = createEmptyLinkProject('资源文件夹');
    const asset = {
      id: 'asset-image',
      name: '测试图',
      kind: 'image' as const,
      folderId: 'child',
      relativePath: 'assets/reference-media/test.png',
      sha256: 'd'.repeat(64),
      byteLength: 1_024,
      width: 1920,
      height: 1080
    };
    const valid = parseLinkProject({
      ...project,
      mediaFolders: [
        { id: 'root', name: '演出', parentId: null },
        { id: 'child', name: '开场', parentId: 'root' }
      ],
      mediaAssets: [asset]
    });
    expect(valid.mediaAssets[0]?.folderId).toBe('child');
    expect(() => parseLinkProject({
      ...valid,
      mediaFolders: [
        { id: 'root', name: '演出', parentId: 'child' },
        { id: 'child', name: '开场', parentId: 'root' }
      ]
    })).toThrow(/循环/);
    expect(() => parseLinkProject({ ...valid, mediaFolders: [] })).toThrow(/不存在的文件夹/);
  });
});
