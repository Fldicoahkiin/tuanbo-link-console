import { useImperativeHandle, useState, type ReactNode, type Ref } from 'react';
import { Eye, EyeOff, Undo2, X } from 'lucide-react';
import type { StageRow, UnfinishedStage } from '@tb/schema';
import { Button, IconButton, Select, TextInput } from '../ui';
import { useKeyOverlay } from '../keys/useKeyCommands';
import { StageFixtureProperties, StageMissingCoordinate, type FixtureEditorProps } from './StageFixtureProperties';
import { useFixtureDesk, type FixtureDesk } from './useFixtureDesk';
import { FixturePlot } from './FixturePlot';
import { StageSketchRow } from './StageSketchRow';
import { StageRigPlacement } from './StageRigPlacement';
import { StageAudienceSelect, stageCandidateLabel } from './Ma2StageSurvey';

function FixtureGroupPicker({ editor, plan, choose, visible }: Pick<FixtureDesk, 'editor' | 'plan' | 'choose'> & { visible: Set<number> }) {
  const groups = [
    { label: '已保存的灯排', options: plan.rows.flatMap((r, index) => r.fixtures.length > 1
      ? [{ key: 'row/' + index, name: r.name + ' · ' + r.fixtures.length + ' 台', group: { name: r.name, ids: r.fixtures.map(f => f.id), layout: r.layoutView } }]
      : []) },
    { label: 'Show 中的候选', options: editor.candidates.map((c, index) => ({
      key: 'candidate/' + index, name: stageCandidateLabel(c), group: c,
    })) },
  ].map(group => ({ ...group, options: group.options.flatMap(option => {
    const ids = option.group.ids.filter(id => visible.has(id));
    if (!ids.length) return [];
    const name = ids.length === option.group.ids.length ? option.name : option.name + ' · 筛中 ' + ids.length + ' 台';
    return [{ ...option, ids, name }];
  }) }));
  return (
    <Select aria-label="选择整排灯具" value="" onChange={e => {
      const option = groups.flatMap(g => g.options).find(o => o.key === e.target.value);
      if (option) choose(option.ids, true, option.group);
    }}>
      <option value="">按 Show 分组或灯排选择</option>
      {groups.map(g => g.options.length > 0 && <optgroup key={g.label} label={g.label}>
        {g.options.map(o => <option key={o.key} value={o.key}>{o.name}</option>)}
      </optgroup>)}
    </Select>
  );
}

