import { useId, useState, type FormEvent } from 'react';
import { CircleAlert } from 'lucide-react';
import { consolePolicy, passwordMinimum } from '../../src/console-contract';
import { api, errorMessage, messageSchema } from '../api';
import { PasswordInput, PasswordLength } from '../components/auth-parts';
import { PageCard } from '../components/page-card';
import { notify } from '../components/toaster';
import { Alert, AlertDescription } from '../components/ui/alert';
import { Button } from '../components/ui/button';
import { Field, FieldGroup, FieldLabel } from '../components/ui/field';
import { Spinner } from '../components/ui/spinner';
import { roleNames } from '../forms';
import type { Session } from '../console-app';

const days = (ms: number) => Math.round(ms / 86400000);

/** 安全设置：登录保持多久、当前账号、修改密码。 */
export function SecurityPage({ session }: { session: Session }) {
  return <div className="flex flex-col gap-6">
    <PageCard title="登录" contentClassName="flex flex-col gap-4">
      <p className="text-sm">登录后 {days(consolePolicy.sessionIdleMs)} 天不用会自动退出，最长保持 {days(consolePolicy.sessionMaxMs)} 天。</p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
        <div className="flex flex-col gap-1">
          <dt className="text-muted-foreground text-xs">当前账号</dt>
          <dd className="text-sm break-all">{session.user.username}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-muted-foreground text-xs">角色</dt>
          <dd className="text-sm">{roleNames[session.user.role]}</dd>
        </div>
      </dl>
    </PageCard>
    <PageCard title="修改密码"><PasswordForm session={session} /></PageCard>
  </div>;
}

function PasswordForm({ session }: { session: Session }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const ids = useId();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('password', messageSchema, { current, next }, session.csrf);
      setCurrent('');
      setNext('');
      notify.success('密码已修改', '其他已登录的设备需要用新密码重新登录。');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return <form className="flex max-w-sm flex-col gap-4" onSubmit={event => { void submit(event); }}>
    {error && <Alert variant="destructive" role="alert">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{error}</AlertDescription>
    </Alert>}
    {/* 让浏览器的密码管理器知道改的是哪个账号。 */}
    <input type="text" name="username" autoComplete="username" value={session.user.username} readOnly hidden />
    <FieldGroup className="gap-4">
      <Field>
        <FieldLabel htmlFor={`${ids}-current`}>当前密码</FieldLabel>
        <PasswordInput id={`${ids}-current`} required maxLength={256} autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${ids}-next`}>新密码（至少 {passwordMinimum} 位）</FieldLabel>
        <PasswordInput id={`${ids}-next`} required minLength={passwordMinimum} maxLength={256} autoComplete="new-password" value={next}
          onChange={event => setNext(event.target.value)} aria-describedby={`${ids}-length`} />
        <PasswordLength id={`${ids}-length`} length={next.length} minimum={passwordMinimum} />
      </Field>
    </FieldGroup>
    <Button type="submit" className="self-start max-sm:h-10" disabled={busy}>
      {busy ? <><Spinner aria-hidden="true" />处理中…</> : '修改密码'}
    </Button>
    <p className="text-muted-foreground text-sm">忘记当前密码时，请另一名管理员在“人员管理”里重置你的账号。</p>
  </form>;
}
