import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  ExternalProcessManager,
  type DetectedProcess,
  type ExternalProcessConfiguration,
  type ExternalProcessTools
} from './external-process-manager';

describe('ExternalProcessManager', () => {
  const obs = { ...configuration(), executablePath: resolve('OBS', 'bin', '64bit', 'obs64.exe') };
  const launchedObs = { ...processInfo(321), processName: 'obs64.exe', executablePath: obs.executablePath };
  it('本机自动连接和程序维护并发启动同一 OBS，只发出一个启动请求', async () => {
    const tools = fakeTools([]);
    tools.detectedAfterLaunch = [launchedObs];
    const manager = new ExternalProcessManager(tools, idleObs());
    const first = manager.start('obs', obs);
    const second = manager.start('obs', { ...obs, executablePath: obs.executablePath.toUpperCase() });
    const started = await Promise.all([first, second]);
    expect(tools.launchCount).toBe(1);
    expect(started[0]).toEqual(started[1]);
    expect(started[0]).toMatchObject({ status: 'running', pid: 321, owned: true });
  });

  it('并发启动其他 OBS 路径时说明冲突，保留第一项启动的实际进程', async () => {
    const tools = fakeTools([]);
    tools.detectedAfterLaunch = [launchedObs];
    const manager = new ExternalProcessManager(tools, idleObs());
    const first = manager.start('obs', obs);
    const other = manager.start('obs', { ...obs, executablePath: resolve('other', 'obs64.exe') });
    await expect(other).rejects.toThrow('另一个位置');
    expect(await first).toMatchObject({ pid: 321, owned: true });
    expect(tools.launchCount).toBe(1);
  });

  it('同一次启动失败同时报告给等待者，下一次显式启动可重新检查', async () => {
    const tools = fakeTools([]), manager = new ExternalProcessManager(tools, idleObs());
    const launch = tools.launch.bind(tools);
    let attempts = 0;
    const failure = new Error('启动失败');
    tools.launch = () => { attempts++; throw failure; };
    const attempted = await Promise.allSettled([manager.start('obs', obs), manager.start('obs', obs)]);
    const rejected = { status: 'rejected', reason: failure };
    expect(attempted).toEqual([rejected, rejected]);
    expect(attempts).toBe(1);
    tools.launch = launch;
    tools.detectedAfterLaunch = [launchedObs];
    expect(await manager.start('obs', obs)).toMatchObject({ pid: 321, owned: true });
    expect(tools.launchCount).toBe(1);
  });

  it('空闲 OBS 快照的旧路径不会盖掉后来确认的实际安装位置', async () => {
    const tools = fakeTools([]), manager = new ExternalProcessManager(tools, idleObs());
    const stale = { ...configuration(), executablePath: resolve('removed', 'obs64.exe') };
    const current = { ...configuration(), executablePath: resolve('OBS', 'bin', '64bit', 'obs64.exe') };
    const paths: Array<string | null> = [];
    tools.findByExecutable = path => {
      paths.push(path);
      return Promise.resolve<DetectedProcess[]>(path === current.executablePath ? [{ ...processInfo(406), executablePath: path, access: 'limited' }] : []);
    };
    await manager.refresh('obs', stale);
    await expect(manager.refresh('obs', current)).resolves.toMatchObject({ pid: 406, owned: false, executablePath: current.executablePath });
    expect(paths).toEqual([stale.executablePath, current.executablePath]);
    expect(tools.launchCount).toBe(0);
  });
  it('组件准备好了但联动台正在退出，不再创建新的 OBS 进程', async () => {
    const tools = fakeTools([]);
    const manager = new ExternalProcessManager(tools, idleObs(), () => { throw new Error('正在退出'); });
    await expect(manager.start('obs', configuration())).rejects.toThrow('正在退出');
    expect(tools.launchCount).toBe(0);
    expect(manager.getSnapshot('obs').pid).toBeNull();
  });
  it.each(['ma2', 'ma3d'] as const)('%s 已换安装位置，刷新和启动都复用实际窗口，保留原先的启动设置', async id => {
    const live = { ...processInfo(100), executablePath: 'D:\\3.3.4\\' + (id === 'ma2' ? 'gma2onpc.exe' : 'MA3D.exe') };
    const tools = fakeTools([]);
    const manager = new ExternalProcessManager(tools, idleObs());
    await manager.refresh(id, configuration());
    tools.findByExecutable = (path, program) => Promise.resolve(program === id || path === live.executablePath ? [live] : []);
    expect(await manager.refresh(id)).toMatchObject({ pid: 100, executablePath: live.executablePath, owned: false });
    expect(await manager.start(id, configuration())).toMatchObject({ pid: 100, owned: false });
    expect(tools.launchCount).toBe(0);
  });

  it('两个 onPC 版本都在运行且未选择其中之一时，不猜测也不再启动', async () => {
    const tools = fakeTools([processInfo(100), { ...processInfo(101), executablePath: 'D:\\MA\\gma2onpc.exe', windowTitle: '' }]);
    const manager = new ExternalProcessManager(tools, idleObs());
    await expect(manager.start('ma2', { ...configuration(), executablePath: 'D:\\other\\gma2onpc.exe' })).rejects.toThrow('多个安装位置');
    expect(tools.launchCount).toBe(0);
  });
  it('以管理员身份运行的 OBS 由识别组件认出后直接连接，不取得所有权也不再启动一个', async () => {
    const tools = fakeTools([{ ...processInfo(20980), access: 'limited' }]);
    const manager = new ExternalProcessManager(tools, idleObs());
    expect(await manager.start('obs', configuration())).toMatchObject({ pid: 20980, owned: false, status: 'running' });
    expect(manager.inspectionAccess('obs')).toBe('limited');
    expect(tools.launchCount).toBe(0);
    await expect(manager.stop('obs', 100)).rejects.toThrow('不是这次由联动台启动');
    expect(tools.closedPids).toEqual([]);
  });
  it('识别方式跟着当前进程走：OBS 换成普通方式重开后是完整识别，退出后不再报告', async () => {
    const tools = fakeTools([{ ...processInfo(20980), access: 'limited' }]);
    const manager = new ExternalProcessManager(tools, idleObs());
    await manager.refresh('obs', configuration());
    expect(manager.inspectionAccess('obs')).toBe('limited');
    tools.detectedBeforeLaunch = [{ ...processInfo(30000), startTime: '2026-10-25T08:00:00.0000000Z' }];
    await manager.refresh('obs', configuration());
    expect(manager.inspectionAccess('obs')).toBe('full');
    tools.detectedBeforeLaunch = [];
    await manager.refresh('obs', configuration());
    expect(manager.getSnapshot('obs').pid).toBeNull();
    expect(manager.inspectionAccess('obs')).toBeNull();
  });
  it('同名程序连识别组件也核对不了时明确说明，不再启动第二个', async () => {
    const tools = fakeTools([]);
    tools.unverifiablePids = [20980];
    const manager = new ExternalProcessManager(tools, idleObs());
    await expect(manager.start('obs', { ...configuration(), executablePath: 'C:\\OBS\\bin\\64bit\\obs64.exe' })).rejects.toThrow('另一个 Windows 账户');
    expect(tools.launchCount).toBe(0);
    expect(manager.getSnapshot('obs')).toMatchObject({ status: 'error', pid: null, owned: false });
    expect(manager.getSnapshot('obs').error).toContain('PID 20980');
  });
  it('程序被设为总是以管理员身份运行时，启动失败说明请用户自己打开再连接，不提权', async () => {
    const tools = fakeTools([]);
    tools.launch = () => {
      queueMicrotask(() => tools.child.emit('error', Object.assign(new Error('spawn C:\\OBS\\obs64.exe EACCES'), { code: 'EACCES' })));
      return tools.child as unknown as ChildProcess;
    };
    const manager = new ExternalProcessManager(tools, idleObs());
    await expect(manager.start('obs', configuration())).rejects.toThrow('联动台不会提权启动程序');
    expect(manager.getSnapshot('obs').error).toContain('请自己打开 OBS');
    expect(manager.getSnapshot('obs').error).not.toContain('EACCES');
  });
  it('残留 onPC 没有主窗口时明确报错，不误报打开成功或重复启动', async () => {
    const tools = fakeTools([{ ...processInfo(100), windowTitle: '' }]);
    const manager = new ExternalProcessManager(tools, idleObs());
    await expect(manager.start('ma2', configuration())).rejects.toThrow('主窗口还没出现');
    expect(manager.getSnapshot('ma2')).toMatchObject({ status: 'error', pid: 100, owned: false });
    expect(tools.launchCount).toBe(0);
  });
  it('新启动的 MA 3D 必须出现主窗口，超时保留程序与所有权', async () => {
    const tools = fakeTools([]);
    tools.detectedAfterLaunch = [{ ...processInfo(321), windowTitle: '' }];
    const manager = new ExternalProcessManager(tools, idleObs());
    await expect(manager.start('ma3d', { ...configuration(), startupTimeoutMs: 1 })).rejects.toThrow('主窗口还没出现');
    expect(manager.getSnapshot('ma3d')).toMatchObject({ status: 'error', pid: 321, owned: true });
    expect(tools.closedPids).toEqual([]);
  });
  it.each(['ma2', 'ma3d'] as const)('%s 复用精确路径的既有程序，重复连接不接管关闭权限', async id => {
    const tools = fakeTools([processInfo(100)]);
    const manager = new ExternalProcessManager(tools, idleObs());
    expect(await manager.start(id, configuration())).toMatchObject({ id, pid: 100, owned: false, status: 'running' });
    expect(await manager.start(id, configuration())).toMatchObject({ id, pid: 100, owned: false });
    await expect(manager.stop(id, 100)).rejects.toThrow('不是这次由联动台启动');
    expect(tools.closedPids).toEqual([]);
  });
  it('相同 PID 被复用但启动时间改变时撤销所有权', async () => {
    const tools = fakeTools([]);
    tools.detectedAfterLaunch = [processInfo(321)];
    const manager = new ExternalProcessManager(tools, idleObs());
    await manager.start('obs', configuration());
    tools.detectedAfterLaunch = [{ ...processInfo(321), startTime: '2026-09-15T00:00:00.000Z' }];
    expect(await manager.refresh('obs', configuration())).toMatchObject({ owned: false });
    await expect(manager.stop('obs', 100)).rejects.toThrow('不是这次由联动台启动');
    expect(tools.closedPids).toEqual([]);
  });
  it('刷新时按集成档案精确识别既有程序且不取得所有权', async () => {
    const tools = fakeTools([processInfo(100)]);
    const manager = new ExternalProcessManager(tools, idleObs());

    await expect(manager.refresh('p1', configuration())).resolves.toMatchObject({
      status: 'running',
      pid: 100,
      owned: false,
      executablePath: 'C:\\Apps\\P1.exe'
    });
    await expect(manager.stop('p1', 10)).rejects.toThrow('不是这次由联动台启动');
  });

  it('只连接用户原本运行的程序且拒绝关闭', async () => {
    const detected = processInfo(100);
    const tools = fakeTools([detected]);
    const manager = new ExternalProcessManager(tools, idleObs());
    const snapshot = await manager.start('p1', configuration());

    expect(snapshot.owned).toBe(false);
    await expect(manager.stop('p1', 10)).rejects.toThrow('不是这次由联动台启动');
    expect(tools.closedPids).toEqual([]);
  });

  it('同一路径存在多个 Chromium 进程时选择唯一主窗口且不取得所有权', async () => {
    const main = processInfo(100);
    const worker = { ...processInfo(101), windowTitle: '' };
    const tools = fakeTools([worker, main, { ...worker, pid: 102 }]);
    const manager = new ExternalProcessManager(tools, idleObs());

    await expect(manager.start('p1', configuration())).resolves.toMatchObject({
      status: 'running',
      pid: 100,
      owned: false,
      windowTitle: 'P1'
    });
  });

  it('同一路径存在多个主窗口时明确拒绝猜测连接目标', async () => {
    const tools = fakeTools([processInfo(100), { ...processInfo(101), windowTitle: '另一个窗口' }]);
    const manager = new ExternalProcessManager(tools, idleObs());

    await expect(manager.start('p1', configuration())).rejects.toThrow('无法确定哪一个是连接目标');
  });

  it('本次启动的程序使用精确 PID 正常关闭', async () => {
    const tools = fakeTools([]);
    tools.detectedAfterLaunch = [processInfo(321)];
    const manager = new ExternalProcessManager(tools, idleObs());
    const started = await manager.start('p1', configuration());
    expect(started).toMatchObject({ status: 'running', pid: 321, owned: true });

    tools.closeAccepted = true;
    const stoppedPromise = manager.stop('p1', 100);
    setTimeout(() => tools.child.emit('exit', 0, null), 0);
    await expect(stoppedPromise).resolves.toMatchObject({ status: 'notRunning', pid: null, owned: false });
    expect(tools.closedPids).toEqual([321]);
  });

  it('重复启动检测到同一 PID 时保留本次启动所有权', async () => {
    const tools = fakeTools([]);
    tools.detectedAfterLaunch = [processInfo(321)];
    const manager = new ExternalProcessManager(tools, idleObs());

    await expect(manager.start('p1', configuration())).resolves.toMatchObject({ owned: true, pid: 321 });
    await expect(manager.start('p1', configuration())).resolves.toMatchObject({ owned: true, pid: 321 });

    tools.closeAccepted = true;
    const stopped = manager.stop('p1', 100);
    setTimeout(() => tools.child.emit('exit', 0, null), 0);
    await expect(stopped).resolves.toMatchObject({ status: 'notRunning' });
  });

  it('已跟踪 PID 退出但同路径程序已重启时连接新实例而不重复启动', async () => {
    const tools = fakeTools([processInfo(100)]);
    const manager = new ExternalProcessManager(tools, idleObs());
    await expect(manager.refresh('p1', configuration())).resolves.toMatchObject({ pid: 100, owned: false });

    tools.detectedBeforeLaunch = [processInfo(200)];
    await expect(manager.start('p1', configuration())).resolves.toMatchObject({ pid: 200, owned: false });
    expect(tools.launchCount).toBe(0);
  });

  it('本次启动的进程未通过路径核验时保留所有权并拒绝重复启动', async () => {
    const tools = fakeTools([]);
    const manager = new ExternalProcessManager(tools, idleObs());
    const fastFailure = { ...configuration(), startupTimeoutMs: 1 };

    await expect(manager.start('p1', fastFailure)).rejects.toThrow('没有通过路径确认');
    expect(manager.getSnapshot('p1')).toMatchObject({ status: 'error', pid: 321, owned: true });
    await expect(manager.start('p1', fastFailure)).rejects.toThrow('没有再启动一个');
    expect(tools.launchCount).toBe(1);

    tools.closeAccepted = true;
    const stopped = manager.stop('p1', 100);
    setTimeout(() => tools.child.emit('exit', 0, null), 0);
    await expect(stopped).resolves.toMatchObject({ status: 'notRunning', pid: null, owned: false });
  });

  it('原有外部进程消失后刷新会清空旧 PID 和所有权', async () => {
    const tools = fakeTools([processInfo(100)]);
    const manager = new ExternalProcessManager(tools, idleObs());
    await manager.refresh('p1', configuration());
    tools.detectedBeforeLaunch = [];

    await expect(manager.refresh('p1', configuration())).resolves.toMatchObject({
      status: 'error',
      pid: null,
      owned: false,
      error: '进程已退出'
    });
  });

  it('OBS 推流或录像时拒绝发送关闭请求', async () => {
    const tools = fakeTools([]);
    tools.detectedAfterLaunch = [processInfo(321)];
    const manager = new ExternalProcessManager(tools, {
      readOutputStatus: () => Promise.resolve({ streaming: true, recording: false })
    });
    await manager.start('obs', configuration());

    await expect(manager.stop('obs', 10)).rejects.toThrow('正在推流或录像');
    expect(tools.closedPids).toEqual([]);
  });

  it('程序拒绝关闭或正常关闭超时时保留进程且不强制结束', async () => {
    const rejectedTools = fakeTools([]);
    rejectedTools.detectedAfterLaunch = [processInfo(321)];
    const rejectedManager = new ExternalProcessManager(rejectedTools, idleObs());
    await rejectedManager.start('p1', configuration());
    await expect(rejectedManager.stop('p1', 10)).rejects.toThrow('没有接受关闭请求');
    expect(rejectedManager.getSnapshot('p1')).toMatchObject({ status: 'running', pid: 321, owned: true });

    const timeoutTools = fakeTools([]);
    timeoutTools.detectedAfterLaunch = [processInfo(321)];
    timeoutTools.closeAccepted = true;
    const timeoutManager = new ExternalProcessManager(timeoutTools, idleObs());
    await timeoutManager.start('p1', configuration());
    await expect(timeoutManager.stop('p1', 1)).rejects.toThrow('关闭超时');
    expect(timeoutManager.getSnapshot('p1')).toMatchObject({ status: 'running', pid: 321, owned: true });
  });
});

