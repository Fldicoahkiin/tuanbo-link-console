import { expect, it } from 'vitest';
import { createEmptyLinkProject, createLightingDocument, ma2CatalogReadRequestSchema, rundownItemSchema, type Ma2Catalog } from '@tb/schema';
import { filterInventory, inventoryRows } from './ma2-timeline-inventory';

const project = createEmptyLinkProject('灯光');
project.rundown.push(rundownItemSchema.parse({ id: 'song', title: '开场',
  playback: { volume: 100, startMs: 0, endMs: 0, mtcOffsetMs: 60001, shortcut: '' },
  lighting: { ...createLightingDocument(), timelineDestination: { timecode: 5, sequence: 10, name: '下一首', executor: '1.101' } }
}));
const entries = [1, 2, 3, 4, 5, 6].map(target => ({ target, name: '开场', ...(target === 4 ? { internal: true as const } : {}) }));
const catalog: Ma2Catalog = {
  readAt: new Date().toISOString(), directory: { show: '直播', version: '3.3.4', generation: '1', entries },
  entries: entries.slice(0, 5).map(({ target, name }) => ({
    target, name, offset: target <= 2 ? '1800' : String(target), error: target === 3 ? '读取失败' : null,
    slot: 'TC Slot 2', frameFormat: '30 FPS', eventCount: 0, events: [], warnings: [],
    inventory: { fingerprint: 'a'.repeat(64), tracks: 0, executors: [], sequences: [], actions: [] }
  }))
};

it('同起点和预留编号单列，漏读、失败、选曲辅助线都不算无事件或未引用', () => {
  const rows = inventoryRows(project, catalog, {});
  expect(rows[0]?.usage).toContain('同起点');
  expect(rows[4]?.usage).toContain('预留');
  expect(rows[3]?.fingerprint).toBeUndefined();
  const ids = (filter: string) => filterInventory(rows, filter, '', '编号').map(row => row.target);
  expect(ids('本工程未引用')).toEqual([]);
  expect(ids('起点重复')).toEqual([1, 2]);
  expect(ids('没读清')).toEqual([3, 6]);
  expect(ids('无事件')).toEqual([1, 2, 5]);
});

it('同名不算引用，内容变化后旧标记失效，目录不可靠时关闭整理', () => {
  const value = structuredClone(catalog);
  value.entries[1]!.offset = '999';
  const rows = inventoryRows(project, value, { 2: { mark: '暂不用', fingerprint: 'b'.repeat(64) } });
  expect(rows[1]).toMatchObject({ unrelated: true, mark: null });
  expect(inventoryRows(project, { ...value, sourceUnverified: true }, {}).every(row => !row.fingerprint && !row.unrelated)).toBe(true);
});

it('整理请求不能与工程保存、部分读取和选曲检查混用', () => {
  const input = { dataDirectory: 'ma2', inventory: true, progressId: crypto.randomUUID() };
  expect(ma2CatalogReadRequestSchema.safeParse(input).success).toBe(true);
  for (const extra of [{ projectPath: 'project.tblink' }, { targets: [1] }, { checkMtcFor: [1] }]) {
    expect(ma2CatalogReadRequestSchema.safeParse({ ...input, ...extra }).success).toBe(false);
  }
});

it('工程上次读取的目录能看起始码和事件数，完整扫描前不下未引用结论也不能标记', () => {
  const saved = structuredClone(catalog);
  delete saved.entries[0]!.inventory;
  const rows = inventoryRows(project, saved, {}, 'project');
  expect(rows[0]).toMatchObject({ start: 1800, count: 0, issue: '' });
  expect(rows.every(row => !row.fingerprint && !row.unrelated)).toBe(true);
  expect(inventoryRows(project, saved, {})[0]?.issue).toBe('还没读到内容');
});
