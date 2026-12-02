import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDisplayPreferences } from './display-preferences-store';

let entries: Map<string, string>;
beforeEach(() => {
  entries = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => entries.set(key, value) });
  useDisplayPreferences.setState({ lowPower: false, preciseSeeking: true, loaded: false });
});
afterEach(() => vi.unstubAllGlobals());

it('默认用原视频，保留明确保存的精确定位选择', () => {
  for (const value of [undefined, 'true', 'false']) {
    if (value !== undefined) entries.set('tblink.precise-seeking', value);
    useDisplayPreferences.setState({ loaded: false });
    useDisplayPreferences.getState().load();
    expect(useDisplayPreferences.getState().preciseSeeking).toBe(value === 'true');
  }
});

it('记住节目卡片大小，旧设置或无效值使用原来的大小', () => {
  const preferences = useDisplayPreferences.getState();
  preferences.setProgramCardSize(135);
  useDisplayPreferences.setState({ programCardSize: 100, loaded: false });
  preferences.load();
  expect(useDisplayPreferences.getState().programCardSize).toBe(135);

  for (const value of [null, 'bad', '0', '151']) {
    if (value === null) entries.delete('tblink.program-card-size');
    else entries.set('tblink.program-card-size', value);
    useDisplayPreferences.setState({ programCardSize: 135, loaded: false });
    preferences.load();
    expect(useDisplayPreferences.getState().programCardSize).toBe(100);
  }
});

it('默认普通模式；旧版保存的低功耗选择升级后不沿用', () => {
  entries.set('tblink.low-power', 'true');
  useDisplayPreferences.getState().load();
  expect(useDisplayPreferences.getState().lowPower).toBe(false);
});

it('选择低功耗后保存在本机，重启后仍为低功耗；切回普通模式同样保存', () => {
  useDisplayPreferences.getState().setLowPower(true);
  useDisplayPreferences.setState({ lowPower: false, loaded: false }); useDisplayPreferences.getState().load();
  expect(useDisplayPreferences.getState().lowPower).toBe(true);
  useDisplayPreferences.getState().setLowPower(false);
  useDisplayPreferences.setState({ lowPower: true, loaded: false }); useDisplayPreferences.getState().load();
  expect(useDisplayPreferences.getState().lowPower).toBe(false);
});
