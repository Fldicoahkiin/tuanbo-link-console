import { useEffect, useRef, useState } from 'react';
import { compilePixelScript, formatPixelScript } from '@tb/core/link';
import type { PixelMaterial } from '@tb/schema';
import { Button, TextArea } from '../ui';

type Props = { script: PixelMaterial['script']; apply: (script: PixelMaterial['script']) => void };
const example = 'void PostRenderEffect()\n{\n  SetPixel3D(WHITE, 0, 0, 0);\n}';
export function PixelScriptFields({ script, apply }: Props): JSX.Element {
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
  return <details><summary>绘图脚本 · {script ? script.length + ' 条指令' : '关闭'}</summary>
    <label>脚本内容<TextArea rows={6} value={text} maxLength={32768} onChange={e => setText(e.currentTarget.value)} spellCheck={false} /></label>
    <p>支持固定颜色、清屏、灰度、替换颜色和二维或三维定点着色。脚本坐标从 0 开始。</p>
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
