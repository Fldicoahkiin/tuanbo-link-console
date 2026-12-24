import type { ReactNode } from 'react';
import { Maximize2, Minus, X } from 'lucide-react';
import { IconButton } from '../ui';
import './titlebar.css';

/**
 * The window's title bar (2026-10-30 rework): the page's document controls, the connection status,
 * free space to drag the window, one-click connect and the window buttons. It holds nothing that only
 * one page needs beyond its document controls.
 */
export function AppTopbar({ notices, saveHostRef, status, documentContext, connectHostRef, toolbarHostRef, onWindowAction }: {
  saveHostRef: (element: HTMLDivElement | null) => void;
  documentContext: ReactNode;
  status: ReactNode;
  notices: ReactNode;
  connectHostRef: (element: HTMLDivElement | null) => void;
  toolbarHostRef: (element: HTMLDivElement | null) => void;
  onWindowAction: (action: 'minimize' | 'toggleMaximize' | 'close') => void;
}): JSX.Element {
  return <header className="titlebar" aria-label="窗口标题栏">
    <div className="titlebar-document-host" ref={toolbarHostRef}>
      {documentContext}
    </div>
    <div className="titlebar-middle">
      {status}
      <div className="titlebar-drag">{notices}</div>
    </div>
    <div className="titlebar-save-host" ref={saveHostRef} />
    <div className="titlebar-connect" ref={connectHostRef} />
    <div className="titlebar-window" role="group" aria-label="窗口控制">
      <IconButton label="最小化窗口" icon={Minus} onClick={() => onWindowAction('minimize')} />
      <IconButton label="最大化或还原窗口" icon={Maximize2} onClick={() => onWindowAction('toggleMaximize')} />
      <IconButton label="关闭窗口" icon={X} className="titlebar-close" onClick={() => onWindowAction('close')} />
    </div>
  </header>;
}
