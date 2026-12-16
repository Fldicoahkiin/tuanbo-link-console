// Run with node apps/desktop/scripts/render-effect-textures.mjs after changing these textures.
// Both OBS and the offline preview read the resulting PNGs. All layers cover the frame, with no cutouts.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const directory = new URL('../src/renderer/public/effect-textures/', import.meta.url);
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const images = await page.evaluate(() => {
    const size = 768, canvas = globalThis.document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const textures = {};
    const paint = (name, draw) => {
      const frame = ctx.createImageData(size, size);
      let i = 0;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const [r, g, b] = draw(x / size, y / size);
        frame.data[i++] = r;
        frame.data[i++] = g;
        frame.data[i++] = b;
        frame.data[i++] = 255;
      }
      ctx.putImageData(frame, 0, 0);
      textures[name] = canvas.toDataURL('image/png').split(',')[1];
    };
    const glow = (x, y) => Math.exp(-x * x - y * y);
    const gray = x => [x, x, x];
    let seed = 941;
    const noise = () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    paint('spotlight', (x, y) => gray(255 - 130 * Math.min(1, (1 - glow((x - 0.5) / 0.53, (y - 0.43) / 0.62)) ** 2)));
    paint('grain', () => gray(255 - 29 * noise() ** 3));
    paint('scanlines', (_, y) => gray(Math.floor(y * size) % 8 < 6 ? 255 : 209));
    paint('amberLeak', (x, y) => {
      const warm = glow((x + 0.04) / 0.23, (y - 0.52) / 0.54);
      const band = glow((x - 0.042 - y * 0.05) / 0.055, (y - 0.72) / 0.29);
      return [168 * warm + 47 * band, 69 * warm + 90 * band, 44 * band];
    });
    paint('rimLight', (x, y) => {
      const cool = glow(x / 0.19, (y - 0.25) / 0.58);
      const warm = glow((x - 1) / 0.2, (y - 0.61) / 0.58);
      return [165 * warm, 65 * warm + 113 * cool, 57 * warm + 151 * cool];
    });
    paint('blueStreak', (x, y) => {
      const spot = glow((x - 0.87) / 0.085, (y - 0.235) / 0.032);
      const beam = glow((x - 0.87) / 0.54, (y - 0.235) / 0.0038);
      const halo = glow((x - 0.89) / 0.25, (y - 0.235) / 0.089);
      return [168 * spot + 49 * beam, 181 * spot + 100 * beam + 51 * halo, 165 * spot + 133 * beam + 100 * halo];
    });
    paint('sunShaft', (x, y) => {
      const angle = (x + 0.13) / (y + 0.3);
      const beam = 118 * glow((angle - 0.68) / 0.12, y * 1.85)
        + 82 * glow((angle - 0.94) / 0.042, y * 1.65) + 63 * glow((angle - 0.41) / 0.06, y * 1.4);
      return [beam, 0.91 * beam, 0.76 * beam];
    });
    paint('mist', (x, y) => {
      const haze = 94 * glow((x - 0.9) / 0.65, (y - 1.07) / 0.26) + 88 * glow((x - 0.09) / 0.45, (y - 1) / 0.16);
      const turbulence = 1 + 0.09 * Math.sin(x * 12 + 21 * y) + 0.04 * Math.sin(12 * x - 42 * y);
      return [0.77 * haze * turbulence, 0.88 * haze * turbulence, haze * turbulence];
    });
    return textures;
  });
  for (const [name, data] of Object.entries(images)) {
    await writeFile(new URL(name + '.png', directory), Buffer.from(data, 'base64'));
  }
} finally {
  await browser.close();
}
