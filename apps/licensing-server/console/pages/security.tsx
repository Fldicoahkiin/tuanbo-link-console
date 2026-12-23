import { consolePolicy } from '../../src/console-contract';
import { PageCard } from '../components/page-card';
import { roleNames } from '../forms';
import type { Session } from '../console-app';

const days = (ms: number) => Math.round(ms / 86400000);

/** 安全设置：登录保持多久、当前账号、怎么改密码。 */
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
      <p className="text-muted-foreground text-sm">修改密码：由另一名管理员执行“重置人员认证”后重新开通。</p>
    </PageCard>
  </div>;
}