type FakeTools = ExternalProcessTools & {
  child: EventEmitter;
  closedPids: number[];
  detectedAfterLaunch: DetectedProcess[];
  closeAccepted: boolean;
  detectedBeforeLaunch: DetectedProcess[];
  launchCount: number;
  unverifiablePids: number[];
};

function fakeTools(initial: DetectedProcess[]): FakeTools {
  let launched = false;
  const child = Object.assign(new EventEmitter(), { pid: 321, exitCode: null });
  const result: FakeTools = {
    child,
    closedPids: [],
    detectedAfterLaunch: [],
    detectedBeforeLaunch: initial,
    closeAccepted: false,
    launchCount: 0,
    unverifiablePids: [],
    findByExecutable: () => Promise.resolve(launched ? result.detectedAfterLaunch : result.detectedBeforeLaunch),
    findUnverifiable: () => Promise.resolve(result.unverifiablePids),
    launch: () => {
      launched = true;
      result.launchCount += 1;
      queueMicrotask(() => child.emit('spawn'));
      return child as unknown as ChildProcess;
    },
    requestClose: (pid) => {
      result.closedPids.push(pid);
      return Promise.resolve(result.closeAccepted);
    }
  };
  return result;
}

function configuration(): ExternalProcessConfiguration {
  return {
    executablePath: 'C:\\Apps\\P1.exe',
    arguments: [],
    workingDirectory: 'C:\\Apps',
    startupTimeoutMs: 100,
    shutdownTimeoutMs: 100
  };
}

function processInfo(pid: number): DetectedProcess {
  return {
    pid,
    processName: 'P1.exe',
    executablePath: 'C:\\Apps\\P1.exe',
    startTime: '2026-08-26T00:00:00.000Z',
    windowTitle: 'P1',
    fileVersion: '1.0.0',
    access: 'full'
  };
}

function idleObs() {
  return { readOutputStatus: () => Promise.resolve({ streaming: false, recording: false }) };
}
