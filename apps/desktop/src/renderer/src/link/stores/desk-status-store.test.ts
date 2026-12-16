import { beforeEach, expect, it, vi } from 'vitest';
import { createEmptyLinkProject, type DeskStatus, type DmxRequest, type LinkProject } from '@tb/schema';
import { demoDesk } from '@tb/core/link';
import { deskOutputStatus, deskPreflight } from '../view-models/status-center';
import { deskObservation, invalidateDeskCheck, observeDesk, useDeskStatusStore } from './desk-status-store';

const mocks = vi.hoisted(() => ({
  controlDesk: vi.fn<(request: DmxRequest) => Promise<DeskStatus>>(),
  version: { sessionId: 'session', revision: 10 }
}));
vi.mock('../view-models/link-desktop-view-model', () => ({ linkDesktopViewModel: { controlDesk: mocks.controlDesk } }));
vi.mock('./document-store', () => ({ useDocumentStore: { getState: () => mocks.version } }));
vi.mock('./integration-store', () => ({ useIntegrationStore: { getState: () => ({ profile: null }) } }));

const project: LinkProject = { ...createEmptyLinkProject('测试'), desk: demoDesk(), playbackSource: 'internal' };
const check = { ...mocks.version, kind: 'check', projectId: project.projectId, route: {
  protocol: 'Art-Net', host: '127.0.0.1', start: 0, count: 1, hz: 40, port: 'COM1'
} } satisfies DmxRequest;
const idle = { active: false, sent: 0, blackout: false, message: '离线', error: '' };
const active = { ...idle, active: true, sent: 10 };
const last = () => useDeskStatusStore.getState().last;
const status = () => deskOutputStatus(project, last());

beforeEach(() => {
  useDeskStatusStore.setState({ last: null });
  mocks.controlDesk.mockReset().mockResolvedValue(idle);
});

it('普通工程不增加检查，P1 仅预演，离线和故障均不阻断原节目', async () => {
  expect(deskPreflight(deskOutputStatus(createEmptyLinkProject('普通'), null))).toBeNull();
  expect(deskOutputStatus({ ...project, playbackSource: 'p1' }, null)?.value).toBe('仅预演');
  expect(deskPreflight(status())?.status).toBe('warning');
  expect(mocks.controlDesk).not.toHaveBeenCalled();
  mocks.controlDesk.mockRejectedValueOnce(new Error('域重叠'));
  await expect(observeDesk(check)).rejects.toThrow('域重叠');
  expect(deskPreflight(status())).toMatchObject({ status: 'warning', detail: '域重叠' });
});

it('自检只对同一会话、工程版本、灯箱目标和接口设置有效，离开页面不会误报已开启', async () => {
  await observeDesk(check);
  await observeDesk({ kind: 'stop' });
  expect(status()?.value).toBe('已自检');
  expect(deskPreflight(status())?.status).toBe('passed');
  expect(deskObservation(last(), mocks.version, undefined)).toBe(last());
  expect(deskObservation(last(), { ...mocks.version, revision: 11 }, undefined)).toBeNull();
  expect(deskObservation(last(), { ...mocks.version, sessionId: 'changed' }, undefined)).toBeNull();
  expect(deskObservation(last(), mocks.version, 'changed')).toBeNull();
  invalidateDeskCheck();
  expect(status()?.value).toBe('离线');
});

it('显示本机发送、黑场、停止，旧读数晚到也不会恢复输出状态', async () => {
  mocks.controlDesk.mockResolvedValueOnce(active).mockResolvedValueOnce({ ...active, blackout: true });
  await observeDesk({ kind: 'status' });
  expect(status()?.detail).toContain('现场确认');
  await observeDesk({ kind: 'blackout' });
  expect(status()?.value).toBe('黑场');
  let finish!: (value: DeskStatus) => void;
  mocks.controlDesk.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const late = observeDesk({ kind: 'status' });
  const stop = observeDesk({ kind: 'stop' });
  expect(status()?.value).toBe('停止中');
  await stop;
  finish(active); await late;
  expect(status()?.value).toBe('离线');
});

it('黑场还在等回复时不并发轮询，旧读数不能盖过黑场', async () => {
  let finish!: (value: DeskStatus) => void;
  mocks.controlDesk.mockResolvedValueOnce(active).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(active);
  await observeDesk({ kind: 'status' });
  const pending = observeDesk({ kind: 'blackout' });
  await observeDesk({ kind: 'status' });
  finish({ ...active, blackout: true });
  await pending;
  expect(mocks.controlDesk).toHaveBeenCalledTimes(2);
  expect(status()?.value).toBe('黑场');
});

it('停止请求失败时不能把输出标为已关闭', async () => {
  mocks.controlDesk.mockResolvedValueOnce(active).mockRejectedValueOnce(new Error('连接中断'));
  await observeDesk({ kind: 'status' });
  await expect(observeDesk({ kind: 'stop' })).rejects.toThrow('连接中断');
  expect(status()).toMatchObject({ value: '待确认', state: 'error' });
  expect(last()?.output.active).toBe(true);
});
