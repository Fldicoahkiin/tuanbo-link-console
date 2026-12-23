import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, ShieldCheck } from 'lucide-react';
import { z } from 'zod';
import { consolePolicy, sessionSchema } from '../src/console-contract';
import { api, errorMessage } from './api';
import { PasswordInput, PasswordLength } from './components/auth-parts';
import { Alert, AlertDescription } from './components/ui/alert';
import { Button } from './components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from './components/ui/field';
import { Input } from './components/ui/input';
import { Spinner } from './components/ui/spinner';

const passwordMinimum = 12;
const idleDays = consolePolicy.sessionIdleMs / 86400000;
const maxDays = consolePolicy.sessionMaxMs / 86400000;

/** 登录和开通（填开通凭据、设密码，完成后回到登录）。自己铺满整个视口。 */
export function AuthView({ onLogin }: { onLogin: (session: z.infer<typeof sessionSchema>) => void }) {
  const [enroll, setEnroll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  // 刚开通的用户名：登录表单替他填好。
  const [enrolled, setEnrolled] = useState('');
  const ids = useId();
  function switchTo(next: boolean, username = '') {
    setEnroll(next);
    setPassword('');
    setEnrolled(username);
    setError('');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (!enroll) onLogin(await api('login', sessionSchema, { username: data.get('username'), password: data.get('password') }));
      else switchTo(false, (await api('enroll', z.object({ username: z.string() }), { token: data.get('token'), password })).username);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return <main className="flex min-h-dvh items-center justify-center bg-muted px-4 py-8">
    <section className="flex w-full max-w-sm flex-col gap-6 rounded-xl bg-card p-4 text-sm ring-1 ring-foreground/10">
      <header className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary"><ShieldCheck className="size-4" aria-hidden="true" /></span>
          <div className="flex flex-col">
            <span className="font-medium">团播联动台</span>
            <span className="text-xs text-muted-foreground">运营管理</span>
          </div>
        </div>
        <h1 className="text-lg font-medium">{enroll ? '开通管理账号' : '登录运营后台'}</h1>
      </header>
      {error && <Alert variant="destructive" role="alert">
        <CircleAlert aria-hidden="true" />
        <AlertDescription>{error}</AlertDescription>
      </Alert>}
      {enrolled && !error && <p role="status" className="text-success">账号已开通，请用刚设置的密码登录。</p>}
      <form key={enroll ? 'enroll' : 'login'} className="flex flex-col gap-6" onSubmit={event => { void submit(event); }}>
        <FieldGroup className="gap-4">
          {enroll ? <>
            <Field>
              <FieldLabel htmlFor={`${ids}-token`}>一次性开通凭据</FieldLabel>
              <Input id={`${ids}-token`} name="token" type="password" className="h-9" required minLength={32} maxLength={128} autoComplete="off" autoFocus aria-describedby={`${ids}-token-hint`} />
              <FieldDescription id={`${ids}-token-hint`} className="text-xs">管理员在“人员管理”里生成，24 小时内有效，只能用一次。</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${ids}-new-password`}>设置密码（至少 {passwordMinimum} 位）</FieldLabel>
              <PasswordInput id={`${ids}-new-password`} name="password" required minLength={passwordMinimum} maxLength={256} autoComplete="new-password"
                value={password} onChange={event => setPassword(event.target.value)} aria-describedby={`${ids}-length`} />
              <PasswordLength id={`${ids}-length`} length={password.length} minimum={passwordMinimum} />
            </Field>
          </> : <>
            <Field>
              <FieldLabel htmlFor={`${ids}-username`}>用户名</FieldLabel>
              <Input id={`${ids}-username`} name="username" className="h-9" required defaultValue={enrolled} autoComplete="username" autoFocus={!enrolled} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${ids}-password`}>密码</FieldLabel>
              <PasswordInput id={`${ids}-password`} name="password" required maxLength={256} autoComplete="current-password" autoFocus={Boolean(enrolled)} />
            </Field>
          </>}
        </FieldGroup>
        <Button type="submit" size="lg" className="w-full max-sm:h-10" disabled={busy}>
          {busy ? <><Spinner aria-hidden="true" />处理中…</> : enroll ? '完成开通' : '登录'}
        </Button>
      </form>
      <Footer>
        {!enroll && <p className="text-xs text-muted-foreground">保持登录：{idleDays} 天不用会自动退出，最长 {maxDays} 天。</p>}
        <Button type="button" variant="link" size="sm" className="h-auto px-0" disabled={busy} onClick={() => switchTo(!enroll)}>
          {enroll ? '返回登录' : '使用开通凭据设置账号'}
        </Button>
      </Footer>
    </section>
  </main>;
}

/** 卡片底部：分隔线下面的小字和文字按钮。 */
function Footer({ children }: { children: ReactNode }) {
  return <footer className="-mx-4 -mb-4 flex flex-col items-start gap-2 rounded-b-xl border-t bg-muted/50 p-4">{children}</footer>;
}
