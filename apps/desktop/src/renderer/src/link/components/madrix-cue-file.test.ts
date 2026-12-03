import { describe, expect, it } from 'vitest';
import { MadrixCueFile } from './madrix-cue-file';

const header = 'MADRIX;CSV;CUELIST;FILE;;;;;;;;;;;;\r\nVERSION;50593792;;;;;;;;;;;;;;\r\nTIMECODE FORMAT;1;TIMECODE SOURCE;0;;;;;;;;;;;;\r\nCUE;DESCRIPTION;DATE;TIMECODE;DURATION;FOLLOW CUE;STORAGE;PLACE;FADETYPE;FADETIME;R;G;B;W;GROUP PRESET;EXTRA\r\n';
const first = '1;"绿;灯\r\n一";"Daily";-1;180000;0;0;0;1;2.00;0;0;0;0;0;keep';
const second = '2;"Red";"Daily";-1;266000;0;2;0;1;2.00;0;0;0;0;0;raw';
describe('MADRIX 5 Cue List', () => {
  it('带引号的换行只算一行，编辑保留其他行的字节、厂商列和原文件', async () => {
    const original = '\ufeff' + header + first + '\r\n' + second;
    const blob = new Blob([original]);
    const list = await MadrixCueFile.open(blob);
    expect(list.count).toBe(2);
    expect((await list.row(0))[1]).toBe('绿;灯\r\n一');
    await list.change(0, { DESCRIPTION: '蓝;"灯"', TIMECODE: '61500', DURATION: '1200', STORAGE: '0', PLACE: '2' });
    const output = list.export();
    expect(await output.text()).toContain(header);
    expect(await output.text()).toMatch(/keep\r\n2;"Red"/);
    expect((await output.text()).endsWith(second)).toBe(true);
    expect(await (await MadrixCueFile.open(output)).row(0)).toEqual(expect.arrayContaining(['蓝;"灯"', '61500']));
    expect(new Uint8Array(await output.slice(0, 3).arrayBuffer())).toEqual(new Uint8Array([239,187,191]));
    expect(await blob.text()).toBe(original.slice(1));
  });
  it('新建列表跟随工程帧率、使用 MIDI，追加后重新打开对应时间码', async () => {
    const list = await MadrixCueFile.create('29.97df');
    await list.append(3601000);
    expect(await list.export().text()).toContain('TIMECODE FORMAT;2;TIMECODE SOURCE;2');
    expect((await (await MadrixCueFile.open(list.export())).row(0))[3]).toBe('3601000');
    await expect(list.append(86400000)).rejects.toThrow();
  });
  it('跨块读取、修改末行再追加，不串行也不丢未知列', async () => {
    const bulk = Array.from({ length: 8000 }, (_, i) => first.replace(/^1;/, String(i + 1) + ';')).join('\r\n');
    const file = await MadrixCueFile.open(new Blob([header, bulk]));
    await file.change(7999, { DESCRIPTION: '尾灯', TIMECODE: '-1', DURATION: '1200', STORAGE: '0', PLACE: '0' });
    await file.append(825);
    const reopened = await MadrixCueFile.open(file.export());
    expect(reopened.count).toBe(8001);
    expect((await reopened.row(7999))[1]).toBe('尾灯');
    expect((await reopened.row(8000))[0]).toBe('8001');
  });
  it('拒绝非 Cue List 和坏引号', async () => {
    await expect(MadrixCueFile.open(new Blob(['other']))).rejects.toThrow();
    await expect(MadrixCueFile.open(new Blob([header, '"open']))).rejects.toThrow();
  });
});
