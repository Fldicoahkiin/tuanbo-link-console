import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pause, Play } from 'lucide-react';
import { movementNames, scoreDimmerCues, scoreDimmerLevel, stageAreaForRow, stageFrameKey, type CompiledLightingScore } from '@tb/core/link';
import { lightingFamilyNames, type LightingScore, type StagePlan } from '@tb/schema';
import { Button, Notice, Select, TextInput } from '../ui';
import type { useStageScoreDraft } from './useStageScoreDraft';
import { StageModelControl } from './StageModelControl';
import { StageScorePhrases } from './StageScorePhrases';
import { audienceNames } from './StageWriteReview';
import { Ma2StageMap } from './Ma2StageMap';

function ScoreMap({ plan, rows, lit, levels, chooseFixture, inspected }: {
  plan: StagePlan; rows: number[]; lit: number[]; chooseFixture?: ((id: number) => void) | undefined;
  levels?: ReadonlyMap<number, number | 'inherited'>;
  inspected?: number | null;
}) {
  const active = new Set(lit);
  const selected = plan.rows.filter((row) => rows.includes(row.fixtures[0]!.id));
  const frames = new Map<string, typeof selected>();
  for (const row of selected) {
    const key = row.unit === 'relative' && !row.layoutView ? 'row-' + row.fixtures[0]!.id : stageFrameKey(row);
    const group = frames.get(key) ?? [];
    group.push(row);
    frames.set(key, group);
  }
  return (
    <div className={frames.size > 1 ? 'stage-map-frames' : 'stage-score-map'} data-pick-row={chooseFixture ? true : undefined}>
      {Array.from(frames, ([frame, group]) => {
        const { unit, layoutView } = group[0]!;
        const marks = group.flatMap((r) =>
          r.fixtures.map((f) => ({ id: f.id, position: f.position, selected: active.has(f.id), level: levels?.get(f.id) })),
        );
        return (
          <div key={frame}>
            {frames.size > 1 && (
              <p>
                {layoutView ? 'Layout ' + layoutView : unit === 'm' ? '米制灯位' : '相对灯位'} ·{' '}
                {group.map((r) => r.name).join('、')}
              </p>
            )}
            <Ma2StageMap
              fit
              onSelect={chooseFixture}
              labels={Boolean(chooseFixture) && inspected === undefined}
              highlightFixture={inspected}
              layoutView={layoutView}
              marks={marks}
              area={stageAreaForRow(plan, group[0]!)}
              ends={[]}
              relative={unit === 'relative'}
              audience={plan.audience}
              onPoint={undefined}
              onMove={undefined}
            />
          </div>
        );
      })}
    </div>
  );
}
export type ScorePreviewPosition = { fixture: number; step: number | undefined };

function ScoreFixturePicker({ rows, value, onSelect, disabled, edit }: {
  rows: StagePlan['rows']; value: number | null; onSelect: (id: number | null) => void; disabled?: boolean; edit?: boolean;
}) {
  return <Select width="auto" aria-label={edit ? '核对前后排灯位' : '核对灯号'} value={value ?? ''} disabled={disabled}
    onChange={e => onSelect(Number(e.target.value) || null)}>
    <option value="">{edit ? '点灯核对位置' : '点灯查看亮灭'}</option>
    {rows.map(row => <optgroup key={row.fixtures[0]!.id} label={row.name}>
      {row.fixtures.map(f => <option key={f.id} value={f.id}>{f.id} 号灯</option>)}
    </optgroup>)}
  </Select>;
}

