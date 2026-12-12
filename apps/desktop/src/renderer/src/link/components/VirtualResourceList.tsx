import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ownKeys } from '../keys/key-owner';

const OVERSCAN = 3;

/** Only mounted rows may acquire thumbnail/decoder resources. Focused editors stay mounted. */
export function VirtualResourceList({ keys, rowHeight, renderRow, onContextMenu }: {
  keys: string[];
  rowHeight: number;
  renderRow: (index: number) => ReactNode;
  onContextMenu: (x: number, y: number) => void;
}): JSX.Element {
  const viewport = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ top: 0, height: 600 });
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [requestedFocus, setRequestedFocus] = useState<number | null>(null);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => {
      const entry = entries[0]; if (!entry) return;
      const top = element.scrollTop, height = entry.contentRect.height;
      setRange(current => current.top === top && current.height === height ? current : { top, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // A search can shrink a list while it is scrolled near the end.
  const start = Math.max(0, Math.min(keys.length - 1, Math.floor(range.top / rowHeight) - OVERSCAN));
  const end = Math.min(keys.length, start + Math.ceil(range.height / rowHeight) + OVERSCAN * 2);
  const indices = new Set(Array.from({ length: Math.max(0, end - start) }, (_, index) => start + index));
  const focused = useMemo(() => focusedKey === null ? -1 : keys.indexOf(focusedKey), [keys, focusedKey]);
  if (focused >= 0) indices.add(focused);
  if (requestedFocus !== null && requestedFocus < keys.length) indices.add(requestedFocus);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const maximum = Math.max(0, keys.length * rowHeight - range.height);
    if (range.top > maximum) {
      element.scrollTop = maximum;
      setRange(current => ({ ...current, top: maximum }));
    }
    if (requestedFocus !== null) {
      element.querySelector<HTMLElement>(`[data-resource-index="${requestedFocus}"] > [tabindex]`)?.focus({ preventScroll: true });
      setRequestedFocus(null);
    }
  }, [keys.length, rowHeight, requestedFocus, range.height, range.top]);
  return <div ref={viewport} className="media-resource-table media-view-list" onScroll={event => {
    const element = event.currentTarget;
    const top = element.scrollTop;
    setRange(current => Math.floor(current.top / rowHeight) === Math.floor(top / rowHeight) ? current : { ...current, top });
  }} {...ownKeys('ArrowUp', 'ArrowDown', 'Home', 'End')} onContextMenu={event => { event.preventDefault(); onContextMenu(event.clientX, event.clientY); }}
    onFocusCapture={event => {
      const index = event.target.closest<HTMLElement>('[data-resource-index]')?.dataset.resourceIndex;
      if (index !== undefined) setFocusedKey(keys[Number(index)] ?? null);
    }}
    onKeyDown={event => {
      const row = event.target instanceof HTMLElement ? event.target : null;
      if (!row?.classList.contains('media-table-row')) return;
      const index = Number(row.parentElement?.dataset.resourceIndex);
      if (!Number.isInteger(index)) return;
      const next = event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1
        : event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : null;
      if (next === null || !keys.length) return;
      event.preventDefault();
      const target = Math.max(0, Math.min(keys.length - 1, next));
      const element = event.currentTarget;
      if (target * rowHeight < element.scrollTop) element.scrollTop = target * rowHeight;
      else if ((target + 1) * rowHeight > element.scrollTop + element.clientHeight) element.scrollTop = (target + 1) * rowHeight - element.clientHeight;
      setRange({ top: element.scrollTop, height: element.clientHeight });
      setRequestedFocus(target);
    }}>
    <div className="media-table-body media-virtual-body" style={{ height: keys.length * rowHeight }}>
      {[...indices].sort((left, right) => left - right).map(index => <div key={keys[index]} data-resource-index={index}
        className="media-virtual-row" style={{ top: index * rowHeight, height: rowHeight }}>{renderRow(index)}</div>)}
    </div>
  </div>;
}
