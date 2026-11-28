import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stageSaveSchema, type LightingScore, type StagePlan, type UnfinishedStage } from '@tb/schema';
import { readStageDraft } from './ma2-stage-service';

it('暂存的正视图输入保留空纵深，只能在本机恢复，不能作为实时或正式写回请求', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tbl-stage-input-'));
  const draft = join(directory, 'draft.json'), source = join(directory, 'venue.show.gz');
  const plan: StagePlan = { version: 1, rows: [], audience: null };
  const unfinished: UnfinishedStage = { chosen: 14, selection: [26, 14], view: 'front', fixtures: [
    { id: 14, fields: { unit: 'm', x: '0', y: '', z: '4.150', rotation: { x: '', y: '-90', z: '0' } } },
  ] };
  const token = '5fd80af7-1a81-4c5f-8242-636e1b666e9e';
  try {
    await writeFile(draft, JSON.stringify({ plan, unfinished }));
    expect(await readStageDraft(draft, source, 'hash')).toEqual({ plan, unfinished });
    expect(stageSaveSchema.safeParse({ token, plan, unfinished, write: false }).success).toBe(true);
    for (const action of [{ write: true }, { write: false, live: true }]) {
      expect(stageSaveSchema.safeParse({ token, plan, unfinished, ...action }).success).toBe(false);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('本机改过灯排顺序时，继续用本机灯位，沿用动作时仍按原始成员识别灯排', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tbl-stage-score-'));
  const local = join(directory, 'draft.json'), source = join(directory, 'venue.show.gz'), sidecar = join(directory, 'venue.stage.json');
  const plan: StagePlan = { version: 1, audience: null, rows: [{
    name: '地排', unit: 'm', checked: true,
    fixtures: [32, 33, 34].map((id, x) => ({ id, position: { x, y: 0, z: 0 }, rotation: null, source: 'row' })),
  }] };
  const score: LightingScore = { brief: '按排内顺序逐台点亮', rows: [32], bpm: 120, level: 30,
    phrases: [{ movement: 'rowOrder', beats: 1, repeat: 1 }] };
  const origin = { version: 1, showHash: 'original', plan };
  const reordered = { ...plan, rows: plan.rows.map(row => ({ ...row, fixtures: [...row.fixtures].reverse() })) };
  const template = { score, members: [[32, 33, 34]] };
  try {
    await writeFile(sidecar, JSON.stringify({ ...origin, material: { score } }));
    expect(await readStageDraft(local, source, 'original')).toEqual({ plan, previousScore: template });
    await writeFile(local, JSON.stringify(reordered));
    expect(await readStageDraft(local, source, 'original')).toEqual({ plan: reordered, previousScore: template });
    const different = await readStageDraft(local, source, 'another');
    expect(different.warning).toContain('另一份 Show');
    expect(different.plan).toEqual(reordered);
    expect(different.previousScore).toBeUndefined();
    await writeFile(sidecar, JSON.stringify({ ...origin, plan: reordered, previousScore: template }));
    expect(await readStageDraft(local, source, 'original')).toEqual({ plan: reordered, previousScore: template });
    await writeFile(sidecar, JSON.stringify({ ...origin, material: { score: { ...score, rows: [101] } } }));
    const missing = await readStageDraft(local, source, 'original');
    expect(missing.warning).toContain('选灯记录不完整');
    expect(missing.plan).toEqual(reordered);
    expect(missing.previousScore).toBeUndefined();
    await writeFile(sidecar, JSON.stringify(origin));
    expect(await readStageDraft(local, source, 'original')).toEqual({ plan: reordered });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
