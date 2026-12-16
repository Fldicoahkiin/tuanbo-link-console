import { connect } from 'node:net';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { PhosphorDropBridge } from './phosphor-drop';
import type { PhosphorDropOffer } from '@tb/schema';

it.runIf(process.platform === 'win32')('Phosphor 只在轨道接收后准备片段，同一拖动只接受一次', async () => {
  let ready!: (value: PhosphorDropOffer) => void;
  const offer = new Promise<PhosphorDropOffer>(resolve => { ready = resolve; });
  const failed: Error[] = [];
  const bridge = new PhosphorDropBridge(ready, error => failed.push(error));
  await bridge.listen();
  const client = connect(bridge.path);
  try {
    client.setEncoding('utf8');
    client.write('{"x":100,');
    client.write('"y":250}\n');
    const point = await offer;
    expect(point).toMatchObject({ x: 100, y: 250 });
    const request = once(client, 'data');
    const result = bridge.accept(point.id);
    expect(() => bridge.accept(point.id)).toThrow('结束');
    expect(await request).toEqual(['accept\n']);
    client.write('{"column":3,"layer":"54","label":"粒子"}\n');
    await expect(result).resolves.toEqual({ column: 3, layer: '54', label: '粒子' });
    expect(failed).toEqual([]);
  } finally {
    client.destroy();
    bridge.close();
  }
});
