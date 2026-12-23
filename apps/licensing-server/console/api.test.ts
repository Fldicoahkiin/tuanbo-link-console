import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError, errorMessage, messageSchema } from './api';

afterEach(() => { vi.unstubAllGlobals(); });

it('部署期间 Nginx 回的 503 说明后台正在更新，并算作没有执行', async () => {
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>503</html>', { status: 503 })));
  const error: unknown = await api('commands', messageSchema, {}).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).message).toContain('后台正在更新');
});

it('其他读不懂的回应不知道有没有执行，不算明确拒绝', async () => {
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>502</html>', { status: 502 })));
  const error: unknown = await api('commands', messageSchema, {}).catch((cause: unknown) => cause);
  expect(error).not.toBeInstanceOf(ApiError);
  expect((error as Error).message).toContain('HTTP 502');
});

it('密码不对不带请求编号，业务操作失败带编号', () => {
  expect(errorMessage(new ApiError('INVALID_LOGIN', '用户名或密码不对', 'request-1'))).toBe('用户名或密码不对');
  expect(errorMessage(new ApiError('ORDER_NOT_FOUND', '订单不存在', 'request-1'))).toBe('订单不存在（请求 request-1）');
});
