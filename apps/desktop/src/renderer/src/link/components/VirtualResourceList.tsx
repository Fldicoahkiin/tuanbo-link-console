import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ownKeys } from '../keys/key-owner';

const OVERSCAN = 3;

/** Only mounted rows may acquire thumbnail/decoder resources. Focused editors stay mounted. */
export function VirtualResourceList({ keys, rowHeight, grid, renderRow, onContextMenu }: {
  grid: boolean;
  keys: string[];
  rowHeight: number;
  renderRow: (index: number) => ReactNode;
  onContextMenu: (x: number, y: number) => void;
}): JSX.Element {
  const viewport = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ top: 0, height: 600 });
  const [width, setWidth] = useState(0);
  const columns = grid ? Math.max(1, Math.floor(width / 92)) : 1;
  const rowCount = Math.ceil(keys.length / columns);
  const layout = useRef({ columns, rowHeight });
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [requestedFocus, setRequestedFocus] = useState<number | null>(null);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => {
      const entry = entries[0]; if (!entry) return;
      setWidth(entry.contentRect.width);
      const top = element.scrollTop, height = entry.contentRect.height;
      setRange(current => current.top === top && current.height === height ? current : { top, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // A search can shrink a list while it is scrolled near the end.
  const start = Math.max(0, Math.min(rowCount - 1, Math.floor(range.top / rowHeight) - OVERSCAN)) * columns;
  const end = Math.min(keys.length, start + (Math.ceil(range.height / rowHeight) + OVERSCAN * 2) * columns);
  const indices = new Set(Array.from({ length: Math.max(0, end - start) }, (_, index) => start + index));
  const focused = useMemo(() => focusedKey === null ? -1 : keys.indexOf(focusedKey), [keys, focusedKey]);
  if (focused >= 0) indices.add(focused);
  if (requestedFocus !== null && requestedFocus < keys.length) indices.add(requestedFocus);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const previous = layout.current;
    layout.current = { columns, rowHeight };
    const first = Math.floor(range.top / previous.rowHeight) * previous.columns;
    const remap = previous.columns !== columns || previous.rowHeight !== rowHeight;
    const maximum = Math.max(0, rowCount * rowHeight - range.height);
    if (remap || range.top > maximum) {
      element.scrollTop = Math.min(maximum, remap ? Math.floor(first / columns) * rowHeight : range.top);
      const top = element.scrollTop;
      setRange(current => current.top === top ? current : { ...current, top });
    }
    if (requestedFocus !== null) {
      element.querySelector<HTMLElement>(`[data-resource-index="${requestedFocus}"] > [tabindex]`)?.focus({ preventScroll: true });
      setRequestedFocus(null);
    }
  }, [columns, rowCount, rowHeight, requestedFocus, range.height, range.top]);
  return <div ref={viewport} className={grid ? "media-resource-table media-view-grid" : "media-resource-table media-view-list"} onScroll={event => {
    const element = event.currentTarget;
    const top = element.scrollTop;
    setRange(current => Math.floor(current.top / rowHeight) === Math.floor(top / rowHeight) ? current : { ...current, top });
  }} {...(grid ? ownKeys('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End') : ownKeys('ArrowUp', 'ArrowDown', 'Home', 'End'))} onContextMenu={event => { event.preventDefault(); onContextMenu(event.clientX, event.clientY); }}
    onFocusCapture={event => {
      const index = event.target.closest<HTMLElement>('[data-resource-index]')?.dataset.resourceIndex;
      if (index !== undefined) setFocusedKey(keys[Number(index)] ?? null);
    }}
    onKeyDown={event => {
      const row = event.target instanceof HTMLElement ? event.target : null;
      if (!row?.classList.contains('media-table-row')) return;
      const index = Number(row.parentElement?.dataset.resourceIndex);
      if (!Number.isInteger(index)) return;
      const next = event.key === 'ArrowDown' ? index + columns : event.key === 'ArrowUp' ? index - columns
        : grid && event.key === 'ArrowRight' ? index + 1 : grid && event.key === 'ArrowLeft' ? index - 1
        : event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : null;
      if (next === null || !keys.length) return;
      event.preventDefault();
      const target = Math.max(0, Math.min(keys.length - 1, next));
      const element = event.currentTarget;
      const offset = Math.floor(target / columns) * rowHeight;
      if (offset < element.scrollTop) element.scrollTop = offset;
      else if (offset + rowHeight > element.scrollTop + element.clientHeight) element.scrollTop = offset + rowHeight - element.clientHeight;
      setRange({ top: element.scrollTop, height: element.clientHeight });
      setRequestedFocus(target);
    }}>
    <div className="media-table-body media-virtual-body" style={{ height: rowCount * rowHeight }}>
      {[...indices].sort((left, right) => left - right).map(index => <div key={keys[index]} data-resource-index={index}
        className="media-virtual-row" style={{ top: Math.floor(index / columns) * rowHeight, height: rowHeight,
          left: `${(index % columns) * 100 / columns}%`, width: `${100 / columns}%` }}>{renderRow(index)}</div>)}
    </div>
  </div>;
}
