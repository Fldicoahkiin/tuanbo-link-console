import { expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, serializeLinkProject, type StageInventory } from '@tb/schema';
import { demoDesk, deskPatchIssue, deskEditCommand } from './desk';
import { deskGroups, deskStageRows, importDeskStage, type DeskMapping } from './desk-stage-import';

const rig = demoDesk();
const f = { id: 101, name: 'A', type: 'Wash', instances: 1, patches: ['513'], position: { x: 12, y: -6, z: 4 }, rotation: null };
const stage: StageInventory = {
  fixtures: [f, { ...f, id: 102, patches: ['2.101'] }], presets: [], warnings: [],
  candidates: [{ source: 'group', group: 3, name: '后排', ids: [101, 102] },
    { source: 'group', group: 4, name: '后排', ids: [101] }]
};
const map = new Map<string, DeskMapping>([['Wash', { profile: rig.profiles[1]!.id, mount: 'hanging' }]]);
it('按灯号、灯型、单元数和配接核对 MA 3D，位置取自本机，配接与灯组取自控台', () => {
  const head = { ...f, name: '模型', position: { x: 6, y: 4, z: 5 }, patches: ['2.001'] };
  const rows = deskStageRows(rig, { ...stage, fixtures: [{ ...f, position: null }, stage.fixtures[1]!] }, 1,
    { show: '本机', fixtures: [head, { ...head, id: 111 }] });
  expect(rows[0]).toMatchObject({ reason: '', source: { name: 'A', patches: ['513'], position: head.position } });
  expect(rows[1]?.reason).toContain('本机没有');
  const next = importDeskStage(rig, [rows[0]!], map);
  expect(next.fixtures.at(-1)).toMatchObject({ id: '101', universe: 2, address: 1, ...head.position, group: 'G3 · 后排' });
  expect(f.position.x).toBe(12);
  for (const change of [{ type: 'Spot' }, { type: '' }, { instances: 2 }, { position: null },
    { patches: [] }, { patches: ['2.002'] }, { patches: ['513', '514'] }]) {
    const row = deskStageRows(rig, stage, 1, { show: '本机', fixtures: [{ ...head, ...change }] })[0]!;
    expect(row.reason).toBeTruthy();
    expect(() => importDeskStage(rig, [row], map)).toThrow('无法导入');
  }
});

it('在保留已有配接和场景的同时带入多个灯组，安装方向明确选择，新灯型需核对', () => {
  const rows = deskStageRows(rig, stage, 1);
  const copy = importDeskStage(rig, rows, map);
  expect(copy.fixtures.slice(0, rig.fixtures.length)).toEqual(rig.fixtures);
  expect(copy.scenes).toEqual(rig.scenes);
  expect(copy.width).toBeGreaterThanOrEqual(24);
  expect(copy.profiles).toHaveLength(rig.profiles.length + 1);
  expect(copy.profiles.at(-1)?.reviewed).toBe(false);
  expect(copy.fixtures.at(-2)).toMatchObject({ id: '101', x: 12, y: -6, z: 4, hanging: true, universe: 2, address: 1 });
  expect(copy.fixtures.at(-1)).toMatchObject({ universe: 2, address: 101 });
  expect(deskPatchIssue({ ...copy, fixtures: copy.fixtures.slice(-2) })).toContain('确认灯 101');
  const project = deskEditCommand(copy).execute(createEmptyLinkProject('导入'));
  const opened = parseLinkProject(JSON.parse(serializeLinkProject(project)));
  expect(opened.schemaVersion).toBe(23);
  expect(parseLinkProject({ ...opened, schemaVersion: 20 })).toEqual(opened);
  expect(deskGroups(opened.desk!.fixtures.at(-2)!)).toEqual(['G3 · 后排', 'G4 · 后排']);
  expect(deskGroups(opened.desk!.fixtures.at(-1)!)).toEqual(['G3 · 后排']);
  expect(deskStageRows(copy, stage, 1).every(row => row.reason === '灯号已存在')).toBe(true);
});

it.each([['0', 0, 1, 1], ['512', 1, 1, 512], ['512', 0, 2, 1], ['16384', 1, 32, 512], ['1.512', 0, 1, 512]] as const)(
  '地址 %s 按起点 %i 映射', (raw, base, universe, address) => {
    expect(deskStageRows(rig, { ...stage, fixtures: [{ ...f, patches: [raw] }] }, base)[0]?.patch).toEqual({ universe, address });
  }
);
it('缺位置、重复灯号、多地址、越界、无灯型、重叠都不能覆盖现有配接', () => {
  const rows = deskStageRows(rig, { ...stage, fixtures: [
    { ...f, position: null }, { ...f, id: 1 }, { ...f, patches: ['1', '2'] }, { ...f, patches: ['33.001'] }, { ...f, patches: [] },
    { ...f, position: { ...f.position, x: -51 } }
  ] }, 1);
  for (const row of rows) {
    expect(row.reason).toBeTruthy();
    expect(() => importDeskStage(rig, [row], map)).toThrow('无法导入');
  }
  expect(() => importDeskStage(rig, deskStageRows(rig, stage, 1), new Map())).toThrow('请核对');
  const from = (raw: string) => deskStageRows(rig, { ...stage, fixtures: [{ ...f, patches: [raw] }] }, 1);
  expect(() => importDeskStage(rig, from('1'), map)).toThrow('重叠');
  expect(() => importDeskStage(rig, from('1024'), map)).toThrow('超出');
  expect(rig.fixtures).toHaveLength(22);
});
