import { useLayoutEffect, useMemo, useState } from 'react';
import { editStageFixturePositions, resolveStageLine, stageLineFromKnownEnds, stageRowSelection } from '@tb/core/link';
import { Button } from '../ui';
import type { StageRigFormProps } from './StageRigPlacement';

export function StageKnownEnds({ editor, ids, candidate, existing, selection, metric, apply, blocked, picking, previewLine }: StageRigFormProps) {
  // Saved order takes precedence over a proposal from the Show.
  const order = useMemo(() => candidate && candidate.ids.length !== ids.length
    ? stageRowSelection(editor.plan, candidate.ids).order : ids, [candidate, editor.plan, ids]);
  const line = useMemo(() => {
    const estimate = stageLineFromKnownEnds(order, ids, metric, editor.inventory);
    if (!estimate || resolveStageLine(editor.plan, { unit: 'm' }, estimate.missing, new Map(), true, null).incompatible.length) return null;
    return estimate;
  }, [order, ids, metric, editor.inventory, editor.plan]);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!open || !line || blocked || picking) return;
    previewLine(line.missing);
    return () => previewLine(null);
  }, [open, line, blocked, picking, previewLine]);
  if (!line) return null;
  const name = candidate?.name ?? existing?.name ?? '灯排 ' + order[0];
  const scope = existing?.name ?? (ids.length === order.length ? name.slice(0, 128) : name.slice(0, 120) + ' · 所选灯位');
  const fill = () => editor.doWork(async () => {
    const edits = line.fixtures.map(f => ({
      fixture: editor.byId.get(f.id)!, unit: 'm' as const, position: f.position, source: f.source,
    }));
    await apply(editStageFixturePositions(editor.plan, edits, { name: scope, ...selection.classification }));
  });
  return <details className="stage-work" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>沿用 {order[0]}、{order.at(-1)} 号两端</summary>
    <p>预计灯距 {Number(line.spacing.toFixed(3))} 米。
      {line.start.z === line.end.z ? '整排高度 ' + line.start.z + ' 米。' : '两端高度 ' + line.start.z + '、' + line.end.z + ' 米。'}</p>
    <div className="stage-rig-order" aria-label="整排参照顺序">{order.join(' · ')}</div>
    <small>将所选 {ids.length} 台存为「{scope}」。已有坐标的灯保留原位。</small>
    <Button size="sm" disabled={editor.busy || blocked || picking} onClick={() => void fill()}>
      确认等距，补齐 {line.missing.length} 台
    </Button>
  </details>;
}
