import type { StageEditorProps } from './useStageEditor';
import { StageRigSelect } from './StageRigSelect';
import { Button, Select, TextInput } from '../ui';
export function StageRowOrder(editor: StageEditorProps) {
  const { ids, name, setName, orderOk, setOrderOk, swap, custom, setCustom, setError, byId, updateIds } =
    editor;
  return (
    <>
      <div className="stage-fields">
        <StageRigSelect {...editor} />
        <label>
          排名
          <TextInput list="stage-row-names" maxLength={128} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <datalist id="stage-row-names">
          {['前排', '后排', '左侧排', '右侧排', '地排'].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </datalist>
        <Button variant="secondary" onClick={() => updateIds([...ids].reverse())}>
          整排反过来
        </Button>
      </div>
      <details>
        <summary>调整个别灯、拆排或合排</summary>
        <p>点两个灯号交换顺序。只点一个可将它移出。也可以填写灯号，用空格分开。</p>
        <div className="stage-order">
          {ids.map((id) => (
            <Button
              variant="secondary"
              size="sm"
              key={id}
              aria-pressed={swap === id}
              disabled={editor.busy || editor.stopPending}
              onClick={() => editor.selectOrderFixture(id)}
            >
              {id}
            </Button>
          ))}
        </div>
        {swap !== null && ids.length > 1 && (
          <Button variant="secondary" size="sm" onClick={() => {
            setCustom('');
            updateIds(ids.filter((id) => id !== swap));
          }}>移出 {swap} 号</Button>
        )}
        <div className="stage-fields">
          <TextInput
            aria-label="排内灯号"
            placeholder={ids.join(' ')}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
          <Button
            variant="secondary"
            onClick={() => {
              const next = custom
                .trim()
                .split(/[\s,，]+/)
                .map(Number);
              if (!next.length || new Set(next).size !== next.length || next.some((n) => !byId.has(n))) {
                setError('请填写这份 Show 里互不重复的灯号');
                return;
              }
              setError('');
              updateIds(next);
            }}
          >
            采用灯号
          </Button>
        </div>
      </details>
      <div className="stage-options">
        <label>
          <input type="checkbox" disabled={editor.busy || editor.stopPending} checked={orderOk} onChange={(e) => setOrderOk(e.target.checked)} />
          已核对这排灯号和顺序
        </label>
        {editor.splitting && (
          <Button variant="secondary" size="sm" disabled={!orderOk || editor.busy} onClick={() => void editor.saveOrder()}>
            拆排并保留灯位
          </Button>
        )}
      </div>
    </>
  );
}
export function StageDimensions(editor: StageEditorProps) {
  const {
    picking,
    linePicker,
    width,
    setWidth,
    depth,
    setDepth,
    height,
    setHeight,
    offset,
    setOffset,
    unit,
    setUnit,
    roll,
    setRoll,
    pitch,
    setPitch,
    rotation,
    setRotation,
    setExceptions,
    direct,
    setDirect,
    setPicked,
    missing,
  } = editor;
  const numbers = (label: string, value: string, set: (v: string) => void) => (
    <label>
      {label}
      <TextInput type="number" step="any" value={value} onChange={(e) => set(e.target.value)} />
    </label>
  );
  return (
    <>
      <div className="stage-fields">
        <Select
          aria-label="灯位尺寸"
          value={direct ? 'direct' : unit}
          onChange={(e) => {
            linePicker.cancel();
            setUnit(e.target.value === 'relative' ? 'relative' : 'm');
            setDirect(e.target.value === 'direct');
            setOffset('');
            setPicked(false);
            setExceptions(new Map());
          }}
        >
          <option value="relative">相对布局</option>
          <option value="m">输入排宽和深度</option>
          <option value="direct">在米制图上定两端</option>
        </Select>
        <Button variant="secondary" onClick={linePicker.toggle}>
          {editor.ids.length === 1 ? (picking === null ? '在图上点灯位' : '请点灯位（取消）') :
            picking === null ? '在图上点两端' : picking === 0 ? '请点起点（取消）' : '请点终点（取消）'}
        </Button>
      </div>
      {unit === 'm' ? (
        <>
          <p>
            {missing.length > 0 && '还缺' + missing.join('、') + '。'}
            {direct
              ? editor.picked ? '已定两端。沿架错开时，正数向终点，负数向起点。' : '在图上点两端，再填' + editor.heightLabel + '。'
              : editor.metricArea
                ? '距台口从已标记的前沿中心量起；排宽沿灯排量取。'
                : '未标米制台口时，以 onPC 原点作为本排的台口参照。若与现场不符，请先标出米制表演区或在图上定两端。'}
          </p>
          <div className="stage-fields">
            {!direct && (
              <>
                {numbers('排宽（米）', width, setWidth)}
                {numbers('距台口（米）', depth, setDepth)}
              </>
            )}
            {numbers((direct && editor.ends[0].z !== editor.ends[1].z ? '原起点' : '') + editor.heightLabel + '（米）', height, (value) => {
              setHeight(value);
              if (direct || !value.trim()) return;
              setExceptions((previous) => {
                const next = new Map(previous);
                for (const [id, adjustment] of previous) {
                  if (adjustment.source === 'manual' || adjustment.source === 'calibrated') continue;
                  next.set(id, { position: { ...adjustment.position, z: Number(value) }, source: 'row' });
                }
                return next;
              });
            })}
            {direct && editor.picked && (editor.ends[0].x !== editor.ends[1].x || editor.ends[0].y !== editor.ends[1].y) &&
              numbers('沿吊架错开（米）', offset, setOffset)}
          </div>
          <details>
            <summary>{direct ? '吊挂朝向' : '排中点横向偏移、吊挂朝向'}</summary>
            <div className="stage-fields">
              {!direct && numbers('横向偏移（米）', offset, setOffset)}
              {numbers('整排 X 轴旋转（度）', roll, setRoll)}
              {numbers('整排 Y 轴旋转（度）', pitch, setPitch)}
              {numbers('整排 Z 轴旋转（度）', rotation, setRotation)}
            </div>
          </details>
        </>
      ) : (
        <p>当前只记录相对顺序和位置。补齐排宽、距台口和{editor.heightLabel}后可写入 MA 3D。</p>
      )}
    </>
  );
}
export function StageFixtureOptions(editor: StageEditorProps) {
  const {
    ids,
    orderOk,
    flip,
    setFlip,
    individual,
    setIndividual,
    individualRot,
    setIndividualRot,
    rotations,
    setRotations,
    busy,
    add,
  } = editor;
  return (
    <>
      {editor.overlap && <p role="status">灯号 {editor.overlap[0]} 与 {editor.overlap[1]} 的安装点重合。可调整两端、沿吊架错开，或拖动个别灯。</p>}
      {editor.savedCount > 0 && (
        <label>
          <input
            type="checkbox"
            checked={editor.preservePositions}
            onChange={(e) => editor.setPreservePositions(e.target.checked)}
          />
          沿用单灯修正（{editor.savedCount} 台）
        </label>
      )}
      <details>
        <summary>修正单台灯</summary>
        <p>拖动图中灯号可调整平面位置。单台朝向可填写 Z 轴角度。</p>
        <div className="stage-fields">
          <Select aria-label="单台灯号" value={individual} onChange={(e) => setIndividual(e.target.value)}>
            <option value="">选灯</option>
            {ids.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </Select>
          <label>
            旋转（度）
            <TextInput type="number" value={individualRot} onChange={(e) => setIndividualRot(e.target.value)} />
          </label>
          <Button
            variant="secondary"
            disabled={!individual || !individualRot}
            onClick={() => setRotations(new Map(rotations).set(Number(individual), Number(individualRot)))}
          >
            采用朝向
          </Button>
          <Button
            variant="secondary"
            disabled={!individual}
            onClick={() => {
              const next = new Set(flip);
              if (next.has(Number(individual))) next.delete(Number(individual));
              else next.add(Number(individual));
              setFlip(next);
            }}
          >
            {flip.has(Number(individual)) ? '取消翻转' : '翻转这台灯'}
          </Button>
        </div>
      </details>
      <div className="stage-actions">
        {editor.canSaveOrder && !editor.splitting && (
          <Button variant="secondary" disabled={!orderOk || busy} onClick={() => void editor.saveOrder()}>
            {editor.rowDetailsChanged ? '保存灯排资料与顺序' : '只保存选灯顺序'}
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={() => void add()}>
          {orderOk ? (editor.splitting ? '拆排并重新排位' : editor.canSaveOrder ? '保存顺序与灯位' : '保存已确认灯排') : '保存待现场确认灯排'}
        </Button>
      </div>
    </>
  );
}