function FixtureCatalog(desk: FixtureDesk & { layerFilter: ReactNode; openRows: () => void; openPerastage: () => void }) {
  const {
    editor,
    lamps,
    plan,
    known,
    changes,
    placements,
    filter,
    setFilter,
    selected,
    shown,
    choose,
  } = desk;
  const visibleIds = new Set(shown.map(f => f.id));
  const rows = plan.rows.filter(r => r.mount || r.fixtures.length > 1);
  return (
    <section className="stage-panel stage-catalog">
      <header>
        <h2>灯具清单</h2>
        <span>
          {shown.length} / {lamps.length}
        </span>
      </header>
      <Button size="sm" variant="primary" disabled={desk.busy || desk.pick !== null} onClick={desk.openPerastage}>用 Perastage 摆灯</Button>
      <Button size="sm" variant="secondary" disabled={desk.busy || desk.pick !== null} onClick={desk.openRows}>找现场的一排灯</Button>
      {rows.length > 0 && (
        <details className="stage-layer-list" open>
          <summary>安装灯排</summary>
          {rows.map((row) => {
            const ids = row.fixtures.map((f) => f.id);
            const matches = ids.filter(id => visibleIds.has(id));
            const visible = ids.some((id) => !desk.hidden.has(id));
            const count = matches.filter(id => selected.has(id)).length;
            return (
              <div key={ids[0]}>
                <input type="checkbox" aria-label={'勾选灯排 ' + row.name} title="将这排加入或移出选区"
                  checked={count > 0 && count === matches.length} disabled={!matches.length || desk.busy}
                  ref={input => { if (input) input.indeterminate = count > 0 && count < matches.length; }}
                  onChange={e => desk.selectMembers(matches, e.target.checked ? 'add' : 'remove', true)} />
                <IconButton
                  icon={visible ? Eye : EyeOff}
                  size="sm"
                  label={(visible ? '隐藏' : '显示') + row.name}
                  aria-pressed={visible}
                  onClick={() => desk.showFixtures(ids, !visible)}
                />
                <button
                  type="button"
                  aria-pressed={count > 0 && count === selected.size && count === matches.length}
                  disabled={!matches.length}
                  onClick={() => choose(matches, true)}
                >
                  <span>{row.name}</span>
                  <small>{matches.length === ids.length ? ids.length : matches.length + '/' + ids.length}</small>
                </button>
              </div>
            );
          })}
        </details>
      )}
      <TextInput
        type="search"
        aria-label="搜索灯具"
        placeholder="搜索灯号、名称或灯型"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      {desk.layerFilter}
      <FixtureGroupPicker editor={editor} plan={plan} choose={choose} visible={visibleIds} />
      <label>
        <input
          type="checkbox"
          aria-label="选中筛选结果"
          checked={shown.length > 0 && shown.every((f) => selected.has(f.id))}
          onChange={(e) => choose(e.target.checked ? shown.map((f) => f.id) : [], true)}
        />
        选中筛选结果
      </label>
      <div className="stage-catalog-list" aria-label="所有灯具">
        {shown.map((f) => (
          <div key={f.id} data-selected={selected.has(f.id)}>
            <input
              type="checkbox"
              aria-label={'勾选灯号 ' + f.id}
              checked={selected.has(f.id)}
              onChange={e => desk.selectMembers([f.id], e.target.checked ? 'add' : 'remove', true)}
            />
            <button type="button" onClick={() => choose([f.id], false)}>
              <b>{f.id}</b>
              <span>{f.name || f.type}</span>
              <small>
                {changes.has(f.id)
                  ? '编辑中'
                  : (placements.get(f.id)?.row.name ?? (known.has(f.id) ? 'Stage' : '待定位'))}
              </small>
            </button>
          </div>
        ))}
      </div>
      {editor.inventory.warnings.length > 0 && (
        <details>
          <summary>Show 读取提示（{editor.inventory.warnings.length}）</summary>
          {editor.inventory.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </details>
      )}
      {editor.message && (
        <span className="stage-status-note" role="status">
          {editor.message}
        </span>
      )}
    </section>
  );
}

function FixtureInspector(desk: FixtureDesk & { openRows: () => void; backToPreview: ReactNode; previewLine: (fixtures: StageRow['fixtures'] | null) => void }) {
  const {
    editor,
    doWork,
    busy,
    form,
    changes,
    selection,
    setView,
    rigMode,
    setRigMode,
    ends,
    setEnds,
    pick,
    linePicker,
    choose,
    apply,
    proposed,
  } = desk;
  const axis = desk.front ? 'y' : 'z';
  const pending = desk.points.filter(f => f.selected && f.missingAxis === axis).map(f => f.id);
  if (!selection.length)
    return (
      <section className="stage-panel stage-inspector">
        <header>
          <h2>修改灯位</h2>
          {desk.backToPreview}
        </header>
        <p>点灯具可改坐标。在图上拖框选中多台，再拖其中一台可一起移动。</p>
      </section>
    );
  return (
    <section className="stage-panel stage-inspector">
      <header>
        <h2>{rigMode ? '选区属性' : '灯具属性'}</h2>
        <span>已选 {selection.length} 台</span>
      </header>
      {desk.backToPreview}
      {desk.drawnSelection.length > 0 && desk.drawnSelection.length < selection.length && (
        <Button size="sm" variant="secondary" disabled={busy || pick !== null}
          title="拖动只移动当前图上的灯。点击可将选区缩小到这些灯。"
          onClick={() => choose(desk.drawnSelection, desk.drawnSelection.length > 1)}>
          只选本图 {desk.drawnSelection.length} 台
        </Button>
      )}
      {selection.length === 2 && (
        <Button size="sm" variant="secondary" disabled={busy || pick !== null || !desk.swapPositions}
          onClick={desk.swapPositions} title="互换两台的 X、Y、Z，保留各自的朝向和排内顺序">
          互换两台坐标
        </Button>
      )}
      {rigMode && !pending.length && (form.current.unit === 'relative' || desk.unplacedRow) && (
        <div className="stage-work">
          <label>
            排位依据
            <Select
              value={desk.metric ? 'm' : 'relative'}
              disabled={busy}
              onChange={(e) => {
                desk.setMeasuring(e.target.value === 'm');
                setEnds([null, null]);
                linePicker.cancel();
                setView('top');
              }}
            >
              <option value="relative">{desk.unplacedRow ? '只记排内顺序' : '沿用相对布局'}</option>
              <option value="m">输入实测尺寸</option>
            </Select>
          </label>
          {!desk.metric && !desk.sketch.length && <p>有 {desk.outsideFrame} 台不在这张图上。请选择同一张图的灯，或输入实测尺寸。</p>}
        </div>
      )}
      {rigMode && !desk.metric && desk.sketch.length > 0 && (
        <StageSketchRow key={JSON.stringify([desk.sketch.map(f => f.id), desk.rowSelection.existing?.name, desk.rowSelection.classification?.mount,
          desk.rowSelection.classification?.family, desk.layoutView])} desk={desk} />
      )}
      {rigMode && !pending.length && (!desk.metric || desk.unplacedRow) && (
        <Button
          variant="secondary"
          disabled={busy || changes.size > 0 || (!desk.unplacedRow && desk.outsideFrame > 0)}
          onClick={() => {
            desk.prepareRowSurvey();
            desk.openRows();
          }}
        >
          认灯、换序或补尺寸
        </Button>
      )}
      {rigMode && desk.metric ? (
        pending.length ? <StageMissingCoordinate key={axis + pending.join(',')} axis={axis} ids={pending} form={form} busy={busy} /> : <StageRigPlacement
          editor={editor}
          selection={desk.rowSelection}
          metric={desk.metricFixtures}
          candidate={desk.candidate}
          previewLine={desk.previewLine}
          ends={ends}
          setEnds={setEnds}
          picking={pick !== null}
          pick={() => {
            setView('top');
            linePicker.toggle();
          }}
          apply={apply}
          blocked={changes.size > 0}
        />
      ) : (
        !rigMode && (
          <StageFixtureProperties
            editor={editor}
            form={form}
            choose={(id) => choose([id], false)}
            group={() => setRigMode(true)}
            proposed={proposed}
            apply={apply}
          />
        )
      )}
      {rigMode && changes.size > 0 && (
        <div className="stage-work">
          <p>{changes.size} 台灯的位置有待保存。</p>
          <Button
            disabled={!proposed || busy}
            onClick={() =>
              void doWork(async () => {
                if (proposed) await apply(proposed);
              })
            }
          >
            保存全部调整
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              form.history.change(new Map());
            }}
          >
            撤回全部调整
          </Button>
        </div>
      )}
    </section>
  );
}

