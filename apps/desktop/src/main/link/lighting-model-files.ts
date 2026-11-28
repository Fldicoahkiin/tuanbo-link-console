import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { LightingModelStatus } from '@tb/schema';
import text from '../../../../../scripts/lighting-model-assets.json?raw';
import { windowsPowerShellExecutable } from './windows-powershell';

const asset = z.object({ name: z.string(), size: z.number().positive() });
const files = z
  .object({ model: z.string(), runtime: asset.extend({ tag: z.string() }), weights: z.array(asset).nonempty() })
  .parse(JSON.parse(text));
const execute = promisify(execFile);

function location() {
  if (!process.env.LOCALAPPDATA) throw new Error('未找到本机编灯模型目录');
  return join(process.env.LOCALAPPDATA, 'TuanboLink', 'lighting-inference');
}
export function lightingModelPaths() {
  const root = location();
  return { binary: join(root, files.runtime.tag, 'llama-completion.exe'), model: join(root, files.weights[0]!.name) };
}
async function fileSize(path: string) {
  try {
    const entry = await stat(path);
    return entry.isFile() ? entry.size : 0;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 0;
    throw error;
  }
}

export class LightingModelPreparation {
  private installing = false;
  constructor(private readonly installer: string) {}
  async status(): Promise<LightingModelStatus> {
    const base = location(),
      assets = [files.runtime, ...files.weights];
    const progress = await Promise.all(
      assets.map(async (asset) => {
        const path = join(base, asset.name);
        const finished = (await fileSize(path)) === asset.size;
        return { finished, bytes: finished ? asset.size : Math.min(asset.size, await fileSize(path + '.partial')) };
      }),
    );
    const ready = (await fileSize(lightingModelPaths().binary)) > 0 && progress.slice(1).every((a) => a.finished);
    return {
      state: this.installing ? 'preparing' : ready ? 'ready' : 'missing',
      name: files.model,
      totalBytes: assets.reduce((sum, a) => sum + a.size, 0),
      receivedBytes: progress.reduce((sum, a) => sum + a.bytes, 0),
    };
  }
  async prepare(): Promise<LightingModelStatus> {
    if (this.installing) return this.status();
    this.installing = true;
    try {
      await execute(
        await windowsPowerShellExecutable(),
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.installer],
        { windowsHide: true, encoding: 'utf8', maxBuffer: 262144 },
      );
    } catch (cause) {
      const detail =
        cause instanceof Error && 'stderr' in cause
          ? String(cause.stderr)
              .split(/\r?\n/)
              .find((line) => line.trim())
          : undefined;
      throw new Error('本机模型准备中断。' + (detail ?? '请检查网络和可用磁盘空间后再次准备。'), { cause });
    } finally {
      this.installing = false;
    }
    return this.status();
  }
}
