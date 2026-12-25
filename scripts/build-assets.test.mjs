import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assetTag, checkDescriptor, splitFile } from './build-assets.mjs';
import { verifyEditorInputs } from '../tools/phosphor-host/release-pin.mjs';

test('只改了 VJ 源码补丁却没更新正式版组件时阻止发布，兼容 Windows 换行', async () => {
  const source = fileURLToPath(new URL('../tools/phosphor-host/', import.meta.url));
  const { provenance } = JSON.parse(await readFile(join(source, 'release-pin.json'), 'utf8'));
  const runtime = await mkdtemp(join(tmpdir(), 'phosphor-inputs-'));
  for (const file of [provenance.patch, 'build-editor.ps1', 'localize-editor.mjs', 'zh-CN-extra.json', 'luma.glsl']) {
    const input = await readFile(join(source, file), 'utf8');
    await writeFile(join(runtime, file), input.replace(/\r?\n/g, '\r\n'));
  }
  await verifyEditorInputs(runtime, provenance);
  await assert.rejects(verifyEditorInputs(runtime, { ...provenance, inputsSha256: '0'.repeat(64) }), /重新构建/);
  await writeFile(join(runtime, provenance.patch), '+ json!({"panels":1})\n');
  await assert.rejects(verifyEditorInputs(runtime, provenance), /重新构建/);
});

test('分卷按上限切开，拼回去与原文件逐字节相同，每卷带自己的 sha256', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'build-assets-'));
  const archive = join(directory, 'music-analysis.tar.gz');
  const bytes = randomBytes(2500);
  await writeFile(archive, bytes);
  const parts = await splitFile(archive, 1000);
  assert.deepEqual(parts.map(part => [part.name, part.size]), [['music-analysis.tar.gz.001', 1000], ['music-analysis.tar.gz.002', 1000], ['music-analysis.tar.gz.003', 500]]);
  const joined = Buffer.concat(await Promise.all(parts.map(part => readFile(join(directory, part.name)))));
  assert.ok(joined.equals(bytes));
  for (const part of parts) assert.equal(part.sha256, createHash('sha256').update(await readFile(join(directory, part.name))).digest('hex'));
});

test('build-assets.json 必须与仓库里的指纹一致', () => {
  const pin = 'a'.repeat(64);
  const parts = [{ name: 'music-analysis.tar.gz.001', size: 1, sha256: 'b'.repeat(64) }];
  assert.equal(assetTag('music-analysis', pin), 'build-assets-music-analysis-aaaaaaaaaaaa');
  assert.deepEqual(checkDescriptor({ version: 1, kind: 'music-analysis', pin, parts }, 'music-analysis', pin), parts);
  for (const descriptor of [{ version: 1, kind: 'music-analysis', pin: 'c'.repeat(64), parts }, { version: 1, kind: 'other', pin, parts }, { version: 1, kind: 'music-analysis', pin, parts: [] }, null]) {
    assert.throws(() => checkDescriptor(descriptor, 'music-analysis', pin), /不一致/);
  }
});
