import { createPortal } from 'react-dom';
import { Button } from '../ui';

export const stageSections = {
  fixtures: '摆灯位',
  rows: '认一排灯',
  area: '画表演区',
  focus: '校准光束落点',
  compose: '编灯效',
  review: '写入 Show 副本',
  song: '放进歌曲',
  patch: 'MA 3D 外观',
} as const;
export type StageSection = keyof typeof stageSections;
const workflows: StageSection[][] = [
  ['fixtures', 'rows', 'area', 'patch'],
  ['compose', 'focus', 'review'],
  ['song'],
];

export function StageNavigation({
  host,
  section,
  select,
  unavailable = {},
  busy = false,
  opened = true,
}: {
  host: HTMLElement | null;
  section: StageSection;
  select: (next: StageSection) => void;
  unavailable?: Partial<Record<StageSection, string>>;
  busy?: boolean;
  opened?: boolean;
}) {
  if (!host) return null;
  return createPortal(
    <nav className="stage-subnav" aria-label="AI 编灯子菜单">
      {workflows.map(group => <div key={group[0]} className="stage-nav-group">
        {group.filter((key, i) => i === 0 || (opened && group.includes(section))).map((key, i) => (
        <Button
          key={key}
          className={i ? 'stage-nav-child' : undefined}
          variant="ghost"
          size="sm"
          disabled={busy || Boolean(unavailable[key]) || (!opened && key !== 'fixtures')}
          aria-current={section === key ? 'page' : undefined}
          title={!opened && key !== 'fixtures' ? '先打开现场 Show' : unavailable[key]}
          onClick={() => select(key)}
        >
          {stageSections[key]}
        </Button>
        ))}</div>)}
    </nav>,
    host,
  );
}
