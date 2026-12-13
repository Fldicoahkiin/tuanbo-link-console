import { useId, type ReactNode } from 'react';
import type { ObsMaterialFilterSettings, PictureSplit } from '@tb/core/link';

/** A lightweight offline approximation of the OBS correction. The connected canvas displays the OBS pixels directly. */
export function StageColor({ color, split, children }: { color: ObsMaterialFilterSettings | undefined; split?: PictureSplit | undefined; children: ReactNode }) {
  const id = useId().replace(/:/g, '');
  const tint = color?.color_multiply ?? 0xffffff;
  const contrast = color?.contrast ?? 0;
  const slope = contrast < 0 ? 1 / (1 - contrast) : 1 + contrast;
  const gamma = color?.gamma ?? 0;
  const exponent = gamma < 0 ? 1 - gamma : 1 / (1 + gamma);
  const linear = { slope, intercept: color?.brightness ?? 0 };
  const factor = (shift: number) => Math.pow(((tint >> shift) & 255) / 255, 2.2);
  return <>
    {(color || split) && <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}>
      <defs><filter id={id} primitiveUnits="objectBoundingBox" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="linearRGB">
        {split && <>
          <feOffset dx={-split.x} dy={-split.y} x="0" y="0" width={split.tileWidth} height={split.tileHeight} />
          <feTile x="0" y="0" width="1" height="1" />
        </>}
        <feComponentTransfer>
          <feFuncR type="linear" {...linear} /><feFuncG type="linear" {...linear} /><feFuncB type="linear" {...linear} />
        </feComponentTransfer>
        <feColorMatrix type="saturate" values={String(1 + (color?.saturation ?? 0))} />
        <feColorMatrix type="hueRotate" values={String(color?.hue_shift ?? 0)} />
        <feComponentTransfer>
          <feFuncR type="gamma" amplitude={factor(0)} exponent={exponent} />
          <feFuncG type="gamma" amplitude={factor(8)} exponent={exponent} />
          <feFuncB type="gamma" amplitude={factor(16)} exponent={exponent} />
        </feComponentTransfer>
      </filter></defs>
    </svg>}
    <span className="stage-color" style={{ display: 'block', width: '100%', height: '100%', filter: color || split ? 'url(#' + id + ')' : undefined }}>
      <span style={{ display: 'block', width: split?.grid ? split.tileWidth * 100 + '%' : '100%', height: split?.grid ? split.tileHeight * 100 + '%' : '100%' }}>{children}</span>
    </span>
  </>;
}
