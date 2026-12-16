import { Select } from '../ui';
const views = { mix: '中文灯箱台', edit: '素材与配灯', original: 'MADRIX 5 原版', qlc: 'QLC+ 原版' };
export type PixelDeskView = keyof typeof views;
export function PixelDeskSelector({ value, change }: { value: PixelDeskView; change: (value: PixelDeskView) => void }) {
  return <Select className="lamp-workspace-select" width="auto" aria-label="灯箱工作区" value={value} onChange={e => {
    const next = e.target.value;
    if (next === 'qlc' || next === 'mix' || next === 'edit' || next === 'original') change(next);
  }}>{Object.entries(views).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select>;
}
