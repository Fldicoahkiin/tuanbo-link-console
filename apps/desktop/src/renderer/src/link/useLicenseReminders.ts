import { useEffect } from 'react';
import { licenseStatusSchema } from '@tb/schema';
import { licenseReminders } from './license-reminders';

/** Reminders share the workspace notification history. */
export function useLicenseReminders(notify: (message: string, tone: 'info' | 'error') => void): void {
  useEffect(() => {
    let alive = true;
    void window.tbLink.getLicenseStatus().then(value => { if (alive) for (const message of licenseReminders(licenseStatusSchema.parse(value), Date.now())) notify(message, 'info'); }).catch((failure: unknown) => { if (alive) notify('读取授权提醒失败，' + String(failure), 'error'); });
    return () => { alive = false; };
  }, [notify]);
}
