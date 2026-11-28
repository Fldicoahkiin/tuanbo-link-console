import type { StageFixture } from '@tb/schema';
import { Button } from '../ui';

function modelDescription(fixture: StageFixture) {
  const classes = fixture.moduleClasses;
  if (!classes?.length) return 'Show 未提供完整的模型类别';
  if (classes.every(name => name === 'None')) return '全部模块关闭了三维显示';
  return '模块类别 · ' + classes.join(' / ');
}

export function StageFixtureModel({ fixture }: { fixture: StageFixture }) {
  return <details>
    <summary>MA 3D 外观</summary>
    <p>{modelDescription(fixture)}</p>
    <small>在 onPC 的 Fixture Positions → Model 查看指定外观。灯体外形和光束效果需在 MA 3D 中核对。</small>
  </details>;
}

export function StageFixtureModels({ fixtures, inspect }: { fixtures: StageFixture[]; inspect: (id: number) => void }) {
  const groups = new Map<string, StageFixture[]>();
  const origin = fixtures.filter(f => f.position && f.position.x === 0 && f.position.y === 0 && f.position.z === 0);
  for (const fixture of fixtures) {
    const key = JSON.stringify([fixture.typeNumber, fixture.type, fixture.mode, fixture.moduleClasses]);
    const group = groups.get(key);
    if (group) group.push(fixture);
    else groups.set(key, [fixture]);
  }
  const hiddenCount = fixtures.filter(f => f.moduleClasses?.every(name => name === 'None')).length;
  return <section className="stage-model-report">
    <h2>MA 3D 为什么看不到灯</h2>
    {origin.length > 1 && <p>打开 Show 时有 {origin.length} 台叠在原点。点灯号可以去图上排位。</p>}
    {hiddenCount > 0 && <p>{hiddenCount} 台灯的全部模块关闭了三维显示（None）。可在 onPC 工作副本的 Fixture Types → Module Manager 核对类别。</p>}
    <p>需要更换灯体外形时，可在 MA 3D 中右键灯体，选择 Change Model。</p>
    {[...groups.values()].map(group => {
      const first = group[0]!;
      return <details key={first.id}>
        <summary>{first.type} · {group.length} 台{first.moduleClasses?.every(name => name === 'None') && ' · 三维显示已关闭'}</summary>
        <p>{modelDescription(first)}</p>
        <div className="stage-actions">{group.map(f => <Button key={f.id} size="sm" variant="secondary"
          title={'在图上查看 ' + f.id + ' 号灯'} onClick={() => inspect(f.id)}>{f.id}</Button>)}</div>
      </details>;
    })}
  </section>;
}
