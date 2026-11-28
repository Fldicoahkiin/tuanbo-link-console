import { ArrowDown, Plus, Trash2 } from 'lucide-react';
import { movementNames } from '@tb/core/link';
import { allowsInstantBlackout, lightingMovementSchema, type LightingPhrase } from '@tb/schema';
import { Button, Select } from '../ui';

type Props = {
  rows: string[];
  phrases: LightingPhrase[];
  disabled: boolean;
  onChange: (phrases: LightingPhrase[]) => void;
};

export function StageScorePhrases({ rows, phrases, disabled, onChange }: Props) {
  const beatChoices = [0, 0.25, 0.5, 1, 2, 4] as const;
  const update = (next: LightingPhrase[]) => onChange(next.map((p, i) =>
    p.beats === 0 && !allowsInstantBlackout(p.movement, p.repeat, i === next.length - 1) ? { ...p, beats: 1 } : p,
  ));
  const change = (i: number, patch: Partial<LightingPhrase>) =>
    update(phrases.map((p, j) => (j === i ? {
      ...p, ...('row' in patch && patch.row !== p.row && { rowCriteria: undefined, orderedTies: undefined }),
      ...(patch.movement && patch.movement !== p.movement && { orderedTies: undefined }), ...patch,
    } : p)));
  return (
    <details className="stage-score-edit">
      <summary>{phrases.length ? '调整动作和拍数' : '手动编排动作'}</summary>
      <fieldset disabled={disabled} className="stage-score-fields">
        {phrases.map((phrase, i) => (
          <div key={i} className="stage-score-phrase">
            {phrase.orderedTies?.length && <Button size="sm" variant="ghost"
              onClick={() => change(i, { orderedTies: undefined })}>重新核对第 {i + 1} 段同位灯</Button>}
            {rows.length > 1 && (
              <label>
                使用灯排
                <Select
                  value={phrase.row ?? 0}
                  onChange={(e) => change(i, { row: e.target.value === 'used' ? 'used' : Number(e.target.value) || undefined })}
                >
                  <option value={0}>全部选中排</option>
                  {phrase.movement === 'dark' && <option value="used">只收本次编排用到的灯</option>}
                  {rows.map((name, j) => (
                    <option key={j} value={j + 1}>
                      {j + 1} · {name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label>
              第 {i + 1} 段动作
              <Select
                value={phrase.movement}
                onChange={(e) => {
                  const movement = lightingMovementSchema.parse(e.target.value);
                  change(i, { movement, row: movement === 'dark' ? phrase.row ?? 'used' : phrase.row === 'used' ? undefined : phrase.row });
                }}
              >
                {lightingMovementSchema.options.map((m) => (
                  <option value={m} key={m}>
                    {movementNames[m]}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              每步拍数
              <Select
                value={phrase.beats}
                onChange={(e) =>
                  change(i, { beats: beatChoices.find((n) => n === Number(e.target.value))! })
                }
              >
                {beatChoices.filter((n) => n > 0 || allowsInstantBlackout(phrase.movement, phrase.repeat, i === phrases.length - 1)).map((n) => (
                  <option key={n} value={n}>
                    {n || '收黑后结束'}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              遍数
              <Select value={phrase.repeat} onChange={(e) => change(i, { repeat: Number(e.target.value) })}>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </label>
            <div className="stage-actions">
              {i < phrases.length - 1 && (
                <Button
                  variant="secondary"
                  icon={ArrowDown}
                  aria-label={`下移第 ${i + 1} 段`}
                  onClick={() => {
                    const next = [...phrases];
                    [next[i], next[i + 1]] = [next[i + 1]!, next[i]!];
                    update(next);
                  }}
                >
                  下移
                </Button>
              )}
              <Button
                variant="secondary"
                icon={Trash2}
                aria-label={`移除第 ${i + 1} 段`}
                onClick={() => onChange(phrases.filter((_, j) => j !== i))}
              >
                移除
              </Button>
            </div>
          </div>
        ))}
        <Button
          variant="secondary"
          disabled={phrases.length >= 12}
          icon={Plus}
          onClick={() => update([...phrases, { movement: 'rowOrder', beats: 1, repeat: 1 }])}
        >
          增加一段动作
        </Button>
      </fieldset>
    </details>
  );
}