export type StageFixtureActions = {
  savePending: () => Promise<void>;
  inspect: (id: number) => void;
  measure: (row: StageRow) => void;
};

export function StageFixtureEditor(
  props: FixtureEditorProps & { active: boolean; actions: Ref<StageFixtureActions>; openRows: () => void; openPerastage: () => void; backToPreview: ReactNode; close: (unfinished?: UnfinishedStage) => void; name: string },
) {
  const desk = useFixtureDesk(props);
  const [expanded, setExpanded] = useState(false);
  const [panel, setPanel] = useState<'catalog' | 'inspector' | null>(null);
  const [revealId, setRevealId] = useState<number | null>(null);
  const [preview, previewLine] = useState<StageRow['fixtures'] | null>(null);
  useKeyOverlay(props.active && (expanded || desk.pick !== null), {
    blocks: true,
    close: () => desk.pick !== null ? desk.linePicker.cancel() : setExpanded(false),
  });
  const { plan, save, doWork, busy, positionSync, changes, proposed, count } = desk;
  const layerFilter = (
    <Select aria-label="按安装位置筛选" width={expanded ? 'auto' : 'full'} value={desk.layer}
      disabled={busy || desk.pick !== null} onChange={e => desk.filterLayer(e.target.value)}>
      <option value="all">全部安装位置</option>
      <option value="flown">顶挂</option>
      <option value="floor">地排</option>
      <option value="unclassified">已有位置 · 未分层</option>
      <option value="unplaced">待定位</option>
    </Select>
  );
  const undo = <IconButton className="stage-session-undo" size="sm" icon={Undo2} label="撤销上次修改"
    disabled={busy || !desk.form.history.canUndo} onClick={() => void doWork(desk.form.history.undo)} />;
  const reveal = (ids: number[], measuring: boolean) => {
    setExpanded(false);
    setPanel('inspector');
    desk.setFilter('');
    desk.setView('top');
    desk.choose(ids, measuring);
    if (measuring) desk.setMeasuring(true);
    setRevealId(ids[0]!);
  };
  useImperativeHandle(props.actions, () => ({
    async savePending() {
      if (!changes.size) return;
      if (!proposed) throw new Error('灯位的坐标或朝向还不能保存。补齐后可切换页面，也可以「暂存并关闭」，下次继续。');
      await desk.apply(proposed);
    },
    inspect: id => reveal([id], false),
    measure: row => reveal(row.fixtures.map(f => f.id), true),
  }));
  return (
    <div className="stage-fixtures-workspace" data-panel={panel ?? undefined}>
      <div className="stage-live-bar">
        <b className="stage-active-file" title={props.name}>
          {props.name}
        </b>
        <StageAudienceSelect plan={plan} setAudience={desk.editor.setAudience} />
        <label>
          <input
            type="checkbox"
            checked={positionSync.enabled}
            onChange={(e) => positionSync.toggle(e.target.checked, proposed)}
          />
          实时同步 MA 3D
        </label>
        <span role="status">
          {positionSync.enabled && !proposed ? '请补全坐标或朝向，再同步灯位' : positionSync.status}
        </span>
        <small>{!proposed ? desk.editor.ready + ' 台米制灯位已存入草图' : count ? count + ' 台可写入' : '尚无可写入灯位'}</small>
        {!expanded && undo}
        <Button
          className="stage-session-save"
          size="sm"
          variant="primary"
          disabled={busy || !count}
          onClick={() =>
            void doWork(async () => {
              if (proposed) await save(proposed, true);
            })
          }
        >
          保存 Show 副本
        </Button>
        {changes.size ? <Button className="stage-session-close" size="sm" disabled={busy}
          title="将当前灯位输入留在本机，下次打开同一份 Show 继续"
          onClick={() => props.close({ chosen: desk.chosen, selection: desk.selection, view: desk.view,
            fixtures: Array.from(changes, ([id, fields]) => ({ id, fields })) })}>暂存并关闭</Button>
          : <IconButton className="stage-session-close" size="sm" icon={X} label="关闭草图" disabled={busy} onClick={() => props.close()} />}
      </div>
      <div className="stage-fixtures-grid" data-expanded={expanded || undefined}>
        <FixtureCatalog {...desk} layerFilter={!expanded && layerFilter} openRows={props.openRows} openPerastage={props.openPerastage} />
        <FixturePlot {...desk} fullScreenTools={expanded && <>{layerFilter}{undo}</>} preview={preview} expanded={expanded} expand={() => setExpanded(!expanded)}
          panel={panel} togglePanel={p => setPanel(current => current === p ? null : p)}
          reveal={revealId === null ? undefined : { id: revealId, done: () => setRevealId(null) }} />
        <FixtureInspector {...desk} previewLine={previewLine} openRows={props.openRows} backToPreview={props.backToPreview} />
      </div>
    </div>
  );
}
