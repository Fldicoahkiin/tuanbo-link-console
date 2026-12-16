import { useId, useMemo, type ReactNode } from 'react';
import type { ObsMaterialFilterSettings, PictureDetail, PictureTexture, PictureSplit } from '@tb/core/link';

// Each repeated red/green ramp maps the pixels of one block back to its centre.
// No canvas capture or duplicate video is needed for the offline preview.
function pixelMap(x: number, y: number) {
  const ramp = (length: number) => Math.round(127 * Math.min(x, y) / length);
  const r = ramp(x), g = ramp(y);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><defs>'
    + '<linearGradient id="x"><stop stop-color="rgb(' + (128 + r) + ',0,0)"/><stop offset="1" stop-color="rgb(' + (128 - r) + ',0,0)"/></linearGradient>'
    + '<linearGradient id="y" x2="0" y2="1"><stop stop-color="rgb(0,' + (128 + g) + ',0)"/><stop offset="1" stop-color="rgb(0,' + (128 - g) + ',0)"/></linearGradient>'
    + '</defs><rect width="128" height="128" fill="url(#x)"/><rect width="128" height="128" fill="url(#y)" style="mix-blend-mode:screen"/></svg>';
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

/** A lightweight offline approximation of the OBS correction. The connected canvas displays the OBS pixels directly. */
export function StageColor({ color, split, texture, detail, children }: { color: ObsMaterialFilterSettings | undefined; split?: PictureSplit | undefined; texture?: PictureTexture | undefined; detail?: PictureDetail | undefined; children: ReactNode }) {
  const id = useId().replace(/:/g, '');
  const x = detail?.x, y = detail?.y, pixel = detail?.pixel;
  const map = useMemo(() => pixel && x && y ? pixelMap(x, y) : undefined, [x, y, pixel]);
  const source = split ? 'tiled' : 'SourceGraphic';
  const surface = detail?.down ? 'filtered' : source;
  const tint = color?.color_multiply ?? 0xffffff;
  const contrast = color?.contrast ?? 0;
  const slope = contrast < 0 ? 1 / (1 - contrast) : 1 + contrast;
  const gamma = color?.gamma ?? 0;
  const exponent = gamma < 0 ? 1 - gamma : 1 / (1 + gamma);
  const linear = { slope, intercept: color?.brightness ?? 0 };
  const factor = (shift: number) => Math.pow(((tint >> shift) & 255) / 255, 2.2);
  return <>
    {(color || split || texture || detail?.down) && <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}>
      <defs><filter id={id} primitiveUnits="objectBoundingBox" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="linearRGB">
        {split && <>
          <feOffset dx={-split.x} dy={-split.y} x="0" y="0" width={split.tileWidth} height={split.tileHeight} />
          <feTile result="tiled" x="0" y="0" width="1" height="1" />
        </>}
        {detail?.down && <>
          <feGaussianBlur in={source} stdDeviation={[(detail.kind === 'streakY' ? 0 : (pixel ? 0.28 : 0.58) / detail.x),
            (detail.kind === 'streakX' ? 0 : (pixel ? 0.28 : 0.58) / detail.y)].join(' ')} edgeMode="duplicate" result={map ? 'sample' : 'filtered'} />
          {map && <>
            <feImage href={map} x="0" y="0" width={1 / detail.x} height={1 / detail.y} preserveAspectRatio="none" />
            <feTile x="0" y="0" width="1" height="1" result="map" />
            <feDisplacementMap in="sample" in2="map" scale={1 / Math.min(detail.x, detail.y)} xChannelSelector="R" yChannelSelector="G"
              colorInterpolationFilters="sRGB" result="filtered" />
          </>}
        </>}
        {texture && <>
          <feImage href={'./effect-textures/' + texture.file} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="texture" />
          {texture.multiply
            ? <feComposite in={surface} in2="texture" operator="arithmetic" k1={1} />
            : <>
              <feComponentTransfer in={surface} result="opaque">
                <feFuncA type="linear" slope={0} intercept={1} />
              </feComponentTransfer>
              <feComposite in="opaque" in2="texture" operator="arithmetic" k2={1} k3={1} />
              <feComposite in2={surface} operator="in" />
            </>}
          {texture.opacity < 1 && <feComposite in2={surface} operator="arithmetic" k2={texture.opacity} k3={1 - texture.opacity} />}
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
    <span className="stage-color" style={{ display: 'block', width: '100%', height: '100%',
      filter: color || split || texture || detail?.down ? 'url(#' + id + ')' : undefined }}>
      <span style={{ display: 'block', width: split?.grid ? split.tileWidth * 100 + '%' : '100%', height: split?.grid ? split.tileHeight * 100 + '%' : '100%' }}>{children}</span>
    </span>
  </>;
}
