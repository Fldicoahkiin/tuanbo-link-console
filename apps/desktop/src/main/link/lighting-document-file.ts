import { stat, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { lightingDocumentSchema } from '@tb/schema';
import { writeFileAtomically } from './atomic-file';

const maximumBytes = 32 * 1024 * 1024;
function checkSize(size: number): void {
  if (size > maximumBytes) throw new Error('灯光文件超过 32 MB');
}

/** Only a file chosen in this window's native dialog can be overwritten directly. */
export class LightingDocumentFile {
  private chosenPath: string | null = null;
  constructor(private readonly pickOpen: () => Promise<string | null>,
    private readonly pickSave: (name: string) => Promise<string | null>) {}

  async open() {
    const path = await this.pickOpen();
    if (!path) return null;
    checkSize((await stat(path)).size);
    const bytes = await readFile(path);
    checkSize(bytes.length);
    const document = lightingDocumentSchema.parse(JSON.parse(bytes.toString('utf8')));
    this.chosenPath = path;
    return { path, document };
  }

  async save(document: unknown, path: string | null, saveAs: boolean) {
    const content = JSON.stringify(lightingDocumentSchema.parse(document), null, 2);
    checkSize(Buffer.byteLength(content));
    const target = !saveAs && path && path === this.chosenPath ? path
      : await this.pickSave(path ? basename(path) : '灯光时间线.tblight.json');
    if (!target) return null;
    if (!target.toLowerCase().endsWith('.json')) throw new Error('请选择 JSON 文件保存灯光时间线');
    await writeFileAtomically(target, content);
    this.chosenPath = target;
    return target;
  }
}
