import { useState } from 'react';
import { lightingFamilyNames, lightingFamilySchema, type StageRow } from '@tb/schema';
import { Select, TextInput } from '../ui';

type RigName = Pick<StageRow, 'mount' | 'name' | 'family'>;
type RigClass = Omit<RigName, 'name'>;
const familiesAt = (mount: StageRow['mount'], label: string): RigName[] =>
  lightingFamilySchema.options.map(family => ({ mount, family, name: label + ' · ' + lightingFamilyNames[family] }));
const rigs: RigName[] = [
  { name: '顶挂', mount: 'flown' },
  ...familiesAt('floor', '地排'),
  { name: '其他地排', mount: 'floor' },
  ...familiesAt('flown', '顶挂'),
  ...familiesAt(undefined, '位置待定'),
];

function rigIndex(row?: RigClass) {
  return row ? rigs.findIndex(r => r.mount === row.mount && r.family === row.family) : -1;
}

export function useStageRigName(initial: string, existing?: RigName, classification: RigClass | undefined = existing) {
  const [fallback, setFallback] = useState(initial);
  const [name, setName] = useState(existing?.name ?? initial);
  const [rig, setRig] = useState(() => rigIndex(classification));
  function loadRig(defaultName: string, row?: RigName, classification: RigClass | undefined = row) {
    setFallback(defaultName);
    setName(row?.name ?? defaultName);
    setRig(rigIndex(classification));
  }
  function selectRig(next: number) {
    if (!name.trim() || name === (rigs[rig]?.name ?? fallback)) setName(rigs[next]?.name ?? fallback);
    setRig(next);
  }
  return { name, setName, rig, selectRig, loadRig, mount: rigs[rig]?.mount, family: rigs[rig]?.family };
}

export function StageRigSelect({ rig, selectRig }: { rig: number; selectRig: (index: number) => void }) {
  return <label>
    安装位置
    <Select aria-label="安装位置" value={rig} onChange={e => selectRig(Number(e.target.value))}>
      <option value={-1}>未指定</option>
      {rigs.map((r, i) => <option key={r.name} value={i}>{r.name}</option>)}
    </Select>
  </label>;
}

export function StageRigFields(form: Pick<ReturnType<typeof useStageRigName>, 'rig' | 'selectRig' | 'name' | 'setName'>) {
  return <>
    <StageRigSelect {...form} />
    <label>灯排名称<TextInput value={form.name} maxLength={128} onChange={e => form.setName(e.target.value)} /></label>
  </>;
}
