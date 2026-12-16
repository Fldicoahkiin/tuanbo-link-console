import { lightingDeskSchema, type DeskFixture, type LightingDesk, type StageInventory } from '@tb/schema';

export type DeskMapping = { profile: string; mount: '' | 'floor' | 'hanging' };
export function deskGroups(f: DeskFixture): string[] {
  return [f.group, ...(f.otherGroups ?? [])];
}

function addressOf(patches: string[], base: 0 | 1) {
  if (patches.length !== 1) return null;
  const raw = patches[0]!.trim();
  const pair = /^(\d+)\.(\d+)$/.exec(raw);
  const offset = /^\d+$/.test(raw) ? Number(raw) - base : -1;
  const universe = pair ? Number(pair[1]) : Math.floor(offset / 512) + 1;
  const address = pair ? Number(pair[2]) : offset % 512 + 1;
  return universe >= 1 && universe <= 32 && address >= 1 && address <= 512 ? { universe, address } : null;
}

export function deskStageRows(rig: LightingDesk, source: StageInventory, base: 0 | 1) {
  const used = new Set(rig.fixtures.map(f => f.id));
  const members = new Map<number, string[]>();
  for (const g of source.candidates) {
    if (g.source !== 'group' || !g.group) continue;
    const name = ('G' + g.group + ' · ' + (g.name.trim() || '未命名')).slice(0, 100).trim();
    for (const id of new Set(g.ids)) {
      const groups = members.get(id) ?? [];
      groups.push(name);
      members.set(id, groups);
    }
  }
  return source.fixtures.map(f => {
    const id = String(f.id);
    const type = (f.typeNumber ? '#' + f.typeNumber + ' ' : '') + (f.type.trim() || '未命名灯型 ' + id);
    const patch = addressOf(f.patches, base);
    const position = f.position;
    const groups = members.get(f.id) ?? [];
    const reason = used.has(id) ? '灯号已存在' : !position ? '缺少灯位' :
      Math.abs(position.x) > 50 || Math.abs(position.y) > 50 || position.z < 0 || position.z > 50 ? '超出舞台范围' :
      f.patches.length > 1 ? '有多个地址，请手动配接' :
      !patch ? '地址缺失或超出 32 域' : groups.length > 513 ? '所属灯组过多' : '';
    return { id, type, patch, groups, source: f, reason };
  });
}

type Row = ReturnType<typeof deskStageRows>[number];

export function importDeskStage(rig: LightingDesk, rows: Row[], mapping: ReadonlyMap<string, DeskMapping>) {
  if (!rows.length) throw new Error('请先选择可导入的灯。');
  if (rig.fixtures.length + rows.length > 512) throw new Error('一共可配 512 台灯，请减少选择。');
  const profiles = [...rig.profiles], fixtures = [...rig.fixtures];
  const copies = new Map<string, string>();
  let { width, depth } = rig;
  for (const { id, patch, source, type, groups, reason } of rows) {
    if (reason || !patch || !source.position) throw new Error('灯 ' + id + ' 无法导入。' + reason);
    const selection = mapping.get(type);
    const p = rig.profiles.find(profile => profile.id === selection?.profile);
    if (!selection?.mount || !p) throw new Error('请核对 ' + type + ' 的灯型和安装方向。');
    let profile = copies.get(type);
    if (!profile) {
      let n = profiles.length + 1;
      while (profiles.some(p => p.id === 'ma2-' + n)) n++;
      profile = 'ma2-' + n;
      copies.set(type, profile);
      profiles.push({ ...p, id: profile, name: ('MA2 ' + n + ' · ' + type + ' · ' + p.name).slice(0, 100), reviewed: false });
    }
    const { x, y, z } = source.position;
    width = Math.max(width, Math.min(100, Math.ceil(Math.abs(x) * 2 + 1)));
    depth = Math.max(depth, Math.min(100, Math.ceil(Math.abs(y) * 2 + 1)));
    fixtures.push({ id, ...patch, x, y, z, profile, group: groups[0] ?? 'MA2 未分组',
      ...(groups.length > 1 && { otherGroups: groups.slice(1) }),
      hanging: selection.mount === 'hanging', pitch: 0, yaw: 0 });
  }
  if (profiles.length > 512) throw new Error('灯库已满，无法再增加灯型。');
  const result = lightingDeskSchema.safeParse({ ...rig, fixtures, profiles, width, depth });
  if (!result.success) throw new Error(result.error.issues[0]!.message);
  return result.data;
}
