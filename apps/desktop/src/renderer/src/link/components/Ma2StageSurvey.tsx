import { stageAreaForRow } from '@tb/core/link';
import { useEffect, useState } from 'react';
import type { StageCandidate } from '@tb/schema';
import type { StageEditorProps } from './useStageEditor';
import { Button, Select } from '../ui';
import { Ma2StageMap } from './Ma2StageMap';
import { audienceNames } from './StageWriteReview';
import { StageRowOrder } from './Ma2StageRowFields';
import { point } from './useStageEditorState';
const labels = { name: '灯名', group: 'Group', layout: 'Layout', patch: '灯型', stage: 'Stage' };
export function stageCandidateLabel(c: StageCandidate) {
  return labels[c.source] + ' · ' + c.name + '（' + c.ids.length + ' 台）' + (c.layout ? ' · 图 ' + c.layout : '');
}
export function StageAudienceSelect({ plan, setAudience }: Pick<StageEditorProps, 'plan' | 'setAudience'>) {
  return (
    <label>
      观众侧{' '}
      <Select value={plan.audience ?? ''} onChange={(e) => setAudience(e.target.value)}>
        <option value="">请选择</option>
        {Object.entries(audienceNames).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
    </label>
  );
}
export function StageSurveyMap(editor: StageEditorProps & { scopeOpen: boolean; orderMode: boolean }) {
  const {
    inventory,
    plan,
    keep,
    setKeep,
    setOrderOk,
    ends,
    setEnds,
    picking,
    linePicker,
    exceptions,
    setExceptions,
    setPicked,
    lamps,
    known,
    a,
    b,
    relative,
    marks,
    marksWithSaved,
    setAudience,
  } = editor;
  const representatives = new Set(editor.includedStageRows.map(row => row.representative));
  const choosing = keep && editor.scopeOpen;
  const rowByFixture = new Map(editor.availableStageRows.flatMap(row => row.ids.map(id => [id, row] as const)));
  return (
    <>
      <p>
        {lamps.length} 台灯体 · {known.size} 台有独立 Stage 灯位 · {lamps.length - known.size} 台需要排位
        {editor.orderMode && <span role="status">{editor.swap === null ? ' · 点两台换序，拖动可微调' :
          ' · 已选 ' + editor.swap + ' 号，再点要交换的灯。Esc 取消'}</span>}
      </p>
      {inventory.warnings.length > 0 && <p>{inventory.warnings.map((warning) => warning.replace(/。$/, '')).join('。')}。</p>}
      <div className="stage-fields">
        <StageAudienceSelect plan={plan} setAudience={setAudience} />
        {editor.metric.size > 0 && (
          <label>
            <input
              type="checkbox"
              checked={keep}
              onChange={(e) => {
                setKeep(e.target.checked);
                setOrderOk(false);
                linePicker.cancel();
              }}
            />
            沿用已有 Stage 灯位
          </label>
        )}
      </div>
      <Ma2StageMap
        fill
        key={JSON.stringify([keep, editor.ids, relative, editor.layoutView, picking, plan.audience, a, b])}
        fit={keep || (relative && picking === null)}
        highlightFixture={editor.orderMode ? editor.swap : null}
        marks={keep ? marksWithSaved.map(m => {
          const row = rowByFixture.get(m.id);
          return { ...m, selected: choosing ? Boolean(row && representatives.has(row.representative)) : m.selected,
            representative: representatives.has(m.id) };
        }) : marksWithSaved}
        labels={choosing ? 'representatives' : false}
        onSelect={editor.busy || editor.stopPending ? undefined : editor.orderMode ? editor.selectOrderFixture :
          choosing ? id => {
            const row = rowByFixture.get(id);
            if (row) editor.includeStageRow(row.ids, !representatives.has(row.representative));
          } : undefined}
        area={stageAreaForRow(plan, { unit: relative ? 'relative' : 'm', layoutView: editor.layoutView })}
        ends={keep ? [] : picking !== null ? ends : [a, b]}
        anchors={linePicker.first ? [linePicker.first] : []}
        relative={relative}
        layoutView={editor.layoutView}
        audience={plan.audience}
        onPoint={
          picking === null
            ? undefined
            : (p) => linePicker.take(p, editor.ids.length === 1, (first, last) => {
                setEnds([point(first.x, first.y), point(last?.x ?? first.x, last?.y ?? first.y)]);
                setPicked(true);
                if (editor.direct) editor.setOffset('');
                setExceptions(new Map());
              })
        }
        onMove={
          keep || editor.busy || editor.stopPending
            ? undefined
            : (id, p) => {
                const old = marks.find((f) => f.id === id);
                if (old) {
                  editor.setSwap(null);
                  setExceptions(new Map(exceptions).set(id, { position: { ...old.position, ...p }, source: 'manual' }));
                }
              }
        }
      />
    </>
  );
}
export function StageIdentifyControls(editor: StageEditorProps) {
  const {
    choice,
    stepMs,
    setStepMs,
    live,
    setLive,
    level,
    setLevel,
    busy,
    setError,
    stopIdentification,
    stopPending,
    candidates,
    changeIdentificationTarget,
    choose,
    identify,
  } = editor;
  const saved = editor.editingRow && editor.focusRow;
  const candidate = candidates[choice];
  const matches = (order: number[]) => order.length === editor.ids.length && order.every((id, i) => id === editor.ids[i]);
  const selection = saved && matches(saved.fixtures.map((f) => f.id)) ? 'saved-' + saved.fixtures[0]!.id :
    candidate && matches(candidate.ids) ? String(choice) : 'custom';
  return (
    <>
      <label>
        候选灯排
        <Select
          value={selection}
          disabled={busy || stopPending}
          onChange={(e) => {
            const value = e.target.value;
            changeIdentificationTarget(() => {
              if (value.startsWith('saved-')) {
                const row = editor.plan.rows.find((r) => r.fixtures[0]!.id === Number(value.slice(6)));
                if (row) editor.loadRow(row, false);
              } else {
                const i = Number(value);
                choose(candidates[i]!, i);
              }
            });
          }}
        >
          {selection === 'custom' && (
            <option value="custom" disabled>
              当前选中的灯号
            </option>
          )}
          {editor.plan.rows.length > 0 && <optgroup label="已保存的灯排">
            {editor.plan.rows.map((r) => <option key={r.fixtures[0]!.id} value={'saved-' + r.fixtures[0]!.id}>
              {r.name}（{r.fixtures.length} 台）
            </option>)}
          </optgroup>}
          <optgroup label="Show 候选">{candidates.map((c, i) => (
            <option value={i} key={i}>
              {stageCandidateLabel(c)}
            </option>
          ))}</optgroup>
        </Select>
      </label>
      <div className="stage-options">
        <label>
          <input
            type="checkbox"
            checked={live}
            disabled={stopPending}
            onChange={(e) => {
              if (e.target.checked) setLive(true);
              else void stopIdentification(true).catch((error: unknown) => setError(String(error)));
            }}
          />
          开启现场认灯
        </label>
        {live && (
          <>
            <label>
              步速
              <Select
                value={stepMs}
                onChange={(e) => setStepMs(e.target.value === '500' ? 500 : e.target.value === '1200' ? 1200 : 800)}
              >
                <option value={800}>正常</option>
                <option value={500}>快速</option>
                <option value={1200}>慢速</option>
              </Select>
            </label>
            <label>
              亮度 {level}%
              <input type="range" min="1" max="100" value={level} onChange={(e) => setLevel(Number(e.target.value))} />
            </label>
            <Button variant="secondary" disabled={busy || stopPending} onClick={() => void identify(false)}>
              认这一排
            </Button>
            <Button variant="secondary" disabled={busy || stopPending} onClick={() => void identify(true)}>
              走一遍
            </Button>
            {editor.swappedPair && !editor.keep && <Button variant="secondary" disabled={busy || stopPending}
              onClick={() => void identify(true, editor.swappedPair)}>复核 {editor.swappedPair.join('、')} 号</Button>}
            <Button
              variant="secondary"
              disabled={stopPending}
              onClick={() => void stopIdentification(false).catch((error: unknown) => setError(String(error)))}
            >
              停止认灯
            </Button>
          </>
        )}
      </div>
    </>
  );
}
export function StageRetainPositions(editor: StageEditorProps & { scopeOpen: boolean; showScope: (open: boolean) => void }) {
  const { plan, orderOk, live, busy, includedStageRows, availableStageRows, identify, retain } = editor;
  const members = includedStageRows.flatMap(row => row.ids);
  const scope = members.join(',');
  const [confirmedScope, confirm] = useState('');
  useEffect(() => confirm(''), [scope]);
  const representativesChecked = members.length > 0 && confirmedScope === scope;
  const included = new Set(members);
  return (
    <>
      {availableStageRows.length > 0 ? (
        <>
          <details open={editor.scopeOpen} onToggle={e => editor.showScope(e.currentTarget.open)}>
            <summary>沿用范围 · {includedStageRows.length} 排 {members.length} 台</summary>
            <fieldset className="stage-score-fields stage-retain-list" disabled={busy || editor.stopPending}>
              <legend>图中圆环为抽查代表灯</legend>
              <small>点图上的灯或勾选排名，可整排加入或移出。</small>
              {availableStageRows.map(row => <label key={row.ids[0]}>
                <input type="checkbox" checked={included.has(row.representative)} onChange={e => {
                  editor.includeStageRow(row.ids, e.target.checked);
                }} />
                <span title={row.name}>{row.name}</span>
                <span>{row.ids.length} 台</span>
                <span>抽查 {row.representative} 号</span>
              </label>)}
            </fieldset>
          </details>
          {live && <Button variant="secondary" disabled={busy || editor.stopPending || !members.length}
            onClick={() => void identify(true, includedStageRows.map(row => row.representative))}>
            逐排抽查代表灯
          </Button>}
          <label>
            <input type="checkbox" disabled={!members.length} checked={representativesChecked}
              onChange={(e) => confirm(e.target.checked ? scope : '')} />
            已核对代表灯位置和观众方向
          </label>
          <Button variant="secondary" disabled={busy || !representativesChecked || !plan.audience}
            onClick={() => void retain(false, representativesChecked)}>
            保留已有灯位
          </Button>
        </>
      ) : <p>没有待沿用的 Stage 灯排。</p>}
      <details>
        <summary>按当前坐标确认单排</summary>
        <StageRowOrder {...editor} />
        <Button
          variant="secondary"
          disabled={busy || !orderOk}
          onClick={() => void retain(true, orderOk)}
        >
          按当前灯位组成这排
        </Button>
      </details>
    </>
  );
}
