import { useDisplayPreferences } from '../stores/display-preferences-store';
import { Card, ChoiceGroup, Switch } from '../ui';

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
      <Switch label="视频定位缓存" help="默认直接使用原视频。需要逐帧定位时可开启，首次生成副本所需的时间和磁盘空间随视频大小增加。"
        checked={preciseSeeking} onChange={event => {
          try { useDisplayPreferences.getState().setPreciseSeeking(event.currentTarget.checked); }
          catch (failure) { notify(`定位设置没有保存成功：${String(failure)}`, 'error'); }
        }} />
    </Card>
  </>;
}
