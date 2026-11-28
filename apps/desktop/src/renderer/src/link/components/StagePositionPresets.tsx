import { useMemo } from 'react';
import { stageFocusChoices } from '@tb/core/link';
import { Button, Select } from '../ui';
import type { StageEditorProps } from './useStageEditor';

export function StagePositionPresets({ editor }: { editor: StageEditorProps }) {
  const { inventory, ids, preset, presetChecked, selectPreset, setPresetChecked, live, busy, stopPending, identify } = editor;
  const choices = useMemo(() => stageFocusChoices(inventory, ids), [inventory, ids]);
  const selected = choices.find((p) => String(p.number) === preset);
  const centers = choices.filter((p) => p.complete && p.centerName);
  const suggestion = !preset && centers.length === 1 ? centers[0] : undefined;
  const saved = Boolean(selected && editor.focusRow?.focusPreset === selected.number);
  return (
    <div className="stage-work">
      <label>
        位置预置
        <Select aria-label="位置预置" value={preset} onChange={(e) => selectPreset(e.target.value)}>
          <option value="">选择现场预置</option>
          {choices.map((p) => (
            <option key={p.number} value={p.number}>
              2.{p.number} {p.name} · {p.usable.length}/{ids.length} 台
            </option>
          ))}
        </Select>
      </label>
      {suggestion && (
        <>
          <p>中心候选 · 2.{suggestion.number} {suggestion.name}。名称提示可能的落点，需看实际光束确认。</p>
          <Button variant="secondary" disabled={busy || stopPending} onClick={() => {
            selectPreset(String(suggestion.number));
            if (live) void identify(false, suggestion.usable, suggestion.number);
          }}>
            {live ? '试亮中心候选' : '选用中心候选'}
          </Button>
        </>
      )}
      {selected && (
        <>
          {!selected.complete && <p>{selected.reason}{selected.usable.length > 0
            ? '可试亮灯号 ' + selected.usable.join('、') + '。需整排使用时，请拆排或改选预置。'
            : '请改选预置。'}</p>}
          {selected.usable.length > 0 && <Button variant="secondary" disabled={!live || busy || stopPending}
            onClick={() => void identify(false, selected.usable, selected.number)}>
            {selected.complete ? '试亮这个位置' : '只试亮覆盖的 ' + selected.usable.length + ' 台'}
          </Button>}
          {selected.complete && (
            <label>
              <input type="checkbox" checked={presetChecked} onChange={(e) => setPresetChecked(e.target.checked)} />
              已确认这个预置的落点，随灯排保存
            </label>
          )}
          {selected.complete && editor.focusRow && (
            <Button variant="secondary" disabled={busy || presetChecked === saved}
              onClick={() => void editor.saveFocus()}>
              {saved ? (presetChecked ? '已保存到这排灯' : '撤回这排的落点确认') : '保存这排的位置预置'}
            </Button>
          )}
        </>
      )}
      {!choices.length && <p>这份 Show 没有可读取的位置预置。</p>}
    </div>
  );
}
