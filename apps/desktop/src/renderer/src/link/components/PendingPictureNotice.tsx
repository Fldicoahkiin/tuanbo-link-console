import { useEffect, useRef } from 'react';
import type { PictureNotice } from '../view-models/picture-on-air';

/** Normal edits are marked on their clips. A version warning goes to the header and never moves the tracks. */
export function pictureWarning(notice: PictureNotice | null): string {
  return notice?.tone === 'warning' ? `${notice.text}。${notice.detail}` : '';
}

export function PendingPictureNotice({ notice, notify }: {
  notice: PictureNotice | null;
  notify: (message: string, tone?: 'info' | 'error', key?: string) => void;
}): null {
  const warning = pictureWarning(notice);
  const shown = useRef('');
  useEffect(() => {
    if (shown.current === warning) return;
    shown.current = warning;
    notify(warning, 'info', 'on-air-picture');
  }, [warning, notify]);
  return null;
}
