import { editStageFixturePositions } from '@tb/core/link';
import { Button } from '../ui';
import type { FixtureDesk } from './useFixtureDesk';
import { StageRigFields, useStageRigName } from './StageRigSelect';

export function StageSketchRow({ desk }: { desk: FixtureDesk }) {
  const { editor, sketch, rowSelection: { existing: savedRow, classification }, candidate, layoutView } = desk;
  const suggestedName = candidate?.ids.length === sketch.length ? candidate.name : '灯排 ' + sketch[0]!.id;
  const rig = useStageRigName(suggestedName, savedRow, classification);
  const saved = savedRow?.checked && savedRow.name === rig.name.trim() && savedRow.mount === rig.mount && savedRow.family === rig.family;
  const save = () => editor.doWork(async () => {
    const edits = sketch.map(f => ({
      fixture: editor.byId.get(f.id)!, unit: 'relative' as const, ...(layoutView && { layoutView }), position: f.position, source: f.source,
    }));
    await desk.apply(editStageFixturePositions(editor.plan, edits, { name: rig.name.trim(), mount: rig.mount, family: rig.family }));
  });
  return (
    <fieldset className="stage-work stage-score-fields" disabled={editor.busy || desk.changes.size > 0}>
      <StageRigFields {...rig} />
      <small>{layoutView ? '沿用 Layout ' + layoutView + ' 的相对位置。' : desk.unplacedRow ? '菱形表示建议顺序，保存后可拖动。' : '按下列顺序保存相对灯排。'}补齐实测尺寸后可同步灯位。</small>
      <div className="stage-rig-order" aria-label="选灯顺序">{sketch.map(f => f.id).join(' · ')}</div>
      <Button variant="primary" disabled={saved || !rig.name.trim()} onClick={() => void save()}>{saved ? '此排顺序已确认' : '确认顺序并保存相对灯排'}</Button>
    </fieldset>
  );
}
