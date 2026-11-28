import type { StageEditorProps } from './useStageEditor';
import { Button, TextInput } from '../ui';
import { StagePositionPresets } from './StagePositionPresets';
export function StageSavedRows(editor: StageEditorProps) {
  const { plan, busy, doWork, save, loadRow } = editor;
  return (
    <>
      {plan.rows.length > 0 && (
        <details open>
          <summary>已保存 {plan.rows.length} 排</summary>
          {plan.rows.map((r, i) => (
            <p key={i}>
              {r.name} · {r.fixtures.length} 台 · {r.unit === 'm' ? '米制' : '相对'} ·{' '}
              {r.checked ? '排位已确认' : '待核对排位'} · {r.siteChecked ? '现场已核实' : '待现场核实'}
              {r.focusPreset ? ' · 位置 2.' + r.focusPreset : ''}{' '}
              <Button variant="secondary" size="sm" disabled={busy || editor.stopPending}
                onClick={() => editor.changeIdentificationTarget(() => loadRow(r, false))}>
                编辑此排
              </Button>
              {r.fixtures.length > 1 &&
                (r.unit === 'm' || (r.layoutView && r.layoutView === (editor.editingRow ? editor.editingRow.layoutView : editor.candidates[editor.choice]?.layout))) && (
                  <Button variant="secondary" size="sm" disabled={busy || editor.stopPending}
                    onClick={() => editor.changeIdentificationTarget(() => loadRow(r, true))}>
                    复用吊架
                  </Button>
                )}{' '}
              <Button variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void doWork(async () => {
                    await save({
                      ...plan,
                      rows: plan.rows.map((v, j) => (j === i ? { ...v, checked: !v.checked, siteChecked: false } : v)),
                    });
                  })
                }
              >
                {r.checked ? '撤回排位确认' : '确认排位'}
              </Button>
              {r.checked && (
                <Button variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void doWork(() =>
                      save({
                        ...plan,
                        rows: plan.rows.map((v, j) => (i === j ? { ...v, siteChecked: !v.siteChecked } : v)),
                      }),
                    )
                  }
                >
                  {r.siteChecked ? '撤回现场核实' : '我已在现场核实'}
                </Button>
              )}
            </p>
          ))}
        </details>
      )}
    </>
  );
}
export function StageCalibration(editor: StageEditorProps) {
  const {
    setInventory,
    plan,
    setPlan,
    ids,
    busy,
    setMessage,
    doWork,
    s,
  } = editor;
  return (
    <>
      <details open>
        <summary>位置预置与精确打点</summary>
        <p>
          确认光束落点时，选原 Show 的位置预置试亮。任意坐标打点可在 onPC 的 Stage View → Setup → Calibration 中依次校准
          A、B、C、D 四点。
        </p>
        <StagePositionPresets editor={editor} />
        <details>
          <summary>用四点校准这排灯</summary>
          <ol>
            <li>保存这排的米制灯位，在 onPC 选相同灯号。</li>
            <li>在 Stage 的 Calibration 窗口设置四个现场测量点，逐点瞄准并计算。</li>
            <li>在 onPC 确认结果，再读取这排的位置与朝向。</li>
          </ol>
          <Button variant="secondary"
            disabled={busy}
            onClick={() =>
              void doWork(async () => {
                const result = await window.tbLink.acceptStageCalibration({ token: s.token, ids, plan });
                setInventory(result.inventory);
                setPlan(result.plan);
                const row = result.plan.rows.find((r) => r.fixtures.length === editor.selected.size &&
                  r.fixtures.every((f) => editor.selected.has(f.id)));
                if (row) editor.loadRow(row, false);
                else editor.setPresetChecked(false);
                setMessage('已保存这排在 onPC 校准的位置和朝向');
              })
            }
          >
            采用 onPC 校准结果
          </Button>
        </details>
      </details>
    </>
  );
}
export function StagePatchDetails(editor: StageEditorProps) {
  const { filter, setFilter, lamps, s } = editor;
  return (
    <>
      <details>
        <summary>查看 Show 副本和配接</summary>
        <p>
          工作副本 {s.workingShow}。打开前的 onPC 工作已另存为 {s.recoveryShow}。
        </p>
        <TextInput
          value={filter}
          aria-label="查灯号或灯型"
          placeholder="查灯号或灯型"
          onChange={(e) => setFilter(e.target.value)}
        />
        {lamps
          .filter((f) => (f.id + ' ' + f.name + ' ' + f.type).includes(filter))
          .map((f) => (
            <p key={f.id}>
              {f.id} {f.name} · {f.type} · {f.mode || '模式未提供'} · {f.instances} 个实例 ·{' '}
              {f.dimmerInstances ? f.dimmerInstances.length + ' 个调光单元' : '调光单元待核对'} · 地址{' '}
              {f.patches.join('、') || '未配接'}
            </p>
          ))}
      </details>
    </>
  );
}
