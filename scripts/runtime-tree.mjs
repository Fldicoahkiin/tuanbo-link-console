import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

async function files(root, prefix) {
  const result = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`构建资源不允许链接：${path}`);
    if (entry.isDirectory()) result.push(...await files(root, path));
    else if (entry.isFile()) result.push(path);
    else throw new Error(`构建资源文件类型无效：${path}`);
  }
  return result;
}

export async function runtimeTree(directory, pinned = ['']) {
  const paths = (await Promise.all(pinned.map(prefix => files(directory, prefix)))).flat().sort();
  const tree = createHash('sha256');
  let bytes = 0;
  for (const path of paths) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(join(directory, path))) { hash.update(chunk); bytes += chunk.length; }
    tree.update(`${path}\0${hash.digest('hex')}\n`);
  }
  return { files: paths.length, bytes, sha256: tree.digest('hex') };
}
