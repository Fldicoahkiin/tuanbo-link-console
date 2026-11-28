import type { StageRow } from '@tb/schema';
import { Menu, MenuItem, MenuSeparator } from '../ui';
import type { StageMark } from './Ma2StageMap';
import type { DrawingOptions } from './StageDrawingTools';

export function StageFixtureMenu({ at, marks, rows, relative, elevation, selectedCount, select, close }: {
  at: { x: number; y: number; ids: number[] };
  marks: StageMark[];
  rows: ReadonlyMap<number, StageRow>;
  relative: boolean;
  elevation: boolean;
  selectedCount: number;
  select: DrawingOptions['select'];
  close: () => void;
}) {
  const hitIds = new Set(at.ids);
  const visible = new Set(marks.filter(m => !m.context).map(m => m.id));
  const hits = marks.filter(m => !m.context && hitIds.has(m.id)).sort((a, b) => a.id - b.id);
  const hitRows = new Set(hits.map(m => rows.get(m.id)));
  const rowChoices = [...hitRows].flatMap(row => {
    if (!row) return [];
    const ids = row.fixtures.map(f => f.id).filter(id => visible.has(id));
    if (ids.length < 2) return [];
    const scope = ids.length === row.fixtures.length ? '选整排' : '选本图可见';
    return [{ ids, label: scope + ' · ' + row.name + ' · ' + ids.length + ' 台' }];
  });
  function pick(ids: number[]) {
    close();
    select(ids, 'replace');
  }
  if (!hits.length) return null;
  const stack = hits.length > 1;
  return (
    <Menu x={at.x} y={at.y} label={stack ? '选择重叠的灯' : '选择灯具或灯排'}
      title={stack ? hits.length + ' 台灯在这里' : rows.get(hits[0]!.id)?.name ?? '灯具'} onClose={close}>
      {hits.map(m => {
        const row = hitRows.size > 1 ? ' · ' + (rows.get(m.id)?.name ?? '未分排') : '';
        const distance = relative ? '' : elevation
          ? m.missingAxis === 'y' ? ' · 待补纵深' : ' · 纵深 ' + m.position.y + ' m'
          : m.missingAxis === 'z' ? ' · 待补高度' : ' · 高度 ' + m.position.z + ' m';
        const label = m.id + ' 号' + row + distance;
        return <MenuItem key={m.id} title={label} checked={selectedCount === 1 && m.selected}
          onSelect={() => pick([m.id])}>{label}</MenuItem>;
      })}
      {rowChoices.length > 0 && <MenuSeparator />}
      {rowChoices.map(({ ids, label }) => (
        <MenuItem key={ids[0]} title={label} onSelect={() => pick(ids)}>{label}</MenuItem>
      ))}
    </Menu>
  );
}
