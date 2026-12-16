import { randomBytes } from 'node:crypto';
import { MA2_PLAIN_SEQUENCE_BYTES } from '@tb/schema';
import { ma2ExchangePath, ma2LuaString } from './ma2-lua-command';
import { responseChunks } from './ma2-network-wire';
import type { StageRun } from './ma2-stage-service';
import type { Ma2Telnet } from './ma2-telnet';

export const uniqueFile = () => 'tbl_song_' + randomBytes(12).toString('hex');
export const deskGuard = (show: string) => `assert(gma.show.getvar('SHOWFILE')==${ma2LuaString(show)},'Show changed');`;
export const filePath = (file: string) => `gma.show.getvar('PATH')..'/importexport/${file}.xml'`;

/** Export and read on the selected station. The renderer never supplies a file or a desk command. */
export type ReadDesk = {
  show: string; version: string; run: StageRun; connection: Pick<Ma2Telnet, 'command'>;
  current: () => void; cleanup?: StageRun;
};
export async function deskExport(desk: ReadDesk, object: string) {
  const file = uniqueFile(), path = filePath(file);
  desk.current();
  const result = await desk.run(deskGuard(desk.show) + `gma.cmd('Export ${object} ${file} /nc'..${ma2ExchangePath});local f=io.open(${path},'rb');if not f then return 'missing' end;local n=f:seek('end');f:close();return n`);
  if (result === 'missing') {
    if (object === 'Group 1 Thru 9999') return '';
    throw new Error('控台没有导出 ' + object + '，请检查当前 Show 和读写权限。');
  }
  const size = Number(result);
  try {
    if (!Number.isSafeInteger(size) || size < 1 || size > MA2_PLAIN_SEQUENCE_BYTES) throw new Error('控台导出的灯光文件大小无效');
    const blocks: Buffer[] = [];
    for (let offset = 0; offset < size; offset += 8192) {
      const token = 'TBSONG_' + randomBytes(9).toString('hex');
      const count = Math.min(32, Math.ceil((size - offset) / 256));
      const script = `local f=assert(io.open(${path},'rb'));f:seek('set',${offset});for i=0,${count - 1} do local s=assert(f:read(256));local h=s:gsub('.',function(c)return string.format('%02x',c:byte())end);gma.echo('${token}'..string.format('%04x',i)..':DATA:'..h) end;f:close()`;
      const hex = await desk.connection.command(`Lua "${script}"`, text => responseChunks(text, token, offset, size), desk.current);
      blocks.push(Buffer.from(hex, 'hex'));
    }
    return Buffer.concat(blocks).toString('utf8');
  } finally { await (desk.cleanup ?? desk.run)(`assert(os.remove(${path}));return 'done'`); }
}
