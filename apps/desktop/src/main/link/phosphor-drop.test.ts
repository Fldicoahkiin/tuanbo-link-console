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

it.runIf(process.platform === 'win32')('面板选择必须收到同一请求和面板的可见回执，不能与素材拖放混用', async () => {
  const bridge = new PhosphorDropBridge(() => { throw new Error('不应创建拖放'); }, error => { throw error; });
  await bridge.listen();
  const client = connect(bridge.path);
  try {
    await once(client, 'connect');
    client.setEncoding('utf8');
    client.write('{"panels":1}\n');
    const select = () => bridge.showPanel('Presets');
    const read = once(client, 'data');
    let result: Promise<void> | undefined;
    await expect.poll(() => {
      try { result = select(); return true; }
      catch (error) { if (String(error).includes('还未就绪')) return false; throw error; }
    }).toBe(true);
    const message = JSON.parse(String((await read)[0])) as { id: string; title: string };
    expect(message.title).toBe('Presets');
    client.write(JSON.stringify({ ...message, visible: true }) + '\n');
    await result;
    const refusal = once(client, 'data');
    const denied = select();
    const request = JSON.parse(String((await refusal)[0])) as { id: string; title: string };
    client.write(JSON.stringify({ ...request, visible: false }) + '\n');
    await expect(denied).rejects.toThrow('面板没有打开');
  } finally { client.destroy(); bridge.close(); }
});
