import { expect, it } from 'vitest';
import type { StagePlan, StageRow } from '@tb/schema';
import { previewStageScore, resolveScoreSelection, scoreRowKey } from './useStageScoreDraft';

function row(name: string, ids: number[]): StageRow {
  return {
    name, unit: 'm', checked: true, siteChecked: false,
    fixtures: ids.map((id, x) => ({ id, position: { x, y: 0, z: 0 }, rotation: null, source: 'row' })),
  };
}

it('保留动作使用的灯排次序，排内沿用最新确认顺序', () => {
  const snake = row('响尾蛇', [32, 33, 34]);
  const beam = row('光束', [38, 39]);
  const selected = [beam, snake].map(scoreRowKey);
  const reordered = row('响尾蛇', [33, 32, 34]);
  expect(resolveScoreSelection([reordered, beam], selected)).toEqual([beam, reordered]);
  expect(snake.fixtures.map((f) => f.id)).toEqual([32, 33, 34]);
});

it('拆排、追加灯或撤回确认后，原动作不能沿用旧灯排', () => {
  const original = row('响尾蛇', [32, 33, 34]);
  const selected = [scoreRowKey(original)];
  for (const rows of [
    [row('响尾蛇', [32, 33]), row('散灯', [34])],
    [row('响尾蛇', [32, 33, 34, 35])],
    [{ ...original, checked: false }],
  ]) {
    expect(resolveScoreSelection(rows, selected)).toEqual([]);
  }
  expect(resolveScoreSelection([original], selected)).toEqual([original]);
});

it('候选编号沿用生成时的选排顺序，修改安装位置和拆排后重新核对', () => {
  const floor = (name: string, ids: number[]): StageRow => ({ ...row(name, ids), mount: 'floor' });
  const a = floor('响尾蛇', [32, 33]), b = floor('光束', [38, 39]);
  const plan: StagePlan = { version: 1, audience: null, rows: [a, b] };
  const draft = {
    brief: '两台的那排逐台亮', bpm: '120', level: '30', useFocusPresets: false, selected: [a, b].map(scoreRowKey),
    phrases: [{ movement: 'rowOrder' as const, rowCriteria: { mount: 'floor' as const, count: 2 }, repeat: 1, beats: 1 as const }],
    pending: [{ phraseIndex: 0, rows: [1, 2] }],
  };
  const preview = (rows: StageRow[]) => previewStageScore({ ...plan, rows }, draft, resolveScoreSelection(rows, draft.selected),
    { fixtures: [], candidates: [], presets: [], warnings: [] });
  expect(preview([b, a])?.choice?.candidates).toEqual([1, 2]);
  expect(preview([{ ...a, mount: 'flown' }, b])?.choice?.candidates).toEqual([2]);
  expect(preview([{ ...a, mount: 'flown' }, { ...b, mount: 'flown' }])?.reason).toContain('候选灯排的记录已有变化');
  expect(preview([floor('新排', [33]), b])?.reason).toContain('拆分');
  expect(preview([a, b])?.compiled).toBeUndefined();
});

it('预览可直接补观众侧，同图已有台口时按台口判断', () => {
  const fixtures = row('响尾蛇', [32, 35, 34]);
  const draft = {
    brief: '从观众左向右', bpm: '120', level: '35', selected: null, useFocusPresets: false,
    phrases: [{ movement: 'sweepRight' as const, beats: 1 as const, repeat: 1 }],
  };
  const preview = (audience: StagePlan['audience'], area?: StagePlan['area']) =>
    previewStageScore({ version: 1, rows: [fixtures], audience, ...(area && { area }) }, draft, [fixtures],
      { fixtures: [], candidates: [], presets: [], warnings: [] });
  expect(preview(null)?.needsAudience).toBe(true);
  expect(preview('left')).toMatchObject({ needsAudience: true, overlap: { row: 32, fixtures: [32, 35, 34], phraseIndex: 0 } });
  expect(preview('top')?.compiled?.steps.map(s => s.lit)).toEqual([[34], [35], [32], []]);
  const sideways = { unit: 'm' as const, frontLeft: { x: 0, y: 0 }, frontRight: { x: 0, y: 4 }, backPoint: { x: 3, y: 2 } };
  expect(preview('top', sideways)).toMatchObject({ needsAudience: false, overlap: { row: 32, fixtures: [32, 35, 34], phraseIndex: 0 } });
  expect(preview('top', sideways)?.reason).toContain('台口方向');
});

it('前后动作只比较同类灯排，选定以后翻转观众侧需要重新核对', () => {
  const floor = (name: string, id: number, y: number): StageRow => {
    const r = row(name, [id, id + 1]);
    return { ...r, mount: 'floor', fixtures: r.fixtures.map(f => ({ ...f, position: { ...f.position, y } })) };
  };
  const rows = [{ ...row('顶灯', [1, 2]), mount: 'flown' as const }, floor('前架', 32, 1), floor('后架', 38, 4)];
  const draft = {
    brief: '最靠近观众的地灯一起亮', bpm: '120', level: '35', selected: rows.map(scoreRowKey), useFocusPresets: false,
    phrases: [{ movement: 'together' as const, beats: 2 as const, repeat: 1, rowCriteria: { mount: 'floor' as const, depth: 'nearest' as const } }],
  };
  const inventory = { fixtures: [], candidates: [], presets: [], warnings: [] };
  const next = (audience: StagePlan['audience']) => previewStageScore({ version: 1, rows, audience },
    { ...draft, pending: [{ phraseIndex: 0, rows: [2, 3] }] }, rows, inventory);
  expect(next(null)).toMatchObject({ needsAudience: true, directionRows: [2, 3] });
  expect(next('left')?.needsAudience).toBe(true);
  expect(next('top')?.resolvedDepth).toEqual({ phraseIndex: 0, row: 3 });
  const pinned = { ...draft, phrases: draft.phrases.map(p => ({ ...p, row: 3 })) };
  expect(previewStageScore({ version: 1, rows, audience: 'bottom' }, pinned, rows, inventory)?.reason).toContain('更靠近观众');
  const proposal = { kind: 'chooseRows' as const, bpm: 120, level: 35, phrases: draft.phrases, choices: [{ phraseIndex: 0, rows: [2, 3] }] };
  const recheck = (current: StageRow[], audience: StagePlan['audience']) =>
    previewStageScore({ version: 1, rows: current, audience }, { ...pinned, proposal }, current, inventory);
  expect(recheck(rows, 'bottom')).toMatchObject({ depthChanges: [{ phraseIndex: 0, from: 3, row: 2 }], directionRows: [3, 2] });
  expect(recheck(rows, 'left')?.depthChanges).toEqual([]);
  expect(recheck([rows[0]!, floor('前架', 32, 4), rows[2]!], 'top')?.depthChanges).toEqual([]);
  expect(recheck([rows[0]!, floor('前架', 32, 5), rows[2]!], 'top')?.depthChanges).toEqual([{ phraseIndex: 0, from: 3, row: 2 }]);
  expect(previewStageScore({ version: 1, rows, audience: 'bottom' }, pinned, rows, inventory)?.depthChanges).toEqual([]);
});
