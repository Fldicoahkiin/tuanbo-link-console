import type { LinkAppInfo, LinkDesktopApi } from '@tb/core/link';
import { createEmptyLinkProject, latestSchemaVersion } from '@tb/schema';

// The last releases before desktop processes reported their format. A development
// checkout can share a release number, so a real capability check takes precedence.
function publishedFormat(version: string): number | undefined {
  const patch = /^0\.5\.(\d+)$/.exec(version)?.[1];
  if (!patch || Number(patch) > 25) return undefined;
  if (Number(patch) < 9) return 2;
  return Number(patch) < 19 ? 3 : 4;
}

const restart = '这项修改需要新版工程格式。这次打开的联动台还不能保存它，请先保存已有修改，退出并重新打开联动台，再做这项修改。';

export class DevelopmentProjectFormat {
  private probe: { path: string; result: 'checking' | 'accepted' | 'rejected' | 'failed'; error?: string } | undefined;

  async inspect(info: Pick<LinkAppInfo, 'maxProjectSchemaVersion'> | null, path: string | null, inspectAssets: LinkDesktopApi['inspectProjectAssets']): Promise<void> {
    if (!info || info.maxProjectSchemaVersion !== undefined || !path) return;
    if (this.probe && (this.probe.result !== 'failed' || this.probe.path === path)) return;
    const probe: NonNullable<typeof this.probe> = { path, result: 'checking' };
    this.probe = probe;
    try {
      await inspectAssets(path, { ...createEmptyLinkProject('工程格式检查'), schemaVersion: latestSchemaVersion });
      probe.result = 'accepted';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Legacy hosts can return the schema field in a localized message or in a raw validation error.
      probe.result = /\bschemaVersion\b/.test(message) ? 'rejected' : 'failed';
      probe.error = message;
    }
  }

  wait(next: number, info: Pick<LinkAppInfo, 'version' | 'maxProjectSchemaVersion'> | null): string | null {
    if (!info) return '正在读取联动台能保存的工程格式，请稍后再做这项修改。';
    if (info.maxProjectSchemaVersion !== undefined) return next > info.maxProjectSchemaVersion ? restart : null;
    if (this.probe?.result === 'accepted') return null;
    if (this.probe?.result === 'rejected' && next === latestSchemaVersion) return restart;
    if (next <= (publishedFormat(info.version) ?? 0)) return null;
    if (this.probe?.result === 'checking') return '正在确认联动台能否保存新版工程格式，请稍后再做这项修改。';
    if (this.probe?.result === 'failed') return `工程格式还没确认，请先保存已有修改。检查时遇到的问题：${this.probe.error}`;
    return '要确认联动台能否保存这项修改，请先保存工程，再做这项修改。';
  }
}
