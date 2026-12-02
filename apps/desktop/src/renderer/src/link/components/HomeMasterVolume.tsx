import { useEffect, useRef, useState } from 'react';
import { useIntegrationStore } from '../stores/integration-store';
import { savePlaybackPreferences } from '../view-models/save-playback-preferences';

export function HomeMasterVolume({ notify }: { notify: (message: string, tone?: 'error') => void }): JSX.Element {
  const volume = useIntegrationStore(state => state.profile?.internalPlayer?.masterVolume ?? 100);
  const ready = useIntegrationStore(state => state.initialized && state.securityAvailable && state.error === null);
  const [draft, setDraft] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const edit = useRef(0);
  useEffect(() => {
    const slider = input.current;
    if (!slider) return;
    // Chromium fires change on release (including outside the slider), and once per keyboard step.
    const commit = (): void => {
      const version = ++edit.current;
      const masterVolume = slider.valueAsNumber;
      setDraft(masterVolume);
      void savePlaybackPreferences({ masterVolume }).catch(error => {
        notify(`总音量没有保存：${error instanceof Error ? error.message : String(error)}`, 'error');
      }).finally(() => { if (version === edit.current) setDraft(null); });
    };
    slider.addEventListener('change', commit);
    return () => slider.removeEventListener('change', commit);
  }, [notify]);
  const shown = draft ?? volume;
  return <label className="home-volume" title="调整这台电脑所有节目的播放音量，松手后生效">
    <span>总音量</span>
    <input ref={input} type="range" aria-label="播放总音量" aria-valuetext={`${shown}%`} min={0} max={100} value={shown} disabled={!ready}
      onInput={event => { edit.current++; const value = event.currentTarget.valueAsNumber; setDraft(value === volume ? null : value); }}
      onPointerCancel={() => { edit.current++; setDraft(null); }} />
    <output>{shown}%</output>
  </label>;
}
