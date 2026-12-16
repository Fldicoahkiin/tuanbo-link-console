import { groupPixel, pixelStageSchema, type LinkProject, type PixelDestination, type PixelGroup, type PixelOutputTrack, type PixelStage, type PixelTrack } from '@tb/schema';
import type { LinkCommand } from './link-command';
import { withSchemaVersion } from './project-schema-version';

const stagePoints = new WeakMap<PixelStage, NonNullable<PixelTrack['points']>>();
export function resolvePixelStage(track: PixelTrack, stage: PixelStage | undefined): PixelOutputTrack {
  if (!track.useStage || !stage) return track;
  let points = stagePoints.get(stage);
  if (!points) {
    points = [];
    for (const group of stage.groups) for (let i = 0; i < group.width * group.height; i++) {
      const { x, y } = groupPixel(group, i);
      points.push([x, y, 0]);
    }
    stagePoints.set(stage, points);
  }
  return { width: stage.width, height: stage.height, points, groups: stage.groups, cues: track.cues };
}

/** Selecting the shared stage is explicit for existing songs. Their original layout remains stored. */
export function setPixelStageCommand(itemId: string, stage: PixelStage): LinkCommand {
  const parsed = pixelStageSchema.parse(stage);
  return { id: crypto.randomUUID(), label: '保存灯箱舞台',
    execute(project: LinkProject) {
      if (!project.rundown.some(item => item.id === itemId)) throw new Error('找不到这首节目');
      const ids = new Set(parsed.groups.map(group => group.id));
      const used = project.rundown.find(item => item.pixelTrack?.cues.some(cue => cue.targetGroup && !ids.has(cue.targetGroup)));
      if (used) throw new Error('「' + used.title + '」仍在使用要移除的灯组，请先更换作用灯组');
      return withSchemaVersion({ ...project, pixelStage: parsed, updatedAt: new Date().toISOString(),
        rundown: project.rundown.map(item => item.id === itemId ? { ...item, pixelTrack: {
          ...(item.pixelTrack ?? { width: stage.width, height: stage.height, cues: [] }), useStage: true
        } } : item) });
    },
    undo(before) { return before; }
  };
}

export function groupDestination(group: PixelGroup, destination: PixelDestination) {
  const binding = group.port === 1 ? destination : destination.bindings?.find(entry => entry.port === group.port);
  if (!binding) throw new Error(group.name + '：请在本机灯箱输出设置中绑定端口 ' + group.port);
  const last = groupPixel(group, group.width * group.height - 1);
  if (last.universe > binding.universes) throw new Error(group.name + '：灯箱超过本机指定的输出范围，请检查端口 ' + group.port);
  return binding;
}
