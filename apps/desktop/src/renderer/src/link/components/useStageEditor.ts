import { useMemo, useState } from 'react';
import { audienceStageEnds, remainingStageRows, stageOrderAdjustments, stageRowSelection, writableStageRows } from '@tb/core/link';
import type {
  LightingScore,
  StageSaveResult,
  StageCandidate,
  StagePlan,
  StageSession,
  UnfinishedStage,
} from '@tb/schema';
import { useStageEditorState } from './useStageEditorState';
import { stageEditorMap } from './stage-editor-map';
import { stageEditorRows } from './stage-editor-rows';
import { useStageLivePositions } from './useStageLivePositions';
import { useStageIdentification } from './useStageIdentification';
export function useStageEditor(s: StageSession, onWritten: (result: StageSaveResult, plan: StagePlan) => void) {
  const state = useStageEditorState(s);
  const positionSync = useStageLivePositions(s.token);
  const geometry = stageEditorMap(state);
  const [lastSwap, rememberSwap] = useState<{ order: number[]; pair: number[] }>();
  const {
    plan,
    setPlan,
    setEditingRow,
    setChoice,
    ids,
    setIds,
    setOrderOk,
    setSwap,
    setCustom,
    setEnds,
    exceptions,
    setExceptions,
    picked,
    setPresetChecked,
    live,
    setStorage,
    sketch,
    doWork,
  } = state;
  const choose = (c: StageCandidate, i: number) => {
    setEditingRow(null);
    state.loadGeometry(null, sketch(c));
    setChoice(i);
    const selection = stageRowSelection(plan, c.ids);
    state.loadRig(c.name, selection.existing, selection.classification);
    setIds(selection.order);
    state.selectPreset('');
    setOrderOk(false);
    setSwap(null);
    setCustom('');
  };
  const updateIds = (next: number[]) => {
    const { positions, reordered } = stageOrderAdjustments(ids, next, exceptions);
    setIds(next);
    setOrderOk(false);
    if (!reordered) setPresetChecked(false);
    setSwap(null);
    setExceptions(positions);
  };
  const setAudience = (value: string) => {
    const side = (['bottom', 'top', 'left', 'right'] as const).find((x) => x === value) ?? null;
    setPlan({ ...plan, audience: side });
    if (!picked) setEnds(audienceStageEnds(side ?? 'bottom'));
  };
  const identification = useStageIdentification(state.setLive, state.setMessage);
  const { stopIdentification, stopPending } = identification;
  const identify = (walk: boolean, members = ids, pos?: number) =>
    doWork(async () => {
      if (!live) throw new Error('请先开启现场认灯');
      await identification.start({
        token: s.token,
        ids: members,
        walk,
        level: state.level,
        stepMs: state.stepMs,
        ...(pos ? { preset: pos } : {}),
      });
    });
  const saveDraft = async (next: StagePlan, preview = next, unfinished?: UnfinishedStage) => {
    if (preview.rows !== plan.rows || preview !== next) positionSync.preview(preview);
    await positionSync.settle();
    const result = await window.tbLink.saveStagePlan({ token: s.token, plan: next, write: false, ...(unfinished && { unfinished }) });
    setPlan(next);
    setStorage(result.path);
  };
  const save = async (next: StagePlan, write = false, score?: LightingScore) => {
    if (!write) return saveDraft(next);
    await positionSync.settle();
    const result = await window.tbLink.saveStagePlan({
      token: s.token, plan: next, write: true, ...(score ? { score } : {}),
    });
    onWritten(result, next);
  };
  const ready = writableStageRows(plan).reduce((n, r) => n + r.fixtures.length, 0);
  const [skipped, setSkipped] = useState<Set<number>>(() => new Set());
  const availableStageRows = useMemo(() => remainingStageRows(state.candidates, plan.rows), [state.candidates, plan.rows]);
  const includedStageRows = useMemo(() => availableStageRows.filter(row => !skipped.has(row.ids[0]!)), [availableStageRows, skipped]);
  const rowTools = stageEditorRows({ ...state, ...geometry, save, includedStageRows });
  const saveFixtureDraft = async (next: StagePlan, preview = next) => {
    await saveDraft(next, preview);
    const affected = (row: StagePlan['rows'][number]) => row.fixtures.some((f) => geometry.selected.has(f.id));
    if (!plan.rows.some((r) => affected(r) && !next.rows.includes(r)) &&
        !next.rows.some((r) => affected(r) && !plan.rows.includes(r))) return;
    const anchor = state.editingRow?.fixtures[0]?.id;
    const row = anchor === undefined ? undefined : next.rows.find((r) => r.fixtures.some((f) => f.id === anchor));
    if (row) state.loadRow(row, false);
    else {
      setEditingRow(null);
      state.selectPreset('');
      setOrderOk(false);
    }
  };
  const changeIdentificationTarget = (change: () => void) => {
    if (!live) return change();
    void doWork(async () => {
      await stopIdentification(false);
      change();
    });
  };
  return {
    ...state,
    positionSync,
    saveFixtureDraft,
    parkFixtureDraft: (unfinished: UnfinishedStage) => saveDraft(plan, plan, unfinished),
    ...geometry,
    ...rowTools,
    availableStageRows,
    includedStageRows,
    swappedPair: lastSwap?.order === ids ? lastSwap.pair : undefined,
    includeStageRow: (members: number[], include: boolean) => changeIdentificationTarget(() => setSkipped(current => {
      const next = new Set(current);
      for (const id of members) {
        if (include) next.delete(id);
        else next.add(id);
      }
      return next;
    })),
    choose,
    updateIds: (next: number[]) => changeIdentificationTarget(() => updateIds(next)),
    selectOrderFixture: (id: number) => {
      if (state.busy || stopPending || !ids.includes(id)) return;
      const first = state.swap;
      if (first === null || first === id) setSwap(first === null ? id : null);
      else changeIdentificationTarget(() => {
        const order = ids.map(n => n === first ? id : n === id ? first : n);
        updateIds(order);
        rememberSwap({ order, pair: order.filter(n => n === first || n === id) });
      });
    },
    setAudience,
    identify,
    changeIdentificationTarget,
    stopIdentification,
    stopPending,
    save,
    ready,
  };
}
export type StageEditorProps = ReturnType<typeof useStageEditor>;
