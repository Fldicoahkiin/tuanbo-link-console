import { useState } from 'react';
import { ArrowRight, FilePlus2, FolderOpen } from 'lucide-react';
import { setInternalVideoAudioCommand, setPlaybackSourceCommand } from '@tb/core/link';
import type { LinkProject } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { Button, Card, ChoiceGroup, Notice, Switch } from '../ui';
import type { SettingsCategory } from './settings-navigation';

type Notify = (message: string, tone?: 'info' | 'error') => void;
/** A project without a source predates 联动台播放 and follows P1. */
type PlaybackSource = NonNullable<LinkProject['playbackSource']>;

const savedInProject = '已改好，记得保存工程';

/** 播放主控: who plays the music, and whether video clips keep their own sound. Saved in the project. */
export function PlaybackSourceSettings({ disabled, notify, onCreate, onOpen, onNavigate }: {
  disabled: boolean;
  notify: Notify;
  onCreate: () => void;
  onOpen: () => void;
  onNavigate: (category: SettingsCategory) => void;
}): JSX.Element {
  const project = useDocumentStore(state => state.project);
  const execute = useDocumentStore(state => state.execute);
  const [saved, setSaved] = useState(false);
  if (!project) return <Notice title="还没有打开工程" actions={<>
    <Button variant="primary" icon={FilePlus2} onClick={onCreate}>新建工程</Button>
    <Button variant="secondary" icon={FolderOpen} onClick={onOpen}>打开工程</Button>
  </>}>播放方式保存在工程里，新建或打开工程后才能设置。</Notice>;
  const run = (change: () => void): void => {
    try { change(); setSaved(true); }
    catch (failure) { notify(failure instanceof Error ? failure.message : String(failure), 'error'); }
  };
  return <>
    <Card title="谁来播放音乐" actions={<Button variant="ghost" size="sm" icon={ArrowRight} onClick={() => onNavigate('audio')}>音频与 MIDI</Button>}>
      <ChoiceGroup<PlaybackSource> label="播放方式" value={project.playbackSource ?? 'p1'} disabled={disabled} onChange={source => run(() => execute(setPlaybackSourceCommand(source)))} choices={[
        { value: 'internal', title: '联动台播放', help: '联动台播放音乐，同时把时间码发给灯光控台。' },
        { value: 'p1', title: '跟随 P1', help: 'P1 播放音乐，联动台按 P1 发来的时间码跟着走。' }
      ]} />
    </Card>
    <Card title="视频原声">
      <Switch label="播放视频素材自带的声音" aria-label="同时播放视频素材原声" help="联动台播放时，视频素材的声音和音乐一起放出来；关闭后只放音乐" disabled={disabled}
        checked={project.internalVideoAudio === true} onChange={event => { const enabled = event.currentTarget.checked; run(() => execute(setInternalVideoAudioCommand(enabled))); }} />
    </Card>
    {saved ? <p className="settings-saved" role="status">{savedInProject}</p> : null}
  </>;
}
