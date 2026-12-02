import type { LightingSongSource } from '@tb/schema';
import { useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { replaceSongLightMaterial, songBeats } from '@tb/core/link';
import { Button } from '../ui';
import { useDocumentStore } from '../stores/document-store';
import { commitLightingPlacement } from './useLightingEffectStamp';

type Draft = Pick<LightingSongSource,'stageSource'|'stageKey'|'choices'>;
type Props = { draft: Draft | null; itemId: string; disabled: boolean; notify: (message: string, tone?: 'info' | 'error') => void };

export function SongLightButton({ draft, itemId, disabled, notify }: Props) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const generate = async () => {
    if (pending.current || disabled || !draft) return;
    pending.current = true;
    setBusy(true);
    try {
      const { project, documentId } = useDocumentStore.getState();
      const song = project?.rundown.find(item => item.id === itemId);
      if (!song?.referenceAudio) throw new Error('请先选择节目单里有音乐的歌曲。');
      const music = songBeats(song);
      if (music.state !== 'ready' || !music.bpm || music.beats.length < 2) throw new Error('请先在当前歌曲识别节拍和 BPM。');
      const material = await window.tbLink.createSongLights({ ...draft, title: song.title, music: song.music, referenceAudio: song.referenceAudio });
      const current = useDocumentStore.getState();
      if (current.documentId !== documentId || current.project?.rundown.find(item => item.id === itemId) !== song)
        throw new Error(`歌曲已改变。新素材在 Sequence ${material.sequence}，请在当前歌曲重新生成。`);
      const lighting = replaceSongLightMaterial(song, material);
      if (lighting === song.lighting) {
        notify(`《${song.title}》现有 ${material.cues.length} 个灯光点与本次编排一致。`);
        return;
      }
      commitLightingPlacement(itemId, lighting, '按歌曲生成灯光', true);
      notify(`《${song.title}》已加入 ${material.cues.length} 个灯光点，舞台 ${material.stageShow ?? material.show}，使用 ${material.lampCount} 台灯。`);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : String(cause), 'error');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <Button variant="primary" icon={Sparkles} disabled={disabled || !draft} loading={busy} onClick={() => void generate()}>
    {busy ? '正在写入' : '采用编排并写入控台'}
  </Button>;
}
