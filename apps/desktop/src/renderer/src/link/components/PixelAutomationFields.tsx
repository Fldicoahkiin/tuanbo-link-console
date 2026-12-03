import type { PixelMaterial } from '@tb/schema';
import { PixelScriptFields } from './PixelScriptFields';
import { Button, Select, TextInput } from '../ui';

type Props = { draft: PixelMaterial; change: (patch: Partial<PixelMaterial>) => void };
type Step = NonNullable<PixelMaterial['macro']>['steps'][number];
const white: Step = { color: '#ffffff', gain: 1, durationMs: 1000, fade: false };
export function PixelAutomationFields({ draft, change }: Props): JSX.Element {
  const sound = draft.sound, macro = draft.macro;
  function editStep(index: number, patch: Partial<Step>): void {
    if (macro) change({ macro: { ...macro, steps: macro.steps.map((step, i) => i === index ? { ...step, ...patch } : step) } });
  }
  return <>
    <details><summary>实时声控 · {sound ? '已启用' : '关闭'}</summary>
      <label>音频来源<Select value={sound?.band ?? ''} onChange={e => {
        const band = e.currentTarget.value as NonNullable<typeof sound>['band'] | '';
        change({ sound: band ? { mode: 'brightness', sensitivity: 1, floor: 0, ...sound, band } : undefined });
      }}><option value="">关闭</option><option value="level">节目音量</option><option value="bass">低频 · 20–250 Hz</option>
        <option value="mid">中频 · 250–4000 Hz</option><option value="treble">高频 · 4–20 kHz</option></Select></label>
      {sound && <><label>声控方式<Select value={sound.mode} onChange={e => change({ sound: { ...sound, mode: e.currentTarget.value === 'bar' ? 'bar' : 'brightness' } })}>
        <option value="brightness">跟随亮度</option><option value="bar">音量光柱</option>
      </Select></label><label>灵敏度（倍）<TextInput type="number" step={0.1} min={0.1} max={8} value={sound.sensitivity} onChange={e => change({ sound: { ...sound, sensitivity: e.currentTarget.valueAsNumber } })} /></label>
      <label>最低响应（%）<TextInput type="number" min={0} max={100} value={Math.round(sound.floor * 100)} onChange={e => change({ sound: { ...sound, floor: e.currentTarget.valueAsNumber / 100 } })} /></label></>}
    </details>
    <details><summary>灯效宏 · {macro ? macro.steps.length + ' 步' : '关闭'}</summary>
      {macro && <><label>结束动作<Select value={macro.loop ? 'loop' : 'hold'} onChange={e => change({ macro: { ...macro, loop: e.currentTarget.value === 'loop' } })}>
        <option value="loop">循环步骤</option><option value="hold">保持最后一步</option></Select></label>
        {macro.steps.map((step, i) => <details key={i} open={i === 0 || undefined}><summary>第 {i + 1} 步 · {step.durationMs} 毫秒</summary>
          <label>滤色<TextInput type="color" value={step.color} onChange={e => editStep(i, { color: e.currentTarget.value })} /></label>
          <label>持续（毫秒）<TextInput type="number" min={1} max={86400000} value={step.durationMs} onChange={e => editStep(i, { durationMs: e.currentTarget.valueAsNumber })} /></label>
          <label>亮度（%）<TextInput type="number" min={0} max={100} value={Math.round(step.gain * 100)} onChange={e => editStep(i, { gain: e.currentTarget.valueAsNumber / 100 })} /></label>
          <label>过渡<Select value={step.fade ? 'fade' : 'cut'} onChange={e => editStep(i, { fade: e.currentTarget.value === 'fade' })}>
            <option value="cut">直接切换</option><option value="fade">渐变到下一步</option></Select></label>
          <div className="pixel-device-actions"><Button size="sm" variant="ghost" disabled={!i} onClick={() => {
            const steps = macro.steps.slice(); steps.splice(i, 1); steps.splice(i - 1, 0, step); change({ macro: { ...macro, steps } });
          }}>提前一步</Button>
          <Button size="sm" variant="ghost" onClick={() => {
            const steps = macro.steps.filter((_, index) => index !== i); change({ macro: steps.length ? { ...macro, steps } : undefined });
          }}>删除步骤</Button></div>
        </details>)}</>}
      <div className="pixel-device-actions"><Button variant="secondary" size="sm" disabled={(macro?.steps.length ?? 0) >= 128}
        onClick={() => change({ macro: { loop: macro?.loop ?? true, steps: [...(macro?.steps ?? []), { ...white }] } })}>添加宏步骤</Button>
      {macro && <Button variant="ghost" size="sm" onClick={() => change({ macro: undefined })}>清除宏</Button>}</div>
    </details>
    <PixelScriptFields script={draft.script} apply={script => change({ script })} />
  </>;
}
