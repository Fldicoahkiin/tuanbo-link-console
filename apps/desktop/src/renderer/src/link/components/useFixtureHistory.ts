import { useState } from 'react';
import type { StagePlan } from '@tb/schema';
import type { FixtureEditorProps, StageFixtureDrafts } from './StageFixtureProperties';

type Snapshot = { plan: StagePlan; drafts: StageFixtureDrafts; heldPreview?: StagePlan };
type Edit = { before: Snapshot; after: Snapshot; input: symbol | undefined };

// A drag (regardless of the number of lamps) or a single field edit has one starting pose.
export function useFixtureHistory(
  { editor, changes, setChanges, resume }: FixtureEditorProps,
  draftPlan: (drafts: StageFixtureDrafts, plan?: StagePlan) => StagePlan | null,
) {
  const { plan, saveFixtureDraft, positionSync } = editor;
  const [history, setHistory] = useState<Edit[]>([]);
  const [resumed] = useState<Snapshot | undefined>(() => resume ? { plan, drafts: changes, heldPreview: plan } : undefined);
  const restored = resumed?.plan === plan && resumed.drafts === changes ? resumed : undefined;
  const head = history.at(-1);
  const current = head?.after.plan === plan && head.after.drafts === changes ? head : undefined;

  function record(after: Snapshot, merge: boolean, input?: symbol) {
    if (!current && !restored && !draftPlan(changes)) {
      setHistory([]);
      setChanges(after.drafts);
      return;
    }
    const before = merge && current ? current.before : current?.after ?? restored ?? { plan, drafts: changes };
    const past = current ? (merge ? history.slice(0, -1) : history) : [];
    setHistory([...past.slice(-99), { before, after, input }]);
    setChanges(after.drafts);
  }
  function change(next: StageFixtureDrafts, input?: symbol) {
    const preview = draftPlan(next);
    const heldPreview = !preview && (current?.after.heldPreview ?? restored?.heldPreview ?? draftPlan(changes));
    record({ plan, drafts: next, ...(heldPreview && { heldPreview }) }, input !== undefined && input === current?.input, input);
    if (preview) positionSync.preview(preview);
  }
  async function apply(next: StagePlan) {
    await saveFixtureDraft(next);
    // Saving the current draft keeps the last physical edit as the next undo step.
    record({ plan: next, drafts: new Map() }, changes.size > 0);
  }
  async function undo() {
    if (!current) return;
    const before = current.before;
    // A 2D edit can be undone before its third coordinate is known. Restore the last complete console preview.
    const preview = before.heldPreview ?? draftPlan(before.drafts, before.plan);
    if (!preview) throw new Error('无法恢复上一次灯位，请检查坐标。');
    if (plan !== before.plan) await saveFixtureDraft(before.plan, preview);
    else if (preview !== current.after.heldPreview) positionSync.preview(preview);
    setChanges(before.drafts);
    setHistory(history.slice(0, -1));
    editor.setMessage('已撤回上次灯位修改');
  }
  return { change, apply, undo, canUndo: Boolean(current) };
}
