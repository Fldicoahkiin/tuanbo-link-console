import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Lock, LockOpen, Trash2, Volume2, VolumeX, type LucideIcon } from 'lucide-react';
import { Button, IconButton, Menu, MenuItem } from '../ui';
import type { useLayerReorder } from './useLayerReorder';

export type TrackControl = { value: boolean; change: () => void; disabled?: boolean };
type Props = {
  id: string; label: string; shortLabel?: string | undefined; icon: LucideIcon; className: string; grip?: string;
  position: number; count: number; reorder: ReturnType<typeof useLayerReorder>;
  lock: TrackControl; show?: TrackControl | undefined; mute?: TrackControl | undefined; solo?: TrackControl | undefined;
  move: (key: string, target: number) => void;
  select?: (() => void) | undefined; remove?: (() => void) | undefined; busy?: boolean;
};

function Toggle({ name, icon, value, change, disabled }: TrackControl & { name: string; icon: ComponentProps<typeof IconButton>['icon'] }) {
  return <IconButton size="sm" label={name} icon={icon} data-muted={value && icon === VolumeX} aria-pressed={value} onClick={change} disabled={disabled} />;
}

/** The track kind doubles as the drag handle. Secondary and destructive operations stay in the context menu. */
export function TimelineLayerHeading(props: Props): ReactNode {
  const { id, position, label, lock, show, mute, solo, reorder, move, busy } = props;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const startY = useRef<number | null>(null);
  const events = reorder.bind(id, lock.value || !!busy);
  const drag = reorder.drag;
  const edge = drag && drag.target === position - 1 && drag.index !== drag.target ? drag.index > drag.target ? 'before' : 'after' : undefined;
  const close = () => setMenu(null);
  const shift = (offset: number) => { close(); move(id, position - 1 + offset); };
  const hint = lock.value ? label + ' · 已锁定' : label + ' · 上下拖动排序，右键查看更多操作';
  return <div role="group" aria-label={id === 'lighting' ? '调整灯光轨道顺序' : label} title={hint} data-track-position={position} data-track-key={id}
    data-drop-edge={edge} data-dragging={drag?.key === id} style={{ order: position }}
    className={`track-heading editor-track ${props.className}${lock.value ? ' is-locked' : ''}`}
    {...events} onPointerDown={event => { startY.current = event.clientY; events.onPointerDown(event); }}
    onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }}>
    <IconButton size="sm" className={'track-kind ' + (props.grip ?? '')} icon={props.icon} label={label} title={hint}
      onClick={event => {
        if (event.detail && startY.current !== null && Math.abs(event.clientY - startY.current) >= 4) return;
        if (props.select) { props.select(); return; }
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({ x: rect.left, y: rect.bottom });
      }} />
    {props.shortLabel && <span className="track-label">{props.shortLabel}</span>}
    <Toggle {...lock} icon={lock.value ? Lock : LockOpen} name={(lock.value ? '解锁' : '锁定') + label} />
    {show && <Toggle {...show} icon={show.value ? Eye : EyeOff} name={(show.value ? '隐藏' : '显示') + label} />}
    {mute && <Toggle {...mute} icon={mute.value ? VolumeX : Volume2} name={(mute.value ? '取消静音' : '静音') + label} />}
    {solo && <Button variant="ghost" size="sm" className="track-solo" aria-label={label + '独奏'} title={label + '独奏'}
      aria-pressed={solo.value} onClick={solo.change} disabled={solo.disabled}>S</Button>}
    {menu && <Menu {...menu} title={label} label="轨道菜单" onClose={close}>
      <MenuItem icon={lock.value ? LockOpen : Lock} disabled={!!lock.disabled} onSelect={() => { close(); lock.change(); }}>{lock.value ? '解锁轨道' : '锁定轨道'}</MenuItem>
      <MenuItem icon={ArrowUp} disabled={lock.value || busy || position === 1} onSelect={() => shift(-1)}>上移轨道</MenuItem>
      <MenuItem icon={ArrowDown} disabled={lock.value || busy || position === props.count} onSelect={() => shift(1)}>下移轨道</MenuItem>
      {props.remove && <MenuItem icon={Trash2} danger disabled={lock.value || !!busy} onSelect={() => { close(); props.remove?.(); }}>删除轨道</MenuItem>}
    </Menu>}
  </div>;
}
