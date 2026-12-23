import { listenHttpTestServer } from './http-test-server';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { z } from 'zod';
import { LicensingService } from './service';
import { createLicensingServer } from './http';
const closing: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); });
const host = 'admin.tuanbo-link.jinhefilm.com'; const origin = `https://${host}`;
async function setup(trustProxy = false) {
  const time = Date.parse('2026-10-06T00:00:00Z');
  const keys = generateKeyPairSync('ed25519'); const path = join(mkdtempSync(join(tmpdir(), 'console-http-')), 'test.db');
  const service = new LicensingService(path, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), 'test', randomBytes(32), () => time);
  closing.push(() => service.close()); const consoleService = service.console(randomBytes(32));
  const users: Record<string, { token: string; csrf: string; id: string }> = {};
  for (const role of ['owner', 'operations', 'finance', 'viewer'] as const) {
    const user = role === 'owner' ? consoleService.auth.bootstrap(role) : consoleService.auth.createUser(role, role);
    await consoleService.auth.enroll(user.token, 'long-test-password', randomUUID());
    const login = await consoleService.auth.login(role, 'long-test-password', randomUUID()); users[role] = { token: login.token, csrf: login.session.csrf, id: user.id };
  }
  const server = createLicensingServer(service, 'x'.repeat(32), undefined, undefined, undefined, trustProxy, undefined, false, { service: consoleService, origin });
  await listenHttpTestServer(server); closing.push(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('missing address');
  const send = (path: string, role?: string, body?: unknown, extra: Record<string, string> = {}) => new Promise<{ status: number; body: unknown; cookie: string[] | undefined }>((resolve, reject) => {
    const user = role ? users[role] : undefined;
    const req = httpRequest({ host: '127.0.0.1', port: address.port, path, method: body === undefined ? 'GET' : 'POST', headers: { host, origin, 'content-type': 'application/json', ...(user ? { cookie: `__Host-tblink-console=${user.token}`, 'x-csrf-token': user.csrf } : {}), ...extra } }, res => {
      const chunks: Buffer[] = []; res.on('data', (chunk: Buffer) => chunks.push(chunk)); res.on('end', () => { try { resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString()) as unknown, cookie: res.headers['set-cookie'] }); } catch (error) { reject(error instanceof Error ? error : new Error('响应解析失败')); } });
    }); req.on('error', reject); if (body !== undefined) req.write(JSON.stringify(body)); req.end();
  });
  return { send, service, consoleService, users };
}
it('HTTPS 管理域名、会话、来源与 CSRF 校验不可绕过', async () => {
  const s = await setup();
  expect((await s.send('/console-api/overview')).status).toBe(401);
  expect((await s.send('/console-api/overview', 'owner', undefined, { host: 'api.tuanbo-link.jinhefilm.com' })).status).toBe(404);
  expect((await s.send('/console-api/logout', 'owner', {}, { origin: 'https://evil.example' })).status).toBe(403);
  expect((await s.send('/console-api/logout', 'owner', {}, { 'x-csrf-token': 'wrong' })).status).toBe(403);
  expect((await s.send('/console-api/overview', 'owner')).status).toBe(200);
  // 恢复任务读取过期付款链接走管理令牌，不接受后台会话。
  expect((await s.send('/admin/orders/lapsed-payment-links', 'owner')).status).toBe(401);
  expect(await s.send('/admin/orders/lapsed-payment-links', undefined, undefined, { authorization: `Bearer ${'x'.repeat(32)}` })).toMatchObject({ status: 200, body: { items: [] } });
});
it('四类角色通过真实 HTTP 强制授权，列表不泄露码', async () => {
  const s = await setup(); const command = { operationId: randomUUID(), input: { action: 'grant', customer: '测试', customerType: 'company', quantity: 1, useUntil: '2026-11-06T00:00:00Z', purpose: 'gift', reason: '赠送' } };
  for (const role of ['operations', 'finance', 'viewer']) expect((await s.send('/console-api/commands', role, command)).status).toBe(403);
  const granted = await s.send('/console-api/commands', 'owner', command); expect(granted.status).toBe(200);
  const id = z.object({ id: z.string() }).parse(granted.body).id;
  for (const role of ['owner', 'operations', 'finance', 'viewer']) {
    const detail = await s.send(`/console-api/orders/${id}`, role); expect(detail.status).toBe(200); expect(JSON.stringify(detail.body)).not.toContain('TBA-');
  }
  expect((await s.send('/console-api/finance', 'operations')).status).toBe(403);
  expect((await s.send('/console-api/audit', 'finance')).status).toBe(403);
  expect((await s.send('/console-api/users', 'viewer')).status).toBe(403);
  // 工作台金额由服务端按角色省略，不只是前端隐藏。
  for (const role of ['operations', 'viewer']) { const body = JSON.stringify((await s.send('/console-api/overview', role)).body); expect(body).not.toMatch(/netFen|onlineFen|manualFen|refundFen|cashflow/); }
  for (const role of ['owner', 'finance']) expect(JSON.stringify((await s.send('/console-api/overview', role)).body)).toMatch(/"netFen":0/);
});
it('登录 Cookie 安全属性、权限变更即时撤销会话', async () => {
  const s = await setup();
  const login = await s.send('/console-api/login', undefined, { username: 'owner', password: 'long-test-password' });
  expect(login.status).toBe(200); expect(login.cookie?.[0]).toContain('Secure; HttpOnly; SameSite=Strict'); expect(login.cookie?.[0]).toContain('Max-Age=2592000');
  const updated = await s.send('/console-api/commands', 'owner', { operationId: randomUUID(), input: { action: 'update-user', id: s.users.viewer!.id, role: 'viewer', enabled: false, reason: '离职' } });
  expect(updated.status).toBe(200); expect((await s.send('/console-api/session', 'viewer')).status).toBe(401);
});
it('他人从一个地址反复猜错同一用户名，不锁住管理员从其他地址登录', async () => {
  const s = await setup(true);
  const wrong = { username: 'owner', password: 'wrong-password' }; const attacker = { 'x-tblink-client-ip': '203.0.113.7' };
  for (let index = 0; index < 10; index++) expect((await s.send('/console-api/login', undefined, wrong, attacker)).status).toBe(401);
  expect((await s.send('/console-api/login', undefined, wrong, attacker)).status).toBe(429);
  const owner = await s.send('/console-api/login', undefined, { username: 'owner', password: 'long-test-password' }, { 'x-tblink-client-ip': '198.51.100.9' });
  expect(owner.status).toBe(200);
});
it('用当前密码改新密码：其他地方的登录失效，旧密码不能再用', async () => {
  const s = await setup();
  const elsewhere = await s.consoleService.auth.login('owner', 'long-test-password', randomUUID());
  expect((await s.send('/console-api/password', 'owner', { current: 'long-test-password', next: 'short' })).status).toBe(400);
  expect(await s.send('/console-api/password', 'owner', { current: 'wrong-password', next: 'brand-new-password' })).toMatchObject({ status: 403, body: { code: 'INVALID_PASSWORD' } });
  expect(await s.send('/console-api/password', 'owner', { current: 'long-test-password', next: 'long-test-password' })).toMatchObject({ status: 400, body: { code: 'PASSWORD_UNCHANGED' } });
  expect((await s.send('/console-api/password', 'owner', { current: 'long-test-password', next: 'brand-new-password' })).status).toBe(200);
  expect((await s.send('/console-api/session', 'owner')).status).toBe(200);
  expect((await s.send('/console-api/session', 'viewer')).status).toBe(200);
  expect(() => s.consoleService.auth.session(elsewhere.token)).toThrow('重新登录');
  expect((await s.send('/console-api/login', undefined, { username: 'owner', password: 'long-test-password' })).status).toBe(401);
  expect((await s.send('/console-api/login', undefined, { username: 'owner', password: 'brand-new-password' })).status).toBe(200);
});
it('拿到登录状态的人也不能无限次试当前密码', async () => {
  const s = await setup();
  // 格式不对的请求也计数，不用真的算十次密码。
  for (let index = 0; index < 10; index++) expect((await s.send('/console-api/password', 'owner', {})).status).toBe(400);
  expect((await s.send('/console-api/password', 'owner', { current: 'long-test-password', next: 'brand-new-password' })).status).toBe(429);
});
it('改密码期间账号被重置时，不会把新密码写回去', async () => {
  const s = await setup(); const { auth } = s.consoleService;
  const change = auth.changePassword(auth.session(s.users.viewer!.token), 'long-test-password', 'brand-new-password', randomUUID());
  auth.resetUser(s.users.viewer!.id);
  await expect(change).rejects.toThrow('重新登录');
  expect(auth.users().find(user => user.id === s.users.viewer!.id)?.enrolled).toBe(false);
});
