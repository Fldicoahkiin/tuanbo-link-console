import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { IconButton } from '../ui';

const firstCueHintSeen = 'tblink.first-cue-hint.seen.v1';
export function FirstCueHint({ message }: { message: string }): JSX.Element | null {
  const [visible, setVisible] = useState(() => localStorage.getItem(firstCueHintSeen) !== '1');
  useEffect(() => {
    if (visible) localStorage.setItem(firstCueHintSeen, '1');
  }, [visible]);
  return visible ? <div className="first-cue-hint"><span>{message}</span>
    <IconButton type="button" label="关闭首个 Cue 建议" icon={X} size="sm" onClick={() => setVisible(false)} />
  </div> : null;
}
