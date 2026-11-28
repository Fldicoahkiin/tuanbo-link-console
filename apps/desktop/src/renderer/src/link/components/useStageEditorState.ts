import { useMemo, useRef, useState } from 'react';
import { audienceStageEnds, stageCandidates, stageRowSelection, usableStageIds, type StageAdjustment } from '@tb/core/link';
import type { StageCandidate, StagePoint, StageRow, StageSession } from '@tb/schema';
import { useStageRigName } from './StageRigSelect';
import { useStageLinePicker } from './useStageLinePicker';
export const point = (x: number, y: number, z = 0) => ({ x, y, z });
export type Pair = [StagePoint, StagePoint];
function useStageWork(initialMessage: string) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(initialMessage),
    [error, setError] = useState('');
  const doWork = async (task: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return {busy,setBusy,message,setMessage,error,setError,doWork};
}
function useStagePreset() {
  const [preset, select] = useState('');
  const [presetChecked, setPresetChecked] = useState(false);
  function selectPreset(value: string, checked = false) {
    select(value);
    setPresetChecked(checked);
  }
  return { preset, presetChecked, setPresetChecked, selectPreset };
}
export function useStageEditorState(s: StageSession) {
  const work = useStageWork(s.unfinished ? '已恢复上次暂存的 ' + s.unfinished.fixtures.length + ' 台灯位输入。' : '');
  const [inventory, setInventory] = useState(s.inventory);
  const lamps = inventory.fixtures;
  const byId = useMemo(() => new Map(lamps.map((f) => [f.id, f])), [lamps]);
  const known = useMemo(() => usableStageIds(lamps), [lamps]);
  const candidates = useMemo(() => stageCandidates(inventory), [inventory]);
  const [plan, setPlan] = useState(s.plan);
  const [preservePositions, setPreservePositions] = useState(true);
  const [editingRow, setEditingRow] = useState<StageRow | null>(null);
  const firstCandidate = candidates[0];
  const initial = useMemo(() => stageRowSelection(s.plan, firstCandidate?.ids ?? []), [s.plan, firstCandidate]);
  const [choice, setChoice] = useState(0), [ids, setIds] = useState(initial.order);
  const rigName = useStageRigName(firstCandidate?.name ?? '', initial.existing, initial.classification);
  const [keep, setKeep] = useState(known.size > 0);
  const [orderOk, setOrderOk] = useState(false),
    [swap, setSwap] = useState<number | null>(null);
  const [filter, setFilter] = useState(''),
    [custom, setCustom] = useState('');
  const sketch = (c: StageCandidate | undefined) =>
    new Map<number, StageAdjustment>(c?.sketch?.map((p) => [p.id, { position: point(p.x, p.y), source: 'layout' }]));
  const [ends, setEnds] = useState<Pair>(() => audienceStageEnds(plan.audience ?? 'bottom'));
  const linePicker = useStageLinePicker();
  const [width, setWidth] = useState(''),
    [depth, setDepth] = useState(''),
    [height, setHeight] = useState(''),
    [offset, setOffset] = useState('');
  const [unit, setUnit] = useState<StageRow['unit']>('relative');
  const [roll, setRoll] = useState(''),
    [pitch, setPitch] = useState('');
  const [rotation, setRotation] = useState(''),
    [exceptions, setExceptions] = useState(() => sketch(candidates[0]));
  const [direct, setDirect] = useState(false),
    [picked, setPicked] = useState(false);
  const [flip, setFlip] = useState<Set<number>>(new Set());
  const focus = useStagePreset();
  const [individual, setIndividual] = useState(''),
    [individualRot, setIndividualRot] = useState('');
  const [rotations, setRotations] = useState<Map<number, number>>(new Map());
  const [stepMs, setStepMs] = useState<500 | 800 | 1200>(800);
  const [live, setLive] = useState(false),
    [level, setLevel] = useState(15);
  const [storage, setStorage] = useState('');
  // Both choosing a candidate and reopening a row replace the geometry being edited.
  const loadGeometry = (row: StageRow | null, adjustments: Map<number, StageAdjustment>) => {
    const first = row?.fixtures[0]?.position;
    const last = row?.fixtures.at(-1)?.position;
    setUnit(row?.unit ?? 'relative');
    setDirect(row?.unit === 'm');
    setPicked(Boolean(first && last));
    setEnds(first && last ? [first, last] : audienceStageEnds(plan.audience ?? 'bottom'));
    setHeight(first ? String(first.z) : '');
    setWidth('');
    setDepth('');
    setOffset('');
    linePicker.cancel();
    setRoll('');
    setPitch('');
    setRotation('');
    setRotations(new Map());
    setFlip(new Set());
    setIndividual('');
    setIndividualRot('');
    setPreservePositions(true);
    setExceptions(adjustments);
  };
  function loadRow(row: StageRow, reuse: boolean) {
    setKeep(false);
    loadGeometry(row, reuse ? new Map<number, StageAdjustment>() : new Map(
      row.fixtures.map(({ id, position, source }) => [id, { position, source }]),
    ));
    const saved = reuse ? undefined : row.focusPreset;
    focus.selectPreset(saved ? String(saved) : '', Boolean(saved));
    if (reuse) return;
    setEditingRow(row);
    setIds(row.fixtures.map((f) => f.id));
    rigName.loadRig(candidates[choice]?.name ?? row.name, row);
    setCustom('');
    setOrderOk(row.checked);
    setSwap(null);
  }
  return {
    ...work,
    loadRow,
    inventory,
    setInventory,
    plan,
    preservePositions,
    setPreservePositions,
    setPlan,
    editingRow,
    setEditingRow,
    choice,
    setChoice,
    ids,
    setIds,
    ...rigName,
    keep,
    setKeep,
    orderOk,
    setOrderOk,
    swap,
    setSwap,
    filter,
    setFilter,
    custom,
    setCustom,
    ends,
    setEnds,
    picking: linePicker.step,
    linePicker,
    width,
    setWidth,
    depth,
    setDepth,
    height,
    setHeight,
    offset,
    setOffset,
    unit,
    setUnit,
    roll,
    setRoll,
    pitch,
    setPitch,
    rotation,
    setRotation,
    exceptions,
    setExceptions,
    direct,
    setDirect,
    picked,
    setPicked,
    flip,
    setFlip,
    ...focus,
    individual,
    setIndividual,
    individualRot,
    setIndividualRot,
    rotations,
    setRotations,
    stepMs,
    setStepMs,
    live,
    setLive,
    level,
    setLevel,
    storage,
    setStorage,
    lamps,
    known,
    candidates,
    byId,
    sketch,
    loadGeometry,
    s,
  };
}
export type StageEditorState = ReturnType<typeof useStageEditorState>;
