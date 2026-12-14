import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { NEUTRAL_ADJUSTMENT, type PictureAdjustment } from '@tb/core/link';
import type { ReferenceCanvasTransform } from '@tb/schema';
import { referenceCanvasTransformSchema } from '@tb/schema';
import { Disclosure, IconButton, WithUnit, Button } from '../ui';
import { PropertyNumberInput } from './PropertyNumberInput';

export type LookControls<T = ReferenceCanvasTransform> = {
  locked: boolean;
  live: boolean;
  onPreview: (transform: T | null) => void;
  onTransform: (transform: T, group?: string) => void;
};

type Gesture = { id: number; group: string; initial: number; frame: number; next: number; written: number };

/** Stopped: ephemeral look, commit once. Native playback: grouped document revisions on the existing live-edit path. */
export function Adjustment<T = ReferenceCanvasTransform>(props: Omit<LookControls<T>, 'onPreview'> & {
  onPreview?: LookControls<T>['onPreview'];
  label: string; unit: string; value: number; min: number; max: number; reset: number;
  make: (value: number) => T;
  integer?: boolean;
}) {
  const { label, unit, value, min, max, reset, locked, onPreview } = props;
  const [draft, setDraft] = useState<number | null>(null);
  const pointer = useRef<Gesture | null>(null);
  const keyboard = useRef('');
  const current = useRef(props);
  current.current = props;
  const commit = (next: number, group?: string) => {
    const view = current.current;
    if (!view.locked && next !== view.value) view.onTransform(view.make(next), group);
  };
  const finish = (accept: boolean) => {
    const drag = pointer.current;
    if (!drag) return;
    pointer.current = null;
    cancelAnimationFrame(drag.frame);
    setDraft(null);
    const final = accept ? drag.next : drag.initial;
    if (final !== drag.written && !current.current.locked) current.current.onTransform(current.current.make(final), drag.group);
    else onPreview?.(null);
  };
  useEffect(() => () => {
    const drag = pointer.current;
    if (drag) {
      cancelAnimationFrame(drag.frame);
      pointer.current = null;
      onPreview?.(null);
    }
  }, [onPreview]);
  return <div className="clip-adjust">
    <span>{label}</span>
    <input type="range" aria-label={label} min={min} max={max} step={1} disabled={locked} value={draft ?? value}
      onPointerDown={event => {
        if (event.button !== 0 || pointer.current) return;
        pointer.current = { id: event.pointerId, initial: value, group: crypto.randomUUID(), frame: 0, next: value, written: value };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={event => { if (event.pointerId === pointer.current?.id) finish(true); }}
      onLostPointerCapture={() => finish(false)} onPointerCancel={() => finish(false)}
      onFocus={() => { keyboard.current = crypto.randomUUID(); }} onBlur={() => finish(false)}
      onChange={event => {
        const next = event.currentTarget.valueAsNumber;
        const drag = pointer.current;
        if (!drag) { commit(next, keyboard.current); return; }
        setDraft(next);
        drag.next = next;
        if (!drag.frame) drag.frame = requestAnimationFrame(() => {
          drag.frame = 0;
          const view = current.current;
          if (view.locked || pointer.current !== drag) return;
          if (view.live) {
            if (drag.written !== drag.next) view.onTransform(view.make(drag.next), drag.group);
            drag.written = drag.next;
          } else view.onPreview?.(view.make(drag.next));
        });
      }} />
    <WithUnit unit={unit}><PropertyNumberInput className="ui-input" label={label + '数值'} value={draft ?? value}
      precision={props.integer ? 0 : 2} step={props.integer ? 1 : 0.01} min={min} max={max} disabled={locked}
      onPreview={props.live ? undefined : next => onPreview?.(next === null ? null : props.make(next))} onCommit={next => commit(next)} /></WithUnit>
    <IconButton label={'重置' + label} size="sm" icon={RotateCcw} disabled={locked || value === reset} onClick={() => commit(reset)} />
  </div>;
}

const groups = [
  ['色彩', [['temperature', '色温'], ['tint', '色调'], ['saturation', '饱和度'], ['hue', '色相']]],
  ['明度', [['brightness', '亮度'], ['contrast', '对比度'], ['gamma', '伽马']]]
] as const;

const PRESET_KEY = 'tblink.editor.color-preset';
export function ColorAdjustments(props: LookControls & {
  transform: ReferenceCanvasTransform;
  notify: (message: string, tone?: 'info' | 'error') => void;
  onApplyAll: (adjustment: PictureAdjustment) => void;
}) {
  const { notify } = props;
  const [preset, setPreset] = useState<PictureAdjustment | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(PRESET_KEY);
      if (saved) setPreset(referenceCanvasTransformSchema.shape.adjustment.unwrap().parse(JSON.parse(saved)));
    } catch (reason) {
      console.error(reason);
      notify('无法读取本机调色预设，请重新保存预设', 'error');
    }
  }, [notify]);
  const { transform } = props;
  const values = transform.adjustment ?? NEUTRAL_ADJUSTMENT;
  const make = (key: keyof PictureAdjustment, value: number) => {
    const result = { ...transform };
    const adjustment = { ...values, [key]: value };
    if (Object.entries(adjustment).every(([field, v]) => field === 'strength' ? v === 100 : v === 0)) delete result.adjustment;
    else result.adjustment = adjustment;
    return result;
  };
  return <>
    <Adjustment {...props} label="强度" unit="%" value={values.strength} min={0} max={100} reset={100} make={v => make('strength', v)} />
    {groups.map(([heading, fields]) => <Disclosure className="look-section" key={heading} title={heading} open>
      {fields.map(([key, label]) => <Adjustment {...props} key={key} label={label} unit={key === 'hue' ? '°' : ''}
        value={values[key]} min={key === 'hue' ? -180 : -100} max={key === 'hue' ? 180 : 100} reset={0} make={v => make(key, v)} />)}
    </Disclosure>)}
    <div className="layout-preset-row color-actions">
      <IconButton label="重置调整" size="sm" icon={RotateCcw} disabled={props.locked || !transform.adjustment}
        onClick={() => { const result = { ...transform }; delete result.adjustment; props.onTransform(result); }} />
      <Button variant="secondary" size="sm" disabled={!transform.adjustment} title="保存到本机，覆盖上次的调色预设" onClick={() => {
        try {
          localStorage.setItem(PRESET_KEY, JSON.stringify(values));
          setPreset(values);
          props.notify('调色预设已保存在本机。');
        } catch (reason) {
          console.error(reason);
          props.notify('无法保存调色预设，请检查磁盘空间', 'error');
        }
      }}>保存预设</Button>
      {preset && <Button variant="secondary" size="sm" disabled={props.locked}
        onClick={() => props.onTransform({ ...transform, adjustment: preset })}>使用预设</Button>}
      <Button variant="secondary" size="sm" disabled={props.locked || !transform.adjustment} title="应用到本节目所有未锁定的视频和图片，保留各自的位置与裁剪"
        onClick={() => props.onApplyAll(values)}>应用全部</Button>
    </div>
  </>;
}
