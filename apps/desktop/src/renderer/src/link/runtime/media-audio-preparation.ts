import { isShowWait } from '@tb/core/link';
import type { LinkMediaAsset } from '@tb/schema';

type PreparationInput = { documentId: number; projectPath: string | null; assets: readonly LinkMediaAsset[]; idle: boolean };
type ImportAudio = (request: { projectPath: string; sourcePath: string; durationMs: number }) => Promise<unknown>;

/** Populate the on-disk audio cache while browsing, not at the first drop.
 * One job at a time; document/playback changes discard queued work. Failures
 * are reported once, never retried by rendering or unrelated document edits. */
export class MediaAudioPreparation {
  private input: PreparationInput | null = null;
  private readonly attempted = new Set<string>();
  private cursor = 0;
  private waitingForStop = false;
  private running = false;
  private disposed = false;

  constructor(private readonly prepare: ImportAudio, private readonly report: (message: string) => void) {}

  update(input: PreparationInput): void {
    if (this.disposed) return;
    const changed = this.input?.documentId !== input.documentId || this.input.projectPath !== input.projectPath;
    if (changed) this.attempted.clear();
    if (changed || !input.idle) this.waitingForStop = false;
    if (changed || this.input?.assets !== input.assets) this.cursor = 0;
    this.input = input;
    if (!this.running && !this.waitingForStop && input.idle && this.cursor < input.assets.length) void this.drain();
  }

  dispose(): void { this.disposed = true; this.input = null; this.attempted.clear(); }

  private async drain(): Promise<void> {
    this.running = true;
    try {
      while (!this.disposed) {
        const input = this.input;
        if (!input?.idle || !input.projectPath) break;
        const asset = input.assets[this.cursor];
        if (!asset) break;
        this.cursor++;
        if (asset.kind !== 'video') continue;
        const key = identity(asset);
        if (this.attempted.has(key)) continue;
        this.attempted.add(key);
        try {
          if (!asset.durationMs) throw new Error('读不到视频时长');
          const directory = input.projectPath.slice(0, Math.max(input.projectPath.lastIndexOf('/'), input.projectPath.lastIndexOf('\\')) + 1);
          await this.prepare({ projectPath: input.projectPath, sourcePath: directory + asset.relativePath, durationMs: asset.durationMs });
        } catch (error) {
          if (error instanceof Error && error.message.includes('素材不包含音频轨道')) continue;
          if (!this.disposed && this.input?.documentId === input.documentId && this.input.projectPath === input.projectPath) {
            if (isShowWait(error)) {
              // Transport admission changed while IPC was checking the file. No import was started.
              this.attempted.delete(key);
              if (this.input.assets === input.assets) this.cursor--;
              this.waitingForStop = this.input.idle;
              break;
            }
            this.report(`${asset.name} 原声准备失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
    } finally { this.running = false; }
  }
}

function identity(asset: LinkMediaAsset): string {
  return JSON.stringify([asset.id, asset.relativePath, asset.sha256, asset.durationMs]);
}
