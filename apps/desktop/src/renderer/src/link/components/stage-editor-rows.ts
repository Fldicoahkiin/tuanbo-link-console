import type { StagePlan, StageRow } from '@tb/schema';
import { groupStagePlacements, newStageRowOverlap, reorderStageRow, replaceStageRow, sameStageInstallation, stageRowForFixtures, stagePresetChannels } from '@tb/core/link';
import type { StageEditorState } from './useStageEditorState';
import type { stageEditorMap } from './stage-editor-map';
type RowInput = StageEditorState & ReturnType<typeof stageEditorMap> & {
  save: (next: StagePlan) => Promise<void>;
  includedStageRows: { name: string; ids: number[] }[];
};
export function stageEditorRows(input: RowInput) {
  const {
    plan,
    editingRow,
    setEditingRow,
    loadRow,
    name,
    mount,
    family,
    orderOk,
    picking,
    unit,
    roll,
    pitch,
    rotation,
    setExceptions,
    missing,
    flip,
    presetChecked,
    setPresetChecked,
    rotations,
    preset,
    setMessage,
    doWork,
    hasNumbers,
    line,
    save,
  } = input;
  const anchor = editingRow?.fixtures[0]?.id;
  const savedRow = anchor === undefined ? undefined : plan.rows.find((r) => r.fixtures.some((f) => f.id === anchor));
  const reordered = savedRow && reorderStageRow(savedRow, input.ids);
  const rowDetails = { name: name.trim(), mount, family };
  const rowDetailsChanged = Boolean(savedRow && (rowDetails.name !== savedRow.name || mount !== savedRow.mount || family !== savedRow.family));
  const sameOrder = savedRow && savedRow.fixtures.length === input.ids.length &&
    savedRow.fixtures.every((f, i) => f.id === input.ids[i]);
  const preserved = reordered ?? (sameOrder && rowDetailsChanged ? savedRow : undefined);
  const splitting = Boolean(reordered && savedRow && reordered.fixtures.length < savedRow.fixtures.length);
  const focusRow = stageRowForFixtures(plan, input.ids);
  const saveFocus = () => doWork(async () => {
    if (!focusRow || !preset) throw new Error('请先选择已保存的灯排和位置预置。');
    const number = Number(preset);
    const row = { ...focusRow };
    if (presetChecked) {
      stagePresetChannels(input.inventory, number, input.ids);
      row.focusPreset = number;
    } else if (row.focusPreset === number) delete row.focusPreset;
    else throw new Error('请先核实这排灯的预置落点。');
    await save(replaceStageRow(plan, row, focusRow.fixtures[0]!.id));
    loadRow(row, false);
    setMessage(presetChecked ? '已为「' + row.name + '」保存位置预置 2.' + number + '。' : '已撤回这排灯的落点确认。');
  });
  const saveOrder = () =>
    doWork(async () => {
      if (!rowDetails.name) throw new Error('请填写排名。');
      if (!savedRow || !preserved || !orderOk) throw new Error('请先核对这排灯号和顺序。');
      const row = { ...preserved, ...rowDetails, checked: true, siteChecked: preserved.siteChecked && savedRow.mount === mount && savedRow.family === family };
      await save(replaceStageRow(plan, row, savedRow.fixtures[0]!.id));
      loadRow(row, false);
      setMessage(splitting ? '已拆排，所有灯具沿用原灯位。' : '已保存「' + row.name + '」，沿用原灯位。');
    });
  const add = () =>
    doWork(async () => {
      if (!name.trim() || !line.length || picking !== null) throw new Error('请填排名并确定两个不同的端点');
      if (unit === 'm' && !hasNumbers) throw new Error('米制灯位还缺' + missing.join('、') + '。也可以先存相对布局。');
      if (input.incompatible.length)
        throw new Error(
          '灯号 ' +
            input.incompatible.join('、') +
            ' 的已存坐标来自另一张图或另一种单位。请换回原坐标依据，或取消沿用单灯修正后重新排位。',
        );
      const overlap = reordered && savedRow && newStageRowOverlap(savedRow, line);
      if (overlap) throw new Error('重新排位会让灯号 ' + overlap.join(' 和 ') + ' 重叠。请修正灯位，或' + (splitting ? '拆排并保留灯位' : '只保存选灯顺序') + '。');
      const fixtures = line.map((f) => {
        const originalRotation = f.rotation;
        const rot = rotations.get(f.id) ?? (rotation.trim() ? Number(rotation) : null);
        return {
          ...f,
          rotation:
            rot === null && !roll && !pitch && !flip.has(f.id)
              ? originalRotation
              : {
                  x: (roll ? Number(roll) : (originalRotation?.x ?? 0)) + (flip.has(f.id) ? 180 : 0),
                  y: pitch ? Number(pitch) : (originalRotation?.y ?? 0),
                  z: rot ?? originalRotation?.z ?? 0,
                },
          rotationSource:
            rot !== null || roll || pitch || flip.has(f.id)
              ? ('manual' as const)
              : (f.rotationSource ?? ('show' as const)),
        };
      });
      const row: StageRow = {
        ...rowDetails,
        unit,
        ...(unit === 'relative' && input.layoutView && { layoutView: input.layoutView }),
        checked: orderOk,
        siteChecked: false,
        fixtures,
      };
      const needsFocusCheck = Boolean(savedRow && presetChecked && !sameStageInstallation(savedRow, row));
      if (presetChecked && preset && !needsFocusCheck) {
        stagePresetChannels(input.inventory, Number(preset), input.ids);
        row.focusPreset = Number(preset);
      }
      await save(replaceStageRow(plan, row, editingRow?.fixtures[0]?.id));
      setEditingRow(row);
      input.setPreservePositions(true);
      setExceptions(
        new Map(
          fixtures.filter((f) => f.source !== 'row').map((f) => [f.id, { position: f.position, source: f.source }]),
        ),
      );
      if (needsFocusCheck) setPresetChecked(false);
      setMessage('已保存「' + name + '」' + fixtures.length + ' 台。' + (needsFocusCheck ? '灯位已变，请重新核实预置落点。' : ''));
    });
  const retain = (onlySelected: boolean, checked: boolean) =>
    doWork(async () => {
      if (!checked) throw new Error('请先核对所选灯号');
      if (!onlySelected && !plan.audience) throw new Error('请先确认观众方向');
      if (onlySelected) {
        const next = groupStagePlacements(
          plan,
          input.ids,
          rowDetails,
          input.metric,
          presetChecked && preset ? Number(preset) : undefined,
        );
        await save(next);
        setMessage('已将选中的 ' + input.ids.length + ' 台保存为「' + name + '」，沿用已核对的坐标。');
        return;
      }
      if (!input.includedStageRows.length) throw new Error('请先选要沿用的 Stage 灯排。');
      let next = plan;
      for (const { ids: members, name: rowName } of input.includedStageRows) {
        const focus = presetChecked && preset && members.every((id) => input.selected.has(id));
        next = groupStagePlacements(next, members, rowName, input.metric, focus ? Number(preset) : undefined);
      }
      await save(next);
      setMessage('已保留抽查确认的 Stage 灯位。');
    });
  return { add, retain, saveOrder, canSaveOrder: Boolean(preserved), rowDetailsChanged, splitting, focusRow, saveFocus };
}
