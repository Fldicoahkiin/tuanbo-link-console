import { useState } from 'react';
import type { PixelLayer } from '@tb/schema';
import { makePixelReadout } from '../view-models/pixel-lettering';
import { Button } from '../ui';

const clockExample = 'void PreRenderEffect()\n{\n  time t = GetTime();\n  SetText((string)t.hour + ":" + (string)t.min);\n}';

export function PixelDisplayMacroFields({layer, height, apply}: {layer: PixelLayer; height: number; apply: (value: PixelLayer['displayMacro']) => void}) {
  const [source,setSource] = useState(layer.displayMacro?.source ?? clockExample), [error,setError] = useState('');
  function save(text: string) {
    try {
      const glyph = layer.displayMacro?.glyphs[0] ?? layer.lettering;
      apply(makePixelReadout(text,glyph?.rect?.height ?? height,glyph?.fontFamily,layer.color)); setError('');
    } catch (e) {setError(e instanceof Error ? e.message : String(e));}
  }
  async function read(file: File) {
    try {
      if (file.size > 8192) throw new Error('文字宏超过 8 KB');
      const text=await file.text(); setSource(text); save(text);
    } catch (reason) {setError(String(reason));}
  }
  return <details><summary>实时文字宏</summary>
    <label>导入文字宏<input type="file" accept=".mms" onChange={e => {
      const file=e.target.files?.[0]; e.target.value=''; if (file) void read(file);
    }} /></label>
    <textarea aria-label="实时文字宏内容" rows={4} value={source} maxLength={8192} onChange={e=>setSource(e.target.value)} />
    <Button size="sm" onClick={()=>save(source)}>应用文字宏</Button>
    {layer.displayMacro && <Button size="sm" onClick={()=>apply(undefined)}>移除文字宏</Button>}
    {error && <span role="alert">{error}</span>}
  </details>;
}
