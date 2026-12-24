import { useEffect, useState, type ReactNode } from 'react';
import { Bell, CircleAlert, Info, X } from 'lucide-react';
import { Button, IconButton, Popover } from '../ui';
import type { MtcConflict, Notice } from '../useAppNotices';
import { orphanNoticeKey } from './P1OrphanNotice';

type Props = {
  notices: Notice[];
  dismiss: (id: string) => void;
  repair: (conflict: MtcConflict) => void;
  p1Action: ReactNode;
};

function tone(notice: Notice) {
  return notice.conflict ? 'warning' : notice.tone;
}

/** Only one line occupies the free space. Reading a notification never races its timeout. */
export function TitlebarNotices(props: Props) {
  const { notices, dismiss, repair, p1Action } = props;
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const latest = notices.at(-1);
  const expires = latest?.expiresAt;
  useEffect(() => {
    if (expires === undefined) { setOpen(false); return; }
    const timeout = window.setTimeout(() => setNow(expires), Math.max(0, expires - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [expires]);
  if (!latest) return null;
  const visible = latest.expiresAt > now;
  const closeLabel = (entry: Notice) => entry.tone === 'error' ? '关闭错误通知' : '关闭通知';
  return <div className="titlebar-notices" role="region" aria-label="通知">
    <div className={visible ? 'notice-preview toast ' + tone(latest) : 'notice-preview'} data-active={visible}>
      <Button ref={setAnchor} variant="ghost" size="sm" aria-label={visible ? '展开通知，' + latest.message : '查看最近通知'}
        aria-expanded={open} aria-haspopup="dialog" title={visible ? latest.message : '查看最近通知'}
        icon={!visible ? Bell : latest.tone === 'error' || latest.conflict ? CircleAlert : Info} onClick={() => setOpen(!open)}>
        {visible && <span role={latest.tone === 'error' ? 'alert' : 'status'} key={latest.id}>{latest.message}</span>}
      </Button>
      {visible && <IconButton size="sm" label={closeLabel(latest)} icon={X} onClick={() => dismiss(latest.id)} />}
    </div>
    {open && <Popover anchor={anchor} label="最近通知" className="notice-history" onClose={() => setOpen(false)}>
      <header>最近通知<IconButton size="sm" label="收起通知" icon={X} onClick={() => setOpen(false)} /></header>
      {notices.slice().reverse().map(entry => <div className={'notice-entry ' + tone(entry)} key={entry.id}>
        <div><p>{entry.message}</p>
          {entry.conflict && <Button variant="secondary" size="sm" onClick={() => {
            if (entry.conflict) { setOpen(false); repair(entry.conflict); }
          }}>修改 MTC</Button>}
          {entry.key === orphanNoticeKey && p1Action}
        </div>
        <IconButton label={closeLabel(entry)} size="sm" icon={X} onClick={() => dismiss(entry.id)} />
      </div>)}
    </Popover>}
  </div>;
}
