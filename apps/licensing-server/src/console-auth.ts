import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { consolePolicy, roleSchema, userSchema, type ConsoleRole, type ConsoleUser } from './console-contract';
import { ServiceError } from './service';

const accountSchema = z.object({ id: z.string(), username: z.string(), role: roleSchema, enabled: z.number(), password: z.string().nullable(), invite_hash: z.string().nullable(), invite_until: z.number().nullable() });
type Account = z.infer<typeof accountSchema>;
export type ConsoleSession = { hash: string; user: ConsoleUser; csrf: string };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const redactConsoleText = (value: string): string => value.replace(/\b(?:TBA|TBD)-[A-Fa-f0-9]+\b/g, '[凭据已隐藏]').replace(/\b[A-Fa-f0-9]{32,}\b/g, '[敏感值已隐藏]');
const derive = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) => {
  scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (error, key) => { if (error) reject(error); else resolve(key); });
});
const hashPassword = async (password: string) => { const salt = randomBytes(16).toString('hex'); return `${salt}:${(await derive(password, salt)).toString('hex')}`; };
/** 没有密码时照样算一遍，用时不透露账号是否存在。 */
const passwordMatches = async (password: string, stored: string | null) => {
  const [salt, hash] = (stored ?? `unavailable:${'0'.repeat(128)}`).split(':');
  return timingSafeEqual(await derive(password, salt!), Buffer.from(hash!, 'hex')) && stored !== null;
};
export class ConsoleAuth {
  constructor(private readonly db: DatabaseSync, private readonly key: Buffer, private readonly now: () => number = Date.now) {
    if (key.length !== 32) throw new Error('管理认证密钥必须为 32 字节');
  }
  seal(value: string): string {
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from('tblink:console:v1'));
    return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
  }
  open(value: string): string {
    const bytes = Buffer.from(value, 'base64'); const cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from('tblink:console:v1')); cipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString('utf8');
  }
  audit(actor: string, action: string, target: string, reason: string, result: string, requestId: string): void {
    const safeReason = redactConsoleText(reason);
    this.db.prepare('INSERT INTO console_audit VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(), new Date(this.now()).toISOString(), actor, action, target, safeReason, result, requestId);
  }
  limit(key: string, max = 10): void {
    this.db.prepare('DELETE FROM console_attempts WHERE until < ?').run(this.now());
    if (Number(this.db.prepare('SELECT count FROM console_attempts WHERE key=?').get(digest(key))?.count ?? 0) >= max) throw new ServiceError(429, 'RATE_LIMITED', '认证尝试过多，请十五分钟后再试');
    this.db.prepare('INSERT INTO console_attempts VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1').run(digest(key), this.now() + 900000);
  }
  private account(id: string): Account {
    const value = this.db.prepare('SELECT * FROM console_users WHERE id=?').get(id);
    if (!value) throw new ServiceError(404, 'USER_NOT_FOUND', '人员不存在');
    return accountSchema.parse(value);
  }
  private publicUser(account: Account): ConsoleUser {
    return userSchema.parse({ ...account, enabled: Boolean(account.enabled), enrolled: Boolean(account.password) });
  }
  createUser(username: string, role: ConsoleRole): { id: string; token: string } {
    if (this.db.prepare('SELECT id FROM console_users WHERE username=? COLLATE NOCASE').get(username)) throw new ServiceError(409, 'USERNAME_EXISTS', '用户名已存在');
    const id = randomUUID(); const token = randomBytes(32).toString('hex');
    // totp 列不能为空，但登录只看密码，不读它。
    this.db.prepare("INSERT INTO console_users(id,username,role,totp,invite_hash,invite_until) VALUES(?,?,?,'',?,?)").run(id, username, role, digest(token), this.now() + 86400000);
    return { id, token };
  }
  bootstrap(username: string): { id: string; token: string } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT * FROM console_users').all();
      if (existing.length) {
        const prior = existing.length === 1 ? accountSchema.parse(existing[0]) : null;
        if (!prior || prior.password || prior.role !== 'owner' || prior.username !== username) throw new Error('已有管理员，请由现有管理员管理人员');
        const token = randomBytes(32).toString('hex');
        this.db.prepare('UPDATE console_users SET invite_hash=?,invite_until=? WHERE id=?').run(digest(token), this.now() + 86400000, prior.id);
        this.db.exec('COMMIT'); return { id: prior.id, token };
      }
      const result = this.createUser(username, 'owner'); this.db.exec('COMMIT'); return result;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private invitation(token: string): Account {
    const row = this.db.prepare('SELECT * FROM console_users WHERE invite_hash=? AND invite_until>? AND enabled=1').get(digest(token), this.now());
    if (!row) throw new ServiceError(401, 'INVALID_INVITATION', '开通凭据无效或过期');
    return accountSchema.parse(row);
  }
  async enroll(token: string, password: string, requestId: string): Promise<{ username: string }> {
    const initial = this.invitation(token); const passwordHash = await hashPassword(password);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const account = this.invitation(token);
      if (initial.id !== account.id) throw new ServiceError(401, 'INVALID_INVITATION', '开通凭据无效或过期');
      this.db.prepare('UPDATE console_users SET password=?,invite_hash=NULL,invite_until=NULL WHERE id=?').run(passwordHash, account.id);
      this.audit(account.id, 'auth.enrolled', account.id, '', 'success', requestId);
      this.db.exec('COMMIT'); return { username: account.username };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  async login(username: string, password: string, requestId: string): Promise<{ token: string; session: ConsoleSession }> {
    const row = this.db.prepare('SELECT * FROM console_users WHERE username=? COLLATE NOCASE').get(username);
    const initial = row ? accountSchema.parse(row) : null;
    const matches = await passwordMatches(password, initial?.password ?? null);
    const account = initial ? this.account(initial.id) : null;
    const passwordValid = matches && account !== null && account.enabled !== 0 && account.password === initial?.password;
    if (!passwordValid) {
      this.audit(account?.id ?? 'anonymous', 'auth.login', account?.id ?? '', '', 'denied', requestId);
      throw new ServiceError(401, 'INVALID_LOGIN', '用户名或密码不对');
    }
    const token = randomBytes(32).toString('hex'); const csrf = randomBytes(32).toString('hex'); const now = this.now();
    this.db.prepare('DELETE FROM console_sessions WHERE touched<? OR created<?').run(now - consolePolicy.sessionIdleMs, now - consolePolicy.sessionMaxMs);
    // 最后一列 verified 不能为空，会话不读它。
    this.db.prepare('INSERT INTO console_sessions VALUES(?,?,?,?,?,?)').run(digest(token), account.id, csrf, now, now, now);
    this.audit(account.id, 'auth.login', account.id, '', 'success', requestId);
    return { token, session: { hash: digest(token), user: this.publicUser(account), csrf } };
  }
  session(token: string): ConsoleSession {
    const row = this.db.prepare('SELECT * FROM console_sessions WHERE hash=? AND touched>? AND created>?').get(digest(token), this.now() - consolePolicy.sessionIdleMs, this.now() - consolePolicy.sessionMaxMs);
    if (!row) throw new ServiceError(401, 'SESSION_EXPIRED', '请重新登录');
    const parsed = z.object({ hash: z.string(), user_id: z.string(), csrf: z.string() }).parse(row);
    const account = this.account(parsed.user_id);
    if (!account.enabled || !account.password) throw new ServiceError(401, 'SESSION_EXPIRED', '请重新登录');
    this.db.prepare('UPDATE console_sessions SET touched=? WHERE hash=?').run(this.now(), parsed.hash);
    return { hash: parsed.hash, user: this.publicUser(account), csrf: parsed.csrf };
  }
  /** 用当前密码换新密码。这个账号在其他地方的登录全部失效，正在用的这次保留。 */
  async changePassword(session: ConsoleSession, current: string, next: string, requestId: string): Promise<void> {
    const stored = this.account(session.user.id).password;
    if (!(await passwordMatches(current, stored))) {
      this.audit(session.user.id, 'auth.password-changed', session.user.id, '', 'denied', requestId);
      throw new ServiceError(403, 'INVALID_PASSWORD', '当前密码不对');
    }
    if (current === next) throw new ServiceError(400, 'PASSWORD_UNCHANGED', '新密码不能和当前密码一样');
    const passwordHash = await hashPassword(next);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // 计算期间账号可能被重置、停用，或密码已经在别处改过。
      const changed = this.db.prepare(`UPDATE console_users SET password=? WHERE id=? AND password=? AND enabled=1
        AND EXISTS (SELECT 1 FROM console_sessions WHERE hash=? AND user_id=console_users.id)`).run(passwordHash, session.user.id, stored, session.hash).changes;
      if (!changed) throw new ServiceError(401, 'SESSION_EXPIRED', '请重新登录');
      this.db.prepare('DELETE FROM console_sessions WHERE user_id=? AND hash<>?').run(session.user.id, session.hash);
      this.audit(session.user.id, 'auth.password-changed', session.user.id, '', 'success', requestId);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  logout(session: ConsoleSession, requestId: string): void { this.db.prepare('DELETE FROM console_sessions WHERE hash=?').run(session.hash); this.audit(session.user.id, 'auth.logout', session.user.id, '', 'success', requestId); }
  users(): ConsoleUser[] { return this.db.prepare('SELECT * FROM console_users ORDER BY username').all().map(row => this.publicUser(accountSchema.parse(row))); }
  updateUser(id: string, role: ConsoleRole, enabled: boolean): void {
    const prior = this.account(id);
    if (prior.role === 'owner' && prior.enabled && prior.password && (role !== 'owner' || !enabled)) {
      const owners = this.db.prepare("SELECT COUNT(*) AS n FROM console_users WHERE role='owner' AND enabled=1 AND password IS NOT NULL").get();
      if (Number(owners?.n) <= 1) throw new ServiceError(409, 'LAST_OWNER', '不能禁用或降级最后一个已开通的管理员');
    }
    this.db.prepare('UPDATE console_users SET role=?,enabled=? WHERE id=?').run(role, Number(enabled), id);
    this.db.prepare('DELETE FROM console_sessions WHERE user_id=?').run(id);
  }
  resetUser(id: string): { token: string } {
    const account = this.account(id);
    if (account.role === 'owner' && account.password && Number(this.db.prepare("SELECT COUNT(*) AS n FROM console_users WHERE role='owner' AND enabled=1 AND password IS NOT NULL").get()?.n) <= 1) throw new ServiceError(409, 'LAST_OWNER', '请先开通另一名管理员，再重置此账号');
    const token = randomBytes(32).toString('hex');
    this.db.prepare("UPDATE console_users SET password=NULL,totp='',last_step=-1,recovery='[]',invite_hash=?,invite_until=? WHERE id=?").run(digest(token), this.now() + 86400000, id);
    this.db.prepare('DELETE FROM console_sessions WHERE user_id=?').run(id); return { token };
  }
}