function ScorePreview({
  plan,
  compiled,
  resume,
  editFixture,
}: {
  plan: StagePlan;
  compiled: CompiledLightingScore;
  resume: ScorePreviewPosition | null;
  editFixture: (id: number, step: number) => void;
}) {
  const [index, setIndex] = useState(() => Math.min(resume?.step ?? 1, compiled.steps.length) - 1),
    [playing, setPlaying] = useState(false);
  const [inspected, setInspected] = useState<number | null>(() =>
    resume && compiled.fixtures.includes(resume.fixture) ? resume.fixture : null);
  const fixtureCues = useMemo(() => {
    const byFixture = new Map<number, { cue: number; atMs: number; level: number }[]>();
    for (const { cue, atMs, levels } of scoreDimmerCues(compiled)) {
      for (const [id, level] of levels) {
        const entries = byFixture.get(id);
        const change = { cue, atMs, level };
        if (entries) entries.push(change);
        else byFixture.set(id, [change]);
      }
    }
    return byFixture;
  }, [compiled]);
  const inspect = (id: number | null) => {
    setInspected(id);
    if (id === null) return;
    setPlaying(false);
    const entries = fixtureCues.get(id);
    const first = entries?.find(change => change.level > 0) ?? entries?.[0];
    if (first) setIndex(first.cue - 1);
  };
  const changes = inspected === null ? undefined : fixtureCues.get(inspected);
  let currentChange;
  for (const change of changes ?? []) {
    if (change.cue > index + 1) break;
    currentChange = change;
  }
  const step = compiled.steps[index] ?? compiled.steps[0]!;
  const lit = new Set(step.lit);
  const levels = new Map(compiled.fixtures.map(id => [id, scoreDimmerLevel(compiled, lit, index + 1, id) ?? 'inherited'] as const));
  const untouched = compiled.fixtures.filter(id => levels.get(id) === 'inherited').length;
  const usedRows = plan.rows.filter(row => compiled.fixtures.includes(row.fixtures[0]!.id));
  const usedNames = usedRows.map((r) => r.name).join('、');
  const withArea = usedRows.filter(row => stageAreaForRow(plan, row)).length;
  const aimed = new Map(compiled.focus?.map((f) => [f.id, f.preset]));
  const aimLabels = plan.rows.flatMap((row) => {
    const preset = aimed.get(row.fixtures[0]!.id);
    return preset ? [row.name + ' 2.' + preset] : [];
  });
  useEffect(() => {
    if (!playing) return;
    if (index >= compiled.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setIndex((i) => i + 1), step.holdMs);
    return () => window.clearTimeout(timer);
  }, [playing, index, compiled.steps.length, step.holdMs]);
  return (
    <section className="stage-panel stage-plot">
      <header>
        <h2>灯光预览</h2>
        <div className="stage-actions">
          <ScoreFixturePicker rows={usedRows} value={inspected} onSelect={inspect} />
          {changes && <Select width="auto" aria-label="这台灯的亮灭拍点"
            value={currentChange?.cue === index + 1 ? index + 1 : ''} onChange={e => {
              setPlaying(false);
              setIndex(Number(e.target.value) - 1);
            }}>
            <option value="" disabled>{currentChange ? '本步保持 ' + currentChange.level + '%' : '尚未指定亮度'}</option>
            {changes.map(change => <option key={change.cue} value={change.cue}>
              第 {change.cue} 步 · {change.atMs / 1000} 秒 · {change.level}%
            </option>)}
          </Select>}
          {inspected !== null && <Button variant="secondary" size="sm" onClick={() => {
            setPlaying(false);
            editFixture(inspected, index + 1);
          }}>编辑 {inspected} 号灯位</Button>}
        </div>
        <span>
          第 {index + 1} / {compiled.steps.length} 步
        </span>
      </header>
      <div className="stage-actions stage-preview-controls">
        <input
          aria-label="预览步数"
          type="range"
          min={1}
          max={compiled.steps.length}
          value={index + 1}
          onChange={(e) => {
            setPlaying(false);
            setIndex(Number(e.target.value) - 1);
          }}
        />
        <Button
          variant="secondary"
          icon={playing ? Pause : Play}
          onClick={() => {
            if (index === compiled.steps.length - 1) setIndex(0);
            setPlaying(!playing);
          }}
        >
          {playing ? '暂停预览' : '连续预览'}
        </Button>
        <span>{step.lit.length ? '亮灯 ' + step.lit.join('、') :
          step.phrase === -1 && compiled.steps[index - 1]?.lit.length === 0 ? '黑场保持结束' : '收黑'}{untouched > 0 && ' · 虚线圈 ' + untouched + ' 台尚未指定亮度'}</span>
      </div>
      <p><span title={usedNames}>实际使用{usedRows.length <= 2 ? '「' + usedNames + '」' : usedRows.length + ' 排'}，共 {compiled.fixtures.length} 台</span> · 蓝点为本步亮灯 · {withArea
        ? (withArea === usedRows.length ? '已指定表演区' : withArea + ' / ' + usedRows.length + ' 排有对应表演区')
        : '表演区未指定'}</p>
      <p>{aimLabels.length ? '写入位置预置 · ' + aimLabels.join('、') : '只写亮度，沿用原光束方向。'}</p>
      <ScoreMap plan={plan} rows={usedRows.map(row => row.fixtures[0]!.id)} lit={step.lit} levels={levels} chooseFixture={inspect} inspected={inspected} />
    </section>
  );
}
type StageScoreComposerProps = {
  plan: StagePlan;
  setAudience: (value: string) => void;
  inspectFixture: (id: number, step?: number) => void;
  resume: ScorePreviewPosition | null;
  focusAction: ReactNode;
  composition: ReturnType<typeof useStageScoreDraft>;
  saving: boolean;
};

