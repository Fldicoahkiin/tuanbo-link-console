import { spawnSync } from 'node:child_process';
import { mkdir, rename, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const source = join(root, 'WindowHost.cs');
const output = join(root, 'bin', 'tblink-phosphor-host.exe');
await mkdir(dirname(output), { recursive: true });
const built = await stat(output, { throwIfNoEntry: false });
if (!built || built.mtimeMs < (await stat(source)).mtimeMs) {
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const candidate = join(root, 'bin', 'build-' + process.pid + '.exe');
  const result = spawnSync(compiler, ['/nologo', '/optimize+', '/platform:x64', '/target:exe', '/out:' + candidate, source], { windowsHide: true, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('无法构建 Phosphor 工作区组件');
  // Windows permits renaming a running image, but it cannot be overwritten.
  const previous = output + '.' + process.pid + '.old';
  if (built) await rename(output, previous);
  try { await rename(candidate, output); }
  catch (error) { if (built) await rename(previous, output); throw error; }
}
