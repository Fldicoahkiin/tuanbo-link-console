import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { StageIdentify, StageInventory } from '@tb/schema';
import { StageIdentification } from './ma2-stage-identification';

it('认灯未启动完时按停止，保留停止操作，核对失败后可再次手动停止', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tbl-stage-ident-'));
  const identify = new StageIdentification();
  const request: StageIdentify = { token: '9afd40b2-a936-4eba-a14c-2be92906f131', ids: [1], walk: false, level: 5 };
  const inventory: StageInventory = {
    fixtures: [{ id: 1, name: 'A', type: 'Wash', patches: [], instances: 1, dimmerInstances: [1], position: null, rotation: null }],
    presets: [],
    candidates: [],
    warnings: [],
  };
  let start!: (result: string) => void;
  const receipt = new Promise<string>((resolve) => {
    start = resolve;
  });
  let releaseCount = 0;
  const release = () => Promise.resolve(++releaseCount === 1 ? 'missing' : 'released');
  try {
    await mkdir(join(directory, 'importexport'));
    const starting = identify.start(request, inventory, directory, () => receipt, release);
    const stopped = identify.stop();
    expect(releaseCount).toBe(0);
    start('started');
    const first = await starting;
    expect(first.checkAfterMs).toBe(2500);
    await expect(stopped).rejects.toThrow('没有确认');
    await expect(identify.stop()).resolves.toBe('released');
    await expect(identify.stop()).resolves.toBe('idle');
    expect(releaseCount).toBe(2);
    let observed = 'active';
    const next = await identify.start(
      request,
      inventory,
      directory,
      () => Promise.resolve('started'),
      () => Promise.resolve(observed),
    );
    await expect(identify.read(first.id)).resolves.toBe('superseded');
    await expect(identify.read(next.id)).resolves.toBe('active');
    observed = '';
    await expect(identify.read(next.id)).rejects.toThrow('onPC 未返回认灯状态');
    observed = 'ended';
    await expect(identify.read(next.id)).resolves.toBe('showChanged');
    await expect(identify.stop()).resolves.toBe('showChanged');
    await expect(identify.stop()).resolves.toBe('idle');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
