import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  // Keep integrity checks streaming, with fewer filesystem round trips for 4K
  // media and rendered PCM. One-MiB blocks keep memory bounded.
  for await (const chunk of createReadStream(filePath, { highWaterMark: 1024 * 1024 })) {
    const bytes: unknown = chunk;
    if (!Buffer.isBuffer(bytes)) throw new Error('素材读取未返回二进制数据');
    hash.update(bytes);
  }
  return hash.digest('hex');
}
