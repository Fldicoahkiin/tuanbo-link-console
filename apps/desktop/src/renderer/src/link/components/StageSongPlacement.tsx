import { useState } from 'react';
import { Music2 } from 'lucide-react';
import { createLightingDocument, type StageSaveResult } from '@tb/schema';
import { placeTimedConsoleCues, songDurationMs } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { ma2MaterialConnection, scanMa2Materials } from '../stores/ma2-material-read-store';
import { Button, Notice, Select, TextInput } from '../ui';
import { commitLightingPlacement } from './useLightingEffectStamp';

type Material = NonNullable<StageSaveResult['material']>;

async function addToSong(material: Material, documentId: number, songId: string, startMs: number, previousShow?: string) {
  const store = useDocumentStore.getState;
  const initial = store();
  if (initial.documentId !== documentId) throw new Error('工程已切换，请重新选择歌曲。');
  const audio = initial.project?.rundown.find((song) => song.id === songId)?.referenceAudio;
  if (!audio) throw new Error('这首歌还没有可用的音频。');
  if (!Number.isSafeInteger(startMs) || startMs < 0 || startMs + material.durationMs >= songDurationMs(audio))
    throw new Error('整段灯光超出了歌曲，请把起点往前移，或选择更长的歌曲。');
  const current = await window.tbLink.getMa2CurrentShow();
  if (current.toLowerCase() !== material.show)
    throw new Error('onPC 当前打开的是另一份 Show，请先打开已核对的编排副本。');
  const known = store().project?.ma2MaterialLibrary?.library;
  if (known?.directory.show !== previousShow) throw new Error('工程的控台素材已更新，请核对当前 Show 后再放入。');
  if (
    known?.sourceUnverified ||
    known?.directory.show.toLowerCase() !== material.show ||
    !known.sequences.some((seq) => seq.sequence === material.number && seq.name === material.label)
  ) {
    const connection = await ma2MaterialConnection(true);
    // Loading the saved copy invalidates the previous Show's running bridge and directory.
    const live = await window.tbLink.readMa2EffectLibrary({ ...connection, targets: [], details: 'source' });
    if (live.sourceUnverified || live.directory.show.toLowerCase() !== material.show)
      throw new Error('控台素材来源已改变，请重新打开编排副本。');
    if (store().documentId !== documentId) throw new Error('工程已切换，请重新选择歌曲。');
    await scanMa2Materials(connection);
  }
  const source = await window.tbLink.readStageMaterial(material.token);
  const now = store();
  if (now.documentId !== documentId) throw new Error('工程已切换，本次没有添加灯光点。');
  const item = now.project?.rundown.find((song) => song.id === songId);
  if (!item?.referenceAudio) throw new Error('这首歌还没有可用的音频。');
  const pool = now.project?.ma2MaterialLibrary?.library;
  const sequence = pool?.sequences.find((s) => s.sequence === source.number && s.name === source.label);
  if (
    !pool ||
    pool.sourceUnverified ||
    pool.directory.show.toLowerCase() !== source.show ||
    !sequence ||
    sequence.cues.length !== source.steps.length
  )
    throw new Error('工程读取的控台素材与编排回执不一致，请在灯光工作台核对当前 Show。');
  const steps = source.steps.map((s, i) => {
    const cue = sequence.cues[i];
    if (!cue || Number(cue.number) !== s.cue) throw new Error('控台素材的 Cue 顺序已改变，请重新核对。');
    return {
      sequence: source.number,
      cue: cue.number,
      executor: '',
      name: cue.name || 'Cue ' + s.cue,
      delayMs: s.atMs,
      includeTracking: true,
    };
  });
  const duration = songDurationMs(item.referenceAudio);
  const next = placeTimedConsoleCues(item.lighting ?? createLightingDocument(), steps, startMs, duration);
  commitLightingPlacement(songId, next, '从 AI 编灯放入已核对的 Cue', true);
  return '已将 ' + steps.length + ' 个灯光点放入「' + item.title + '」，可在灯光工作台查看或撤销。';
}

export function StageSongPlacement({ material }: { material: Material }) {
  const project = useDocumentStore((s) => s.project);
  const documentId = useDocumentStore((s) => s.documentId);
  const songs = project?.rundown.filter((item) => item.referenceAudio);
  const [chosen, setChosen] = useState(''),
    [seconds, setSeconds] = useState('0');
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState(''),
    [error, setError] = useState('');
  if (!songs?.length) return <p>打开含有歌曲的联动工程后，可将这段编排放入歌曲时间线。</p>;
  const songId = songs.some((s) => s.id === chosen) ? chosen : songs.length === 1 ? songs[0]!.id : '';
  const previousShow = project?.ma2MaterialLibrary?.library?.directory.show;
  const switchesShow = Boolean(previousShow && previousShow.toLowerCase() !== material.show);
  const place = async () => {
    setBusy(true);
    setError('');
    try {
      setDone(await addToSong(material, documentId, songId, Math.round(Number(seconds) * 1000), previousShow));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="stage-song-placement">
      <h3>放入歌曲时间线</h3>
      <p>读取当前 Show 的素材，沿用预览中的亮度和步速。歌曲使用现有的控台同步设置。</p>
      {switchesShow && <p>工程当前使用「{previousShow}」。切换后，工程里已有歌曲的控台引用也会跟随这份副本。</p>}
      <div className="stage-fields">
        <label>
          目标歌曲
          <Select
            value={songId}
            disabled={busy}
            onChange={(e) => {
              setDone('');
              setChosen(e.target.value);
            }}
          >
            <option value="">选择歌曲</option>
            {songs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </Select>
        </label>
        <label>
          开始时间（秒）
          <TextInput
            type="number"
            min={0}
            step="0.001"
            value={seconds}
            disabled={busy}
            onChange={(e) => {
              setDone('');
              setSeconds(e.target.value);
            }}
          />
        </label>
      </div>
      <Button
        variant="secondary"
        icon={Music2}
        disabled={busy || !songId || !seconds.trim() || Boolean(done)}
        onClick={() => void place()}
      >
        {busy ? '正在核对控台素材…' : switchesShow ? '切换到此 Show 并放入歌曲' : '核对并放入歌曲'}
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
      {done && <p role="status">{done}</p>}
    </section>
  );
}
