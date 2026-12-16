import { mkdir, mkdtemp, readdir, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { deskStageRequestSchema, deskStageSnapshotSchema } from '@tb/schema';
import { readDeskStageFiles } from './ma2-stage-inventory';
import { Ma2StageService } from './ma2-stage-service';

const xml = (body: string) => '<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA"><Info showfile="Live"/>' + body + '</MA>';
const fixtures = xml('<Fixture name="LED" fixture_id="51"><FixtureType name="RGB"/><AbsolutePosition><Location x="3" y="1" z="4"/></AbsolutePosition><SubFixture index="0"><Patch><Address>151</Address></Patch></SubFixture></Fixture>');
const groups = xml('<Group name="后排" index="3"><Subfixtures><Subfixture fix_id="51"/></Subfixtures></Group>');

it('按内容辨认两份 XML，只有 Fixture 也能预演，拒绝混用 Show 或任意路径', () => {
  const snapshot = deskStageSnapshotSchema.parse(readDeskStageFiles([groups, fixtures]));
  expect(snapshot.inventory.fixtures[0]).toMatchObject({ id: 51, type: 'RGB', patches: ['151'], position: { x: 3, y: 1, z: 4 } });
  expect(snapshot.inventory.candidates).toEqual([{ name: '后排', ids: [51], group: 4, source: 'group' }]);
  expect(readDeskStageFiles([fixtures]).inventory.candidates).toEqual([]);
  expect(() => readDeskStageFiles([fixtures, groups.replace('Live', 'Other')])).toThrow('不同');
  expect(() => readDeskStageFiles([groups])).toThrow('Fixture');
  expect(() => readDeskStageFiles([fixtures, fixtures])).toThrow('一份');
  expect(() => readDeskStageFiles(['<!DOCTYPE MA>' + fixtures])).toThrow('DTD');
  expect(deskStageRequestSchema.safeParse({ kind: 'connected', path: 'abc' }).success).toBe(false);
});

it.each([false, true])('只读本机灯具和灯组，不切盘、不换 Show、不认灯、不读镜头，中途取消 %s', async cancel => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-test-'));
  const fixtureDir = join(dir, 'fixtures'), groupDir = join(dir, 'importexport');
  await mkdir(fixtureDir); await mkdir(groupDir);
  const commands: string[] = [];
  const run = async (script: string) => {
    if (script === "return gma.show.getvar('PATH')") return dir;
    if (script === "return gma.show.getvar('SHOWFILE')") return 'Live';
    expect(script).toContain('Show changed');
    if (script.endsWith("return 'ok'")) return 'ok';
    const match = /gma\.cmd\('Export (Fixture|Group) [\d Thru]+ (tbl_inv_[a-f0-9]+[fg]) \/nc'\)/.exec(script);
    expect(script).not.toMatch(/SelectDrive|LoadShow|SaveShow|Camera|Highlight|Store|Delete/);
    expect(match).toBeTruthy();
    const fixture = match![1] === 'Fixture';
    commands.push(match![1]!);
    await writeFile(join(fixture ? fixtureDir : groupDir, match![2] + '.xml'), fixture ? fixtures : groups);
    return 'sent';
  };
  const stage = new Ma2StageService(purpose => {
    expect(purpose).toBe('preview');
    return { run, release: run, version: '3.7.0.5', generation: 1, directory: () => Promise.resolve(dir) };
  }, dir);
  try {
    const result = stage.readDeskStage(() => { if (cancel && commands.length) throw new Error('已取消'); });
    if (cancel) await expect(result).rejects.toThrow('已取消');
    else expect(await result).toEqual(readDeskStageFiles([fixtures, groups]));
    expect(commands).toEqual(cancel ? ['Fixture'] : ['Fixture', 'Group']);
    expect(await readdir(fixtureDir)).toEqual([]);
    expect(await readdir(groupDir)).toEqual([]);
  } finally {
    await rmdir(fixtureDir); await rmdir(groupDir); await rmdir(dir);
  }
});
