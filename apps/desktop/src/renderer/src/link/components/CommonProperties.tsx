import type { LightingDocument, RundownItem } from '@tb/schema';
import { Button } from '../ui';
import { LightingArrangementSettings } from './LightingArrangementSettings';
import { SongPlaybackProperties } from './SongPlaybackProperties';

export type SongSettingsPage = 'playback' | 'timing';

type Props = {
  page: SongSettingsPage;
  onPage: (page: SongSettingsPage) => void;
  item: RundownItem;
  document: LightingDocument;
  disabled: boolean;
  onChange: (document: LightingDocument, label: string) => void;
  notify: (message: string, tone?: 'info' | 'error') => void;
};

export function CommonProperties({ item, document, disabled, onChange, notify, page, onPage }: Props): JSX.Element {
  return <div className="common-properties">
    <div className="inspector-choices" role="group" aria-label="歌曲设置分类">
      <Button size="sm" variant="ghost" aria-pressed={page === 'playback'} onClick={() => onPage('playback')}>歌曲播放</Button>
      <Button size="sm" variant="ghost" aria-pressed={page === 'timing'} onClick={() => onPage('timing')}>节拍与循环</Button>
    </div>
    {disabled ? <p role="status">停止播放后可修改设置</p> : null}
    <fieldset className="common-properties-fields" disabled={disabled}>
      {page === 'playback'
        ? <section className="song-properties" aria-label="歌曲播放"><SongPlaybackProperties fold="timecode-and-shortcut" item={item} notify={notify} /></section>
        : <section className="arrangement-property-group" aria-label="节拍与循环"><LightingArrangementSettings document={document} onChange={onChange} /></section>}
    </fieldset>
  </div>;
}
