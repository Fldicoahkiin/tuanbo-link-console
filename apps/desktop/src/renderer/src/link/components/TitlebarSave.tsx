import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { Save } from 'lucide-react';
import { Button } from '../ui';

export const TitlebarSaveHost = createContext<HTMLElement | null | undefined>(undefined);

/** Each workspace saves its own document from the same position beside 一键连接. */
export function TitlebarSave({ label, title = label, disabled, dirty = false, onSave }: {
  label: string;
  title?: string;
  disabled: boolean;
  dirty?: boolean;
  onSave: () => void;
}) {
  const host = useContext(TitlebarSaveHost);
  const button = <Button variant="secondary" size="sm" icon={Save} className="titlebar-save" data-dirty={dirty}
    aria-label={label} title={title} disabled={disabled} onClick={onSave}>保存</Button>;
  if (host === undefined) return button;
  return host && createPortal(button, host);
}
