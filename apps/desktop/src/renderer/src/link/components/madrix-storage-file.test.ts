import { describe, expect, it } from 'vitest';
import { MadrixStorageFile } from './madrix-storage-file';

const color = '<color version="0x3000000" r="15" g="21" b="1" w="3" a="0" pos="0"/>';
function material(prefix: string): string {
  return '\ufeff<?xml version="1.0" encoding="UTF-8"?><madrix_storage_place><place><description value="青灯"/><!--' + prefix
    + '--><effect info="追光"><facade><renderer><effect_feature_base_color>' + color
    + '</effect_feature_base_color></renderer></facade></effect></place></madrix_storage_place>';
}
describe('灯箱素材', () => {
  it('UTF-8、多字节、跨块、未知属性和脚本原文保留，只替换选中的色值', async () => {
    const source = material('非灯色'.repeat(12000));
    const file = await MadrixStorageFile.open(new Blob([source]), false);
    expect(file.count).toBe(1);
    expect(file.color(0)).toEqual({ effect: '追光', color: { r: 15, g: 21, b: 1, w: 3 } });
    file.change(0, { r: 80, g: 21, b: 1, w: 3 });
    expect(await (await file.export()).arrayBuffer()).toEqual(await new Blob([source.replace('r="15"', 'r="80"')]).arrayBuffer());
  });
  it('压缩副本可重新打开，错误类型中止', async () => {
    const source = new Blob([material('small')]);
    const zipped = await new Response(source.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    const file = await MadrixStorageFile.open(zipped, true);
    file.change(0, { r: 6, g: 12, b: 128, w: 255 });
    expect((await MadrixStorageFile.open(await file.export(), true)).color(0)).toEqual(file.color(0));
    await expect(MadrixStorageFile.open(new Blob(['<unrelated/>']), false)).rejects.toThrow();
  });
});

it('读取文件自带的缩略图和效果层清单，保留原始文件', async () => {
  const thumb = '<thumb><width value="1"/><height value="2"/><width_bytes value="4"/><planes value="1"/><bits_pixel value="32"/><data_raw value_base64="AP8AAAAA/wA="/></thumb>';
  const source = material('').replace('<place>', '<place>' + thumb);
  const file = await MadrixStorageFile.open(new Blob([source]), false);
  expect(file.effects).toEqual(['追光']);
  expect([...(file.thumbnail?.rgba ?? [])]).toEqual([255,0,0,255, 0,255,0,255]);
  expect(await (await file.export()).arrayBuffer()).toEqual(await new Blob([source]).arrayBuffer());
});
