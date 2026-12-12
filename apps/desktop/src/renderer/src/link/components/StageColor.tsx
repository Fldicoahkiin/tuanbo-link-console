import { useId, type ReactNode } from 'react';
import type { ObsMaterialFilterSettings } from '@tb/core/link';

/** A lightweight offline approximation of the OBS correction. The connected canvas displays the OBS pixels directly. */
export function StageColor({ color, children }: { color: ObsMaterialFilterSettings | undefined; children: ReactNode }) {
  const id = useId().replace(/:/g, '');
  const tint = color?.color_multiply ?? 0xffffff;
  const contrast = color?.contrast ?? 0;
  const slope = contrast < 0 ? 1 / (1 - contrast) : 1 + contrast;
  const gamma = color?.gamma ?? 0;
  const exponent = gamma < 0 ? 1 - gamma : 1 / (1 + gamma);
  const linear = { slope, intercept: color?.brightness ?? 0 };
  const factor = (shift: number) => Math.pow(((tint >> shift) & 255) / 255, 2.2);
  return <>
    {color && <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}>
      <defs><filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="linearRGB">
        <feComponentTransfer>
          <feFuncR type="linear" {...linear} /><feFuncG type="linear" {...linear} /><feFuncB type="linear" {...linear} />
        </feComponentTransfer>
        <feColorMatrix type="saturate" values={String(1 + (color.saturation ?? 0))} />
        <feColorMatrix type="hueRotate" values={String(color.hue_shift ?? 0)} />
        <feComponentTransfer>
          <feFuncR type="gamma" amplitude={factor(0)} exponent={exponent} />
          <feFuncG type="gamma" amplitude={factor(8)} exponent={exponent} />
          <feFuncB type="gamma" amplitude={factor(16)} exponent={exponent} />
        </feComponentTransfer>
      </filter></defs>
    </svg>}
    <span className="stage-color" style={{ display: 'block', width: '100%', height: '100%', filter: color ? 'url(#' + id + ')' : undefined }}>{children}</span>
  </>;
}
