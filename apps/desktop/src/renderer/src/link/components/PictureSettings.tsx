import { useDisplayPreferences } from '../stores/display-preferences-store';
import { Card, ChoiceGroup, Notice, Switch } from '../ui';

export function PictureSettings({ notify }: { notify: (message: string, tone?: 'info' | 'error') => void }): JSX.Element {
  const lowPower = useDisplayPreferences(state => state.lowPower);
  const preciseSeeking = useDisplayPreferences(state => state.preciseSeeking);
  return <>
    <Card title="画面预览">
      <ChoiceGroup label="运行模式" value={lowPower ? 'low' : 'normal'} onChange={mode => {
        try { useDisplayPreferences.getState().setLowPower(mode === 'low'); }
        catch (failure) { notify(`运行模式没有保存成功：${String(failure)}`, 'error'); }
      }} choices={[
        { value: 'normal', title: '普通模式', help: '在联动台里监看画面。' },
        { value: 'low', title: '低功耗模式', help: '关闭联动台的预览和频谱，改用 OBS 监看。时间线照常播放。' }
      ]} />
    </Card>
    <Card title="视频定位">
      <Switch label="视频定位缓存" help="首次准备时生成副本，让视频更准确地停在指定帧。副本会占用磁盘空间，更改在下次开播前检查时生效。"
        checked={preciseSeeking} onChange={event => {
          try { useDisplayPreferences.getState().setPreciseSeeking(event.currentTarget.checked); }
          catch (failure) { notify(`定位设置没有保存成功：${String(failure)}`, 'error'); }
        }} />
      {!preciseSeeking ? <Notice tone="warning">现在直接用原文件定位。部分视频可能定位不准或无法播放。</Notice> : null}
    </Card>
  </>;
}
