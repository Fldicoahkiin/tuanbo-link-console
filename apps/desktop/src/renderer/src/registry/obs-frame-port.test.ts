import { expect, it, vi } from 'vitest';
import { ObsFramePortReader } from './obs-frame-port';

it('每个读取保留画布尺寸，不积压请求，收到的像素与发送方转移前一致', async () => {
  const { port1, port2 } = new MessageChannel();
  const reader = new ObsFramePortReader(() => Promise.resolve(port2));
  const received = new Promise<number>(resolve => { port1.onmessage = (event: MessageEvent<number>) => resolve(event.data); });
  const first = reader.read(960);
  try {
    expect(await received).toBe(960);
    await expect(reader.read(480)).rejects.toThrow('未完成');
    const rgba = new Uint8Array([2, 9, 7, 255]);
    port1.postMessage({ width: 1, height: 1, rgba, sequence: 123, timestampNs: '450' }, [rgba.buffer]);
    expect(rgba.byteLength).toBe(0);
    const frame = await first;
    expect(frame.sequence).toBe(123);
    expect([...frame.rgba]).toEqual([2, 9, 7, 255]);
    port1.onmessage = ({ data }) => port1.postMessage({ error: String(data) });
    await expect(reader.read(480)).rejects.toThrow('480');
  } finally { reader.close(); port1.close(); }
});

it('端口意外关闭时结算在途读取，下一次能重新建立连接', async () => {
  const first = new MessageChannel(), next = new MessageChannel();
  const open = vi.fn().mockResolvedValueOnce(first.port2).mockResolvedValueOnce(next.port2);
  const reader = new ObsFramePortReader(open);
  first.port1.onmessage = () => first.port1.close();
  next.port1.onmessage = () => next.port1.postMessage({ error: '新连接' });
  try {
    await expect(reader.read()).rejects.toThrow('连接已关闭');
    await expect(reader.read()).rejects.toThrow('新连接');
    expect(open).toHaveBeenCalledTimes(2);
  } finally { reader.close(); first.port1.close(); next.port1.close(); }
});
