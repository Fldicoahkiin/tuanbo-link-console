import { compileDisplayMacro, type PixelLayer, type PixelCaption } from '@tb/schema';
import { encodePixelBytes } from './pixel-materials';
type Lettering = Pick<PixelCaption, 'text' | 'fontFamily' | 'fontWeight' | 'fontStyle'>;
export function rasterize(style: Lettering, matrixHeight: number, nativeSize = false): Pick<PixelCaption, 'width' | 'height' | 'alpha'> {
  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成灯箱文字');
  const font = (style.fontStyle ?? 'normal') + ' ' + (style.fontWeight ?? 'normal') + ' ' + Math.min(512, nativeSize ? Math.max(1, matrixHeight) : Math.max(64, matrixHeight * 2)) + 'px ' + JSON.stringify(style.fontFamily ?? 'Microsoft YaHei') + ', sans-serif';
  ctx.font = font;
  const metrics = ctx.measureText(style.text);
  const left = Math.max(0, Math.ceil(metrics.actualBoundingBoxLeft));
  const ascent = Math.max(1, Math.ceil(metrics.actualBoundingBoxAscent));
  const glyphWidth = left + Math.max(1, Math.ceil(Math.max(metrics.width, metrics.actualBoundingBoxRight)));
  const glyphHeight = ascent + Math.max(0, Math.ceil(metrics.actualBoundingBoxDescent));
  const scale = Math.min(1, 8192 / glyphWidth, 512 / glyphHeight, Math.sqrt(500000 / (glyphWidth * glyphHeight)));
  const width = Math.max(1, Math.ceil(glyphWidth * scale)), height = Math.max(1, Math.ceil(glyphHeight * scale));
  canvas.width = width; canvas.height = height;
  ctx.scale(scale, scale); ctx.font = font;
  ctx.fillText(style.text, left, ascent);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!;
  return { width, height, alpha: encodePixelBytes(alpha) };
}


export function makePixelReadout(source: string, size: number, font: string | undefined, color: string): NonNullable<PixelLayer['displayMacro']> {
  compileDisplayMacro(source);
  const literals = source.replace(/^\s*@.*$/gm,'').match(/"[^"\r\n]*"/g) ?? [];
  const chars = [...new Set('0123456789:./-+ e' + literals.map(s => s.slice(1,-1)).join(''))];
  if (chars.length > 96) throw new Error('文字宏使用的字符过多');
  return {source,glyphs:makePixelGlyphs(chars,size,font,color)};
}

export function makePixelGlyphs(chars: string[], size: number, font: string | undefined, color: string): PixelCaption[] {
  const height = Math.max(1,Math.min(128,size));
  return chars.map(text => {
    const style = {text, fontFamily: font || 'Microsoft YaHei'};
    const mask = text === ' ' ? {width:1,height:1,alpha:'AA=='} : rasterize(style,height,true);
    return { ...style,...mask,color,speed:0,backwards:false,rect:{x:0,y:0,width:text === ' ' ? height/3 : mask.width,height: text === ' ' ? height : mask.height} };
  });
}
