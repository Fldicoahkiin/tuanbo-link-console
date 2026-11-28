import { sameStagePoint } from '@tb/core/link';
import type { StagePlan, StageInventory } from '@tb/schema';

// onPC 3.7 silently ignores the entire Rotate3D command if one axis is outside ±180°.
function consoleAngle(degrees: number) {
  const angle = degrees % 360;
  if (angle > 180) return angle - 360;
  return angle < -180 ? angle + 360 : angle;
}

export function stagePoseEdits(before: StageInventory, targets: StagePlan['rows'][number]['fixtures']) {
  const existing = new Map(before.fixtures.map((f) => [f.id, f]));
  const steps: string[] = [];
  for (const f of targets) {
    const old = existing.get(f.id)!;
    const commands: string[] = [];
    if (!sameStagePoint(f.position, old.position))
      commands.push(`Move3D At ${f.position.x} ${f.position.y} ${f.position.z}`);
    const r = f.rotation;
    if (r && !sameStagePoint(r, old.rotation, true))
      commands.push(`Rotate3D At ${[r.x, r.y, r.z].map(consoleAngle).join(' ')}`);
    if (commands.length)
      steps.push(
        ['ClearSelection', 'Fixture ' + f.id, ...commands, 'ClearSelection']
          .map((c) => "gma.cmd('" + c + "');")
          .join(''),
      );
  }

  return steps;
}

export function verifyStage(
  actual: StageInventory,
  baseline: StageInventory,
  edited: Map<number, StagePlan['rows'][number]['fixtures'][number]>,
) {
  const byId = new Map(actual.fixtures.map((f) => [f.id, f]));
  if (byId.size !== baseline.fixtures.length) throw new Error('重新读取后灯具数量有变化，请重新打开源 Show');
  for (const old of baseline.fixtures) {
    const next = byId.get(old.id),
      change = edited.get(old.id);
    if (
      !next ||
      next.name !== old.name ||
      next.type !== old.type ||
      next.typeNumber !== old.typeNumber ||
      next.instances !== old.instances ||
      JSON.stringify(next.patches) !== JSON.stringify(old.patches) ||
      !sameStagePoint(next.position, change?.position ?? old.position)
    )
      throw new Error('灯号 ' + old.id + ' 的配接或位置与预期不一致，请重新打开源 Show。草图已保留。');
    const rotation = change?.rotation ?? old.rotation;
    if (!sameStagePoint(next.rotation, rotation, true)) {
      const angles = (r: typeof rotation) => r ? [r.x, r.y, r.z].join(' / ') + '°' : '未知';
      throw new Error('灯号 ' + old.id + ' 的安装朝向未核对通过。预期 X/Y/Z ' + angles(rotation) + '，onPC 中为 ' + angles(next.rotation) + '。');
    }
  }
}
