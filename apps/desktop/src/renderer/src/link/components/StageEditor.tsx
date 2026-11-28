import { useEffect, useRef, useState } from 'react';
import type { StageSaveResult, StagePlan, StageRow, StageSession, UnfinishedStage } from '@tb/schema';
import { Button, Notice } from '../ui';
import { useKeyOverlay } from '../keys/useKeyCommands';
import { useStageEditor, type StageEditorProps } from './useStageEditor';
import { StageSurveyMap, StageIdentifyControls, StageRetainPositions } from './Ma2StageSurvey';
import { StageRowOrder, StageDimensions, StageFixtureOptions } from './Ma2StageRowFields';
import { StageSavedRows, StageCalibration, StagePatchDetails } from './Ma2StageDetails';
import { StageFixtureModels } from './StageFixtureModels';
import { StageScoreComposer, type ScorePreviewPosition } from './StageScoreComposer';
import { useStageScoreDraft } from './useStageScoreDraft';
import { StageWriteReview } from './StageWriteReview';
import { StageAreaControl } from './StageAreaControl';
import { StageFixtureEditor, type StageFixtureActions } from './StageFixtureEditor';
import type { StageFixtureDrafts } from './StageFixtureProperties';
import { StageNavigation, stageSections, type StageSection } from './StageNavigation';

function RowTools({ editor, focus }: { editor: StageEditorProps; focus: boolean }) {
  const [scopeOpen, showScope] = useState(false);
  const orderMode = !focus && !editor.keep && editor.ids.length > 1 && editor.picking === null;
  return (
    <div className="stage-columns">
      <section className="stage-panel stage-plot" data-pick-row={(editor.keep ? scopeOpen : orderMode) || undefined}>
        <header>
          <h2>舞台俯视图</h2>
          <span>{editor.relative ? '相对位置' : '米制'}</span>
        </header>
        <StageSurveyMap {...editor} scopeOpen={scopeOpen} orderMode={orderMode} />
      </section>
      <section className="stage-panel stage-inspector">
        <header>
          <h2>{focus ? '核对光束落点' : '确认灯排'}</h2>
          <span>{editor.ids.length} 台已选</span>
        </header>
        <div className="stage-work">
          <StageIdentifyControls {...editor} />
          {focus && <StageCalibration {...editor} />}
          {editor.keep ? (
            <StageRetainPositions key={editor.plan.audience ?? ''} {...editor} scopeOpen={scopeOpen} showScope={showScope} />
          ) : (
            <>
              {!focus && (
                <>
                  <StageRowOrder {...editor} />
                  <StageDimensions {...editor} />
                </>
              )}
              <StageFixtureOptions {...editor} />
            </>
          )}
          <StageSavedRows {...editor} />
        </div>
      </section>
    </div>
  );
}

function useStageNavigation(editor: StageEditorProps, view: StageSection, setView: (section: StageSection) => void) {
  const { doWork, live, stopIdentification } = editor;
  const fixtureActions = useRef<StageFixtureActions>(null);
  const [previewPosition, setPreviewPosition] = useState<ScorePreviewPosition | null>(null);
  useEffect(() => {
    if (view === 'compose') setPreviewPosition(null);
  }, [view]);
  const select = (section: StageSection, enter?: () => void) =>
    void doWork(async () => {
      if (live && section !== view) await stopIdentification(true);
      // Looking up a model and returning to the drawing must keep partial coordinates editable.
      if ((view === 'fixtures' || view === 'patch') && section !== 'fixtures' && section !== 'patch')
        await fixtureActions.current?.savePending();
      await editor.positionSync.settle();
      if (section !== view && !(view === 'fixtures' && section === 'compose'))
        setPreviewPosition(null);
      enter?.();
      setView(section);
    });
  const inspectFixture = (fixture: number, step?: number) => select('fixtures', () => {
    fixtureActions.current?.inspect(fixture);
    setPreviewPosition({ fixture, step });
  });
  const openFixtures = (row?: StageRow) => select('fixtures', row && (() => fixtureActions.current?.measure(row)));
  return { select, fixtureActions, previewPosition, inspectFixture, openFixtures };
}

