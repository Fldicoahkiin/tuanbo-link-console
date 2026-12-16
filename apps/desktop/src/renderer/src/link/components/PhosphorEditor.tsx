import { useLayoutEffect, useRef, useState } from 'react';
import type { VjEditorBounds } from '@tb/schema';
import { Button } from '../ui';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';

const overlaySelector = 'dialog,[role="dialog"],[role="alertdialog"],[role="menu"]';

function overlayChanged(change: MutationRecord): boolean {
  const containsOverlay = (node: Node) => node instanceof Element && (node.matches(overlaySelector) || !!node.querySelector(overlaySelector));
  if (change.type === 'attributes') return change.attributeName === 'role' || containsOverlay(change.target);
  return Array.from(change.addedNodes).some(containsOverlay) || Array.from(change.removedNodes).some(containsOverlay);
}

const editors = {
  phosphor: { name: 'Phosphor', title: 'Phosphor VJ 编辑器', filename: 'Phosphor.exe', available: () => typeof desktop.positionPhosphor === 'function',
    position: (bounds: VjEditorBounds | null) => desktop.positionPhosphor(bounds), choose: () => desktop.choosePhosphor(),
    onClosed: (listener: (message: string) => void) => desktop.onPhosphorClosed(listener) },
  qlc: { name: 'QLC+', title: 'QLC+ 编辑器', filename: 'qlcplus5.exe', available: () => typeof desktop.positionQlc === 'function',
    position: (bounds: VjEditorBounds | null) => desktop.positionQlc(bounds), choose: () => desktop.chooseQlc(),
    onClosed: (listener: (message: string) => void) => desktop.onQlcClosed(listener) },
  madrix: { name: 'MADRIX 5', title: 'MADRIX 5 编辑器', filename: 'MADRIX.exe', available: () => typeof desktop.positionMadrix === 'function',
    position: (bounds: VjEditorBounds | null) => desktop.positionMadrix(bounds), choose: () => desktop.chooseMadrix(),
    onClosed: (listener: (message: string) => void) => desktop.onMadrixClosed(listener) }
};

export function PhosphorEditor() {
  return <NativeEditor product="phosphor" />;
}

export function QlcEditor() {
  return <NativeEditor product="qlc" />;
}

export function MadrixEditor() {
  return <NativeEditor product="madrix" />;
}

function NativeEditor({ product }: { product: keyof typeof editors }) {
  const editor = editors[product];
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    if (!editor.available()) return;
    let alive = true, stopped = false, frame = 0, previous = '';
    let pending = false;
    let desired: VjEditorBounds | null = null;
    const failed = (reason: unknown) => {
      if (!alive) return;
      stopped = true;
      setError(reason instanceof Error ? reason.message : String(reason));
    };
    const send = async () => {
      pending = true;
      try {
        while (alive && !stopped) {
          const current = desired;
          await editor.position(current);
          if (current === desired) {
            if (alive && current) setReady(true);
            break;
          }
        }
      } catch (reason) { failed(reason); }
      finally { pending = false; }
    };
    const position = () => {
      frame = 0;
      if (stopped || !alive) return;
      const r = element.getBoundingClientRect();
      const scale = window.devicePixelRatio;
      const blocked = document.hidden || Array.from(document.querySelectorAll<HTMLElement>(overlaySelector))
        .some(overlay => overlay.checkVisibility({ visibilityProperty: true }) && overlay.getClientRects().length > 0);
      const x = Math.max(0, r.left), y = Math.max(0, r.top);
      const width = Math.round((Math.min(r.right, innerWidth) - x) * scale);
      const height = Math.round((Math.min(r.bottom, innerHeight) - y) * scale);
      const bounds = !blocked && width > 0 && height > 0 ? { x: Math.round(x * scale), y: Math.round(y * scale), width, height } : null;
      const key = JSON.stringify(bounds);
      if (previous === key) return;
      previous = key;
      desired = bounds;
      if (!pending) void send();
    };
    const layout = () => { if (!frame && !stopped) frame = requestAnimationFrame(position); };
    setError(''); setReady(false);
    const resize = new ResizeObserver(layout);
    resize.observe(element);
    const overlays = new MutationObserver(changes => { if (changes.some(overlayChanged)) layout(); });
    overlays.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'role', 'hidden', 'class'] });
    const closed = editor.onClosed(failed);
    const hide = () => {
      if (!alive) return;
      alive = false;
      cancelAnimationFrame(frame);
      void editor.position(null).catch((reason: unknown) => console.error(`隐藏 ${editor.name} 失败`, reason));
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('resize', layout);
    document.addEventListener('scroll', layout, true);
    document.addEventListener('visibilitychange', layout);
    layout();
    return () => {
      hide();
      window.removeEventListener('pagehide', hide);
      closed(); resize.disconnect(); overlays.disconnect();
      window.removeEventListener('resize', layout);
      document.removeEventListener('scroll', layout, true);
      document.removeEventListener('visibilitychange', layout);
    };
  }, [attempt, editor]);
  const [installing, setInstalling] = useState(false);
  const install = async () => {
    setInstalling(true);
    try {
      await desktop.installQlc();
      setAttempt(value => value + 1);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setInstalling(false); }
  };
  const choose = async () => {
    try { if (await editor.choose()) setAttempt(value => value + 1); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <section className={product !== 'phosphor' ? 'stage-workspace lamp-native-workspace' : 'stage-workspace'} aria-label={product !== 'phosphor' ? editor.name : 'VJ'} data-tab={product}>
    <div ref={host} className="phosphor-editor" aria-label={editor.title} data-ready={ready && !error}>
    {!editor.available() ? <div role="alert">
      <p>当前联动台需要重启才能打开 {editor.name}。</p>
      <p>保存工程，退出联动台，再从原来的入口启动。</p>
      <Button variant="secondary" onClick={() => void desktop.controlWindow('close').catch((reason: unknown) => setError(String(reason)))}>退出联动台</Button>
      {error && <p>{error}</p>}
    </div> : error ? <div role="alert"><p>{error}</p>
      <Button onClick={() => setAttempt(value => value + 1)}>重新打开</Button>
      <Button variant="secondary" disabled={!editor.available()} onClick={() => void choose()}>选择 {editor.filename}</Button>
      {product === 'qlc' && <Button variant="secondary" disabled={!editor.available() || installing} loading={installing} onClick={() => void install()}>{installing ? '正在下载安装…' : '安装 QLC+ 5.3.1'}</Button>}
      {product === 'madrix' && <Button variant="secondary" onClick={() => void desktop.downloadMadrix().catch((reason: unknown) => setError(String(reason)))}>下载官方最新版</Button>}
    </div> : !ready && <p role="status">正在打开 {editor.name}…</p>}
    </div></section>;
}
