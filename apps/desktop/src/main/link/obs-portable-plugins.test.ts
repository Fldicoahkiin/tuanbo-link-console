import { mkdtemp, mkdir, readdir, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { portablePluginEnvironment } from './obs-portable-plugins';

it.skipIf(process.platform !== 'win32')('便携 OBS 只发现已安装的两个自有模块，再次启动会核对目录指向', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tblink-portable-path-'));
  try {
    const data = join(temp, 'program-data'), user = join(temp, 'user-data');
    const installed = join(data, 'obs-studio/plugins');
    const modules = ['tblink-media-source', 'tblink-realtime-preview'];
    for (const name of [...modules, 'third-party']) await mkdir(join(installed, name), { recursive: true });
    const first = portablePluginEnvironment(user, data, false);
    const view = join(user, 'obs-portable-plugins');
    expect(first.OBS_PLUGINS_PATH).toBe(view.replaceAll('\\', '/') + '/%module%/bin/64bit');
    expect((await readdir(view)).sort()).toEqual(modules);
    expect(await realpath(join(view, modules[0]!))).toBe(await realpath(join(installed, modules[0]!)));
    expect(portablePluginEnvironment(user, data, true).OBS_LEGACY_PLUGINS_PATH).toBe(first.OBS_PLUGINS_PATH);
    await rm(join(view, modules[0]!));
    await symlink(join(installed, 'third-party'), join(view, modules[0]!), 'junction');
    expect(() => portablePluginEnvironment(user, data, false)).toThrow('位置与安装位置不符');
  } finally { await rm(temp, { recursive: true, force: true }); }
});