export function StageEditor({
  session,
  active,
  sidebar,
  view,
  setView,
  onClose,
  onWritten,
}: {
  session: StageSession;
  active: boolean;
  sidebar: HTMLElement | null;
  view: StageSection;
  setView: (section: StageSection) => void;
  onClose: (message: string) => void;
  onWritten: (result: StageSaveResult, plan: StagePlan) => void;
}) {
  const editor = useStageEditor(session, onWritten);
  const { plan, busy, message, error, ready, doWork, save, live, stopIdentification, setError } = editor;
  const [edits, setEdits] = useState<StageFixtureDrafts>(() => new Map(session.unfinished?.fixtures.map(f => [f.id, f.fields])));
  const { select, fixtureActions, previewPosition, inspectFixture, openFixtures } = useStageNavigation(editor, view, setView);
  const composition = useStageScoreDraft(plan, editor.inventory, active && view === 'compose', session.previousScore);
  const [withScore, includeScore] = useState(true);
  const confirmed = plan.rows.filter((r) => r.checked);
  useEffect(() => {
    if (active || !live) return;
    void stopIdentification(true)
      .catch((e: unknown) => setError('离开页面时停止认灯未获确认。' + String(e)));
  }, [active, live, stopIdentification, setError]);
  useKeyOverlay(active && view !== 'fixtures', {
    blocks: true,
    close: () => (view === 'rows' || view === 'focus') && editor.picking !== null
      ? editor.linePicker.cancel()
      : view === 'rows' && editor.swap !== null ? editor.setSwap(null) : select('fixtures'),
  });
  const close = (unfinished?: UnfinishedStage) =>
    void doWork(async () => {
      await stopIdentification(true);
      if (unfinished) await editor.parkFixtureDraft(unfinished);
      else await save(plan);
      onClose(unfinished ? '灯位输入已暂存在本机。再次打开同一份 Show 可继续编辑。' : '已保存灯排草图。');
    });
  const hasScore = composition.draft.phrases.length > 0;
  const includesMaterial = withScore && (hasScore || composition.generating);
  const needsPreview = withScore && hasScore && !composition.viewed;
  const focusRow = composition.review?.focusRow;
  const focusAction = focusRow && <Button size="sm" variant="secondary" disabled={busy}
    onClick={() => select('focus', () => editor.loadRow(focusRow, false))}>核对「{focusRow.name}」的落点</Button>;
  const writingScore = withScore && composition.viewed ? composition.review?.score : undefined;
  const next = view === 'fixtures' || (!confirmed.length && view !== 'rows') ? 'rows' : view === 'compose' || ready ? 'review' : 'compose';
  return (
    <section className="stage-session" data-section={view} aria-label={session.name} aria-busy={busy}>
      <StageNavigation
        host={active ? sidebar : null}
        section={view}
        busy={busy}
        select={select}
        unavailable={{ song: '先将灯光素材写入副本并核对' }}
      />
      {view !== 'fixtures' && view !== 'area' && <p className="stage-heading">{session.name}</p>}
      <div className="stage-tool-body" hidden={view !== 'fixtures'}>
        <StageFixtureEditor active={active && view === 'fixtures'} editor={editor} resume={session.unfinished} changes={edits} setChanges={setEdits} actions={fixtureActions} openRows={() => select('rows')} close={close} name={session.name}
          openPerastage={() => void doWork(async () => {
            if (live) await stopIdentification(true);
            if (edits.size) await fixtureActions.current?.savePending();
            else await save(plan);
            const path = await window.tbLink.openPerastageScene(session.token);
            editor.setMessage('已导出灯位图，Perastage 中的修改保存在单独的工程里。' + path);
          })}
          backToPreview={previewPosition && <Button variant="secondary" size="sm" disabled={busy}
            onClick={() => select('compose')}>{previewPosition.step ? '返回预览第 ' + previewPosition.step + ' 步' : '返回编排预览'}</Button>} />
      </div>
      {(view === 'rows' || view === 'focus') && <RowTools editor={editor} focus={view === 'focus'} />}
      {view === 'area' && <StageAreaControl editor={editor} />}
      {view === 'patch' && (
        <section className="stage-panel stage-inspector">
          <StageFixtureModels fixtures={editor.lamps} inspect={id => select('fixtures', () => fixtureActions.current?.inspect(id))} />
          <StagePatchDetails {...editor} />
        </section>
      )}
      {view === 'compose' && confirmed.length > 0 && (
        <StageScoreComposer
          plan={plan}
          setAudience={editor.setAudience}
          inspectFixture={inspectFixture}
          resume={previewPosition}
          focusAction={focusAction}
          composition={composition}
          saving={busy}
        />
      )}
      {view === 'compose' && !confirmed.length && (
        <section className="stage-panel">
          <p>先确认现场的一排灯，才能按这排的顺序编灯。</p>
          <Button variant="primary" disabled={busy} onClick={() => select('rows')}>找现场的一排灯</Button>
        </section>
      )}
      {view === 'review' && (
        <>
          {(hasScore || composition.generating) && (
            <label className="stage-material-option">
              <input type="checkbox" aria-label="同时写入灯光编排" checked={withScore} onChange={(e) => includeScore(e.target.checked)} />
              同时写入灯光编排
              {composition.generating ? ' · 正在生成' : composition.review?.compiled &&
                ' · ' + composition.review.compiled.steps.length + ' 步，' + composition.review.compiled.fixtures.length + ' 台灯'}
            </label>
          )}
          {needsPreview && (
            <div className="stage-material-feedback">
              <span role="status">{composition.review?.reason ?? '灯位调整后，编排内容有变化。请查看最新预览。'}</span>
              {focusAction}
              <Button size="sm" onClick={() => select('compose')}>{composition.review?.choice ? '选择灯排'
                : composition.review?.inspectDepth ? '核对前后灯排'
                : composition.review?.overlap ? '核对重叠灯位'
                : composition.review?.needsAudience ? '选择观众侧' : composition.review?.reason ? '调整编排' : '查看编排预览'}</Button>
            </div>
          )}
          <StageWriteReview plan={plan} inventory={editor.inventory} known={editor.known} busy={busy} openFixtures={openFixtures} />
        </>
      )}
      {view !== 'fixtures' && <footer className="stage-footer">
        <div>
          <strong>{ready ? ready + ' 台可写入' : confirmed.length ? '相对灯排已保存' : '尚未确认灯位'}</strong>
          <span role="status">
            {busy
              ? '正在等待 onPC…'
              : edits.size
                ? '灯位编辑中有 ' + edits.size + ' 台待保存，请保存或撤回调整。'
                : message}
          </span>
        </div>
        <div className="stage-actions">
          <Button variant="ghost" disabled={busy || edits.size > 0} onClick={() => close()}>
            关闭草图
          </Button>
          {view === 'review' ? (
            <Button
              variant="primary"
              disabled={busy || needsPreview || (withScore && composition.generating) || edits.size > 0 || (!ready && !writingScore)}
              onClick={() => void doWork(() => save(plan, true, writingScore ?? undefined))}
            >
              {includesMaterial ? '采用编排并写入副本' : '写入副本并重开核对'}
            </Button>
          ) : (
            <Button variant="secondary" disabled={busy} onClick={() => select(next)}>
              {stageSections[next]}
            </Button>
          )}
        </div>
      </footer>}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}
