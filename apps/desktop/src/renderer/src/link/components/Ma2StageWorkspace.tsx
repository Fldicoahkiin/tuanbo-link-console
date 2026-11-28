import { useState } from 'react';
import { ArrowRight, CheckCircle2, FolderOpen } from 'lucide-react';
import { writableStageRows } from '@tb/core/link';
import type { StageSession } from '@tb/schema';
import { Button, Notice } from '../ui';
import { connectLocalMa2 } from '../stores/ma2-connection-store';
import { useShowGate } from '../stores/show-state-store';
import { StageEditor } from './StageEditor';
import type { StageReceipt } from './StageWriteReview';
import { StageSongPlacement } from './StageSongPlacement';
import { StageNavigation, stageSections, type StageSection } from './StageNavigation';
import './ma2-stage.css';

function StageImport({ open, pick, path, busy, wait }: {
  open: () => void; pick: () => void; path: string | null; busy: boolean; wait?: string | undefined;
}) {
  return (
      <section className="stage-panel stage-open-file">
        <h2>打开现场 Show</h2>
        <p>选择 grandMA2 的 .show.gz 文件，打开后可以直接在图上拖动灯具。</p>
        {path && <strong title={path}>{path.split(/[\\/]/).at(-1)}</strong>}
        <div className="stage-actions">
          <Button variant="primary" icon={FolderOpen} disabled={busy || Boolean(wait)} onClick={open}>
            {busy ? '正在打开…' : path ? '继续打开' : '打开 Show'}
          </Button>
          {path && <Button variant="secondary" disabled={busy || Boolean(wait)} onClick={pick}>另选 Show</Button>}
        </div>
        <small>{wait || '使用本机 onPC 3.7.0.5。当前工作会先另存，排位在副本中进行。'}</small>
      </section>
  );
}
function StageComplete({ receipt, onNext, onSong, onContinue, busy }: {
  receipt: StageReceipt; onNext: () => void; onSong: () => void; onContinue: () => void; busy: boolean;
}) {
  const rows = writableStageRows(receipt.plan),
    count = rows.reduce((n, r) => n + r.fixtures.length, 0);
  return (
    <section className="stage-panel stage-receipt" role="status">
      <CheckCircle2 size={32} />
      <h2>{count ? 'Show 已重开，灯位核对通过' : 'Show 已重开，编排核对通过'}</h2>
      <p>
        {receipt.name} · {count ? `${rows.length} 排、${count} 台写入副本。` : '已按相对灯位生成素材。'}已在 onPC
        重开后核对全部 {receipt.total} 台灯体。
      </p>
      <dl>
        {receipt.material && (
          <>
            <dt>已核对的灯光素材</dt>
            <dd>
              Sequence {receipt.material.number} · {receipt.material.label} · {receipt.material.steps} 步 ·{' '}
              {receipt.material.durationMs / 1000} 秒
            </dd>
          </>
        )}
        <dt>已核对副本的保存位置</dt>
        <dd>{receipt.path}</dd>
      </dl>
      <p>MA 3D 跟随 onPC 里的同名 Show。再次编灯时，可打开上面保存的副本继续。</p>
      {receipt.material && (
        <Button variant="primary" disabled={busy} onClick={onSong}>
          放入歌曲时间线
        </Button>
      )}
      <Button variant={receipt.material ? 'secondary' : 'primary'} disabled={busy} onClick={onContinue}>
        {busy ? '正在打开副本…' : '继续编辑这份灯位'}
      </Button>
      <Button variant="secondary" disabled={busy} icon={ArrowRight} onClick={onNext}>
        继续处理其他 Show
      </Button>
    </section>
  );
}
export function Ma2StageWorkspace({ active, sidebar }: { active: boolean; sidebar: HTMLElement | null }) {
  const gate = useShowGate('ma2.connect');
  const [session, setSession] = useState<StageSession | null>(null),
    [receipt, setReceipt] = useState<StageReceipt | null>(null);
  const [section, setSection] = useState<StageSection>('fixtures');
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const open = async (source?: string, destination: StageSection = 'fixtures') => {
    setBusy(true);
    try {
      const file = source ?? await window.tbLink.pickStageShow();
      if (!file) return;
      setError('');
      if (file !== 'verified') setPendingPath(file);
      const current = await window.tbLink.getMa2NetworkStatus();
      if (current.state !== 'connected' || current.settings?.host !== '127.0.0.1') await connectLocalMa2();
      const next = await window.tbLink.openStageShow(file);
      setPendingPath(null);
      setReceipt(null);
      setSection(next.unfinished ? 'fixtures' : destination);
      setSession(next);
      setNotice('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="stage-page" hidden={!active} aria-label="AI 编灯工作区">
      {session ? (
        <StageEditor
          key={session.token}
          session={session}
          active={active}
          sidebar={sidebar}
          view={section}
          setView={setSection}
          onClose={(msg) => {
            setSession(null);
            setSection('fixtures');
            setNotice(msg);
          }}
          onWritten={(result, plan) => {
            setReceipt({ ...result, plan, name: session.name, total: session.inventory.fixtures.length });
            setSection('review');
            setSession(null);
          }}
        />
      ) : (
        <>
          <StageNavigation
            host={active ? sidebar : null}
            section={section}
            select={(target) => {
              if (receipt && target !== 'song' && target !== 'review') void open('verified', target);
              else setSection(target);
            }}
            busy={busy}
            opened={Boolean(receipt)}
            unavailable={receipt?.material ? {} : { song: '先写回并核对一段灯光素材' }}
          />
          {section === 'song' && receipt?.material ? (
            <div className="stage-panel">
              <StageSongPlacement material={receipt.material} />
            </div>
          ) : receipt && section === 'review' ? (
            <StageComplete
              receipt={receipt}
              busy={busy}
              onContinue={() => void open('verified')}
              onSong={() => setSection('song')}
              onNext={() => {
                setReceipt(null);
                setSection('fixtures');
                setNotice('');
              }}
            />
          ) : (
            <>
              {section !== 'fixtures' && <p>请先打开 Show，进入「摆灯位」后可使用「{stageSections[section]}」。</p>}
              <StageImport
                path={pendingPath}
                open={() => void open(pendingPath ?? undefined)}
                pick={() => void open()}
                busy={busy}
                wait={gate.kind === 'wait' ? gate.message : undefined}
              />
            </>
          )}
          {notice && <p role="status">{notice}</p>}
          {error && <Notice tone="error">{error}</Notice>}
        </>
      )}
    </section>
  );
}
