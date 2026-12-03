import { expect, it, vi } from 'vitest';
import { latestSchemaVersion } from '@tb/schema';
import { DevelopmentProjectFormat } from './development-project-format';

const old = { version: '0.5.22' };
const path = 'D:/qa/show.tblink';
const empty = { referenceAudio: {}, media: {} };

it('新后台直接报告可保存的格式，开发页面只在升级超出能力时拦下', async () => {
  const format = new DevelopmentProjectFormat();
  const inspect = vi.fn(() => Promise.resolve(empty));
  const host = { ...old, maxProjectSchemaVersion: latestSchemaVersion - 1 };
  await format.inspect(host, path, inspect);
  expect(inspect).not.toHaveBeenCalled();
  expect(format.wait(host.maxProjectSchemaVersion, host)).toBeNull();
  expect(format.wait(latestSchemaVersion, host)).toContain('保存已有修改');
});

it('未报告能力的后台只检查一次空工程，同版本号的开发后台按实际结果放行', async () => {
  const format = new DevelopmentProjectFormat();
  const inspect = vi.fn(() => Promise.resolve(empty));
  expect(format.wait(3, old)).toBeNull();
  await format.inspect({}, null, inspect);
  expect(inspect).not.toHaveBeenCalled();
  await Promise.all([format.inspect({}, path, inspect), format.inspect({}, path, inspect)]);
  await format.inspect({}, 'D:/elsewhere/show.tblink', inspect);
  expect(inspect).toHaveBeenCalledOnce();
  expect(inspect).toHaveBeenCalledWith(path, expect.objectContaining({ schemaVersion: latestSchemaVersion, rundown: [], mediaAssets: [] }));
  expect(format.wait(latestSchemaVersion, old)).toBeNull();
});

it('旧后台拒绝新版工程时保留原有格式，其他检查错误给出各自的原因', async () => {
  const format = new DevelopmentProjectFormat();
  await format.inspect({}, path, async () => { throw new Error('工程目录不可用'); });
  expect(format.wait(latestSchemaVersion, { version: 'development' })).toContain('工程目录不可用');
  await format.inspect({}, 'D:/elsewhere/show.tblink', async () => { throw new Error('操作未能完成：Invalid input（字段 schemaVersion）'); });
  expect(format.wait(latestSchemaVersion, old)).toContain('保存已有修改');
  expect(format.wait(2, old)).toBeNull();
});
