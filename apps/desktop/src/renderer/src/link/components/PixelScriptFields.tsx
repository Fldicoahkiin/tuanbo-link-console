import { useEffect, useRef, useState } from 'react';
import { compilePixelScript, formatPixelScript } from '@tb/core/link';
import { pixelFilterSchema, type PixelMaterial } from '@tb/schema';
import { Button, Select, TextArea } from '../ui';

type Props = { expanded?: boolean; script: PixelMaterial['script']; apply: (script: PixelMaterial['script']) => void };
const example = 'void PostRenderEffect()\n{\n  SetPixel3D(WHITE, 0, 0, 0);\n}';
const filters = { kaleido1:'镜像', kaleido3:'三面万花筒', kaleido4:'四面万花筒', kaleido6:'六面万花筒', kaleido8:'八面万花筒', kaleido12:'十二面万花筒', blur:'模糊', gaussian:'高斯模糊', sharpen:'锐化', edges:'边缘', edgeGlow:'边缘提亮', emboss:'浮雕', embossLight:'浮雕提亮', brighten:'提亮' };
export function PixelScriptFields({ script, apply, expanded }: Props): JSX.Element {
  const [text, setText] = useState(example), [notice, setNotice] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => { setText(script ? formatPixelScript(script) : example); setNotice(''); }, [script]);
  async function readFile(file: File): Promise<void> {
    try {
      if (file.size > 32768) throw new Error('宏文本超过 32 KB');
      const source = await file.text(); setText(source); compilePixelScript(source);
      setNotice('已读入，可检查后应用');
    } catch (error) { setNotice(String(error)); }
  }
  return <details open={expanded}><summary>绘图脚本 · {script ? script.length + ' 条指令' : '关闭'}</summary>
    <label>前置滤镜<Select value={script?.[0]?.op === 'filter' ? script[0].kind : ''} onChange={e => {
      const following = script?.[0]?.op === 'filter' ? script.slice(1) : script ?? [];
      if (e.target.value && following.filter(op => op.op !== 'pixel').length >= 8) { setNotice('每格最多叠加八次整屏处理'); return; }
      const next: NonNullable<typeof script> = e.target.value ? [{op:'filter',kind:pixelFilterSchema.parse(e.target.value)}, ...following] : following;
      apply(next.length ? next : undefined);
    }}><option value="">关闭</option>{Object.entries(filters).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</Select></label>
    <label>脚本内容<TextArea rows={6} value={text} maxLength={32768} onChange={e => setText(e.currentTarget.value)} spellCheck={false} /></label>
    <p>支持固定颜色、清屏、调光、整屏或棋盘灰度、替换颜色和二维或三维定点着色。脚本坐标从 0 开始。</p>
    <div className="pixel-device-actions"><Button size="sm" variant="secondary" onClick={() => {
      try { apply(compilePixelScript(text)); setNotice('已应用脚本'); } catch (error) { setNotice(String(error)); }
    }}>应用脚本</Button><Button size="sm" variant="ghost" onClick={() => picker.current?.click()}>导入 .mms</Button>
      {script && <Button size="sm" variant="ghost" onClick={() => apply(undefined)}>移除脚本</Button>}</div>
    <input hidden type="file" ref={picker} accept=".mms,.txt" aria-label="选择绘图脚本" onChange={e => {
      const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (!file) return;
      void readFile(file);
    }} />{notice && <p role="status">{notice}</p>}
  </details>;
}
