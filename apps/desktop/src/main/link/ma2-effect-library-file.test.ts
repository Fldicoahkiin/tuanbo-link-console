import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { installedFactoryEffects } from './ma2-effect-library-file';

const offline = { state: 'disconnected', version: null } as const;
const online = { state: 'connected', version: '3.7.0.5' } as const;
const root = () => mkdtemp(join(tmpdir(), 'ma2-effects-'));
const xml = (attribute: string) => `<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA">
  <Effect index="0" name="Dimmer Chase"><Effectline attribute="${attribute}"><flags pwm_type="Chase"/></Effectline></Effect>
</MA>`;
async function install(base: string, version: string, text: string) {
  const effects = join(base, 'gma2_V_' + version, 'effects');
  await mkdir(effects, { recursive: true });
  await writeFile(join(effects, 'predefined.xml'), text);
}

it('未连接时可直接浏览本机原厂效果，多个版本内容相同只列一次', async () => {
  const base = await root();
  await install(base, '3.3.4', xml('DIM'));
  const first = await installedFactoryEffects(base, offline);
  expect(first).toMatchObject([{ key: 'MA_0', name: '逐灯追逐', section: 'MA2 原厂' }]);
  await install(base, '3.7', xml('DIM'));
  expect(await installedFactoryEffects(base, offline)).toEqual(first);
});

it('原厂库不同不能猜版本，连接后只按控台版本读，不能借用别的版本', async () => {
  const base = await root();
  await install(base, '3.3.4', xml('DIM'));
  await expect(installedFactoryEffects(base, online)).rejects.toThrow('3.7.0.5');
  await install(base, '3.7', xml('PAN'));
  await expect(installedFactoryEffects(base, offline)).rejects.toThrow('连接 MA2');
  await expect(installedFactoryEffects(base, { ...offline, version: online.version })).rejects.toThrow('连接 MA2');
  await expect(installedFactoryEffects(base, { ...online, version: null })).rejects.toThrow('确认控台版本');
  expect((await installedFactoryEffects(base, online))[0]?.lines[0]?.attribute).toBe('PAN');
});

it('区别没有安装、空库和文件损坏，不能返回空白列表', async () => {
  const base = await root();
  await expect(installedFactoryEffects(join(base, 'missing'), offline)).rejects.toThrow('安装');
  await expect(installedFactoryEffects(base, offline)).rejects.toThrow('安装');
  await install(base, '3.7', '<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA"/>');
  await expect(installedFactoryEffects(base, offline)).rejects.toThrow('没有预设');
  await install(base, '3.7', '<broken/>');
  await expect(installedFactoryEffects(base, offline)).rejects.toThrow('解析');
});
