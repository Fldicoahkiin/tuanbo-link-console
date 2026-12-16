import { afterEach, expect, it, vi } from 'vitest';
import { toUserErrorMessage } from '@tb/core/link';
import { confirmObsWindow, localObsConnectFailure, waitForObsEndpoint } from './obs-startup';
afterEach(() => { vi.useRealTimers(); });
it('只检查本机监听进程，保留 PID 和创建时间，远程地址不探测本机窗口', async () => {
  const target = { pid: 142, creationTime: '134095188156123456' };
  const locate = vi.fn().mockResolvedValue(target), probe = vi.fn().mockResolvedValue('ready');
  await confirmObsWindow('ws://192.0.2.3:4455', 'helper', 1000, locate, probe);
  expect(locate).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
  await confirmObsWindow('ws://[::1]:4455', 'helper', 850, locate, probe);
  expect(probe.mock.calls).toEqual([['helper', target, 850]]);
  locate.mockResolvedValue(null);
  await expect(confirmObsWindow('ws://localhost:4455', 'helper', 1000, locate, probe)).rejects.toThrow('端口');
  expect(probe).toHaveBeenCalledTimes(1);
});

it.each([['missing', '还没找到'], ['denied', '权限'], ['changed', '更换'], ['unavailable', '运行'], ['timeout', '没有响应']])(
  '窗口检查 %s 时只提示一次，不重发', async (status, message) => {
    const locate = vi.fn().mockResolvedValue({ pid: 142, creationTime: '134095188156123456' });
    const probe = vi.fn().mockResolvedValue(status);
    await expect(confirmObsWindow('ws://127.0.0.1:4455', 'helper', 2000, locate, probe)).rejects.toThrow(message);
    expect(probe).toHaveBeenCalledOnce();
  });

it('等待本次启动的进程监听后才允许连接', async () => {
  const locate = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(42);
  await waitForObsEndpoint('ws://127.0.0.1:4455', 42, 2000, locate);
  expect(locate).toHaveBeenCalledTimes(2);
});
it('拒绝错误的端口归属和远程地址', async () => {
  await expect(waitForObsEndpoint('ws://127.0.0.1:4455', 42, 2000, vi.fn().mockResolvedValue(43))).rejects.toThrow('被另一个程序占用');
  await expect(waitForObsEndpoint('ws://192.168.1.2:4455', 42, 2000)).rejects.toThrow('本机');
});
it('自动和手动读到 OBS 已打开但无监听时，提示当前端口和两次确认，说明经界面翻译后保留', async () => {
  const address = 'ws://127.0.0.1:15791';
  const locate = vi.fn().mockResolvedValue(null);
  const running = vi.fn().mockResolvedValue(true);
  const message = await localObsConnectFailure(address, new Error('connect ECONNREFUSED 127.0.0.1:15791'), running, locate);
  expect(message).toMatch(/15791 端口没有响应.*WebSocket 服务器设置.*取消勾选.*确定.*再勾选.*确定.*重新连接/);
  expect(toUserErrorMessage(new Error(String(message)))).toBe(message);
  await expect(waitForObsEndpoint(address, 42, 1, locate, running)).rejects.toThrow(String(message));
  await expect(waitForObsEndpoint(address, 42, 1, locate, vi.fn().mockResolvedValue(false))).rejects.toThrow('已退出');
});
it('两种回环地址、真实进程退出、远程连接及鉴权错误分别判断', async () => {
  const running = vi.fn().mockResolvedValue(true), locate = vi.fn().mockResolvedValue(null);
  const refused = Object.assign(new Error(''), { code: 'ECONNREFUSED' });
  await expect(localObsConnectFailure('wss://[::1]', refused, running, locate)).resolves.toMatch(/443 端口/);
  await expect(localObsConnectFailure('ws://localhost:4455', Object.assign(new Error(''), { code: 1006 }), running, locate)).resolves.toMatch(/4455 端口/);
  running.mockResolvedValue(false);
  await expect(localObsConnectFailure('ws://localhost:4455', refused, running, locate)).resolves.toBeNull();
  locate.mockClear(); running.mockClear();
  await expect(localObsConnectFailure('ws://192.0.2.3:4455', refused, running, locate)).resolves.toBeNull();
  await expect(localObsConnectFailure('ws://localhost:4455', new Error('Authentication failed'), running, locate)).resolves.toBeNull();
  expect(locate).not.toHaveBeenCalled();
  expect(running).not.toHaveBeenCalled();
});
it('错误的监听者与 OBS 未监听有不同处理意见，真实 OBS 协议失败保留原始原因', async () => {
  const occupied = new Error('4461 端口不属于 OBS，已被另一个程序占用');
  const running = vi.fn(), failure = new Error('Server sent no subprotocol');
  await expect(localObsConnectFailure('ws://localhost:4461', failure, running, vi.fn().mockRejectedValue(occupied))).resolves.toContain(occupied.message);
  await expect(localObsConnectFailure('ws://localhost:4461', failure, running, vi.fn().mockResolvedValue(2928))).resolves.toBeNull();
  expect(running).not.toHaveBeenCalled();
});