function ScoreSummary({
  score,
  compiled,
  rows,
}: {
  rows: string[];
  score: LightingScore;
  compiled: CompiledLightingScore;
}) {
  return (
    <>
      <ol>
        {score.phrases.map((p, i) => (
          <li key={i}>
            {p.row === 'used' ? '本次编排用到的灯 · ' : p.row ? rows[p.row - 1] + ' · ' : ''}
            {p.rowCriteria?.mount && (p.rowCriteria.mount === 'floor' ? '地排 · ' : '顶挂 · ')}
            {p.rowCriteria?.family && (lightingFamilyNames[p.rowCriteria.family] + ' · ')}
            {p.rowCriteria?.count && ('每排 ' + p.rowCriteria.count + ' 台 · ')}
            {p.rowCriteria?.depth && (p.rowCriteria.depth === 'nearest' ? '离观众最近 · ' : '离观众最远 · ')}
            {movementNames[p.movement]} · {p.beats ? '每步 ' + p.beats + ' 拍 × ' + p.repeat + ' 遍' : '收黑后结束'}
            {p.orderedTies?.length && ' · 已记录 ' + p.orderedTies.length + ' 组同位灯次序'}
          </li>
        ))}
      </ol>
      <p>
        {compiled.steps.length} 步 · {Number((compiled.durationMs / 1000).toFixed(2))} 秒 · 结尾收黑
      </p>
    </>
  );
}
export function StageScoreComposer({ plan, setAudience, inspectFixture, resume, focusAction, composition, saving }: StageScoreComposerProps) {
  const rows = plan.rows.filter((r) => r.checked);
  const { draft, selectedRows, selectedNames, selectRows, edit, generate, review, error, generating } = composition;
  const { brief, bpm, level, phrases } = draft;
  const selected = selectedRows.map((r) => r.fixtures[0]!.id);
  const selectedSet = new Set(selectedRows);
  const candidates = review?.choice?.candidates;
  const overlap = review?.overlap;
  const editDepth = review?.inspectDepth && !saving && !generating ? inspectFixture : undefined;
  const plottedRows = overlap ? [overlap.row] : (candidates ?? review?.directionRows)?.map(n => selected[n - 1]!) ?? selected;
  const focusRows = selectedRows.filter((r) => r.focusPreset);
  const byMount = (['floor', 'flown'] as const).map((mount) => ({
    label: mount === 'floor' ? '只选地排' : '只选顶挂',
    rows: rows.filter((row) => row.mount === mount),
  })).filter((choice) => choice.rows.length > 0 && choice.rows.length < rows.length);
  return (
    <div className="stage-columns">
      {review?.compiled ? (
        <ScorePreview key={JSON.stringify(review.score)} {...review} plan={plan} resume={resume} editFixture={inspectFixture} />
      ) : (
        <section className="stage-panel stage-plot">
          <header>
            <h2>{candidates ? '点图选排' : overlap ? '核对重叠灯位' : review?.inspectDepth ? '核对前后灯排' : review?.needsAudience ? '核对观众侧' : '参与编排的灯位'}</h2>
            {review?.inspectDepth && <ScoreFixturePicker edit rows={selectedRows.filter(r => plottedRows.includes(r.fixtures[0]!.id))}
              value={null} disabled={!editDepth} onSelect={id => { if (id !== null) editDepth?.(id); }} />}
            <span>{plottedRows.length} 排</span>
          </header>
          {review && (candidates || review.needsAudience) ? (
            <div role="group" aria-label={candidates ? '为本段选择灯排' : '选择观众侧'}>
              <p aria-live="polite">{review.reason}</p>
              <div className="stage-actions stage-preview-controls">
                {candidates ? candidates.map(n => {
                  const row = selectedRows[n - 1]!;
                  return <Button key={n} size="sm" variant="secondary" disabled={saving || generating}
                    onClick={() => composition.chooseRow(n)}>{row.name} · 首灯 {row.fixtures[0]!.id}</Button>;
                }) : Object.entries(audienceNames).map(([side, label]) => (
                  <Button key={side} size="sm" variant="secondary" aria-pressed={side === plan.audience}
                    disabled={saving || generating} onClick={() => setAudience(side)}>{label}</Button>
                ))}
              </div>
            </div>
          ) : (error || review?.reason) && <Notice tone={!error && review?.inspectDepth ? 'info' : 'error'}>{error || review?.reason}</Notice>}
          {focusAction}
          {Boolean(review?.depthChanges?.length) && <div className="stage-actions stage-preview-controls">
            <Button size="sm" variant="secondary" disabled={saving || generating}
              onClick={composition.useCurrentDepth}>按当前远近换排</Button>
            <span>{review?.depthChanges?.map(({ phraseIndex, row }) =>
              '第 ' + (phraseIndex + 1) + ' 段用「' + selectedRows[row - 1]!.name + '」').join('，')}</span>
          </div>}
          {overlap && <div className="stage-actions stage-preview-controls">
            {overlap.fixtures.length <= 2 ? overlap.fixtures.map(id => <Button key={id} size="sm" variant="secondary"
              disabled={saving || generating} onClick={() => inspectFixture(id)}>编辑 {id} 号灯位</Button>) :
              <Select aria-label="编辑重叠灯位" value="" disabled={saving || generating} onChange={e => inspectFixture(Number(e.target.value))}>
                <option value="" disabled>编辑重叠灯位</option>
                {overlap.fixtures.map(id => <option key={id} value={id}>{id} 号</option>)}
              </Select>}
            {overlap.canUseRowOrder && <Button size="sm" variant="secondary" disabled={saving || generating}
              title={'这组灯从左向右的次序为 ' + overlap.fixtures.join(' → ')}
              onClick={composition.confirmTieOrder}>同位灯按排内顺序</Button>}
          </div>}
          <ScoreMap plan={plan} rows={plottedRows} lit={overlap?.fixtures ?? []}
            chooseFixture={candidates && !saving && !generating ? id => {
              const row = candidates.find(n => selectedRows[n - 1]!.fixtures.some(f => f.id === id));
              if (row) composition.chooseRow(row);
            } : editDepth} />
          {!review && !error && <p>{selected.length ? '生成后可逐步查看每拍亮起的灯号。' : '先在右侧选一排已确认的灯。'}</p>}
        </section>
      )}
      <section className="stage-panel stage-inspector">
        <header>
          <h2>编灯意图</h2>
          {rows.length > 1 && (
            <div className="stage-actions" role="group" aria-label="快速选择灯排">
              {[{ label: '全选', rows }, ...byMount].map((choice) => {
                const current = choice.rows.length === selectedSet.size && choice.rows.every((r) => selectedSet.has(r));
                return (
                  <Button key={choice.label} variant="secondary" size="sm" aria-pressed={current}
                    disabled={generating || saving} onClick={() => { if (!current) selectRows(choice.rows); }}>
                    {choice.label}
                  </Button>
                );
              })}
            </div>
          )}
        </header>
        <fieldset disabled={generating || saving} className="stage-work stage-score-fields">
          <legend>允许使用的灯排</legend>
          {composition.reusePrevious && !phrases.length && (
            <Button size="sm" variant="secondary" onClick={composition.reusePrevious}>沿用上次编排</Button>
          )}
          {rows.map((r) => {
            const id = r.fixtures[0]!.id;
            return (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={selectedSet.has(r)}
                  onChange={(e) =>
                    selectRows(e.target.checked ? [...selectedRows, r] : selectedRows.filter((row) => row !== r))
                  }
                />
                {r.name} · {r.fixtures.length} 台 <small>{r.mount && (r.mount === 'floor' ? '地排 · ' : '顶挂 · ')}{r.family && lightingFamilyNames[r.family] + ' · '}{r.siteChecked ? '现场已核实' : '待现场核实'}</small>
              </label>
            );
          })}
          {selected.length > 0 && (
            <label className="stage-score-focus">
              <input
                type="checkbox"
                checked={draft.useFocusPresets}
                disabled={!draft.useFocusPresets && !focusRows.length}
                onChange={(e) => edit({ useFocusPresets: e.target.checked })}
              />
              <span>使用已核实的位置预置 · {focusRows.length
                ? focusRows.map((r) => r.name + ' 2.' + r.focusPreset).join('、')
                : '先在「校准光束落点」确认落点'}</span>
            </label>
          )}
          <label>
            编灯要求
            <textarea rows={3} maxLength={1200} value={brief} onChange={(e) => edit({ brief: e.target.value })} />
          </label>
          <div className="stage-fields">
            <label>
              速度 BPM
              <TextInput type="number" min={30} max={240} value={bpm} onChange={(e) => edit({ bpm: e.target.value })} />
            </label>
            <label>
              亮度 %
              <TextInput
                type="number"
                min={1}
                max={100}
                value={level}
                onChange={(e) => edit({ level: e.target.value })}
              />
            </label>
          </div>
          <StageModelControl
            generating={generating}
            disabled={!brief.trim() || !selected.length}
            generate={() => void generate()}
          />
        </fieldset>
        <StageScorePhrases
          rows={selectedNames}
          phrases={phrases}
          disabled={saving || generating || !selected.length || Boolean(draft.pending?.length)}
          onChange={(phrases) => edit({ phrases })}
        />
        {review?.compiled && (
          <div className="stage-work">
            <ScoreSummary rows={selectedNames} score={review.score} compiled={review.compiled} />
          </div>
        )}
      </section>
    </div>
  );
}
