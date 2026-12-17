import { connect } from 'node:net';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { PhosphorColumns } from './phosphor-columns';
import { ChosenPaths } from './chosen-paths';
import { PhosphorDropBridge } from './phosphor-drop';
import type { PhosphorDropOffer } from '@tb/schema';

it.runIf(process.platform === 'win32')('Phosphor 只在轨道接收后准备片段，同一拖动只接受一次', async () => {
  let ready!: (value: PhosphorDropOffer) => void;
  const offer = new Promise<PhosphorDropOffer>(resolve => { ready = resolve; });
  const failed: Error[] = [];
  const chosen = new ChosenPaths('未选择');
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
    const result = bridge.accept(point.id, chosen);
    expect(() => bridge.accept(point.id, chosen)).toThrow('结束');
    expect(await request).toEqual(['accept\n']);
    client.write('{"column":3,"layer":"54","label":"粒子"}\n');
    await expect(result).resolves.toEqual({ column: 3, layer: '54', label: '粒子' });
    expect(failed).toEqual([]);
  } finally {
    client.destroy();
    bridge.close();
  }
});

it.runIf(process.platform === 'win32')('Phosphor 顶栏发来播放头请求，当前节目确认后才准备整列', async () => {
  let resolve!: (value: PhosphorDropOffer) => void;
  const promise = new Promise<PhosphorDropOffer>(accept => { resolve = accept; });
  const bridge = new PhosphorDropBridge(resolve, error => { throw error; });
  await bridge.listen();
  const client = connect(bridge.path);
  try {
    client.setEncoding('utf8');
    client.write('{"placement":"playhead"}\n');
    const placement = await promise;
    expect(placement).toMatchObject({ placement: 'playhead' });
    expect(placement.id).toHaveLength(36);
    const request = once(client, 'data');
    const result = bridge.accept(placement.id, new ChosenPaths('未选择'));
    expect(await request).toEqual(['accept\n']);
    client.write('{"column":5,"label":"图层画面"}\n');
    await expect(result).resolves.toEqual({ column: 5, label: '图层画面' });
  } finally { client.destroy(); bridge.close(); }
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

it.runIf(process.platform === 'win32')('原版媒体卡在轨道接收后只登记这次拖入的图片或视频，保留其他文件的限制', async () => {
  let ready!: (value: PhosphorDropOffer) => void;
  const offer = new Promise<PhosphorDropOffer>(resolve => { ready = resolve; });
  const chosen = new ChosenPaths('未选择');
  const bridge = new PhosphorDropBridge(ready, error => { throw error; });
  await bridge.listen();
  const client = connect(bridge.path);
  const mediaPath = 'D:/舞台/返场.mp4';
  try {
    client.setEncoding('utf8');
    client.write('{"x":120,"y":300}\n');
    const point = await offer;
    expect(chosen.has(mediaPath)).toBe(false);
    const request = once(client, 'data');
    const result = bridge.accept(point.id, chosen);
    expect(await request).toEqual(['accept\n']);
    client.write(JSON.stringify({ mediaPath }) + '\n');
    await expect(result).resolves.toEqual({ mediaPath });
    expect(chosen.has(mediaPath)).toBe(true);
    expect(chosen.has('D:/舞台/其他视频.mp4')).toBe(false);
  } finally { client.destroy(); bridge.close(); }
});

it.runIf(process.platform === 'win32')('VJ 随工程保存重开，空档有回执，旧工程和手动接管后的请求不能串入新工程', async () => {
  const bridge = new PhosphorDropBridge(() => { throw new Error('不应创建拖放'); }, error => { throw error; });
  const start = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('不应另开窗口'));
  const edited = vi.fn(), save = vi.fn();
  const columns = new PhosphorColumns(bridge, start, edited, save);
  const first = crypto.randomUUID(), next = crypto.randomUUID();
  await columns.bind(first, 'show');
  expect(await columns.capture(first)).toBeNull();
  await bridge.listen();
  const client = connect(bridge.path);
  const exchange = async (send: () => Promise<unknown>, expected: object, result: object) => {
    const read = once(client, 'data');
    const response = send();
    const message = JSON.parse(String((await read)[0])) as { id: string };
    expect(message).toMatchObject(expected);
    client.write(JSON.stringify({ id: message.id, result }) + '\n');
    return response;
  };
  try {
    await once(client, 'connect');
    client.setEncoding('utf8');
    client.write('{"panels":1,"session":1}\n');
    await bridge.waitReady();
    await exchange(() => columns.open(), { op: 'restore', key: first, scene: null }, { restored: true });
    bridge.onEdit?.(first);
    bridge.onSave?.(first);
    expect(edited).toHaveBeenCalledWith(first);
    expect(save).toHaveBeenCalledTimes(1);
    const scene = '{"version":1,"layers":[{"id":9007199254740993}]}';
    expect(await exchange(() => columns.capture(first), { op: 'capture', key: first }, { scene })).toBe(scene);
    await exchange(() => columns.bind(next, 'show', scene), { op: 'restore', key: next, scene }, { restored: true });
    bridge.onEdit?.(first);
    bridge.onSave?.(first);
    expect(edited).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    await expect(columns.capture(first)).rejects.toThrow('工程已切换');
    const check = vi.fn();
    const screen = { key: '舞台屏', token: 'right' };
    const apply = { kind: 'apply' as const, output: '1', target: screen, width: 448, height: 960 };
    await expect(columns.screens({ sessionId: first, action: apply }, check)).rejects.toThrow('工程已切换');
    expect(check).not.toHaveBeenCalled();
    const setup = { canvasWidth: 1920, canvasHeight: 1080, first: null,
      screens: [{ ...screen, width: 1920, height: 1080, x: 1920, y: 0, main: false }],
      outputs: [{ id: '1', name: 'Output 1', screen: screen.key, width: 448, height: 960, open: false, fullscreen: false, enabled: true }] };
    const send = () => columns.screens({ sessionId: next, action: apply }, check);
    const message = { op: 'screen', key: next, action: apply };
    await expect(exchange(send, message, setup)).resolves.toEqual(setup);
    await expect(exchange(send, message, { ...setup, outputs: [{ ...setup.outputs[0], width: 1920 }] })).rejects.toThrow('大屏返回的设置与操作不一致');
    await expect(columns.screens({ sessionId: next, action: apply }, () => { throw new Error('正在播放'); })).rejects.toThrow('正在播放');
    expect(check).toHaveBeenCalledTimes(2);
    await columns.locate([{ column: 2 }], () => false, 'show', [], 0, true);
    await exchange(() => columns.locate([], () => true, 'show', [], 2300, true),
      { op: 'locate', key: next, targets: [], scope: [], positionMs: 2300, paused: true }, { selected: 0 });
    expect(start).not.toHaveBeenCalled();
  } finally { client.destroy(); bridge.close(); }
});
